#!/usr/bin/env python3
"""
Uvoz trenutnih redovnih cijena iz CSV izlaza senko/cijene-api crawlera.

Očekivana struktura:
  <input>/<chain>/products.csv
  <input>/<chain>/prices.csv

Agregira min(price) po (barcode, chain) i upserta u Supabase tablicu regular_prices.
Prije upserta detektira:
  - promjene gramaže → product_size_history (šrinkflacija)
  - promjene cijene → price_history (≥ 1%, samo stabilni EAN)
"""

from __future__ import annotations

import argparse
import csv
import json
import os
import re
import sys
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation
from pathlib import Path

from dotenv import load_dotenv
from supabase import create_client

from quantity_parse import enrich_from_name

ROOT = Path(__file__).resolve().parent
load_dotenv(ROOT.parent / ".env")
load_dotenv(ROOT / ".env")

# crawler slug → STORES.id u frontendu
CHAIN_LABEL = {
    "lidl": "Lidl",
    "kaufland": "Kaufland",
    "konzum": "Konzum",
    "spar": "Spar",
    "plodine": "Plodine",
    "eurospin": "Eurospin",
    "tommy": "Tommy",
    "studenac": "Studenac",
    "dm": "Dm",
}

BATCH_SIZE = 500
# Zanemari sitne razlike (zaokruživanje / parser šum)
MIN_QTY_CHANGE_RATIO = 0.02

# CI monitoring — soft warnings only (override: IMPORT_PRICE_CHANGES_MAX_WARN)
DEFAULT_PRICE_CHANGES_MAX_WARN = 15_000


def _price_changes_max_warn() -> int:
    raw = (os.getenv("IMPORT_PRICE_CHANGES_MAX_WARN") or "").strip()
    if not raw:
        return DEFAULT_PRICE_CHANGES_MAX_WARN
    try:
        return max(0, int(raw))
    except ValueError:
        return DEFAULT_PRICE_CHANGES_MAX_WARN


SHRINK_RATIO = 0.5
TOUCH_AFTER_DAYS = 6


def chain_shrunk(new_count: int, previous_count: int | None) -> bool:
    """True ako je novi cjenik manji od 50% prethodnog uspješnog uvoza."""
    if previous_count is None:
        return False
    try:
        prev = int(previous_count)
    except (TypeError, ValueError):
        return False
    return int(new_count) < prev * SHRINK_RATIO


def parse_touched_at(value) -> datetime | None:
    if not value:
        return None
    if isinstance(value, datetime):
        dt = value
    else:
        raw = str(value).strip().replace("Z", "+00:00")
        try:
            dt = datetime.fromisoformat(raw)
        except ValueError:
            return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def should_touch_chain(touched_at, now: datetime | None = None) -> bool:
    """True ako lanac treba tjedni touch: nema touched_at ili je stariji od 6 dana."""
    now = now or datetime.now(timezone.utc)
    parsed = parse_touched_at(touched_at)
    if parsed is None:
        return True
    return (now - parsed) > timedelta(days=TOUCH_AFTER_DAYS)


def emit_import_stats(
    *,
    ok: bool,
    chains: list[str],
    upserted: int,
    written: int = 0,
    touched_chains: list[str] | None = None,
    price_changes: int,
    size_changes: int,
    price_changes_by_chain: dict[str, int] | None = None,
    size_changes_by_chain: dict[str, int] | None = None,
    extra_warnings: list[str] | None = None,
) -> None:
    """Jedan red za GHA grep — ne dira import logiku."""
    warnings: list[str] = list(extra_warnings or [])
    if ok:
        if price_changes == 0:
            warnings.append("price_changes_zero")
        max_warn = _price_changes_max_warn()
        if price_changes > max_warn:
            warnings.append("price_changes_high")
    payload = {
        "ok": ok,
        "chains": chains,
        "upserted": upserted,
        "written": written,
        "touched_chains": list(touched_chains or []),
        "price_changes": price_changes,
        "size_changes": size_changes,
        "price_changes_by_chain": dict(price_changes_by_chain or {}),
        "size_changes_by_chain": dict(size_changes_by_chain or {}),
        "warnings": warnings,
        "price_changes_max_warn": _price_changes_max_warn(),
    }
    print(f"IMPORT_STATS={json.dumps(payload, ensure_ascii=False, separators=(',', ':'))}")
    sys.stdout.flush()
MIN_PRICE_CHANGE_RATIO = 0.01
_EAN_RE = re.compile(r"^\d{8,14}$")


def open_csv(path: Path):
    """Otvori CSV (utf-8 ili cp1250 — cijene-api ponekad piše Windows encoding)."""
    raw = path.read_bytes()
    for enc in ("utf-8-sig", "utf-8", "cp1250", "latin-1"):
        try:
            text = raw.decode(enc)
            break
        except UnicodeDecodeError:
            continue
    else:
        text = raw.decode("utf-8", errors="replace")
    from io import StringIO

    return csv.DictReader(StringIO(text))


def parse_decimal(value: str | None) -> Decimal | None:
    if value is None:
        return None
    text = str(value).strip().replace(",", ".")
    if not text:
        return None
    try:
        return Decimal(text)
    except InvalidOperation:
        return None


def is_stable_ean(barcode: str | None) -> bool:
    """Pravi EAN: 8–14 znamenki, bez internih šifara (npr. konzum:90349186)."""
    code = str(barcode or "").strip()
    if not code or ":" in code:
        return False
    return bool(_EAN_RE.match(code))


def load_products(path: Path) -> dict[str, dict]:
    """product_id → product row."""
    products: dict[str, dict] = {}
    reader = open_csv(path)
    for row in reader:
        pid = (row.get("product_id") or "").strip()
        if not pid:
            continue
        barcode = (row.get("barcode") or "").strip() or pid
        products[pid] = {
            "barcode": barcode,
            "product_id": pid,
            "name": (row.get("name") or "").strip(),
            "brand": (row.get("brand") or "").strip() or None,
            "category": (row.get("category") or "").strip() or None,
            "unit": (row.get("unit") or "").strip() or None,
            "quantity": (row.get("quantity") or "").strip() or None,
        }
    return products


def aggregate_chain(chain_slug: str, chain_dir: Path) -> list[dict]:
    products_path = chain_dir / "products.csv"
    prices_path = chain_dir / "prices.csv"
    if not products_path.exists() or not prices_path.exists():
        print(f"  ! skip {chain_slug}: missing CSV in {chain_dir}")
        return []

    label = CHAIN_LABEL.get(chain_slug)
    if not label:
        print(f"  ! skip {chain_slug}: not in CHAIN_LABEL map")
        return []

    products = load_products(products_path)
    # barcode → best row (min price)
    best: dict[str, dict] = {}

    reader = open_csv(prices_path)
    for row in reader:
        pid = (row.get("product_id") or "").strip()
        price = parse_decimal(row.get("price"))
        if not pid or price is None:
            continue
        product = products.get(pid)
        if not product or not product["name"]:
            continue

        barcode = product["barcode"]
        special = parse_decimal(row.get("special_price"))
        unit_price = parse_decimal(row.get("unit_price"))

        prev = best.get(barcode)
        if prev is None or price < prev["_price"]:
            best[barcode] = {
                "chain": label,
                "barcode": barcode,
                "product_id": product["product_id"],
                "name": product["name"],
                "brand": product["brand"],
                "category": product["category"],
                "unit": product["unit"],
                "quantity": product["quantity"],
                "price": float(price),
                "special_price": float(special) if special is not None else None,
                "unit_price": float(unit_price) if unit_price is not None else None,
                "_price": price,
            }

    rows = []
    for item in best.values():
        item.pop("_price", None)
        item.update(enrich_from_name(item.get("name")))
        rows.append(item)
    return rows


def fetch_existing_qty(
    client, rows: list[dict]
) -> dict[tuple[str, str], dict]:
    """Map (chain, barcode) → {quantity_value, quantity_unit, name, price} iz baze."""
    by_chain: dict[str, set[str]] = defaultdict(set)
    for row in rows:
        bc = row.get("barcode")
        ch = row.get("chain")
        if ch and is_stable_ean(bc):
            by_chain[ch].add(str(bc).strip())

    out: dict[tuple[str, str], dict] = {}
    for chain, barcodes in by_chain.items():
        codes = sorted(barcodes)
        for i in range(0, len(codes), BATCH_SIZE):
            chunk = codes[i : i + BATCH_SIZE]
            res = (
                client.table("regular_prices")
                .select("barcode, chain, quantity_value, quantity_unit, name, price")
                .eq("chain", chain)
                .in_("barcode", chunk)
                .execute()
            )
            for r in res.data or []:
                key = (r["chain"], str(r["barcode"]).strip())
                out[key] = r
    return out


def qty_change_significant(old_q: float, new_q: float) -> bool:
    if old_q <= 0 or new_q <= 0:
        return False
    return abs(new_q - old_q) / old_q >= MIN_QTY_CHANGE_RATIO


def detect_size_changes(
    incoming: list[dict], existing: dict[tuple[str, str], dict]
) -> list[dict]:
    """Usporedi dolazeće retke s bazom → retci za product_size_history."""
    changes: list[dict] = []
    for row in incoming:
        barcode = str(row.get("barcode") or "").strip()
        chain = row.get("chain")
        if not chain or not is_stable_ean(barcode):
            continue

        new_q = row.get("quantity_value")
        new_u = row.get("quantity_unit")
        if new_q is None or not new_u:
            continue
        # Marker '' iz backfilla = nije prava jedinica
        if new_u == "":
            continue

        prev = existing.get((chain, barcode))
        if not prev:
            continue

        old_q = prev.get("quantity_value")
        old_u = prev.get("quantity_unit")
        if old_q is None or not old_u or old_u == "":
            continue
        if str(old_u) != str(new_u):
            continue

        try:
            old_f = float(old_q)
            new_f = float(new_q)
        except (TypeError, ValueError):
            continue

        if not qty_change_significant(old_f, new_f):
            continue

        old_price = prev.get("price")
        try:
            old_price_f = float(old_price) if old_price is not None else None
        except (TypeError, ValueError):
            old_price_f = None

        changes.append(
            {
                "barcode": barcode,
                "chain": chain,
                "old_quantity": old_f,
                "new_quantity": new_f,
                "unit": str(new_u),
                "old_name": prev.get("name"),
                "new_name": row.get("name"),
                "old_price": old_price_f,
                "new_price": row.get("price"),
            }
        )
    return changes


def insert_size_history(client, changes: list[dict]) -> int:
    if not changes:
        return 0
    total = 0
    for i in range(0, len(changes), BATCH_SIZE):
        batch = changes[i : i + BATCH_SIZE]
        client.table("product_size_history").insert(batch).execute()
        total += len(batch)
    return total


def price_change_significant(old_p: float, new_p: float) -> bool:
    if old_p <= 0 or new_p <= 0:
        return False
    return abs(new_p - old_p) / old_p >= MIN_PRICE_CHANGE_RATIO


def detect_price_changes(
    incoming: list[dict], existing: dict[tuple[str, str], dict]
) -> list[dict]:
    """Usporedi dolazeće retke s bazom → retci za price_history."""
    changes: list[dict] = []
    for row in incoming:
        barcode = str(row.get("barcode") or "").strip()
        chain = row.get("chain")
        if not chain or not is_stable_ean(barcode):
            continue

        new_price = row.get("price")
        if new_price is None:
            continue

        prev = existing.get((chain, barcode))
        if not prev:
            continue

        old_price = prev.get("price")
        if old_price is None:
            continue

        try:
            old_f = float(old_price)
            new_f = float(new_price)
        except (TypeError, ValueError):
            continue

        if not price_change_significant(old_f, new_f):
            continue

        changes.append(
            {
                "barcode": barcode,
                "chain": chain,
                "old_price": round(old_f, 4),
                "new_price": round(new_f, 4),
            }
        )
    return changes


def insert_price_history(client, changes: list[dict]) -> int:
    if not changes:
        return 0
    total = 0
    for i in range(0, len(changes), BATCH_SIZE):
        batch = changes[i : i + BATCH_SIZE]
        client.table("price_history").insert(batch).execute()
        total += len(batch)
    return total


def fetch_chain_imports(client) -> dict[str, dict]:
    """Jedan upit: row_count i touched_at za sve lance."""
    res = (
        client.table("regular_price_imports")
        .select("chain, row_count, touched_at")
        .execute()
    )
    out: dict[str, dict] = {}
    for row in res.data or []:
        chain = str(row.get("chain") or "").strip()
        if not chain:
            continue
        count = None
        try:
            if row.get("row_count") is not None:
                count = int(row.get("row_count"))
        except (TypeError, ValueError):
            count = None
        out[chain] = {
            "row_count": count,
            "touched_at": row.get("touched_at"),
        }
    return out


def chain_import_payload(
    chain: str,
    imported_at: str,
    row_count: int,
    *,
    touch: bool,
    previous_touched_at=None,
) -> dict:
    """Payload za regular_price_imports. Bez toucha prenosi prethodni touched_at."""
    return {
        "chain": chain,
        "imported_at": imported_at,
        "row_count": int(row_count),
        "touched_at": imported_at if touch else previous_touched_at,
    }


def record_chain_import(
    client,
    chain: str,
    imported_at: str,
    row_count: int,
    *,
    touch: bool,
    previous_touched_at=None,
) -> None:
    client.table("regular_price_imports").upsert(
        chain_import_payload(
            chain,
            imported_at,
            row_count,
            touch=touch,
            previous_touched_at=previous_touched_at,
        ),
        on_conflict="chain",
    ).execute()


def _rpc_written(data) -> int:
    if data is None:
        return 0
    if isinstance(data, list):
        if not data:
            return 0
        data = data[0]
    try:
        return int(data)
    except (TypeError, ValueError):
        return 0


def upsert_batches(
    client, rows: list[dict], *, imported_at: str, touch: bool
) -> tuple[int, int]:
    """Pošalji retke RPC-u. Vrati (poslano, stvarno upisano)."""
    sent = 0
    written = 0
    for i in range(0, len(rows), BATCH_SIZE):
        batch = [{**row, "updated_at": imported_at} for row in rows[i : i + BATCH_SIZE]]
        res = client.rpc(
            "upsert_regular_prices",
            {"rows": batch, "p_touch": bool(touch)},
        ).execute()
        sent += len(batch)
        written += _rpc_written(res.data)
        print(f"  sent {sent}/{len(rows)} written {written}")
    return sent, written


def main() -> int:
    parser = argparse.ArgumentParser(description="Import regular prices CSV → Supabase")
    parser.add_argument(
        "--input",
        required=True,
        type=Path,
        help="Folder YYYY-MM-DD with per-chain subdirs (products.csv, prices.csv)",
    )
    parser.add_argument(
        "--chains",
        default="lidl,konzum",
        help="Comma-separated crawler chain slugs (default: lidl,konzum)",
    )
    args = parser.parse_args()

    url = os.getenv("SUPABASE_URL") or os.getenv("VITE_SUPABASE_URL")
    key = (
        os.getenv("SUPABASE_SERVICE_ROLE_KEY")
        or os.getenv("SUPABASE_KEY")
        or os.getenv("VITE_SUPABASE_ANON_KEY")
    )
    if not url or not key:
        print("Missing SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY", file=sys.stderr)
        return 1

    if not args.input.is_dir():
        print(f"Input folder not found: {args.input}", file=sys.stderr)
        return 1

    chains = [c.strip().lower() for c in args.chains.split(",") if c.strip()]
    client = create_client(url.strip().strip('"'), key.strip().strip('"'))
    imported_at = datetime.now(timezone.utc).isoformat()
    now = datetime.now(timezone.utc)
    chain_imports = fetch_chain_imports(client)

    all_rows: list[dict] = []
    imported_chains: list[tuple[str, int, bool]] = []
    shrink_warnings: list[str] = []
    for slug in chains:
        chain_dir = args.input / slug
        print(f"Processing {slug} from {chain_dir} ...")
        rows = aggregate_chain(slug, chain_dir)
        print(f"  → {len(rows)} unique barcodes (min price)")
        label = CHAIN_LABEL.get(slug)
        prev = chain_imports.get(label) if label else None
        prev_count = prev.get("row_count") if prev else None
        if chain_shrunk(len(rows), prev_count):
            print(
                f"  ! skip {slug}: chain_shrunk "
                f"new={len(rows)} prev={prev_count}"
            )
            shrink_warnings.append("chain_shrunk")
            continue
        if not rows:
            continue
        all_rows.extend(rows)
        if label:
            touch = should_touch_chain(prev.get("touched_at") if prev else None, now)
            print(f"  touch={touch}")
            imported_chains.append((label, len(rows), touch))

    if not all_rows:
        print("No rows to import.")
        emit_import_stats(
            ok=False,
            chains=chains,
            upserted=0,
            written=0,
            touched_chains=[],
            price_changes=0,
            size_changes=0,
            extra_warnings=["no_rows", *shrink_warnings],
        )
        return 1

    # Deduplicate across accidental overlaps (same chain+barcode)
    by_key: dict[tuple[str, str], dict] = {}
    for row in all_rows:
        key = (row["chain"], row["barcode"])
        prev = by_key.get(key)
        if prev is None or row["price"] < prev["price"]:
            by_key[key] = row
    deduped = list(by_key.values())

    print(f"Comparing existing rows for size/price change detection ({len(deduped)} rows) ...")
    existing = fetch_existing_qty(client, deduped)

    size_changes = detect_size_changes(deduped, existing)
    size_by_chain: dict[str, int] = defaultdict(int)
    for c in size_changes:
        size_by_chain[c["chain"]] += 1

    size_history_warn: list[str] = []
    if size_changes:
        try:
            n = insert_size_history(client, size_changes)
            print(f"product_size_history: inserted {n} size change(s)")
        except Exception as e:
            print(
                f"WARN: product_size_history insert failed ({e}). "
                "Primijeni migraciju 013 u Supabase SQL Editoru.",
                file=sys.stderr,
            )
            size_history_warn.append("size_history_insert_failed")
    else:
        print("product_size_history: 0 size changes (očekivano na prvom prolazu / isti snapshot)")

    print("Size changes by chain:")
    if size_by_chain:
        for chain in sorted(size_by_chain.keys()):
            print(f"  {chain}: {size_by_chain[chain]}")
    else:
        print("  (none)")

    price_changes = detect_price_changes(deduped, existing)
    price_by_chain: dict[str, int] = defaultdict(int)
    for c in price_changes:
        price_by_chain[c["chain"]] += 1

    price_history_warn: list[str] = []
    if price_changes:
        try:
            n = insert_price_history(client, price_changes)
            print(f"price_history: inserted {n} price change(s)")
        except Exception as e:
            print(
                f"WARN: price_history insert failed ({e}). "
                "Primijeni migraciju 014 u Supabase SQL Editoru.",
                file=sys.stderr,
            )
            price_history_warn.append("price_history_insert_failed")
    else:
        print("price_history: 0 price changes (očekivano na prvom prolazu / isti snapshot)")

    print("Price changes by chain:")
    if price_by_chain:
        for chain in sorted(price_by_chain.keys()):
            print(f"  {chain}: {price_by_chain[chain]}")
    else:
        print("  (none)")

    print(f"Upserting {len(deduped)} rows into regular_prices ...")
    sent_total = 0
    written_total = 0
    touched_chains: list[str] = []
    for label, row_count, touch in imported_chains:
        chain_rows = [row for row in deduped if row.get("chain") == label]
        print(f"  {label}: {len(chain_rows)} rows touch={touch}")
        sent, written = upsert_batches(
            client, chain_rows, imported_at=imported_at, touch=touch
        )
        sent_total += sent
        written_total += written
        prev_import = chain_imports.get(label) or {}
        record_chain_import(
            client,
            label,
            imported_at,
            row_count,
            touch=touch,
            previous_touched_at=prev_import.get("touched_at"),
        )
        if touch:
            touched_chains.append(label)
    print("Done.")
    emit_import_stats(
        ok=True,
        chains=chains,
        upserted=sent_total,
        written=written_total,
        touched_chains=touched_chains,
        price_changes=len(price_changes),
        size_changes=len(size_changes),
        price_changes_by_chain=dict(price_by_chain),
        size_changes_by_chain=dict(size_by_chain),
        extra_warnings=size_history_warn + price_history_warn + shrink_warnings,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
