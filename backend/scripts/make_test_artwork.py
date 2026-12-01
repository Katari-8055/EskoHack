"""Generate a SYNTHETIC two-panel test artwork for development and tests.

This is NOT the real Berry Crunch artwork. It deliberately contains traps:
  * tagline worded differently from the email ("and" vs "&", no "!")
  * two oils listed although the email says "sunflower oil only"
  * the weight printed as "480g" on the front and "480 g" on the back
  * an oz equivalent, servings per pack, a per-100 g / per-serving nutrition table
  * honey in the ingredients (with a %) and in a front-of-pack descriptor
  * "Suitable for vegetarians" claim, barcode with digits, recycling, address

Outputs: tests/fixtures/synthetic_pack.pdf  (native text)
         tests/fixtures/synthetic_pack_flat.png (flattened raster, no text layer)
Run:  python scripts/make_test_artwork.py
"""
from __future__ import annotations

import io
from pathlib import Path

import pymupdf
from PIL import Image, ImageDraw
from reportlab.graphics import renderPDF
from reportlab.graphics.barcode import createBarcodeDrawing
from reportlab.lib.colors import HexColor
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen import canvas

OUT = Path(__file__).resolve().parent.parent / "tests" / "fixtures"
W, H = 640, 440
INK, TEAL, CORAL, CREAM = HexColor("#1B2A41"), HexColor("#0E7C86"), HexColor("#E2553F"), HexColor("#FFF6E8")


def fish_png() -> bytes:
    img = Image.new("RGBA", (420, 260), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.ellipse((40, 40, 320, 220), fill=(14, 124, 134, 255))
    d.polygon([(300, 130), (410, 40), (410, 220)], fill=(226, 85, 63, 255))
    d.ellipse((90, 100, 125, 135), fill=(255, 255, 255, 255))
    d.ellipse((102, 110, 118, 126), fill=(27, 42, 65, 255))
    for k in range(4):
        d.arc((150 + k * 30, 70, 230 + k * 30, 190), 300, 60, fill=(255, 246, 232, 255), width=6)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def build_pdf(path: Path) -> None:
    c = canvas.Canvas(str(path), pagesize=(W, H))
    c.setTitle("Synthetic test artwork")
    c.setFillColor(CREAM)
    c.rect(0, 0, W, H, stroke=0, fill=1)
    c.setStrokeColor(HexColor("#C9B79C"))
    c.setDash(4, 3)
    c.line(W / 2, 0, W / 2, H)
    c.setDash()

    # ---------------- FRONT (left)
    cx = W / 4
    c.setFillColor(INK)
    c.setFont("Helvetica-Bold", 30)
    c.drawCentredString(cx, 392, "DANCING FISH")
    c.setFont("Helvetica", 9)
    c.drawCentredString(cx, 378, "GRANOLA CO.")
    c.drawImage(ImageReader(io.BytesIO(fish_png())), cx - 70, 262, width=140, height=87, mask="auto")
    c.setFillColor(CORAL)
    c.setFont("Helvetica-Bold", 26)
    c.drawCentredString(cx, 228, "Berry Crunch")
    c.setFillColor(INK)
    c.setFont("Helvetica", 10)
    c.drawCentredString(cx, 210, "Oat clusters with strawberries, raspberries")
    c.drawCentredString(cx, 197, "& golden honey")
    c.setFillColor(TEAL)
    c.setFont("Helvetica-Oblique", 11)
    c.drawCentredString(cx, 160, "Start tapping, swishing and shaking your tail fins")
    c.setFillColor(INK)
    c.setFont("Helvetica-Bold", 10)
    c.drawCentredString(cx, 120, "High in fibre  •  No artificial colours")
    c.setFont("Helvetica-Bold", 16)
    c.drawString(26, 30, "480g")
    c.setFont("Helvetica", 9)
    c.drawString(70, 32, "(16.9oz)")

    # ---------------- BACK (right)
    x = W / 2 + 22
    c.setFont("Helvetica-Bold", 10)
    c.drawString(x, 408, "INGREDIENTS")
    c.setFont("Helvetica", 7.5)
    ingr = [
        "Whole Rolled Oats (52%), Honey (9%), Freeze-Dried Strawberries (6%),",
        "Rapeseed Oil, Sunflower Oil, Raspberries (3%), Rice Flour,",
        "Natural Flavouring.",
    ]
    for k, line in enumerate(ingr):
        c.drawString(x, 396 - k * 9.5, line)
    c.setFont("Helvetica-Bold", 7.5)
    c.drawString(x, 362, "Allergy advice: Contains Oats (gluten). May contain nuts.")

    # nutrition table
    c.setFont("Helvetica-Bold", 9)
    c.drawString(x, 336, "NUTRITION")
    c.setFont("Helvetica-Bold", 7.5)
    c.drawString(x, 324, "Typical values")
    c.drawString(x + 120, 324, "Per 100g")
    c.drawString(x + 185, 324, "Per 45g serving")
    rows = [
        ("Energy", "1890kJ / 449kcal", "851kJ / 202kcal"),
        ("Fat", "15.2g", "6.8g"),
        ("of which saturates", "1.9g", "0.9g"),
        ("Carbohydrate", "64.0g", "28.8g"),
        ("of which sugars", "18.5g", "8.3g"),
        ("Fibre", "8.1g", "3.6g"),
        ("Protein", "9.4g", "4.2g"),
        ("Salt", "0.05g", "0.02g"),
    ]
    c.setFont("Helvetica", 7.5)
    for k, (a, b, d) in enumerate(rows):
        yy = 312 - k * 10
        c.drawString(x, yy, a)
        c.drawString(x + 120, yy, b)
        c.drawString(x + 185, yy, d)
    c.setFont("Helvetica", 7.5)
    c.drawString(x, 222, "This pack contains approx. 10 servings.")

    c.setFont("Helvetica-Bold", 8)
    c.drawString(x, 200, "Suitable for vegetarians")
    c.setFont("Helvetica", 7.5)
    c.drawString(x, 184, "Store in a cool, dry place. Best before: see top of pack.")
    c.drawString(x, 168, "Dancing Fish Granola Co., Unit 0, Example Quay, Testville TE5 7XX")
    c.drawString(x, 158, "www.example.com/dancingfish")
    c.drawString(x, 136, "Bag: recycle with bags at larger stores. Box: widely recycled.")
    c.setFont("Helvetica-Bold", 9)
    c.drawString(x, 112, "Net weight 480 g")

    bc = createBarcodeDrawing("EAN13", value="501234567890", barHeight=42, barWidth=1.1, humanReadable=True)
    renderPDF.draw(bc, c, W - 150, 34)
    c.showPage()
    c.save()


def flatten(pdf: Path, png: Path) -> None:
    with pymupdf.open(pdf) as doc:
        pix = doc[0].get_pixmap(dpi=200, alpha=False)
        pix.save(png)


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    pdf = OUT / "synthetic_pack.pdf"
    build_pdf(pdf)
    flatten(pdf, OUT / "synthetic_pack_flat.png")
    print("wrote", pdf, "and", OUT / "synthetic_pack_flat.png")
