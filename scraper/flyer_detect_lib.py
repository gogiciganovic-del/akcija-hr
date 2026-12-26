"""
Čista logika detekcije „novi letak” (bez I/O).
Prag: novih >= max(MIN_NEW, ceil(PCT * today_n))
  I  new/today > MIN_RATIO (50%);
prev prozor WINDOW_DAYS; prev prazan → ne pali; week dedup.
Konzum: CHAIN_OVERRIDES (min_new=200, bez PCT i bez MIN_RATIO).
Filtriranje lanaca za push je u calleru, ne ovdje.
"""

from __future__ import annotations

import math
from datetime import date, datetime, timedelta, timezone

# Tvrde konstante — test mutira očekivanje ako se promijene.
MIN_NEW = 15
PCT = 0.30
MIN_RATIO = 0.50  # new/today mora biti strogo > 50%
WINDOW_DAYS = 8

# Per-chain override. Ostali lanci: default MIN_NEW / PCT / MIN_RATIO.
CHAIN_OVERRIDES = {"Konzum": {"min_new": 200, "ignore_ratio": True}}


def _chain_override(chain: str | None) -> dict | None:
    key = str(chain or "").strip()
    if not key:
        return None
    ov = CHAIN_OVERRIDES.get(key)
    return ov if isinstance(ov, dict) else None


def threshold_for_today(today_n: int, chain: str | None = None) -> int:
    if today_n < 0:
        raise ValueError("today_n must be >= 0")
    ov = _chain_override(chain)
    if ov is not None and "min_new" in ov:
        return int(ov["min_new"])
    return max(MIN_NEW, math.ceil(PCT * today_n))


def count_new(today_ids: set[str], prev_ids: set[str]) -> int:
    return sum(1 for pid in today_ids if pid not in prev_ids)


def ratio_new(today_n: int, new_n: int) -> float:
    if today_n <= 0:
        return 0.0
    return new_n / today_n


def should_fire(
    *,
    today_n: int,
    prev_n: int,
    new_n: int,
    week_already_fired: bool = False,
    chain: str | None = None,
) -> tuple[bool, str]:
    """
    Vrati (fire, reason).
    prev_n == 0 → skip (prazan prozor / gap u scrapeu).
    chain s CHAIN_OVERRIDES: min_new umjesto PCT praga; ignore_ratio preskače MIN_RATIO.
    """
    if prev_n <= 0:
        return False, "skip: prev_empty"
    ov = _chain_override(chain)
    tag = f" override={str(chain).strip()}" if ov is not None else ""
    thr = threshold_for_today(today_n, chain)
    if new_n < thr:
        return False, f"skip: below_threshold new={new_n} thr={thr}{tag}"
    ratio = ratio_new(today_n, new_n)
    ignore_ratio = bool(ov and ov.get("ignore_ratio"))
    if not ignore_ratio and ratio <= MIN_RATIO:
        return False, (
            f"skip: below_ratio new={new_n} today={today_n} "
            f"ratio={ratio:.3f} min={MIN_RATIO}{tag}"
        )
    if week_already_fired:
        return False, f"skip: week_dedup{tag}"
    extra = " ignore_ratio=1" if ignore_ratio else ""
    return True, (
        f"ok: new={new_n} thr={thr} today={today_n} prev={prev_n} "
        f"ratio={ratio:.3f}{tag}{extra}"
    )


def utc_day(dt: datetime | date | str) -> date:
    if isinstance(dt, date) and not isinstance(dt, datetime):
        return dt
    if isinstance(dt, str):
        raw = dt.strip().replace("Z", "+00:00")
        dt = datetime.fromisoformat(raw)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc).date()


def iso_week_key(d: date) -> str:
    iso = d.isocalendar()
    return f"{iso.year}-W{iso.week:02d}"


def prev_window_days(day: date, window_days: int = WINDOW_DAYS) -> list[date]:
    return [day - timedelta(days=i) for i in range(1, window_days + 1)]
