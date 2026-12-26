#!/usr/bin/env python3
"""
Pošalji Web Push za „Izašao je novi letak” (Eurospin, Kaufland, Plodine, Lidl, Spar, Studenac, Konzum).

Detekcija: flyer_detect_lib.should_fire (isti prag kao Faza 0 / detect_new_flyers).
Pretplate: push_subscriptions.followed_chains @> [lanac].
Dedup: push_flyer_notifications UNIQUE(subscription_id, chain, flyer_week).

DEFAULT = dry-run (ništa se ne šalje ni ne upisuje). Stvarno slanje samo uz --send.
Obavezan --limit. Ne logira endpoint / p256dh / auth (samo sha256 prefiks).

Slanje: rezervacija reda PRIJE webpush; 404/410 → delete_subscription (CASCADE);
privremena greška → obriši rezervaciju (retry).
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Callable
from urllib.parse import quote

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))

from dotenv import load_dotenv

load_dotenv(ROOT.parent / ".env")
load_dotenv(ROOT / ".env")

from detect_new_flyers import (  # noqa: E402
    evaluate_day,
    fetch_scrape_sets,
    fetch_stores,
)
from flyer_detect_lib import iso_week_key  # noqa: E402
from send_price_drop_pushes import (  # noqa: E402
    configure_stdio,
    delete_subscription,
    is_gone_subscription,
    resolve_supabase_key,
    send_one,
    supabase_client,
    supabase_key_role,
    vapid_config,
)

ALLOWED_CHAINS = ("Eurospin", "Kaufland", "Plodine", "Lidl", "Spar", "Studenac", "Konzum")
ALLOWED_CHAINS_SET = frozenset(ALLOWED_CHAINS)
FETCH_BATCH = 500


def endpoint_hash_prefix(endpoint: str, n: int = 12) -> str:
    return hashlib.sha256((endpoint or "").encode("utf-8")).hexdigest()[:n]


def build_flyer_payload(chain: str, flyer_week: str) -> dict:
    c = str(chain or "").strip()
    week = str(flyer_week or "").strip()
    return {
        "title": f"Nove akcije: {c}",
        "body": f"Pogledaj što je novo u trgovini {c}",
        "url": f"/?trgovina={quote(c, safe='')}",
        "tag": f"flyer-{c.lower()}-{week}",
    }


def flyer_job_key(subscription_id: str, chain: str, flyer_week: str) -> tuple[str, str, str]:
    return (str(subscription_id), str(chain), str(flyer_week))


def try_reserve_flyer(
    client, subscription_id: str, chain: str, flyer_week: str
) -> bool:
    """
    Atomski INSERT (ignore duplicates). True ako je red STVARNO novoupisan.
    """
    resp = (
        client.table("push_flyer_notifications")
        .upsert(
            {
                "subscription_id": subscription_id,
                "chain": chain,
                "flyer_week": flyer_week,
            },
            on_conflict="subscription_id,chain,flyer_week",
            ignore_duplicates=True,
        )
        .execute()
    )
    return bool(resp.data)


def release_flyer_reservation(
    client, subscription_id: str, chain: str, flyer_week: str
) -> None:
    (
        client.table("push_flyer_notifications")
        .delete()
        .eq("subscription_id", subscription_id)
        .eq("chain", chain)
        .eq("flyer_week", flyer_week)
        .execute()
    )


def fetch_sent_keys_for_chain_weeks(
    client,
    chain_weeks: list[tuple[str, str]],
    batch_size: int = FETCH_BATCH,
) -> set[tuple[str, str, str]]:
    """Svi (subscription_id, chain, flyer_week) već u logu za dane parove."""
    out: set[tuple[str, str, str]] = set()
    pairs = sorted({(str(c), str(w)) for c, w in chain_weeks if c and w})
    for chain, week in pairs:
        offset = 0
        while True:
            resp = (
                client.table("push_flyer_notifications")
                .select("subscription_id,chain,flyer_week")
                .eq("chain", chain)
                .eq("flyer_week", week)
                .order("subscription_id")
                .range(offset, offset + batch_size - 1)
                .execute()
            )
            rows = resp.data or []
            if not rows:
                break
            for row in rows:
                sid = str(row.get("subscription_id") or "")
                ch = str(row.get("chain") or "")
                wk = str(row.get("flyer_week") or "")
                if sid and ch and wk:
                    out.add(flyer_job_key(sid, ch, wk))
            if len(rows) < batch_size:
                break
            offset += batch_size
    return out


def filter_unsent_jobs(
    jobs: list[dict], sent_keys: set[tuple[str, str, str]]
) -> tuple[list[dict], int]:
    """Izbaci jobove koji već imaju log red (prije --limit)."""
    kept: list[dict] = []
    skipped = 0
    for job in jobs:
        sid = str(job["subscription"].get("id") or "")
        key = flyer_job_key(sid, job["chain"], job["flyer_week"])
        if key in sent_keys:
            skipped += 1
            continue
        kept.append(job)
    return kept, skipped


def fetch_subscriptions_for_chain(
    client, chain: str, batch_size: int = FETCH_BATCH
) -> list[dict]:
    """Pretplate čiji followed_chains sadrži lanac (contains / @>)."""
    by_id: dict[str, dict] = {}
    offset = 0
    while True:
        resp = (
            client.table("push_subscriptions")
            .select("id,endpoint,p256dh,auth,followed_chains")
            .contains("followed_chains", [chain])
            .order("id")
            .range(offset, offset + batch_size - 1)
            .execute()
        )
        rows = resp.data or []
        if not rows:
            break
        for row in rows:
            rid = str(row.get("id") or "")
            if rid:
                by_id[rid] = row
        if len(rows) < batch_size:
            break
        offset += batch_size
    return list(by_id.values())


def firing_chains(
    detection_rows: list[dict],
) -> list[dict]:
    """Samo ALLOWED_CHAINS s would_fire=True."""
    out: list[dict] = []
    for row in detection_rows:
        chain = str(row.get("chain") or "").strip()
        if chain not in ALLOWED_CHAINS_SET:
            continue
        if not row.get("would_fire"):
            continue
        out.append(row)
    return out


def build_jobs(
    fire_rows: list[dict],
    subscriptions_by_chain: dict[str, list[dict]],
) -> list[dict]:
    """Jedan job = jedna notifikacija (pretplata × lanac × tjedan)."""
    jobs: list[dict] = []
    for row in fire_rows:
        chain = str(row.get("chain") or "").strip()
        week = str(row.get("week") or "").strip()
        if not chain or not week:
            continue
        for sub in subscriptions_by_chain.get(chain) or []:
            followed = {
                str(c).strip()
                for c in (sub.get("followed_chains") or [])
                if str(c).strip()
            }
            if chain not in followed:
                continue
            sid = str(sub.get("id") or "")
            jobs.append(
                {
                    "key": f"{sid}:{chain}:{week}",
                    "subscription": sub,
                    "chain": chain,
                    "flyer_week": week,
                    "payload": build_flyer_payload(chain, week),
                }
            )
    jobs.sort(key=lambda j: (j["chain"], j["flyer_week"], j["key"]))
    return jobs


def filter_jobs_by_endpoint_hash(
    jobs: list[dict], only_hash: str | None
) -> list[dict]:
    if not only_hash:
        return jobs
    want = only_hash.strip().lower()
    if not want:
        return jobs
    return [
        j
        for j in jobs
        if endpoint_hash_prefix(str(j["subscription"].get("endpoint") or ""))
        == want
    ]


def process_jobs(
    jobs: list[dict],
    *,
    dry_run: bool,
    try_reserve: Callable[[str, str, str], bool],
    release_reserve: Callable[[str, str, str], None],
    send_fn: Callable[[dict, dict], None],
    delete_sub: Callable[[str], None],
    log: Callable[..., None] = print,
    progress: dict | None = None,
) -> dict:
    """
    dry-run: samo log (bez rezervacije / slanja).
    send: rezerviraj → pošalji; 404/410 briše pretplatu; inače pusti rezervaciju.
    """
    sent = 0
    failed = 0
    gone = 0
    skipped_dedup = 0
    base_skipped = int((progress or {}).get("skipped_dedup") or 0)

    def _sync_progress() -> None:
        if progress is None:
            return
        progress["sent"] = sent
        progress["failed"] = failed
        progress["gone"] = gone
        progress["skipped_dedup"] = base_skipped + skipped_dedup
        progress["candidates"] = len(jobs)

    for job in jobs:
        sub = job["subscription"]
        payload = job["payload"]
        chain = job["chain"]
        week = job["flyer_week"]
        sid = str(sub.get("id") or "")
        endpoint = str(sub.get("endpoint") or "")
        ehash = endpoint_hash_prefix(endpoint)
        line = (
            f"chain={chain} week={week} endpoint_hash={ehash} "
            f"title={payload['title']!r} body={payload['body']!r} "
            f"url={payload['url']!r} tag={payload['tag']!r}"
        )

        if dry_run:
            log(f"[dry-run] would send: {line}")
            sent += 1
            _sync_progress()
            continue

        try:
            reserved = try_reserve(sid, chain, week)
        except Exception as e:
            failed += 1
            log(
                f"[fail-reserve] endpoint_hash={ehash} err={type(e).__name__}",
                file=sys.stderr,
            )
            _sync_progress()
            continue

        if not reserved:
            skipped_dedup += 1
            log(f"[skip] (dedup/reserve): {line}")
            _sync_progress()
            continue

        try:
            send_fn(sub, payload)
            log(f"[sent] {line}")
            sent += 1
        except Exception as e:
            if is_gone_subscription(e):
                gone += 1
                log(
                    f"[gone] status gone/expired — deleting subscription; "
                    f"{line} err={type(e).__name__}",
                    file=sys.stderr,
                )
                try:
                    delete_sub(endpoint)
                except Exception as del_e:
                    log(f"WARN: delete failed: {type(del_e).__name__}", file=sys.stderr)
            else:
                failed += 1
                log(f"[fail] {line} err={type(e).__name__}", file=sys.stderr)
                try:
                    release_reserve(sid, chain, week)
                except Exception as rel_e:
                    log(
                        f"WARN: release reservation failed "
                        f"endpoint_hash={ehash} err={type(rel_e).__name__}",
                        file=sys.stderr,
                    )
        _sync_progress()

    return {
        "sent": sent,
        "failed": failed,
        "gone": gone,
        "skipped_dedup": skipped_dedup,
        "candidates": len(jobs),
        "dry_run": dry_run,
    }


def emit_flyer_push_stats(payload: dict) -> None:
    print(
        f"FLYER_PUSH_STATS={json.dumps(payload, ensure_ascii=False, separators=(',', ':'))}"
    )
    sys.stdout.flush()


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    p = argparse.ArgumentParser(
        description="Send Web Push for new flyer (Eurospin/Kaufland/Plodine/Lidl/Spar/Studenac/Konzum)."
    )
    p.add_argument(
        "--limit",
        type=int,
        required=True,
        help="Obavezno: max broj notifikacija u ovom runu.",
    )
    p.add_argument(
        "--send",
        action="store_true",
        help="Stvarno pošalji push i upiši log. Bez ovoga: dry-run.",
    )
    p.add_argument(
        "--dry-run",
        action="store_true",
        help="Eksplicitni dry-run (default ako nema --send).",
    )
    p.add_argument(
        "--only-endpoint-hash",
        help="Samo pretplata čiji sha256(endpoint)[:12] odgovara (hex).",
    )
    p.add_argument(
        "--as-of",
        help="UTC datum YYYY-MM-DD za detekciju (default: danas UTC).",
    )
    p.add_argument(
        "--batch-size",
        type=int,
        default=FETCH_BATCH,
        help=f"Stranica fetcha (default {FETCH_BATCH}).",
    )
    p.add_argument(
        "--test-fire",
        metavar="CHAIN",
        help=(
            "Pošalji JEDAN test push (preskače detekciju; flyer_week=TEST-…). "
            "Samo Eurospin/Kaufland/Plodine/Lidl/Spar/Studenac/Konzum. Obavezno uz --send i --only-endpoint-hash."
        ),
    )
    return p.parse_args(argv)


def resolve_dry_run(args: argparse.Namespace) -> bool:
    if args.send and args.dry_run:
        raise SystemExit("Koristi samo jedno: --send ILI --dry-run (default dry-run).")
    if args.send:
        return False
    return True


def test_flyer_week(now: datetime | None = None) -> str:
    """
    Umjetni flyer_week za --test-fire.
    Ne poklapa se s pravim ISO tjednom (npr. 2026-W44) → ne troši dedup tjedna.
    """
    dt = now if now is not None else datetime.now(timezone.utc)
    return f"TEST-{dt.strftime('%Y%m%d%H%M')}"


def validate_test_fire_args(args: argparse.Namespace) -> str | None:
    """
    Ako --test-fire nije zadan → None.
    Inače validira lanac + obavezne zastavice; vraća normalizirani lanac
    ili diže SystemExit.
    """
    raw = getattr(args, "test_fire", None)
    if raw is None or str(raw).strip() == "":
        return None
    chain = str(raw).strip()
    if chain not in ALLOWED_CHAINS_SET:
        raise SystemExit(
            f"--test-fire: nedopušten lanac {chain!r}; "
            f"dopušteni: {', '.join(ALLOWED_CHAINS)}"
        )
    if not args.send:
        raise SystemExit("--test-fire radi ISKLJUČIVO uz --send")
    if not str(getattr(args, "only_endpoint_hash", None) or "").strip():
        raise SystemExit("--test-fire radi ISKLJUČIVO uz --only-endpoint-hash")
    return chain


def build_test_fire_jobs(
    chain: str,
    flyer_week: str,
    subscriptions: list[dict],
    only_endpoint_hash: str,
) -> list[dict]:
    """Jedan job za jedan uređaj (hash) s TEST- tjednom — bez detekcije."""
    fire_rows = [{"chain": chain, "week": flyer_week, "would_fire": True}]
    jobs = build_jobs(fire_rows, {chain: subscriptions})
    jobs = filter_jobs_by_endpoint_hash(jobs, only_endpoint_hash)
    return jobs[:1]


def apply_limit_after_dedup(
    jobs: list[dict],
    sent_keys: set[tuple[str, str, str]],
    limit: int,
) -> tuple[list[dict], int, int]:
    """
    Vrati (limited_jobs, skipped_already, total_unsent).
    Dedup prije limita.
    """
    unsent, skipped = filter_unsent_jobs(jobs, sent_keys)
    return unsent[:limit], skipped, len(unsent)


def _run_send_pipeline(
    *,
    client,
    jobs: list[dict],
    dry_run: bool,
    skipped_pre: int,
    fire_names: list[str],
    limit: int,
    key_role: str,
    progress: dict,
) -> int:
    if not jobs:
        print("Nothing to send after filters.")
        emit_flyer_push_stats(
            {
                "ok": True,
                "dry_run": dry_run,
                "limit": limit,
                "sent": 0,
                "gone": 0,
                "failed": 0,
                "skipped_dedup": skipped_pre,
                "candidates": 0,
                "fire_chains": fire_names,
                "supabase_key_role": key_role,
            }
        )
        return 0

    vapid_private = ""
    claims: dict = {}
    if not dry_run:
        vapid_private, claims = vapid_config()

    def try_reserve(sid: str, chain: str, flyer_week: str) -> bool:
        return try_reserve_flyer(client, sid, chain, flyer_week)

    def release_reserve(sid: str, chain: str, flyer_week: str) -> None:
        release_flyer_reservation(client, sid, chain, flyer_week)

    def send_fn(sub: dict, payload: dict) -> None:
        send_one(sub, payload, vapid_private, claims)

    def delete_sub(endpoint: str) -> None:
        delete_subscription(client, endpoint)

    progress["skipped_dedup"] = skipped_pre
    stats = process_jobs(
        jobs,
        dry_run=dry_run,
        try_reserve=try_reserve,
        release_reserve=release_reserve,
        send_fn=send_fn,
        delete_sub=delete_sub,
        progress=progress,
    )
    progress["skipped_dedup"] = skipped_pre + stats["skipped_dedup"]
    progress["sent"] = stats["sent"]
    progress["gone"] = stats["gone"]
    progress["failed"] = stats["failed"]
    progress["candidates"] = stats["candidates"]
    print(
        f"Done. sent_or_dry={stats['sent']} skipped_dedup={stats['skipped_dedup']} "
        f"failed={stats['failed']} gone_deleted={stats['gone']} "
        f"(candidates_this_run={stats['candidates']}, pre_limit_skipped={skipped_pre})"
    )
    emit_flyer_push_stats(
        {
            "ok": True,
            "dry_run": dry_run,
            "limit": limit,
            "sent": stats["sent"],
            "gone": stats["gone"],
            "failed": stats["failed"],
            "skipped_dedup": skipped_pre + stats["skipped_dedup"],
            "candidates": stats["candidates"],
            "fire_chains": fire_names,
            "supabase_key_role": key_role,
        }
    )
    return 0


def _main_impl(
    args: argparse.Namespace,
    *,
    progress: dict | None = None,
) -> int:
    if args.limit < 0:
        raise SystemExit("--limit mora biti >= 0")
    test_chain = validate_test_fire_args(args)
    dry_run = resolve_dry_run(args)
    batch_size = max(1, args.batch_size)
    progress = progress if progress is not None else {}
    progress.setdefault("sent", 0)
    progress.setdefault("gone", 0)
    progress.setdefault("failed", 0)
    progress.setdefault("skipped_dedup", 0)
    progress.setdefault("candidates", 0)

    if args.as_of:
        try:
            as_of = date.fromisoformat(args.as_of.strip())
        except ValueError as e:
            raise SystemExit(f"Neispravan --as-of: {args.as_of!r} ({e})") from e
    else:
        as_of = datetime.now(timezone.utc).date()

    week = iso_week_key(as_of)
    _url, key = resolve_supabase_key(require_service_role=True)
    key_role = supabase_key_role(key)
    progress["supabase_key_role"] = key_role
    print(
        f"send_flyer_pushes dry_run={dry_run} limit={args.limit} "
        f"as_of={as_of.isoformat()} week={week} "
        f"chains={','.join(ALLOWED_CHAINS)} "
        f"only_hash={args.only_endpoint_hash or '-'} "
        f"test_fire={test_chain or '-'} "
        f"supabase_key_role={key_role}"
    )

    if key_role != "service_role":
        if not dry_run:
            emit_flyer_push_stats(
                {
                    "ok": False,
                    "error": "key_not_service_role",
                    "supabase_key_role": key_role,
                    "dry_run": dry_run,
                    "limit": args.limit,
                    "sent": 0,
                    "gone": 0,
                    "failed": 0,
                    "skipped_dedup": 0,
                    "candidates": 0,
                    "fire_chains": [],
                }
            )
            return 1
        print(
            f"WARN: supabase_key_role={key_role} (expected service_role); "
            "dry-run nastavlja",
            file=sys.stderr,
        )

    client = supabase_client(require_service_role=True)

    # --test-fire: bez detekcije; flyer_week=TEST-… (pravi tjedan netaknut)
    if test_chain:
        test_week = test_flyer_week()
        assert test_week.startswith("TEST-"), test_week
        assert test_week != week, (test_week, week)
        print(
            f"TEST-FIRE chain={test_chain} flyer_week={test_week} "
            f"(real_week={week} unused)"
        )
        subs = fetch_subscriptions_for_chain(client, test_chain, batch_size)
        print(f"  followers {test_chain}: {len(subs)}")
        jobs = build_test_fire_jobs(
            test_chain, test_week, subs, str(args.only_endpoint_hash)
        )
        print(f"test-fire jobs after hash filter: {len(jobs)}")
        if not jobs:
            print("TEST-FIRE: nema pretplate za taj endpoint hash + lanac.")
            emit_flyer_push_stats(
                {
                    "ok": True,
                    "dry_run": dry_run,
                    "limit": args.limit,
                    "sent": 0,
                    "gone": 0,
                    "failed": 0,
                    "skipped_dedup": 0,
                    "candidates": 0,
                    "fire_chains": [test_chain],
                    "test_fire": True,
                    "flyer_week": test_week,
                    "supabase_key_role": key_role,
                }
            )
            return 0
        # Dedup samo za TEST- tjedan (ne dira pravi ISO tjedan)
        sent_keys = fetch_sent_keys_for_chain_weeks(
            client, [(test_chain, test_week)], batch_size
        )
        jobs, skipped_pre, unsent_n = apply_limit_after_dedup(
            jobs, sent_keys, min(args.limit, 1)
        )
        print(
            f"after dedup-before-limit (test): skipped_already={skipped_pre} "
            f"unsent={unsent_n} after_limit={len(jobs)}"
        )
        return _run_send_pipeline(
            client=client,
            jobs=jobs,
            dry_run=dry_run,
            skipped_pre=skipped_pre,
            fire_names=[test_chain],
            limit=args.limit,
            key_role=key_role,
            progress=progress,
        )

    store_by_id = fetch_stores(client)
    by_chain = fetch_scrape_sets(client, store_by_id, batch_size)
    detection_rows = evaluate_day(by_chain, as_of)
    fires = firing_chains(detection_rows)

    for r in detection_rows:
        chain = r["chain"]
        if chain not in ALLOWED_CHAINS_SET:
            continue
        print(
            f"  detect {chain}: would_fire={r['would_fire']} "
            f"new={r['new_n']} today={r['today_n']} ({r['reason']})"
        )

    if not fires:
        print("Nema čistih lanaca s should_fire=true — ništa za slanje.")
        emit_flyer_push_stats(
            {
                "ok": True,
                "dry_run": dry_run,
                "limit": args.limit,
                "sent": 0,
                "gone": 0,
                "failed": 0,
                "skipped_dedup": 0,
                "candidates": 0,
                "fire_chains": [],
                "supabase_key_role": key_role,
            }
        )
        return 0

    fire_names = [str(r["chain"]) for r in fires]
    print(f"fire_chains: {fire_names}")

    subscriptions_by_chain: dict[str, list[dict]] = {}
    for r in fires:
        chain = str(r["chain"])
        subs = fetch_subscriptions_for_chain(client, chain, batch_size)
        subscriptions_by_chain[chain] = subs
        print(f"  followers {chain}: {len(subs)}")

    jobs = build_jobs(fires, subscriptions_by_chain)
    print(f"candidate notifications: {len(jobs)}")

    jobs = filter_jobs_by_endpoint_hash(jobs, args.only_endpoint_hash)
    if args.only_endpoint_hash:
        print(f"after --only-endpoint-hash: {len(jobs)}")

    chain_weeks = [
        (str(r.get("chain") or ""), str(r.get("week") or "")) for r in fires
    ]
    sent_keys = fetch_sent_keys_for_chain_weeks(client, chain_weeks, batch_size)
    jobs, skipped_pre, unsent_n = apply_limit_after_dedup(
        jobs, sent_keys, args.limit
    )
    print(
        f"after dedup-before-limit: skipped_already={skipped_pre} "
        f"unsent={unsent_n} after_limit={len(jobs)}"
    )

    return _run_send_pipeline(
        client=client,
        jobs=jobs,
        dry_run=dry_run,
        skipped_pre=skipped_pre,
        fire_names=fire_names,
        limit=args.limit,
        key_role=key_role,
        progress=progress,
    )


def main(argv: list[str] | None = None) -> int:
    configure_stdio()
    dry_run = True
    progress: dict = {
        "sent": 0,
        "gone": 0,
        "failed": 0,
        "skipped_dedup": 0,
        "candidates": 0,
        "supabase_key_role": "unknown",
    }
    try:
        args = parse_args(argv)
        dry_run = resolve_dry_run(args)
        return _main_impl(args, progress=progress)
    except Exception as e:
        emit_flyer_push_stats(
            {
                "ok": False,
                "error": type(e).__name__,
                "dry_run": dry_run,
                "sent": int(progress.get("sent") or 0),
                "gone": int(progress.get("gone") or 0),
                "failed": int(progress.get("failed") or 0),
                "skipped_dedup": int(progress.get("skipped_dedup") or 0),
                "candidates": int(progress.get("candidates") or 0),
                "supabase_key_role": str(
                    progress.get("supabase_key_role") or "unknown"
                ),
            }
        )
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
