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

from import_regular_prices import (  # noqa: E402
    chain_import_payload,
    chain_shrunk,
    should_touch_chain,
)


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

OLD_TOUCH = "2026-12-20T05:17:00+00:00"
NEW_IMPORT = "2026-12-26T05:17:00+00:00"
kept = chain_import_payload(
    "Lidl",
    NEW_IMPORT,
    1200,
    touch=False,
    previous_touched_at=OLD_TOUCH,
)
assert_(kept["touched_at"] == OLD_TOUCH, f"touch=False must keep old touched_at, got {kept}")
assert_(kept["imported_at"] == NEW_IMPORT, "imported_at still updates without touch")

missing = chain_import_payload(
    "Tommy",
    NEW_IMPORT,
    800,
    touch=False,
    previous_touched_at=None,
)
assert_(missing["touched_at"] is None, f"missing previous touched_at → None, got {missing}")

touched = chain_import_payload(
    "Konzum",
    NEW_IMPORT,
    900,
    touch=True,
    previous_touched_at=OLD_TOUCH,
)
assert_(touched["touched_at"] == NEW_IMPORT, f"touch=True writes imported_at, got {touched}")

print("OK regular-price-import chain_shrunk + touch")
