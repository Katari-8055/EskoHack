# PackPilot AI

Turns a product-team email plus the current packaging artwork into a **designer-ready revision brief**: exactly what to change, where on the artwork, why, and what to leave alone.

It reads the email and the artwork, locates every affected element with real boxes, finds follow-on changes the email didn't mention, raises conflicts between the email and the artwork, asks for missing information, and lets you accept, edit or reject every row before export. Export (PDF, annotated PNG, JSON) is blocked until everything is decided.

---

## Quick start

**Prerequisites:** Python 3.11+ and Node 18+. Tesseract and a Gemini key are optional (see below).

```bash
# 1. install (backend deps, root runner, frontend deps)
python -m pip install -r backend/requirements.txt
npm install
npm --prefix frontend install

# 2. configure (optional: works without a key in rule-based mode)
cp .env.example .env        # then set GEMINI_API_KEY=...

# 3. run both servers with one command
npm run dev                 # API on :8000, app on http://localhost:5180
# or offline demo (no key, no network):
npm run dev:demo
```

`make setup`, `make dev` and `make demo` do the same on macOS/Linux.
Tests: `npm test` (backend pytest). Type-check: `npm run typecheck`.

### Optional: Tesseract OCR (for flattened artwork & images)

PDF artwork with a selectable text layer is read natively by PyMuPDF. Flattened PDFs (outlined/rasterized text) and PNG/JPG uploads use **Tesseract OCR** (or Gemini Vision as an additional fallback).

#### Installation
- **Windows:**
  - Install via winget: `winget install UB-Mannheim.TesseractOCR` (run in an elevated terminal), or download the installer from <https://github.com/UB-Mannheim/tesseract/wiki>.
  - Add the install folder (typically `C:\Program Files\Tesseract-OCR`) to your system `PATH`, **or** set `TESSERACT_CMD` in `.env` (for example, `TESSERACT_CMD=C:\Program Files\Tesseract-OCR\tesseract.exe`).
- **macOS:**
  - `brew install tesseract`
  - If Homebrew's bin directory is not on `PATH` for your Python environment, set `TESSERACT_CMD=/opt/homebrew/bin/tesseract` (Apple Silicon) or `/usr/local/bin/tesseract` (Intel) in `.env`.
- **Linux (Debian/Ubuntu):**
  - `sudo apt update && sudo apt install -y tesseract-ocr`
  - Verify with `which tesseract` (usually `/usr/bin/tesseract`).

#### How automatic PDF OCR fallback works
1. PackPilot first attempts native PDF text extraction with PyMuPDF (`native_pdf`).
2. Each page is checked independently for usable alphanumeric words (`OCR_SPARSE_WORDS`, default `20`). Pages with sufficient native text skip OCR completely to avoid duplicate text.
3. If a page is flattened, scanned, or sparse (or the upload is a PNG/JPG), PackPilot renders that page at `OCR_DPI` (default `300` DPI), applies gentle modular preprocessing (EXIF orientation fix, grayscale, autocontrast, mild contrast enhancement), and runs `pytesseract.image_to_data()`.
4. Extracted words and bounding boxes are normalized to `[0, 1]` coordinates so they align with the interactive artwork viewer.

#### OCR confidence scoring
- Word-level confidences from Tesseract (`0–100`) are aggregated into element-level scores (ignoring `-1` / non-word markers without fabricating scores).
- Native PDF (`native_pdf`) and Gemini Vision (`gemini_vision`) elements do **not** receive fabricated OCR confidence scores.
- OCR elements are categorized using configurable thresholds (`OCR_CONF_HIGH=85`, `OCR_CONF_MEDIUM=60`):
  - **High (85–100):** Green badge
  - **Medium (60–84):** Yellow badge
  - **Low (< 60 or unavailable):** Red badge — automatically flagged for manual verification

#### Manual text verification & correction
- When low-confidence OCR elements are detected, analysis pauses at the **Verify Art** step before running downstream change/conflict detection.
- You can inspect the artwork preview, click any element to zoom to its bounding box, edit misread OCR text, save corrections, or mark elements as verified.
- The original OCR text is preserved alongside your correction for traceability, and all downstream stages (change location, follow-on impacts, conflict detection, and brief generation) use the corrected text.

#### Troubleshooting when Tesseract is unavailable
- PackPilot will **not** crash if Tesseract is missing; `/api/config` and the **Verify Art** summary report the exact reason and remediation.
- Verify installation with `tesseract --version` in a new terminal.
- If `tesseract` is installed but not on `PATH`, set `TESSERACT_CMD` in `.env` to the full executable path and restart the backend.
- Without Tesseract, native PDFs still work normally, and flattened/image artwork can still fall back to Gemini Vision if `GEMINI_API_KEY` is configured (marked as approximate).

### Gemini
Set `GEMINI_API_KEY` and `GEMINI_MODEL` (any vision-capable model) in `.env`. The key is only read by the backend. Every call uses temperature 0, a Pydantic response schema, one corrective retry and a 60 s timeout, and fails with a friendly message. Without a key, the rule-based path runs end to end.

- **Model:** `gemini-3-flash-preview` by default. `gemini-2.5-flash` is retired for new keys (it returns 404). `GEMINI_FALLBACK_MODELS` lists models to try when the main one is retired (404), overloaded (503) or times out. Models that return 404 are skipped for the rest of the session.
- **Speed:** `GEMINI_THINKING_LEVEL=low` is the default. On the test pack, one vision call took about 6 s with it versus about 80 s without. A full live run takes roughly 45 s.
- **Optional AI review passes** (extra impacts and conflicts) use one try with a 30 s limit, so a slow Gemini never holds up the brief. Their suggestions only count when the text is found verbatim on the artwork and isn't already covered by a row.
- **Quota:** on a rate-limited key, calls can return 429. That stage falls back to rules and the stage detail says so. For a presentation, use `npm run dev:demo`, which makes no Gemini calls.

### Using your real artwork
1. Put the artwork (PDF/PNG/JPG) in `samples/`.
2. Upload it in the app with the sample email (**Use sample email**).
3. To make it the offline demo: `npm run fixture` (records one real run of the first file in `samples/` into `backend/data/demo_fixture.json` and `backend/data/demo/`).

---

## How it works

| Stage | What happens |
|---|---|
| 1 Ingest | Validates type by extension **and** magic bytes, 20 MB, 10 PDF pages. Stores the original read-only and renders pages at 200 DPI. |
| 2 Split email | Deterministic splitter that keeps straight and curly quotes intact and skips abbreviations and decimals. Produces S1..Sn. |
| 3 Read artwork | Native PDF words with boxes (PyMuPDF), then OCR if a page is sparse, then Gemini vision for roles, panels and gaps. Vision boxes are snapped onto real text boxes. Barcode bars are found in the raster from the digits. Panels are inferred from content. |
| 4 Extract changes | Gemini with a schema (each change cites sentence ids), validated so quoted values must appear verbatim. Rule-based fallback otherwise. |
| 5 Locate | Exact, then normalised (case/punctuation/whitespace, `&` = `and`), then rapidfuzz alignment ≥85. Finds **all** occurrences. Vision fallback is *approximate*, otherwise *unconfirmed*. |
| 6 Impacts | `backend/data/impact_checklist.json` drives generic checks (weight, sweetener, oil, tagline, barcode). Each check records found / not found / not checked. Rows are created only for text actually found. Optional Gemini review; its suggestions must match artwork text verbatim. |
| 7 Conflicts | Rules: quote differs from print, "X only" vs extra items, the same fact printed inconsistently, old value not found. Optional AI pass after. Each conflict has options plus "Something else". |
| 8 Questions | From checklist templates; deduplicated; each has a why and linked rows. Calculated values (oz, servings) are only offered as labelled choices. |
| 9 Brief | Rows in a fixed column order, a "Do NOT change" list from detected roles, and the barcode as "leave empty, do not redraw". |

Answers and resolutions recompute only the affected rows. A row that was accepted goes back to *pending* if its value changes. A user edit always wins over a later answer.

**API:** `POST /api/projects`, `/analyze`, `/continue`, `GET /api/projects/{id}` (+ `/status`, `/elements`, `/pages/{n}.png`, `/readiness`), `PATCH /elements/{element_id}`, `PATCH /rows/{row_id}`, `POST /questions/{qid}/answer`, `POST /conflicts/{cid}/resolve`, `PATCH /protected/{item_id}`, `POST /finalize` (409 + blockers), `GET /export/pdf | /export/json | /export/annotated.png | /export/preview.png`, `POST /api/demo`, `GET /api/config`.

**Layout:** `backend/app/{main,models,llm,export,store}.py`, `backend/app/pipeline/*.py`, `backend/data/`, `backend/tests/`, `backend/scripts/`, `frontend/src/{pages,components,store,api,types}`, `samples/`.

---

## Assumptions

1. **The real Berry Crunch artwork was not available at build time.** Development, tests and the bundled demo fixture use a **synthetic** two-panel pack (`backend/tests/fixtures/synthetic_pack.pdf`, made by `backend/scripts/make_test_artwork.py`). It deliberately contains the traps: the tagline is worded "and" vs "&" with no "!", two oils are listed, the weight is printed "480g" and "480 g", and it has an oz equivalent, servings, a nutrition table, honey with a %, honey in a descriptor, a vegetarian claim and a barcode. No application code refers to its contents; the tests assert behaviour, not constants. Run `npm run fixture` once your artwork is in `samples/`.
2. The bundled demo fixture comes from a real **rule-based** run. Gemini has since been tested live on the test pack: extraction gave the same five changes with correct sentence citations, and vision snapped 21–23 regions onto real text and described the illustration. A Gemini-powered fixture wasn't recorded because the key hit its quota; re-run `npm run fixture` later.
3. "Exact" match means the same characters ignoring letter case (confidence **high**). Differences only in spacing or punctuation (e.g. "480g" vs "480 g") are *normalised* matches (confidence **check**).
4. New weights are written in the artwork's own style ("480g" becomes "600g"). When the artwork is inconsistent, a conflict asks which style to use.
5. Calculated suggestions (21.2 oz; approx. 13 servings from a 45 g serving) are offered only as clearly labelled choices and flagged for regulatory review. Nothing is filled in automatically.
6. A row whose new value is TBC cannot be accepted; you edit it, reject it, or answer its question.
7. Without vision, the panel is inferred from content (brand, flavour and illustration mean front; ingredients, nutrition and barcode mean back). The largest type is labelled *brand* and the second largest *flavour*.
8. A conflict resolution is shown as the source "User answer C#", alongside "Email S#", "User answer Q#" and "User edit".
9. Exports require the FINALIZED state. Any later edit reopens the brief (state REVIEW).
10. The brief PDF uses landscape A4 so the six columns stay readable. It carries a "DRAFT, NOT FOR PRINT" watermark (P2).
11. The frontend runs on port **5180** because 5173 was already in use on the build machine.

## Known limitations

- Not yet validated on the real artwork (see Assumption 1). Gemini preview models can be slow or overloaded, and a rate-limited key may run out of quota; every such failure falls back to rules with a visible warning.
- Without Tesseract or Gemini, flattened artwork cannot be read. The analysis stops at "Read artwork" with a clear message.
- The "bee/honey imagery" check needs Gemini vision. Without it, the check is reported as *not checked* so that a human looks.
- Nutrition tables are read as text blocks. New nutrition values come back as one row (free text), not cell by cell.
- Location wording is heuristic (panel, position grid, nearest landmark, or line number inside lists).
- Single-user local JSON storage; no authentication. Google Fonts fall back to system fonts when offline.
- P2 before/after previews are not implemented.

---

## 2-minute demo click-path

1. **Upload:** click **Try full demo** (or drop the artwork, click **Use sample email**, then **Analyse**). Watch the nine stages tick through with their details.
2. **Understand:** hover sentence S2 to light up the oil and sweetener cards. Note that the oil card says "only".
3. **Impacts ("You didn't mention this, but it follows"):** the oz equivalent "16.9oz", "approx. 10 servings", the nutrition table, "Honey (9%)", the front-panel copy "& golden honey" and the vegetarian claim. Tick *Show checks with nothing found* to show the checks that came back empty.
4. **Questions (conflict):** C2, *Email says "sunflower oil only" but the artwork lists Rapeseed Oil + Sunflower Oil*. Pick **Use 'Sunflower Oil' only**. In C3, the tagline wording differs ("&" vs "and", missing "!"); pick **Same line**.
5. **Missing info:** for Q1 (oz), pick **Update to 21.2oz** and watch R6 update. For Q3 (nutrition), type the values. Answer the rest; the progress bar reaches 10 of 10.
6. **Review:** hover **Finalize brief**; it is disabled and the tooltip names the pending rows. Click R2 and the artwork zooms to the ingredients line with a pulse. Press **E**, change the value, and save (source becomes "User edit"). Select the last row and press **R** to reject it. Accept the rest with **A** (or the ✓ buttons). Show the *Do NOT change* panel and click the barcode item.
7. **Export:** **Finalize brief** is now enabled. On the Export page, download the **Brief PDF**: brief table, Do NOT change list, annotated artwork, Q&A, and an appendix with the rejected row.
