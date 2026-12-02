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

### Optional: Tesseract OCR (for flattened artwork)
PDF artwork with a text layer is read natively. A flattened PDF or a PNG/JPG needs OCR (or Gemini vision).
- **Windows:** install the UB-Mannheim build: `winget install UB-Mannheim.TesseractOCR` (needs admin) or the installer from https://github.com/UB-Mannheim/tesseract/wiki. PackPilot also looks in `C:\Program Files\Tesseract-OCR\`.
- **macOS:** `brew install tesseract`. **Debian/Ubuntu:** `sudo apt install tesseract-ocr`.

If Tesseract is missing, OCR is skipped and the stage detail says so. With a Gemini key, vision boxes are used instead and marked *approximate*.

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
| 3 Read artwork | Native PDF words with boxes (PyMuPDF), then OCR if a page is sparse, then Gemini vision for roles, panels and gaps. Vision boxes are snapped onto real text boxes. See **Packaging PDFs** below. |
| 4 Extract changes | Gemini with a schema (each change cites sentence ids), validated so quoted values must appear verbatim. Rule-based fallback otherwise. |
| 5 Locate | Exact, then normalised (case/punctuation/whitespace, `&` = `and`), then rapidfuzz alignment ≥85. Finds **all** occurrences. Vision fallback is *approximate*, otherwise *unconfirmed*. |
| 6 Impacts | `backend/data/impact_checklist.json` drives generic checks (weight, sweetener, oil, tagline, barcode). Each check records found / not found / not checked. Rows are created only for text actually found. Optional Gemini review; its suggestions must match artwork text verbatim. |
| 7 Conflicts | Rules: quote differs from print, "X only" vs extra items, the same fact printed inconsistently, old value not found. Optional AI pass after. Each conflict has options plus "Something else". |
| 8 Questions | From checklist templates; deduplicated; each has a why and linked rows. Calculated values (oz, servings) are only offered as labelled choices. |
| 9 Brief | Rows in a fixed column order, a "Do NOT change" list from detected roles, and the barcode as "leave empty, do not redraw". |

### Reading the review (one colour language everywhere)
Defined once in `frontend/src/lib/visual.ts` and mirrored in the PDF export (`backend/app/export.py`), so the artwork viewer, change cards, legend and brief always agree. Colour is never the only signal: each mark also has an icon and a label.

| On the artwork | Meaning |
|---|---|
| Teal box | **Change**: replace the printed text |
| Violet box | **Add**: new text or element |
| Red box | **Remove**; red hatched = **Leave empty**, do not redraw (e.g. barcode) |
| Slate box | **No change**: checked, stays as printed |
| Grey dashed box | **Do not change**: not affected; keep exactly as printed |
| Amber (dot, chip or dashed ring) | **Needs attention**: needs your answer, conflict, needs sign-off, or the location is approximate |

Decisions: *To review* → *Approved* / *Approved with edits* / *Rejected* (*Needs verification* = to review, with something amber to check first).
Workflow: **Upload → Understand changes → Answer questions → Review & approve → Revision brief**. Every page has a "Next:" banner naming the next action.

### Packaging PDFs (dielines, layers, effects)
Real carton files (Esko, ArtiosCAD, Illustrator) contain much more than the printed copy. The reader handles this generically:
- **Dieline layers are ignored.** Layers such as *Cut*, *Crease*, *Dimensions and text* or a `*.ARD` structural group are switched off before text is read, so "Orientation", "Copy free", "Front panel" labels and glue codes never become copy. If the file has no layers, a pattern filter removes the same annotations.
- **Panels come from the dieline.** Vertical crease and cut lines give each panel's exact edges, and the dieline's own "Front/Back/Left/Right panel" labels name them. These override vision; content-based guessing is the last fallback.
- **Hidden text is skipped.** Text covered by a later opaque shape (e.g. an old EU nutrition table under a new US Nutrition Facts box) isn't visible, so it isn't read.
- **Effects are cleaned up.** Letters stacked several times for outlines or shadows are merged. Curved headlines set one letter at a time are rebuilt into words. Letter-spaced type ("H I G H - G R A I N") is read as words.
- **Barcode:** taken from a barcode layer (`UPC A`, `EAN`…) when there is one, then from bars above the digits, then from a stripe-pattern search of the image.

Answers and resolutions recompute only the affected rows. A row that was accepted goes back to *pending* if its value changes. A user edit always wins over a later answer.

**API:** `POST /api/projects`, `/analyze`, `GET /api/projects/{id}` (+ `/status`, `/pages/{n}.png`, `/readiness`), `PATCH /rows/{row_id}`, `POST /questions/{qid}/answer`, `POST /conflicts/{cid}/resolve`, `PATCH /protected/{item_id}`, `POST /finalize` (409 + blockers), `GET /export/pdf | /export/json | /export/annotated.png | /export/preview.png`, `POST /api/demo`, `GET /api/config`.

**Layout:** `backend/app/{main,models,llm,export,store}.py`, `backend/app/pipeline/*.py`, `backend/data/`, `backend/tests/`, `backend/scripts/`, `frontend/src/{pages,components,store,api,types}`, `samples/`.

---

## Assumptions

1. Two artworks are used in tests: the real carton (`samples/DancingFish_Granola_Berry_US_Carton.pdf`), and a **synthetic** two-panel pack (`backend/tests/fixtures/synthetic_pack.pdf`) with extra traps the real pack doesn't have (an oz equivalent, inconsistent "480g"/"480 g", a reworded tagline, a honey descriptor). No application code refers to either file's contents; tests assert behaviour.
2. The bundled demo fixture is a real **rule-based** run on the real carton, so the demo is identical with or without Gemini. Gemini was also tested live on the real carton (extraction and vision both worked) and produces the same brief.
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

- Gemini preview models can be slow or overloaded, and a rate-limited key may run out of quota; every such failure falls back to rules with a visible warning.
- Text converted to outlines (e.g. the curved "DANCING FISH" logo, the barcode digits) has no text layer, so only Gemini vision can read it.
- The real carton prints "Serving size 85" without a unit, so no servings figure is calculated for the 600 g pack; the question asks you instead.
- Without Tesseract or Gemini, flattened artwork cannot be read. The analysis stops at "Read artwork" with a clear message.
- The "bee/honey imagery" check needs Gemini vision. Without it, the check is reported as *not checked* so that a human looks.
- Nutrition tables are read as text blocks. New nutrition values come back as one row (free text), not cell by cell.
- Location wording is heuristic (panel, position grid, nearest landmark, or line number inside lists).
- Single-user local JSON storage; no authentication. Google Fonts fall back to system fonts when offline.
- P2 before/after previews are not implemented.

---

## 2-minute demo click-path

Uses the real Dancing Fish carton (bundled as the offline demo).

1. **Upload:** click **Try full demo** (or drop `samples/DancingFish_Granola_Berry_US_Carton.pdf`, click **Use sample email**, then **Analyse**). Point at the stage details: *17 non-printing layers ignored, 10 covered text lines skipped, curved-text words rebuilt, panels from dieline*.
2. **Understand:** hover sentence S2 to light up the oil and sweetener cards. Note that the oil card says "only".
3. **Impacts ("You didn't mention this, but it follows"):** "8 servings per container", the Nutrition Facts box *and* the reference-intake badges on the back panel, and "Honey (1%)". In the checklist, show the catch: *the pack already claims "Suitable for Vegans" while listing honey*. Replacing honey fixes that, flagged for regulatory review.
4. **Questions (conflict):** C1, *Email says "sunflower oil only", but the artwork lists a blend of Rapeseed + Sunflower* ("Vegetable Oil (Rapeseed and Sunflower in varying proportions)"). Pick **Use 'Sunflower Oil' only**.
5. **Missing info:** for Q1 (servings at 600 g), choose an option. For Q2 (nutrition), type the new values. For Q3 (declared % of date syrup), type e.g. 3. The progress bar reaches 5 of 5.
6. **Review:** hover **Finalize brief**; it is disabled and the tooltip names the pending rows. Click R2 and the artwork zooms to the oil words in the ingredients. Press **E** to edit a value and save (source becomes "User edit"). Press **R** on a row to reject it. Accept the rest with **A**. Open *Do NOT change* and click "NO ADDED SUGAR" or the barcode.
7. **Export:** **Finalize brief** is now enabled. Download the **Brief PDF**: table, Do NOT change list, annotated carton with one numbered badge per change, Q&A, and an appendix with the rejected row.
