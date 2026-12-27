#!/usr/bin/env python3
"""
dm scraper: nema ?vendor= fallbacka; prazna /trgovina/ → 0 akcija;
filtar tuđih akcija po nazivu.
Pokreni: py -3 scripts/test-dm-scraper.py
"""
from __future__ import annotations

import inspect
import io
import sys
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scraper"))

from scraper import (  # noqa: E402
    _listing_url,
    deal_name_matches_chain,
    fetch_store,
)
import scraper as scraper_mod  # noqa: E402


def assert_true(cond: bool, msg: str) -> None:
    if not cond:
        raise AssertionError(msg)


class FakeResp:
    def __init__(self, text: str, status_code: int = 200):
        self.text = text
        self.status_code = status_code

    def raise_for_status(self) -> None:
        if self.status_code >= 400:
            raise RuntimeError(f"HTTP {self.status_code}")


class ScriptedClient:
    def __init__(
        self,
        by_url_substr: dict[str, FakeResp] | None = None,
        by_page: dict[int, FakeResp] | None = None,
    ):
        self.by_url_substr = by_url_substr or {}
        self.by_page = by_page
        self.urls: list[str] = []

    def get(self, url: str, **_kwargs):
        self.urls.append(url)
        if self.by_page is not None:
            page = 1
            if "page=" in url:
                try:
                    page = int(url.split("page=")[1].split("&")[0])
                except ValueError:
                    page = 1
            return self.by_page.get(page, FakeResp("<html><body></body></html>", 200))
        for needle, resp in self.by_url_substr.items():
            if needle in url:
                return resp
        return FakeResp("<html><body></body></html>", 200)


def test_no_vendor_fallback_in_source() -> None:
    src = inspect.getsource(scraper_mod)
    assert_true("vendor=" not in src, "scraper.py still has vendor=")
    assert_true("use_vendor" not in src, "scraper.py still has use_vendor")
    url = _listing_url("dm", 1)
    assert_true("/trgovina/dm" in url, f"listing url={url}")
    assert_true("vendor=" not in url, f"listing url still vendor: {url}")
    print("no vendor fallback: OK")


def test_empty_page1_returns_zero() -> None:
    client = ScriptedClient()
    buf = io.StringIO()
    with patch("scraper.time.sleep", lambda _s: None):
        with patch("scraper.BASE_URL", "https://najcijena.hr"):
            with patch("scraper.MAX_RETRIES", 0):
                with redirect_stdout(buf):
                    result = fetch_store(client, "dm", max_pages=3)
    out = buf.getvalue()
    assert_true(result.deals == [], f"expected 0 deals, got {len(result.deals)}")
    assert_true(result.fetch_ok is True, "empty listing → fetch_ok=True")
    assert_true(
        all("vendor=" not in u for u in client.urls),
        f"must not request vendor URL: {client.urls}",
    )
    assert_true(
        all("/trgovina/dm" in u for u in client.urls),
        f"expected /trgovina/dm, got {client.urls}",
    )
    assert_true(len(client.urls) == 1, f"empty page1 should stop, urls={client.urls}")
    assert_true("nema akcija na NajCijeni" in out, f"missing empty log: {out}")
    print("empty page1 → 0 deals: OK")


def _card_html(ext_id: str, name: str) -> str:
    slug = name.lower().replace(" ", "-")
    return (
        f'<a class="product-card" href="/akcija/{slug}-{ext_id}">'
        f'<div class="product-card__thumb"><img alt="{name} - Akcija" '
        f'src="https://x/{ext_id}.jpg"></div>'
        f'<span class="text-price">1,99</span>'
        f'<span class="regular-price">2,99</span>'
        f"</a>"
    )


def test_fetch_drops_foreign_names() -> None:
    html = (
        "<html><body>"
        + _card_html("11", "Okvir Akcija u trgovini Jysk")
        + _card_html("12", "Puding 5 x 38 g")
        + "</body></html>"
    )
    client = ScriptedClient(
        by_page={
            1: FakeResp(html, 200),
            2: FakeResp("<html><body></body></html>", 200),
        }
    )
    buf = io.StringIO()
    with patch("scraper.time.sleep", lambda _s: None):
        with patch("scraper.BASE_URL", "https://najcijena.hr"):
            with patch("scraper.MAX_RETRIES", 0):
                with redirect_stdout(buf):
                    result = fetch_store(client, "dm", max_pages=2)
    names = [d.name for d in result.deals]
    out = buf.getvalue()
    assert_true(names == ["Puding 5 x 38 g"], f"expected only own deal, got {names}")
    assert_true(result.fetch_ok is True, "foreign drop must keep fetch_ok")
    assert_true("foreign_dropped=1" in out, f"expected foreign_dropped=1, got: {out}")
    print("fetch drops Jysk on Dm: OK")


def test_name_filter() -> None:
    assert_true(
        deal_name_matches_chain("Okvir Akcija u trgovini Jysk", "Dm") is False,
        "Jysk on Dm → drop",
    )
    assert_true(
        deal_name_matches_chain("Kruh Akcija u trgovini Interspar", "Spar") is False,
        "Interspar on Spar → drop",
    )
    assert_true(
        deal_name_matches_chain("Puding Akcija u trgovini Lidl", "Lidl") is True,
        "Lidl on Lidl → keep",
    )
    assert_true(
        deal_name_matches_chain("Puding 5 x 38 g", "Lidl") is True,
        "name without phrase → keep",
    )
    assert_true(
        deal_name_matches_chain("Okvir akcija u trgovini jysk", "Dm") is False,
        "case-insensitive foreign → drop",
    )
    print("name filter: OK")


def main() -> int:
    test_no_vendor_fallback_in_source()
    test_empty_page1_returns_zero()
    test_fetch_drops_foreign_names()
    test_name_filter()
    print("OK test-dm-scraper")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
