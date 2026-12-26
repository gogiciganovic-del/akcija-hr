#!/usr/bin/env python3
"""
1 price-drop push po uređaju u 24 h, bez baze.
Pokreni: npm run test:price-drop-daily-cap
         ili: py -3 scripts/test-price-drop-daily-cap.py
"""

from __future__ import annotations

import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scraper"))

from send_price_drop_pushes import (  # noqa: E402
    blocked_by_device_daily_cap,
    evaluate_send_decision,
)


def assert_(cond: bool, msg: str) -> None:
    if not cond:
        raise AssertionError(msg)


NOW = datetime(2026, 12, 26, 12, 0, tzinfo=timezone.utc)

assert_(blocked_by_device_daily_cap(None, NOW) is False, "never sent → allow")
assert_(
    blocked_by_device_daily_cap(NOW - timedelta(hours=23), NOW) is True,
    "23h ago → block",
)
assert_(
    blocked_by_device_daily_cap(NOW - timedelta(hours=24), NOW) is False,
    "exactly 24h → allow",
)
assert_(
    blocked_by_device_daily_cap(NOW - timedelta(hours=25), NOW) is False,
    "25h ago → allow",
)


class FakeQuery:
    def __init__(self, rows_by_kind: dict):
        self.rows_by_kind = rows_by_kind
        self.kind = "hard"

    def select(self, cols: str):
        if "sent_at" in cols and "new_price" not in cols:
            self.kind = "device"
        elif "new_price" in cols:
            self.kind = "pair"
        else:
            self.kind = "hard"
        return self

    def eq(self, *_args, **_kwargs):
        return self

    def order(self, *_args, **_kwargs):
        return self

    def limit(self, *_args, **_kwargs):
        return self

    def execute(self):
        return type("Resp", (), {"data": self.rows_by_kind.get(self.kind, [])})()


class FakeClient:
    def __init__(self, *, hard=None, device=None, pair=None):
        self.rows_by_kind = {
            "hard": hard or [],
            "device": device or [],
            "pair": pair or [],
        }

    def table(self, _name: str):
        return FakeQuery(self.rows_by_kind)


DROP = {
    "id": "ph-1",
    "barcode": "3850000000001",
    "chain": "Lidl",
    "new_price": 1.49,
}

allow, reason = evaluate_send_decision(
    FakeClient(),
    "sub-1",
    DROP,
    cooldown_days=7,
    cooldown_eur_epsilon=0.01,
    now=NOW,
)
assert_(allow is True, f"no prior send should allow, got {reason}")

allow, reason = evaluate_send_decision(
    FakeClient(device=[{"sent_at": (NOW - timedelta(hours=3)).isoformat()}]),
    "sub-1",
    DROP,
    cooldown_days=7,
    cooldown_eur_epsilon=0.01,
    now=NOW,
)
assert_(allow is False, "device sent 3h ago must skip")
assert_("24h" in reason, f"reason should mention 24h, got {reason}")

allow, reason = evaluate_send_decision(
    FakeClient(
        device=[{"sent_at": (NOW - timedelta(hours=30)).isoformat()}],
        pair=[
            {
                "new_price": 1.49,
                "sent_at": (NOW - timedelta(days=2)).isoformat(),
            }
        ],
    ),
    "sub-1",
    DROP,
    cooldown_days=7,
    cooldown_eur_epsilon=0.01,
    now=NOW,
)
assert_(allow is False, "7-day barcode cooldown still applies after 24h window")
assert_("cooldown" in reason, f"expected cooldown skip, got {reason}")

allow, reason = evaluate_send_decision(
    FakeClient(hard=[{"id": "already"}]),
    "sub-1",
    DROP,
    cooldown_days=7,
    cooldown_eur_epsilon=0.01,
    now=NOW,
)
assert_(allow is False, "hard dedup still wins")
assert_("hard dedup" in reason, f"expected hard dedup, got {reason}")

print("OK price-drop daily cap")
