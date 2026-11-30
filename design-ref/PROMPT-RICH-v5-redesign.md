# RICH INSURANS (Bimeyar) — v5 redesign + new sections — prompt for Claude Code

Talk to Pejman (the owner) **only in Persian**. Code, commits and comments stay in English.

You are the lead engineer. This app holds **real customer data** of RICH INSURANS. Read `CLAUDE.md` completely before anything else; every hard rule in it still applies, plus the rules below.

Work folder: `C:\Users\Pejma\Projects\bimeyar` (repo `ghosmali22-prog/bimeyar`, branch `main` = live v4.10.0, backend Version 19).
Reference files Pejman puts in `design-ref/` (create the folder if missing, commit it; it contains only fake sample data):
- `design-ref/glass-lab.html` — the approved **liquid-glass renderer** (WebGL refraction shader + CSS fallback). Pejman tuned and approved its "iOS 26" preset. Reuse its shader logic.
- `design-ref/1-dashboard-desktop.png`, `2-dashboard-phone.png`, `3-case-file-phone.png`, `4-motor-desktop.png` — approved layout direction (Figma file: https://www.figma.com/design/mat2ynHXMPCgRLtX3GbgrN).
- `design-ref/rich-logo-transparent.png`, `design-ref/rich-mark-transparent.png` — the logo without background. Copy them to `assets/`.

If any of these files is missing, stop and ask Pejman (in Persian) to put it there.

---

## 0. Non-negotiable safety rules (repeat them to yourself before every phase)

1. **Nothing is ever deleted or rewritten in Drive.** No migration renames, moves or deletes files or folders. New folders are only *created* on first need. Existing data (customers, vehicles, files, file names, invoices `RI-…`, `PRB-…`, their numbers, Script Properties `ACL`, `ROOT_ID`, `INV_SEQ`, `PRB_SEQ`, `DEVICE_SESSIONS`, `PREFS_*`) is never changed by this work.
2. **Data format stays backwards compatible.** Only add optional fields / tags / actions. Old records without the new fields must display correctly.
3. Every phase = its own branch + PR. Before merging anything: `git tag -a v4.10.0-stable` (first phase) / `vX.Y.Z-stable` for later phases, push tags. **Do not merge to `main` and do not deploy the backend yourself** — open the PR, then tell Pejman in Persian what changed, how to test, and the rollback point. (Claude in chat merges and deploys `backend/Code.gs` as a *new version* of the same deployment.)
4. Never put real customer names, plates, policy numbers, barcodes or screenshots in code, tests, prompts or commits (use `99-0001`, "บริษัท ทดสอบ จำกัด").
5. Apps Script requests stay simple CORS (POST, `text/plain`, no custom headers, no upload listeners).
6. Run all existing tests after every phase (`node tests/*.test.mjs`); add tests for new logic. Test in demo mode ("This device only") in **English, Thai, Persian (RTL)**, at **1440px and 390px**, light and dark, before opening the PR.
7. Update `CLAUDE.md`, `CHANGELOG.md`, `README.md`, `APP_VERSION` and the SW `CACHE` in every phase.

### Team rules (shared work with /mbc)
- **Claude Code (you)**: planning, **all design and UI work** (`index.html`, `css/*`, every render function in `js/app.js`, `js/glass.js`, appearance, layout, animation, mobile), final review, PRs.
- **Codex** (MCP `codex`, model `gpt-6-astra`, no fullAuto): backend logic in `backend/Code.gs` (new actions, tags, validation) and its tests, pure helper modules you ask for (e.g. date / month helpers). Give it exact specs and file boundaries.
- **agy**: `gemini-3.8-flash-high` for EN/TH/FA strings in `js/i18n.js` and simple test files; `claude-opus-5-5-high` (fallback `gemini-4-argon-high`) for one **adversarial data-safety review** of each PR diff before you open the PR ("can anything here delete, overwrite, move or leak customer data? can old records break?").
- **Codex and agy must never edit** `index.html`, `css/*`, `js/glass.js`, or the rendering parts of `js/app.js`. They may only propose changes there; you apply them. Never send secrets/keys to agy or Codex.

### Owner decisions to write into CLAUDE.md (replace the old "Design (owner's decision)" section)
- 30 Nov 2026: Pejman asked for a **complete redesign** (Apple-style, minimal, liquid glass). The old "keep the v2 design" rule is retired.
- Default theme **Black + neon lime** (`#C8F53C` on `#050607`); themes switchable; liquid glass on main surfaces.

---

## Phase 1 — v5.0.0 · New design system, liquid glass, app shell, appearance settings

### 1.1 Design system (write new CSS, token based)
- New `css/app.css` written from scratch around CSS custom properties (colors, radii, spacing, type scale, motion). Keep the **invoice paper / PDF / print styles white and unchanged** (move them to `css/print.css` if useful).
- The v4.9/v4.10 generated dark/accent blocks and `tools/dark-theme.py` are replaced by tokens per theme (`html[data-theme]`, `html[data-look]`). Keep the inline pre-paint script in `index.html` (no flash) but read the new prefs. Update `tests/theme.test.mjs` to test the new token sets instead.
- Fonts: `-apple-system, "SF Pro Text", Inter, …` for Latin; **Thai always "Noto Sans Thai Looped"** (looped, every weight); Persian Vazirmatn. Keep the LRM rule for "พ.ร.บ." inside Persian text.
- Look: minimal, soft, generous spacing, large rounded corners (cards 36px, pills 999px), iOS-like motion (spring, 250–400ms), 44px touch targets, 16px inputs.

### 1.2 Liquid glass renderer — `js/glass.js`
Port the shader from `design-ref/glass-lab.html` into a module:
- One full-screen WebGL canvas **behind** the app content (`position:fixed; inset:0; z-index:0`). It draws the wallpaper and, for every element with `[data-glass]`, a refracting glass shape at that element's rect (rounded-rect SDF with the element's real border-radius, bezel bend, chromatic edge, blur, tint, specular rim, corner sparkle, thickness shading, soft shadow). The DOM element itself is transparent; its content sits on top.
- Use it only on **main surfaces**: top bar, section tabs, phone floating tab bar, chart cards, the customers panel, the case file panel, sheets/dialogs, round icon buttons. List rows, folder tiles, table rows use a light CSS frosted style (cheap) so long lists stay smooth.
- Performance: max 16 glass rects drawn (the visible ones, by priority); redraw on scroll/resize/animation/drag only, idle otherwise; pause when the tab is hidden; DPR capped at 2; wallpaper + blur passes re-rendered only when the wallpaper or blur changes. Respect `prefers-reduced-motion`.
- Fallback when WebGL is unavailable or the user chooses "Simple glass": CSS `backdrop-filter` glass (also from the lab). Settings has **Glass quality: Liquid / Simple**.
- Approved default values ("iOS 26" preset): refraction 0.60, bezel 32px, chromatic 0.30, blur 5px, tint white 0.05, specular 0.80, shadow 0.55, thickness 0.85, card corner 36px. Bezel is always ≤ the element's corner radius and ≤ 70% of its half-height (this is what keeps shapes round — do not change that).

### 1.3 App shell
- **Top bar (desktop)**: left = transparent RICH logo (`assets/rich-mark-transparent.png` + "RICH / INSURANS" wordmark, or the full transparent logo) → click opens Dashboard. Center = 5 section tabs, **always these exact labels in every language (not translated)**: `Motor` · `Non‑Motor` · `พ.ร.บ.` · `Invoices & Receipts` · `Payment`. Active tab = lime pill. Right = Search (global), **Drive status chip** (green dot when connected, account name in a tooltip/menu), Language, Settings; keep the v4.8 Lock button.
- Each tab opens its **own page** (hash routes `#motor`, `#nonmotor`, `#prb`, `#invoices`, `#payment`, Dashboard `#home`).
- **Phone**: compact top bar (logo, Drive dot, language, settings), section pills scroll horizontally under it, and a **floating glass tab bar** at the bottom: Home · Customers · (lime +) Smart upload · Search · Alerts. Safe-area insets.
- Old pages: **Files** → Settings → "All files"; **Renewals** → page opened from the expiry chart; **Invoices** → inside "Invoices & Receipts". Nothing is removed from data.

### 1.3b Sliding selection on the tabs (owner request, 30 Nov 2026)
Applies to the desktop section tabs, the phone section pills and the phone floating tab bar (reference: the tab bar in `design-ref/glass-lab.html`):
- The selected tab has **one lime pill that slides** to a newly chosen tab with a spring (≈ `cubic-bezier(.34,1.45,.64,1)`, 450–550ms) and stretches to the new tab's width — it never jumps.
- **Mouse hover**: a soft glass highlight slides under the hovered tab (fades out when the pointer leaves).
- **Press and drag** (mouse or finger) across the bar: the pill turns into a **liquid-glass lens** (a `[data-glass]` element, drawn on top of the bar) that follows the pointer; on release it snaps to the nearest tab, turns lime again and opens that page. A plain tap/click selects directly.
- Keyboard: left/right arrows move the selection; visible focus. Reduced motion: no spring, instant move.
- Glass renderer note: draw glass rects **topmost-first** (later DOM elements on top), so a lens inside the bar is drawn above the bar.

### 1.4 Settings → Appearance (saved per account, same on phone and laptop)
- Theme presets: **Black & Lime** (default), **White & Blue**, **RICH Gold** (gold + dark green of the logo), **Graphite**; Light / Dark / Auto; accent colour; text size S/M/L/XL; spacing.
- **Glass**: sliders refraction, bezel, chromatic edge, blur, tint opacity, specular, shadow, thickness, card corner radius + tint (white / smoked / lime) + "Reset to default"; Glass quality Liquid/Simple.
- **Background**: built-in generated wallpapers (Neon, Aurora, Ocean, Gold, White — generated on a canvas like in the lab, no image files needed) or **"Choose from Photos" / "Choose from Files"** (file input with `accept="image/*"`; on iPhone this offers the photo library and Files). The photo is resized on the device (longest side 2560px, WebP/JPEG ≤ 1.5 MB) and stored in Drive at root → `_app` → `backgrounds` (one file per person, tag `bimeyar='bg'`, owner email hash), never inside a customer folder; replacing it trashes the old one (after the new one is saved). Cached in memory only.
- Backend (Codex): extend `PREF_LISTS` / `prefsSave` with the new whitelisted keys (theme, glass values with min/max clamps, wallpaper id, glass quality); new actions `bgGet` / `bgSet` / `bgRemove` modelled on `avatarGet/avatarSet/avatarRemove` (viewer can read own, editor can set own; size and real-image-bytes checks; rate limit like prefs). Additive only.

PR: `v5.0.0-design-shell`.

---

## Phase 2 — v5.1.0 · Dashboard

Layout as in `design-ref/1-dashboard-desktop.png` / `2-dashboard-phone.png`:
- Header: greeting + date + "N things need your attention"; buttons "New customer", "Smart upload" (lime).
- **Three charts** (left → right; on phone a swipe carousel with dots), each card opens its own page:
  1. **Quotations (ใบเสนอราคา)** — for now only the card with a "Coming soon" state (no logic; the quotation feature is a later separate project).
  2. **Payments due** — keep the existing v4.7 logic (`js/dash.js`: policyStart + payDays), new look: big number, overdue pill, weekly/daily bars.
  3. **Policies expiring** — **all types together**: Motor + Non‑Motor + พ.ร.บ., warning from **30 days** before expiry; big number, "N expired" pill, stacked bar + legend per type; page lists them grouped (expired / 7 / 30 days) — this replaces the old Renewals page.
- **Customers** panel (main): header with count, search, filter chips (All / Expiring / Expired), add button.
  - List rows **numbered 1, 2, 3 …** then profile photo (existing v4.10 avatars; tap the big photo in the case file to change it), name, sub-line, status pill.
  - Case file: big profile photo with camera badge, name, chips (vehicles count, contact nickname, phone).
  - **Customer box — saved once for all vehicles**: customer data + **customer-level folders**: `บัตรประชาชน · ID card`, `หนังสือรับรองบริษัท` (company certificate), `Non‑Motor (customer)`. Do NOT duplicate these per vehicle.
  - Vehicles list: the **selected vehicle card is clearly highlighted** (lime border + soft glow + tinted fill); others are calm.
  - Folder tiles: **a folder that contains files is green** (green tint, green icon, green count badge); empty folders are dim with a grey "0".
- Backend (Codex), additive: customer-level folder inside the customer folder: `00 เอกสารลูกค้า` (tag `bimeyar='cdocs'`) with sub-folders tagged `bimeyar='cslot'`, `slot` = `id` (สำเนาบัตรประชาชน), `cert` (หนังสือรับรองบริษัท), `nm` (Non‑Motor ของลูกค้า). Created only on the first upload into them. `upload` / `moveFile` accept `cslot`. Existing ID / certificate files stay where they are (shown in their current folders); the user may move single files with the existing move flow.
- Smart upload / AI: an ID card or a company certificate goes to the customer-level folder, not to a vehicle.

PR: `v5.1.0-dashboard`.

---

## Phase 3 — v5.2.0 · Section pages (Motor, Non‑Motor, พ.ร.บ., Invoices & Receipts, Payment) + inline viewer

Clean and minimal (see `design-ref/4-motor-desktop.png`). Same pattern for Motor, Non‑Motor and พ.ร.บ.:
1. Left: numbered list of customers that **have that insurance type** (search inside).
2. Tap a customer → their policies of that type (cards: plate, insurer, class / type, period, premium, status, file chip with **View**).
3. **View** opens the file **inside the app**, full quality, no download: PDFs rendered with pdf.js (cdnjs, exact pinned version) at device pixel ratio, page navigation, pinch / button zoom, swipe between files; images at full resolution with zoom. Files are fetched through the backend as now; nothing is saved to the device. Keep the existing "copy share link" button.

**How a file knows its type** (additive tags, Codex + you):
- New optional file tag `appProperties.ptype` = `motor` | `nonmotor` | `prb`, and for non-motor `nmtype` = `carrier` (ความรับผิดของผู้ขนส่ง), `cargo` (สินค้าที่ขนส่งภายในประเทศ), `fire` (อัคคีภัย/ทรัพย์สิน), `pa` (อุบัติเหตุส่วนบุคคล), `liability` (ความรับผิดต่อบุคคลภายนอก), `other`.
- Set at upload: the AI suggests ptype / nmtype on the review screen; the user can change it before saving.
- Existing files are **not rewritten**: their type is derived in code — vehicle folder `1` → motor, `2` (กรมธรรม์ขนส่งสินค้า) → non-motor (carrier by default), `3` → พ.ร.บ., พ.ร.บ. section files → พ.ร.บ.
- A พ.ร.บ. uploaded inside a customer's vehicle must also appear in the พ.ร.บ. page (show it from its vehicle folder 3; the existing import tool still only *copies*, never moves).
- **Non‑Motor** policies linked to a vehicle (carrier, cargo) live in that vehicle's folder `2`; customer-level ones (fire, PA, liability, other) in the customer-level `nm` folder. Non‑Motor page has small filter chips per nmtype.
- Non‑Motor fields to read and show (from a real Viriyah carrier's-liability policy; header "กรมธรรม์ประกันภัยความรับผิดของผู้ขนส่ง"): policy no. (`…/POL/…` format), insured name + address, vehicle type / brand / plate / chassis / engine, period start → end (16:30), limits (total, per claim, per vehicle, delay), deductible note, rate, net premium, stamp duty, VAT 7%, total, broker, contract date, issue date. Pages 2+ are conditions — keep the file, don't extract them.
- **Invoices & Receipts** page: shows the **existing** invoices (RI-…, PRB-…) in the new design with tabs Motor / Non‑Motor / พ.ร.บ.; creating invoices works exactly as today. **Do not build quotations, receipts or instalments now** — Pejman will plan that as a separate project.
- **Payment** page: an empty, nice "Coming soon" page.

PR: `v5.2.0-sections`.

---

## Phase 4 — v5.3.0 · AI fixes

1. **Wrong insurance month (bug).** Root cause: `ymOf` uses `contractDate` before `policyStart` (`backend/Code.gs` `ymOf`, `js/vehicles.js` `ymForVehicle`, lines using `ymOf(c.contractDate, c.policyStart …)`). Thai motor policies run one year and expire at 16:30 on the date in the policy, so renewals follow the **coverage start date (วันเริ่มคุ้มครอง)**. New rule everywhere (one shared helper, tested, BE→CE safe): month = `policyStart`, else `contractDate`, else the day added.
   - **Existing month folders are not moved automatically.** Add an admin tool "Check month folders": read-only list of vehicles whose folder month ≠ policyStart month, with a per-row "Move" (existing safe move + undo) — Pejman decides.
2. **Claude first, Gemini only with permission.** Today `aiExtract` / `aiChain` fall back to Gemini silently. Change: try Claude (`CLAUDE_MODEL` = `claude-haiku-5-5`) with the existing retries; if Claude still fails, the backend returns `{ ok:false, code:'claude_failed' }` and **does not** call Gemini. The app then asks **every time**: "Claude isn't responding right now. Try again with Claude, or use the free Gemini key this time?" → buttons **Try Claude again** / **Use Gemini this time** / Cancel. Only after the tap the request is re-sent with `allowGemini:true` for that one request. No "always" option. Log usage without customer data.
3. AI also suggests `ptype` / `nmtype` and the customer-level slot (ID card / certificate) — always shown on the review screen first; the AI never saves by itself.
4. Make the leftover text `ai.slowHint` neutral (no "Google is busy").

PR: `v5.3.0-ai-fixes`.

---

## Phase 5 — QA and hand-over
- Full test run, adversarial review by agy Opus on the whole v5 diff, fix findings.
- Check on a real phone size (390×844) and laptop (1440×900), EN / TH / FA, every theme, Liquid and Simple glass, with 60+ demo customers (performance must stay smooth).
- Write `backend/DEPLOY.md` steps for the new backend version and the rollback (previous version number + frontend `*-stable` tag).
- Send Pejman a short Persian summary per PR: what's new, how to test, rollback point.

## Out of scope for this prompt (do not build)
Quotation logic, receipts, instalment payments, the Payment section content. Pejman will plan these separately in detail.
