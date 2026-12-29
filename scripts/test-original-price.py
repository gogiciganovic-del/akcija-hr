"""Stara cijena se ne izmišlja. Pokreni: npm run test:original-price"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scraper"))

from parsers.najcijena import parse_listing_page, resolve_original_price  # noqa: E402

CASES = [
    # (naziv, nova, stara, očekivana stara, pouzdan)
    ("Čips 400 g", 5.99, None, 5.99, False),
    ("Čips 400 g", 5.99, 4.99, 5.99, False),
    ("Čips 400 g", 5.99, 5.99, 5.99, False),
    ("Barilla 1 kg", 1.52, 2.99, 2.99, True),
    ("Šunka u ovitku 100 g", 0.79, 12.69, 1.27, True),
    ("Manchego sir 100 g", 1.79, 17.90, 1.79, False),
    ("Livanjski sir 100 g", 1.69, 15.90, 1.69, False),
    ("Kobasice 80 g - 540 g", 2.59, 22.99, 2.59, False),
    ("Gillette odabrani proizvodi", 2.29, 48.99, 2.29, False),
    ("Kava 1100 g", 2.00, 20.00, 2.00, False),
    ("Mediteranski sir 100 g", 1.29, 2.39, 2.39, True),
]
for name, sale, orig, want, trusted in CASES:
    got = resolve_original_price(name, sale, orig)
    assert got == (want, trusted), (name, got)


def card(i, name, sale, old=None, badge=None):
    return (
        f'<a class="product-card" href="/akcija/x-{i}"><div class="product-card__thumb">'
        f'<img alt="{name}" src="https://e.x/a.jpg"></div>'
        + (f'<span class="product-card__badge">-{badge}%</span>' if badge else "")
        + f'<span class="text-price">{sale} €</span>'
        + (f'<span class="regular-price">{old} €</span>' if old else "")
        + "</a>"
    )


html = (
    card(1, "Bez stare", "5,99")
    + card(2, "S badgeom bez stare", "5,99", badge=30)
    + card(3, "Normalna", "7,00", "10,00", 30)
    + card(4, "Šunka 100 g", "0,79", "12,69", 94)
)
deals = {d.external_id: d for d in parse_listing_page(html, "Test")}
got = {k: (d.price, d.original_price, d.discount_pct) for k, d in deals.items()}
assert got == {
    "1": (5.99, 5.99, 0),
    "2": (5.99, 5.99, 0),
    "3": (7.0, 10.0, 30),
    "4": (0.79, 1.27, 38),
}, got
print("OK test-original-price")
