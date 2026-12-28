#!/usr/bin/env python3
"""
Tekst price-drop pusha: akcija vs redovna cijena, s imenom i bez.
Pokreni: py -3 scripts/test-price-drop-text.py
"""

from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scraper"))

from send_price_drop_pushes import build_payload, fmt_price  # noqa: E402


def assert_(cond: bool, msg: str) -> None:
    if not cond:
        raise AssertionError(msg)


assert_(fmt_price(1.89) == "1,89", f"fmt_price(1.89), got {fmt_price(1.89)!r}")
assert_(fmt_price(10) == "10,00", f"fmt_price(10), got {fmt_price(10)!r}")

DROP = {
    "barcode": "3850000000001",
    "chain": "Lidl",
    "old_price": 2.49,
    "new_price": 1.49,
}

promo_named = build_payload(DROP, "Mlijeko 1 l", True)
assert_(
    promo_named["body"] == "Na akciji: Mlijeko 1 l (Lidl) 2,49 → 1,49 €",
    f"on_promo + ime, got {promo_named['body']!r}",
)

regular_named = build_payload(DROP, "Mlijeko 1 l", False)
assert_(
    regular_named["body"] == "Cijena pala: Mlijeko 1 l (Lidl) 2,49 → 1,49 €",
    f"ne promo + ime, got {regular_named['body']!r}",
)

promo_anon = build_payload(DROP, None, True)
assert_(
    promo_anon["body"] == "Na akciji u trgovini Lidl: 2,49 → 1,49 €",
    f"on_promo bez imena, got {promo_anon['body']!r}",
)

regular_anon = build_payload(DROP, None, False)
assert_(
    regular_anon["body"] == "Cijena pala u trgovini Lidl: 2,49 → 1,49 €",
    f"ne promo bez imena, got {regular_anon['body']!r}",
)

for payload in (promo_named, regular_named, promo_anon, regular_anon):
    assert_(payload["title"] == "Cjenko", "title ostaje Cjenko")
    assert_(
        payload["url"] == "#fav?highlight=3850000000001",
        f"url ostaje isti, got {payload['url']!r}",
    )
    assert_(
        payload["tag"] == "price-drop-3850000000001-lidl",
        f"tag ostaje isti, got {payload['tag']!r}",
    )

print("OK price-drop text")
