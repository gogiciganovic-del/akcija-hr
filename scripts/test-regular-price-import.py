#!/usr/bin/env python3
"""
Zaštita skraćenog cjenika (chain_shrunk) i tjedni touch, bez baze.
Pokreni: npm run test:regular-price-import
         ili: py -3 scripts/test-regular-price-import.py
"""

from __future__ import annotations

import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scraper"))

from import_regular_prices import chain_shrunk, should_touch_chain  # noqa: E402


def assert_(cond: bool, msg: str) -> None:
    if not cond:
        raise AssertionError(msg)


assert_(chain_shrunk(100, None) is False, "first import has no previous count")
assert_(chain_shrunk(0, None) is False, "empty first import is not shrink")
assert_(chain_shrunk(50, 100) is False, "exactly 50% is not shrink")
assert_(chain_shrunk(51, 100) is False, "above 50% is not shrink")
assert_(chain_shrunk(49, 100) is True, "below 50% is shrink")
assert_(chain_shrunk(0, 100) is True, "empty catalog after previous import is shrink")
assert_(chain_shrunk(10, 0) is False, "previous 0 cannot shrink")
assert_(chain_shrunk(4, 10) is True, "4 < 5 is shrink")
assert_(chain_shrunk(5, 10) is False, "5 is not < 5")

NOW = datetime(2026, 12, 26, 12, 0, tzinfo=timezone.utc)
assert_(should_touch_chain(None, NOW) is True, "null touched_at → touch")
assert_(
    should_touch_chain(NOW - timedelta(days=3), NOW) is False,
    "touched 3 days ago → no touch",
)
assert_(
    should_touch_chain(NOW - timedelta(days=7), NOW) is True,
    "touched 7 days ago → touch",
)
assert_(
    should_touch_chain((NOW - timedelta(days=3)).isoformat(), NOW) is False,
    "ISO touched 3 days ago → no touch",
)

print("OK regular-price-import chain_shrunk + touch")
