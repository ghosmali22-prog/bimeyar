# Bimeyar: RICH INSURANS car insurance case files

**Live app:** https://ghosmali22-prog.github.io/bimeyar/

A phone-first web app for **RICH INSURANS**. It keeps every customer's policy, vehicle documents, ID scans,
previous policy and payment receipts in one place, makes invoices, and shows which policies expire soon.
Every file is stored in the **owner's Google Drive**. People the owner approves sign in with their own Gmail.
It installs on an iPhone like a normal app (PWA) and works in **English**, **Thai** and **Persian**.

> Changing the code? Read **[CLAUDE.md](CLAUDE.md)** first. This app stores real company data.
> Deploying the backend? Follow **[backend/DEPLOY.md](backend/DEPLOY.md)**.

## New in v5.0: design and liquid glass

- Apple-style design with **liquid glass** (a WebGL lens behind the main surfaces; CSS glass on older devices or with
  Settings → Glass quality: Simple). Default theme Black & Lime; White & Blue, RICH Gold, Graphite; Light / Dark / Auto.
- Five section tabs, always in English/Thai as named: **Motor · Non‑Motor · พ.ร.บ. · Invoices & Receipts · Payment**,
  each with its own address (`#motor` …). The selection pill slides with a spring; drag across the bar for a glass lens.
- Phone: floating glass tab bar (Home · Customers · Smart upload · Search · Alerts).
- Settings → Appearance: theme, accent, text size, spacing, glass sliders, built-in wallpapers or your own photo
  (stored only in Drive `_app/backgrounds`, never in a customer folder). Saved with your account.

## New in v5.1: dashboard and case file

- Dashboard: greeting, three chart cards (Quotations · Payments due · Policies expiring for Motor, Non‑Motor and
  พ.ร.บ.), each opening its own page; numbered customer list with search and status chips.
- Case file: big profile photo, a **customer box saved once for all vehicles** with three customer-level folders
  (ID card, company certificate, Non‑Motor of the customer, Drive folder `00 เอกสารลูกค้า`), vehicles filtered by month,
  the open vehicle highlighted with its folder grid (green = has files).

## New in v5.2: sections and file viewer

- **Motor / Non-Motor / พ.ร.บ.**: searchable people lists → policy cards → View, with Non-Motor kind filters.
  Viewer in a third column on desktop ≥1180 px; full screen on smaller screens; phone list → detail with Back.
- PDFs and full-resolution images with zoom, page / file navigation and copy share link; viewed files stay in memory.
- พ.ร.บ. includes customers' folder-3 files read only; existing insured tools stay under **Records & invoices**.
- **Invoices & Receipts** groups existing RI / PRB invoices by insurance type; invoice creation is unchanged.
  Payment is **Coming soon**; quotations, receipts and instalments are not added.

## What it does (v4)

- **Customers**: cards with a status badge (Active / Expiring within 30 days / Expired / Not set), search by name,
  phone or plate, and filters. At the top: total customers, policies expiring this month, expired.
- **Customer page**: customer details, then month cards → vehicle (plate) cards → the 5 folders (5.1–5.5 inside 5)
  with file counts and thumbnails; add / edit / remove vehicles (1 to 100+ per customer); invoices of that customer.
- **Smart upload**: drop any files without choosing a customer; the AI finds customer (chassis no., plate, insured name),
  vehicle, month and folder; a review list shows everything (editable) before anything is saved.
- **Expiring**: one row per vehicle, sorted by the nearest expiry, grouped: expired / next 7 / next 30 / next 60 days.
- **Invoices**: create an invoice from a customer (everything is pre-filled), A4 PDF with Thai font, saved
  automatically in the customer's payment folder, share or download on the phone, mark as paid, re-generate.
- **AI (Claude, Gemini as backup)**: take a photo of a policy and the app fills in the new customer for you. You check every field
  before anything is saved. On every upload the AI suggests the folder and shows "old value → new value" changes.
- **Team & access** (admin): add people by Gmail as admin, editor (view, upload, edit, AI) or viewer (view only).
- Deletes go to the Drive trash and can be restored for 30 days.
- **This device only** demo mode with sample data, for trying the app without signing in.

## Drive folders (v4)

```
RICH INSURANSE/                         ← the app's root folder in the owner's Drive (found by ROOT_ID, not by name)
  <customer name>/                      ← one folder per customer (details are saved in the folder's description)
    07 July 2026/                       ← month of the contract date ("MM MonthName YYYY", the number is for sorting)
      99-0016/                          ← one folder per vehicle (plate only); the vehicle's data is in its description
        1. กรมธรรม์รถยนต์/
        2. กรมธรรม์ขนส่งสินค้า/
        3. พรบ./
        4. ใบวางบิล/ใบเสนอราคา/           ← also the invoices the app makes (RI-YYYY-NNNN.pdf)
        5. เอกสารตัวรถยนต์/
          5.1 สำเนาทะเบียนรถ/  5.2 สำเนากรมธรรม์เดิม/  5.3 รูปรถ/  5.4 หลักฐานการโอนเงิน/  5.5 หนังสือแต่งตั้ง/หนังสือรับรองบริษัท/
    01_กรมธรรม์/ … 04_หลักฐานการชำระเงิน/   ← v3 folders and v2 loose files: still shown ("Old folders") until moved
```

Every folder is found by a hidden tag (appProperties), never by name. The month and plate folders (with the 5 folders
and 5.1–5.5) are created the first time they are needed. Next year's renewal of the same plate goes into that year's
month folder. File names: `{plate} - {customer}({month}) - {document}.{ext}`, e.g.
`99-0016 - สมมติชัย ทรานสปอร์ต(7) - กรมธรรม์รถยนต์.pdf` (the customer name without บริษัท / จำกัด / …, never the nickname).
Old files are moved with **Settings → Move to new folders** (admin): preview, per customer, only moves, with undo.

## How it works

```
iPhone / laptop (GitHub Pages PWA)
   │  Sign in with Google → ID token (no Drive access in the browser)
   ▼
Apps Script web app "Bimeyar backend" (runs as the owner)
   │  verifies the token, checks the access list, then reads and writes Drive,
   │  makes invoice PDFs (Google Docs → PDF) and calls Gemini
   ▼
Owner's Google Drive → "Bimeyar" folder          Gemini API (key only in Script Properties)
```

| Part | Where |
|---|---|
| Frontend | this repo, branch `main`, served by GitHub Pages |
| Backend | `backend/Code.gs` + `backend/appsscript.json`, Apps Script project "Bimeyar backend" (owner ghosmali22@gmail.com); its `/exec` URL is `API_URL` in `js/config.js` |
| Login | Google Cloud project "Bimeyar", Web OAuth client (`GOOGLE_CLIENT_ID` in `js/config.js`) |
| Data | "Bimeyar" folder in the owner's Google Drive (never in this repo) |
| Script Properties | `ACL` (access list), `CLAUDE_API_KEY` (AI), `GEMINI_API_KEY` (AI fallback), `COMPANY` (invoice details), `INV_SEQ` (invoice numbers), `AI_LOG` (AI usage, no customer data) |

## The AI keys (Claude first, Gemini as backup)

Since v4.4 the backend reads documents with Claude (`CLAUDE_MODEL` = `claude-haiku-5-5` in `backend/Code.gs`, key
`CLAUDE_API_KEY`, from https://console.anthropic.com) and falls back to Gemini automatically (key `GEMINI_API_KEY`).
The keys are stored **only** in Apps Script → Project Settings → Script properties.
They are never in this repo and never reach the browser: the app sends the document to the backend, the backend
calls Claude / Gemini. Get a key at https://aistudio.google.com/apikey. The models are `AI_MODELS` in `backend/Code.gs` (tried in order when Google is busy).

## Data fields

Customer (all optional except the name; old customers simply show "not set"):
name, nameEn, phone, idNo, dob, address, brand, model, year, color, plate, province, vin, engineNo,
insurer, policyNo, policyType, coverage, premium, policyStart, policyExpiry, note (and the old `car` field).
Dates are saved as `YYYY-MM-DD` in the Common Era. Thai Buddhist years (e.g. 2569) are converted to 2026 when read.
The display format (2026 / 2569) is chosen in Settings.

Invoice: number (`RI-2026-0001`, made by the backend under a lock), issue/due date, customer, vehicle, policy,
line items, discount, VAT 7% (optional), paid, status. Saved as a PDF in `04_หลักฐานการชำระเงิน`, with the data
in the PDF file's description.

## Install on phone and laptop

- **iPhone (Safari)**: Share → **Add to Home Screen**.
- **Android (Chrome)**: ⋮ → **Install app**.
- **Laptop (Chrome / Edge)**: the install icon in the address bar.

## Run locally

```bash
python3 -m http.server 8765
# open http://localhost:8765
node tests/invoice-totals.test.mjs   # invoice maths + validation tests
```

No build step and no dependencies: plain HTML, CSS and JavaScript modules.

## Project layout

| File | Purpose |
|---|---|
| `index.html` | App shell (top bar with section tabs on desktop, pills + floating tab bar on phone), look set before the first paint |
| `css/app.css` | v5 design system: tokens per theme / scheme / accent, glass surfaces, phone layout |
| `css/print.css` | Invoice paper preview and print rules (always white) |
| `js/glass.js` | Liquid glass renderer (WebGL) with the CSS fallback |
| `js/tabslide.js` | Sliding selection pill, hover highlight and drag lens of the tab bars |
| `js/appearance.js` | Display settings, themes, generated wallpapers, background photo resize, vehicle card colours |
| `js/app.js` | Screens, sheets, upload, AI review, invoices, settings |
| `js/ai.js` | Prepares files for the AI, cleans the answer, folder suggestion, "old → new" changes |
| `js/validate.js` | Thai phone, Thai ID checksum, dates (BE → CE), amounts, duplicate check |
| `js/invoice.js` | Invoice maths (copy of the backend's) and the invoice layout |
| `js/store-remote.js` | Calls to the Apps Script backend |
| `js/store-local.js` | On-device demo storage (IndexedDB) |
| `js/i18n.js` | English, Thai and Persian text |
| `js/auth.js` | Google sign-in (ID token only) |
| `js/assistant.js` | Plain-sentence search (Ctrl/⌘ K) |
| `js/util.js` | Dates, icons, image compression |
| `js/config.js` | Client ID, backend URL, folder names, version |
| `backend/` | Apps Script backend source and `DEPLOY.md` |
| `tests/` | Node tests for the invoice maths and validation |
| `sw.js`, `manifest.webmanifest`, `icons/` | Installable app. The service worker caches only the app shell, never customer data |

## راهنمای فارسی

- **آدرس اپ:** https://ghosmali22-prog.github.io/bimeyar/
- **فایل‌ها کجا هستند؟** در پوشهٔ «Bimeyar» در Google Drive حساب مالک. هر مشتری یک پوشه با ۴ زیرپوشه دارد. هیچ فایل مشتری روی GitHub نیست.
- **کلید Claude (از v4.4):** فقط در Apps Script ← Project Settings ← Script properties با نام `CLAUDE_API_KEY`.
- **کلید Gemini (پشتیبان خودکار):** فقط در Apps Script ← Project Settings ← Script properties با نام `GEMINI_API_KEY`.
- **به‌روزرسانی backend:** فایل [backend/DEPLOY.md](backend/DEPLOY.md) را قدم به قدم انجام بده.
- **قبل از هر تغییری در کد:** به Claude Code بگو اول فایل CLAUDE.md را بخواند و `git pull` کند.
