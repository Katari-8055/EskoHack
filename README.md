# PackPilot AI

**Email + packaging artwork → designer-ready revision brief.**

Brand teams send packaging changes by email ("move to 600 g, swap honey for date syrup, new tagline"). The designer then has to work out where each change goes and what else it affects. PackPilot reads the email and the current artwork and produces a brief that says exactly what to change, where, why, and what to leave alone.

## Features

- **Extracts** every requested change from the email, citing the sentence it came from
- **Locates** each one on the artwork with real boxes
- **Finds follow-on changes** the email didn't mention (servings, nutrition table, imperial weight, claims)
- **Flags conflicts** between the email and the pack, and never resolves them silently
- **Asks** for missing information instead of inventing it
- **Lists what must not change** (barcode, legal text, logos)
- **Human sign-off:** approve, edit or reject every row; export stays locked until all are decided
- **Exports** a PDF brief, an annotated PNG and JSON
- **Works without AI:** Gemini is optional, with a rule-based fallback

**Built with:** React, TypeScript, Vite, Tailwind · FastAPI, Pydantic, PyMuPDF, ReportLab · Google Gemini (optional) · Docker

**Contents:** [How to run](#how-to-run) · [Using the app](#using-the-app) · [Configuration](#configuration) · [Troubleshooting](#troubleshooting) · [System design](#system-design) · [How it works](#how-it-works) · [Assumptions](#assumptions) · [Known limitations](#known-limitations)

---

## How to run

Choose **one** option. Both open the app at **http://localhost:5180**. Run all commands from the project root folder.

| | Option A: Docker | Option B: Normal |
|---|---|---|
| You need | Docker Desktop | Python 3.11+ and Node.js 18+ |
| Best for | Fastest setup, nothing else to install | Development and tests |
| OCR (Tesseract) | Included | Install separately (optional) |

### Option A: Docker

1. Start **Docker Desktop** and wait until it says it is running.
2. *(Optional, for AI)* create your settings file and add your key:
   ```bash
   cp .env.example .env      # then set GEMINI_API_KEY=...
   ```
3. Build and start:
   ```bash
   docker compose up --build
   ```
   The first build takes a few minutes.
4. Open **http://localhost:5180**.

Stop with `Ctrl+C`, or `docker compose down`. Your projects are kept between runs; `docker compose down -v` deletes them.

### Option B: Normal (without Docker)

1. Install the dependencies (first time only):
   ```bash
   python -m pip install -r backend/requirements.txt
   npm --prefix frontend install
   ```
2. *(Optional, for AI)* create your settings file and add your key:
   ```bash
   cp .env.example .env      # then set GEMINI_API_KEY=...
   ```
3. Start both servers with one command:
   ```bash
   npm run dev               # normal
   npm run dev:demo          # offline: no key, no network
   ```
4. Open **http://localhost:5180**. `Ctrl+C` stops both servers.

The API runs on port 8000. With `make`: `make setup`, `make dev`, `make demo`, `make docker`, `make docker-down`.

---

## Using the app

**Quick look:** click **Try demo** on the first page. It uses a bundled synthetic pack and needs no key.

**Your own files:** upload the artwork (PDF, PNG or JPG; up to 20 MB and 10 pages), paste the email and click **Analyse**.

| Step | What you do |
|---|---|
| 1 Upload | Add the artwork and the email |
| 2 Changes | Check what was asked for and what else was found |
| 3 Questions | Resolve conflicts and fill in missing information |
| 4 Review | Approve, edit or reject each row (keys **A**, **E**, **R**) |
| 5 Brief | Generate it, then download PDF, PNG or JSON |

---

## Configuration

All settings live in `.env` in the project root. All are optional.

| Variable | Default | Meaning |
|---|---|---|
| `GEMINI_API_KEY` | empty | Enables AI. Without it the app uses rules only |
| `GEMINI_MODEL` | `gemini-3-flash-preview` | Any vision-capable Gemini model |
| `GEMINI_FALLBACK_MODELS` | see `.env.example` | Tried if the main model is unavailable |
| `GEMINI_THINKING_LEVEL` | `low` | Lower is faster |
| `DEMO_MODE` | `false` | `true` makes no Gemini calls |

The key is read only by the backend. Never commit or share `.env`.

### Tesseract OCR (Option B only)

PDFs with a text layer are read directly. Flattened PDFs and images need OCR or Gemini vision.

- **Windows:** `winget install UB-Mannheim.TesseractOCR` (needs admin)
- **macOS:** `brew install tesseract`
- **Debian/Ubuntu:** `sudo apt install tesseract-ocr`

### Tests

```bash
npm test               # backend tests
npm run typecheck      # frontend type-check
```

---

## Troubleshooting

| Problem | Fix |
|---|---|
| `failed to connect to the docker API` | Docker Desktop is not running. Start it and retry |
| Port 5180 or 8000 already in use | Stop the other copy. Don't run Docker and normal mode together |
| Docker build can't download packages | Check your internet connection and run the build again |
| Gemini quota, 429 or 503 messages | The key is rate-limited or the model is busy. The app falls back to rules; use demo mode for presentations |
| Changed `.env` but nothing happened | Restart: `docker compose up -d` or stop and rerun `npm run dev` |
| Image or scanned PDF gives no text | Install Tesseract (Option B) or add a Gemini key |

---

## System design

PackPilot is two processes: a **React single-page app** (what the user sees) and a **FastAPI backend** (which reads the files, runs the analysis and builds the brief). They talk over a small JSON API. Everything is stored as plain files; there is no database. Gemini is optional: every AI step has a rule-based fallback.

### 1. Architecture: what runs where

```mermaid
flowchart TB
    subgraph Browser["Browser: React app (port 5180)"]
        Pages["Pages<br/>Upload · Understand · Questions · Review · Brief"]
        Comps["Components<br/>ArtworkViewer · ChangeCard · Legend · NextStep"]
        Store["zustand store<br/>current project, selection, toasts"]
        Client["api/client.ts<br/>fetch wrapper"]
        Pages --> Comps
        Pages --> Store
        Comps --> Store
        Store --> Client
    end

    Proxy["Vite dev proxy<br/>/api/* to :8000"]

    subgraph Server["Backend: FastAPI (port 8000)"]
        API["main.py<br/>REST endpoints, state gating"]
        Runner["pipeline/run.py<br/>background thread, 9 stages"]
        Ops["build_brief.py<br/>answers, resolutions, edits, readiness"]
        Export["export.py<br/>PDF, annotated PNG, JSON"]
        LLM["llm.py<br/>Gemini wrapper: schema, retry, fallback models"]
        FS["store.py<br/>JSON files + uploads, per-project locks"]
        API --> Runner
        API --> Ops
        API --> Export
        Runner --> LLM
        Runner --> FS
        Ops --> FS
        Export --> FS
    end

    Gemini[("Google Gemini API<br/>optional")]
    Disk[("backend/data/<br/>projects/*.json · uploads/")]

    Client <--> Proxy <--> API
    LLM -.-> Gemini
    FS --> Disk
```

### 2. Which technology is responsible for what

| Layer | Technology | Responsible for |
|---|---|---|
| UI framework | **React 18 + TypeScript**, built with **Vite** | Screens, routing by URL hash, type-safe data shapes (`types/index.ts` mirrors the backend models) |
| Styling & motion | **Tailwind CSS**, **Framer Motion**, **lucide-react** | Design tokens, layout, the shared colour language (`lib/visual.ts`), transitions, icons |
| Client state | **zustand** | Current project, selected change, notifications, navigation |
| API server | **FastAPI + Uvicorn** | Endpoints, upload validation, background analysis, 409 gating for finalize/export |
| Data contracts | **Pydantic v2** | Every model (Project, BriefRow, Conflict, …), request bodies, and the JSON schemas Gemini must follow |
| PDF reading | **PyMuPDF** | Native text with exact boxes, page rendering at 200 DPI, PDF layers (dieline on/off), drawing order (hidden text), crease lines (panels) |
| OCR (optional) | **Tesseract** via pytesseract | Text from flattened images and scanned PDFs |
| AI (optional) | **Google Gemini** via google-genai | Change extraction from the email, vision roles/panels/descriptions, extra impact and conflict review |
| Text matching | **rapidfuzz** | Fuzzy location of quoted text when wording differs slightly |
| Images | **Pillow + NumPy** | Downscaling for Gemini, barcode stripe detection, annotated artwork |
| Brief PDF | **ReportLab** | The revision brief: table, Do-not-change list, annotated artwork, Q&A, watermark |
| Storage | **JSON files** on disk | One file per project; originals stored read-only |
| Tests | **pytest**, **Playwright** (manual E2E) | Pipeline and gating tests (real-carton tests run only if that artwork is in `samples/`); browser click-through |

### 3. End-to-end flow (one review)

```mermaid
sequenceDiagram
    actor U as Brand manager
    participant FE as React app
    participant API as FastAPI
    participant P as Pipeline thread
    participant G as Gemini (optional)
    participant S as JSON store

    U->>FE: Drop artwork + paste email, click Analyse
    FE->>API: POST /api/projects (multipart)
    API->>S: validate, save original read-only, create project
    FE->>API: POST /projects/{id}/analyze
    API-)P: start background run
    loop every ~0.5 s
        FE->>API: GET /projects/{id}/status
        API-->>FE: stage list with live details
    end
    P->>G: extract changes, read artwork (if available)
    G-->>P: structured JSON (validated) or error, then rules fallback
    P->>S: rows, conflicts, questions, protected list
    FE->>API: GET /projects/{id}
    API-->>FE: full project + readiness
    U->>FE: answer questions, resolve conflicts
    FE->>API: POST /questions/{qid}/answer, /conflicts/{cid}/resolve
    API->>S: recompute only the affected rows
    U->>FE: approve / edit / reject each change
    FE->>API: PATCH /rows/{row_id}
    U->>FE: Generate revision brief
    FE->>API: POST /finalize
    API-->>FE: 409 + blockers, or FINALIZED
    U->>FE: Download
    FE->>API: GET /export/pdf | annotated.png | json
    API-->>FE: generated on demand from the saved project
```

### 4. The analysis pipeline (9 stages)

Each stage writes its status (`pending / running / done / failed`) and a one-line detail, which the "Analysing your files" screen shows live.

```mermaid
flowchart TD
    A["Upload: artwork + email"] --> S1
    S1["1 Ingest<br/>check type, size, pages<br/>store original read-only, render PNG"] --> S2
    S2["2 Split email<br/>S1..Sn, quotes kept intact"] --> S3
    S3["3 Read artwork<br/>native text, OCR, vision<br/>roles and panels"] --> S4
    S4{"4 Extract changes<br/>Gemini available?"}
    S4 -- yes --> G4["Gemini + schema<br/>each change cites S#"]
    S4 -- "no / error" --> R4["Rule-based extractor"]
    G4 --> S5
    R4 --> S5
    S5["5 Locate<br/>exact, normalised, fuzzy<br/>every occurrence, word boxes"] --> S6
    S6["6 Impacts<br/>impact_checklist.json<br/>follow-on rows only if printed"] --> S7
    S7["7 Conflicts<br/>rules first, optional AI review"] --> S8
    S8["8 Questions<br/>missing facts, never guessed"] --> S9
    S9["9 Build brief<br/>rows, Do-not-change list, readiness"] --> D{"Anything open?"}
    D -- "questions or conflicts" --> N["NEEDS_INPUT"]
    D -- none --> V["REVIEW"]
```

| Stage | Module | Input | Output |
|---|---|---|---|
| 1 Ingest | `pipeline/ingest.py` | Uploaded file | Read-only original, `page_N.png` |
| 2 Split email | `pipeline/email_split.py` | Email text | Sentences S1..Sn |
| 3 Read artwork | `pipeline/artwork.py` | PDF/PNG/JPG | Elements: text, box, role, panel |
| 4 Extract changes | `pipeline/extract_changes.py` + `llm.py` | Sentences | Changes (old, new, action, sources) |
| 5 Locate | `pipeline/locate.py` | Changes + elements | Direct rows with locations and evidence |
| 6 Impacts | `pipeline/impacts.py` + `data/impact_checklist.json` | Changes + elements | Follow-on rows, check results |
| 7 Conflicts | `pipeline/conflicts.py` | Findings from 5–6 | Conflicts with options |
| 8 Questions | `pipeline/questions.py` | Needs from 5–6 | Questions with per-choice effects |
| 9 Build brief | `pipeline/build_brief.py` | Everything above | Ordered rows, protected items, state |

### 5. How the artwork is read (stage 3 in detail)

```mermaid
flowchart TD
    F["Artwork file"] --> T{"PDF?"}
    T -- yes --> L["Read dieline labels + crease lines<br/>(panel edges and names)"]
    L --> H["Switch off non-printing layers<br/>Cut, Crease, Dimensions, *.ARD"]
    H --> X["Extract text with exact boxes<br/>skip text covered by later shapes<br/>merge stacked duplicate letters<br/>read letter-spaced type as words"]
    X --> C["Rebuild curved headlines<br/>merge wrapped lines and badges"]
    T -- "no (image)" --> O
    C --> Q{"Enough text on the page?"}
    Q -- no --> O["OCR with Tesseract<br/>(if installed)"]
    Q -- yes --> K
    O --> K["Classify roles by rules<br/>ingredients, nutrition, claims, weight, ..."]
    K --> B["Barcode: barcode layer, then bars above digits,<br/>then stripe pattern in the image"]
    B --> V{"Gemini available?"}
    V -- yes --> VI["Vision: roles, panels, picture descriptions<br/>snapped onto real text boxes"]
    V -- no --> P
    VI --> P["Panels: dieline columns, then vision, then content rules"]
    P --> E["Artwork elements"]
```

### 6. Project states

```mermaid
stateDiagram-v2
    [*] --> CREATED: upload
    CREATED --> ANALYZING: analyze
    ANALYZING --> FAILED: stage error
    FAILED --> ANALYZING: re-analyze
    ANALYZING --> NEEDS_INPUT: questions or conflicts open
    ANALYZING --> REVIEW: nothing open
    NEEDS_INPUT --> REVIEW: last answer / resolution
    REVIEW --> FINALIZED: finalize (every row decided, no TBC)
    FINALIZED --> REVIEW: any later edit
```

Finalize and every export return **409 with the list of blockers** until all questions are answered, all conflicts resolved and every row is approved, edited or rejected. Rows are never approved automatically.

### 7. Data model

```mermaid
erDiagram
    PROJECT ||--o{ EMAIL_SENTENCE : "split into"
    PROJECT ||--o{ ARTWORK_ELEMENT : "read from artwork"
    PROJECT ||--o{ EXTRACTED_CHANGE : "requested in email"
    PROJECT ||--o{ BRIEF_ROW : "one per change"
    PROJECT ||--o{ CONFLICT : "email vs artwork"
    PROJECT ||--o{ QUESTION : "missing information"
    PROJECT ||--o{ PROTECTED_ITEM : "do not change"
    PROJECT ||--o{ IMPACT_CHECK : "checklist result"
    EXTRACTED_CHANGE ||--o{ BRIEF_ROW : "direct + follow-on rows"
    BRIEF_ROW ||--o{ LOCATION : "where on artwork"
    LOCATION }o--o{ ARTWORK_ELEMENT : "boxes from"
    QUESTION }o--o{ BRIEF_ROW : "fills new value of"
    CONFLICT }o--o{ BRIEF_ROW : "blocks until resolved"
    EMAIL_SENTENCE }o--o{ EXTRACTED_CHANGE : "cited by"
```

Key fields of a **BriefRow**: `element`, `current_value`, `new_value` (or `TBC`), `locations[]` (boxes + plain-English label + exact/approximate), `reason`, `source` (`Email S2`, `User answer Q3`, `User edit`), `type` (direct/follow-on), `confidence` (high/check/unconfirmed), `status` (pending/accepted/edited/rejected), `needs_human_review`. All models are in `backend/app/models.py` and mirrored in `frontend/src/types/index.ts`.

### 8. Where things live

```
backend/
  app/main.py              REST API, state gating, demo replay
  app/models.py            Pydantic models (the data contract)
  app/llm.py               Gemini: schema, retry, fallback models, thinking level
  app/store.py             JSON persistence, UUID-only ids, per-project locks
  app/export.py            brief PDF, annotated PNG, JSON
  app/pipeline/            the 9 stages (+ run.py, context.py)
  data/impact_checklist.json   follow-on checks and question templates
  data/demo_fixture.json   recorded run for the offline demo
  data/projects/{id}.json  one file per project
  data/uploads/{id}/       original (read-only) + page_N.png
frontend/src/
  pages/                   one per workflow step
  components/              ArtworkViewer, ChangeCard, Legend, NextStep, BriefTable, ...
  lib/visual.ts            the colour/icon/label language
  store/useApp.ts          app state (zustand)
  api/client.ts            typed API calls
```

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

**Layout:** `backend/app/{main,models,llm,export,store}.py`, `backend/app/pipeline/*.py`, `backend/data/`, `backend/tests/`, `backend/scripts/`, `frontend/src/{pages,components,store,api,types}`.

---

### Gemini behaviour
Set `GEMINI_API_KEY` and `GEMINI_MODEL` (any vision-capable model) in `.env`. The key is only read by the backend. Every call uses temperature 0, a Pydantic response schema, one corrective retry and a 60 s timeout, and fails with a friendly message. Without a key, the rule-based path runs end to end.

- **Model:** `gemini-3-flash-preview` by default. `gemini-2.5-flash` is retired for new keys (it returns 404). `GEMINI_FALLBACK_MODELS` lists models to try when the main one is retired (404), overloaded (503) or times out. Models that return 404 are skipped for the rest of the session.
- **Speed:** `GEMINI_THINKING_LEVEL=low` is the default. On the test pack, one vision call took about 6 s with it versus about 80 s without. A full live run takes roughly 45 s.
- **Optional AI review passes** (extra impacts and conflicts) use one try with a 30 s limit, so a slow Gemini never holds up the brief. Their suggestions only count when the text is found verbatim on the artwork and isn't already covered by a row.
- **Quota:** on a rate-limited key, calls can return 429. That stage falls back to rules and the stage detail says so. For a presentation, use `npm run dev:demo`, which makes no Gemini calls.

### Using your real artwork
1. Put the artwork (PDF/PNG/JPG) in `samples/`.
2. Upload it in the app with the sample email (**Use sample email**).
3. To make it the offline demo: `npm run fixture` (records one real run of the first file in `samples/` into `backend/data/demo_fixture.json` and `backend/data/demo/`).

## Assumptions

1. The company's real carton artwork is **not included** in this repository (confidential). The app was developed and tested on it: dieline layers, curved text, hidden text, oil blend and vegan-claim handling. Its regression tests in `backend/tests` run automatically when that file is placed in `samples/`, and skip otherwise.
2. The bundled demo uses a **synthetic** two-panel pack we generated (`backend/tests/fixtures/synthetic_pack.pdf`, from `backend/scripts/make_test_artwork.py`), with deliberate traps: an oz equivalent, "480g" vs "480 g", a reworded tagline, a rapeseed + sunflower oil list, honey with a % and in a descriptor. It is a real **rule-based** run, so the demo is identical with or without Gemini. No application code refers to either artwork's contents; tests assert behaviour.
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
- Without Tesseract or Gemini, flattened artwork cannot be read. The analysis stops at "Read artwork" with a clear message.
- The "bee/honey imagery" check needs Gemini vision. Without it, the check is reported as *not checked* so that a human looks.
- Nutrition tables are read as text blocks. New nutrition values come back as one row (free text), not cell by cell.
- Location wording is heuristic (panel, position grid, nearest landmark, or line number inside lists).
- Single-user local JSON storage; no authentication. Google Fonts fall back to system fonts when offline.
- P2 before/after previews are not implemented.

---

## 2-minute demo click-path

Uses the bundled synthetic pack (`npm run dev:demo` works offline, with no key).

1. **Upload:** click **Try demo**. The five reading steps tick through.
2. **Changes:** 5 changes from the email, plus 6 found on the pack that the email didn't mention: "16.9oz", "approx. 10 servings", the nutrition table, "Honey (9%)", "& golden honey" on the front, and "Suitable for vegetarians". Click **Show email** to see the source sentences.
3. **Questions, conflicts:** pick an option for each one.
   - Weight printed as "480g" (front) and "480 g" (back).
   - Email says "sunflower oil only", but the pack lists rapeseed + sunflower.
   - The tagline wording differs from the email ("and" vs "&", missing "!").
4. **Questions, missing info:** choose **Update to 21.2oz**, type the new nutrition values, and type a % for date syrup. The bar reaches 10/10.
5. **Review:** **Generate brief** is locked; hover it to see why.
   - Click a card: the artwork zooms to it and a pop-up shows `old → new`.
   - Press **E** to edit one, **R** to reject one, and **A** to approve the rest.
   - Open **Do not change** and click an item to see it on the pack.
6. **Brief:** click **Generate brief**, then **Download PDF**: change table, Do-not-change list, annotated artwork, Q&A, and the rejected row in the appendix.
