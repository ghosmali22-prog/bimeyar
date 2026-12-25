# Changelog

## v6.2.0 — source files in the bill, net income, quotations, "not renewed"; needs backend Version 35

- **Bill builder**: the files a bill is made from stay visible in a bar; a file opens next to the bill (desktop) or full
  screen with "Back to the bill" (phone) and never resets a field. Their ids are kept in the bill record (optional `src`).
  A file of this device that is gone after a refresh keeps its name with "Choose again".
- **Automatic bill draft**: encrypted (AES-GCM, non-extractable key, IndexedDB `bimeyar-draft`), this device and this
  account only, 7 days, deleted at sign-out. "Continue" asks the server first (`billDraftCheck`) whether the bill already
  has a number, so no second number is used.
- **Net income per sale (owner + admins only)**: one record per vehicle and policy year (`root/_app/incomes`), typed by
  hand; totals per month and year on the Payment page; warning when the same policy + year is entered twice; edits and
  deletes can be undone. Other roles get nothing: no data, no id, no feature flag (`tests/income.test.mjs`, every action).
- **Prospects and quotations (ใบเสนอราคา)**: `root/_app/prospects` + `root/_app/quotes`, numbers `QT-<BE year>-0001`
  (`QT_SEQ`). One price or several insurers compared (no grand total), validity 30 days (editable), no bank data, PDF.
  "Convert to customer" checks name / phone / LINE / plate, then links or creates; never a half or double customer.
  Dashboard: expired offers that still wait for a decision; "not bought" 30 days before the anniversary.
  Convert asks for one start date per type (Motor, Non-Motor, พ.ร.บ.). Linking to a customer whose file does not have the
  plate asks "Add this vehicle too?"; nothing else of the customer changes and no vehicle is made twice.
- **"Not renewed" (ไม่ต่ออายุ)**: a button on every expired / soon (30 days) row of "Policies expiring", also for พ.ร.บ.
  records without a vehicle, with an optional note. Only that insurance leaves the home card, the counters, the list, Alerts
  and the optional daily e-mail; the vehicle's other insurances stay. It moves to Quotations → "Previous customers" (linked
  to the same customer and vehicle, no copy), with a reminder every year 30 days before the anniversary of the end date,
  a quotation from the row, "Still did not buy" and "Take back". A newer policy of the same car and type ends it by itself.
  Only a small mark is saved (`root/_app/lapses`): no policy, date or file is changed.
- **Live updates**: prospects, quotations and marks reach other people within seconds. Net income never causes any news.
- BL / RI / PRB numbers and saved bills are unchanged. New data is optional: older versions simply ignore it.
- Tests: `billdraft`, `billsource`, `income`, `quotes`, `lapses`, `money-texts`, `compat-v611` (the v6.1.1 app with this backend).

## v6.1.1 (2026-12-25) — plate search everywhere, one page for the end dates (frontend only, backend stays Version 34)

- **Magnifier at the top**: a plate in any spelling (99-1234, 991234, "99 1234", a part of it, Thai letters) shows the
  vehicle with its customer first, then only that vehicle's files; a click opens that vehicle. Other searches unchanged.
- Plate search in any spelling also in the customer picker, the invoice list (invoices and bills) and the พ.ร.บ. records.
- **"Policies expiring"**: the list "Insurance end dates" left the home page. The card (and its arrow, types and
  "expired") opens the renewals page with that filter: type, and expired / next 30 days / all. Expired come first, then
  the nearest date. "To check" is on this page only. The whole row opens the vehicle.
- Tests: `ask`.

## v6.1.0 (2026-12-25) — faster, live updates, separate policies, plate search; needs backend Version 34

- **Plate search**: a plate (any spelling, also a part of it) shows only the matching vehicle(s) with the customer's
  name; a click opens that vehicle. Search by name is unchanged.
- **Separate policies per vehicle**: Motor, Non-Motor and พ.ร.บ. each have their own number, insurer, start, end and
  premium (new optional fields, old records unchanged). A พ.ร.บ. / Non-Motor file fills only its own fields, in any
  order of files. Next year's พ.ร.บ. is a new record; when it is not clear, the app asks.
- **End dates on the home page** for all three types, with a filter; records with missing or mixed dates are listed to
  check and never changed by the app.
- **Speed**: the app opens with one request (`boot`); the list is read with one Drive query instead of ~35 calls; after
  a save only the changed record is updated, the whole list is not loaded again.
- **Saving in the background** with a small "saving…" state; a failed save keeps everything typed (Try again / Open the
  form). Uploads run 3 at a time with a state per file; only the failed file is sent again and nothing is saved twice.
  Closing the page with unfinished work gives a warning.
- **Live updates**: changes made by others appear within about 12 seconds, never while a form is open.
- **Two people, one record**: if the same field was changed by somebody else, both values are shown to choose from.
- Backend: `boot`, `sync`, `vehicleFolders`, one shared marker `changed()` / `CHANGES`, `checkBase`, `uid`. No new
  scopes. The v6.0.1 app works with it. New Script property `CHG_N` (made by the app, a counter).
- Fixed: in Persian the number of "vehicles in another month" was shown as "ناعدد".

## v6.0.1 (2026-12-20) — "public link removed" in Trash & History; needs backend Version 33

- `unshareFile` writes one history line (kind `unshare`, type `file`, with the caller's role) whenever a public link
  was really removed, so a Staff person removing a link shows up in the owner's Staff history. The line has no
  Restore (`extra.norestore`): making a file public again is done on purpose with "Share link". Staff may still
  remove a link (it only reduces exposure); creating one stays refused (`STAFF_DENY`).

## v6.0.0 (2026-12-19) — Staff role, Staff history, daily backup; needs backend Version 32

- **New role "Staff"** (Settings → Team & access). Same rights as Editor (view, upload incl. Smart upload, edit
  customer / vehicle info, move or rename ONE file, พ.ร.บ. upload / edit / invoice, make bills fully incl. Paid), but:
  no public share links (`shareFile`, `prbShare`) and no Edit with AI (`aiEditApply`, `aiEditUndo`): `STAFF_DENY` in
  Code.gs. Admin-only stays admin-only (delete / restore, move / rename tools, number swap, Team, bank & bill
  settings, counter resets). Admin / Editor / Viewer are unchanged.
- **Hidden fields are never sent to Staff**: `doPost` passes every Staff response (except `me`, `billSettingsGet`,
  `getSettings`, `listMySessions`, `prefsGet` = the company's / caller's own data) through `staffRedact`, a deep walk
  that also opens JSON strings. Script property `STAFF_HIDE` (admin checkboxes, `staffHideGet` / `staffHideSave`):
  default hidden = phone, email, LINE ID, other contact, ID number; visible = address, note.
  Staff writes drop hidden keys (a Staff save can never clear a value they cannot see); only a NEW customer may be
  created with them (write-only). Files and ID-card scans stay visible.
- **New optional customer fields** `email`, `lineId`, `contact2` (form group "Contact"; not read by the AI).
- **Bills**: the bill paper prints only the customer's name + address; the phone on it is the company's own (Bill
  settings), so a Staff bill shows no customer contact data. Old RI invoice JSON is redacted like everything else.
- **Trash & History**: new lines for uploads, new customers, new bills (Restore = soft delete) and Paid / Unpaid
  (Restore = the old status, exactly); every line carries `role`; "Everyone / Staff only" filter; Staff chip.
  `STAFF_LAST` → owner's dashboard button "New work by Staff" until History is opened (per device).
- **Daily backup (owner)**: Settings → Backup. Trigger `dailyBackup` 03:00 Bangkok (on/off from the app, no new
  scope), root/_app/backups/backup-YYYY-MM-DD.json (`bimeyar='backup'`, `day`, `at`): customers, vehicles, file
  details, bill records, พ.ร.บ., bill settings, ACL, counters. Never file bytes, keys, sessions, prefs. Newest 30
  kept; older backup files go to the Drive trash (`backupTrash` checks tag + parent; the only new trash exception).
  "Preview & restore": per-field differences now → backup; Restore merges only ticked fields (never `no`, bills,
  settings, counters, never moves files), all or nothing when something changed meanwhile, ONE history line (undo).
- Tests: `staff` (canary over EVERY action as Staff, role matrix, crafted writes, history, backup), `billstatus`
  (Paid restore), `billdelete`. **Rollback**: FIRST set every Staff person to Viewer (Version 31 does not know `staff` and would let it pass every role check), then tag `v5.8.1-stable` + backend Version 31. Version 32 refuses any unknown role.

## v5.8.1 (2026-12-19) — delete a bill (admin), backend Version 31

- **New: "Delete bill"** (admin only) in the saved-bill window (footer, next to the number; icon only on phones) and
  as a trash button on each bill row of Invoices & Receipts. The confirm shows the bill number and the net payable;
  a Paid bill gets a red warning ("delete it only if it was made by mistake"), a partly paid bill a softer one.
- **Soft delete only (v5.6 rule)**: `billDelete` (admin, enforced in Code.gs) tags `del='1'` on the bill record JSON,
  every PDF of its number (main + instalments) and its `billsc` shortcuts. Never the Drive trash, nothing removed.
  The bill disappears from Invoices & Receipts, the customer panel and the vehicle files; `billGet` / `billStatus` /
  `billSave` refuse it (`deleted`). PDF links shared "anyone with the link" are switched off.
- **History**: ONE line "Bill BL-… deleted" (written before anything is hidden) holds every hidden item in
  `extra.ops`; one Restore in Trash & History (owner) brings the record, PDFs and shortcuts back together.
  The PDFs/shortcuts are tagged first and the record last, so a Drive failure halfway leaves the bill listed and a
  second Delete finishes it.
- **Numbers are never reused**: deleted bills still count (`billRecordsAll` includes them) in `BL_SEQ` and
  `BL_TEST_SEQ`; `blSeqReset` stays refused while a deleted BL bill exists.
- `me.bdel = 1` (Version 31): the app shows Delete only when the backend has `billDelete`; with Version 30 it is hidden.
  Demo mode ("This device only") has the same delete + restore.
- Tests: `node tests/billdelete.test.mjs` (admin-only via the API, soft delete, hidden in lists, restore, numbering in
  both series, history-first, failure halfway) + `node tests/billdelete-local.test.mjs` (demo store).
- **Rollback**: tag **`v5.8.0-stable`** + backend **Version 30** (bills hidden by v5.8.1 stay hidden in lists, since
  `listAll` already skips `del`; restore them first in Trash & History if needed).

## v5.8.0 (2026-12-18) — "Download as…" on every file, backend Version 30

- **New: "Download as…"** in the full-screen / docked viewer toolbar, the file window (next to Download), the พ.ร.บ.
  file window and as a small button on every convertible file tile (bottom corner of the thumbnail; on hover on
  desktop, always on phones). Only the formats that make sense for that file are offered, each with one honest line:
  - PDF → **JPG** / **PNG** (every page; one page = one picture, several pages = one ZIP `name - p01.jpg`…),
    quality Normal (200 DPI) or High (300 DPI). Exact look. Max 100 pages.
  - PDF → **Word: exact look** (each page is a picture in the .docx, page size = the PDF page). Not editable.
  - PDF → **Word: editable text** (needs Version 30): Google copies the PDF with Thai OCR and exports .docx.
    **Layout may break**: columns, tables, logos and stamps move or disappear; OCR may misread Thai.
  - Picture → **PDF** (A4, fitted, phone rotation applied), JPG ↔ **PNG** (see-through parts turn white in JPG;
    photo info such as GPS / date is removed). HEIC opens only where the browser can read it (Safari).
  - Word (.docx/.doc/.odt/.rtf) → **PDF** (needs Version 30): converted by Google; fonts / spacing may change a little.
- Browser conversions run on the device (pdf.js 4.10.38 already pinned with SRI, canvas, the app's own ZIP writer and
  a small JPEG-only PDF writer): nothing is uploaded and nothing is saved on the device. Progress with Cancel. Phone:
  "Save" opens the share sheet (it needs a fresh tap); desktop downloads at once.
- **Backend Version 30 (add-only)**: `convertFile` (viewer; customer files via `assertFile`, พ.ร.บ. files via
  `prbAssertFile`; deleted files refused; max 20 MB; 30 per hour per person). It copies the file as a temporary Google
  Doc into root → `_app` → `tmp` (`bimeyar='tmp'`, made by the first conversion), exports PDF / DOCX and moves the copy
  to the Drive trash at once (`convTrash`: only files tagged `tmp` + `conv='1'` directly in that folder; leftovers older
  than 1 hour are swept). The original file is never written. `me` returns `conv: 1`; without it (Version 29) the two
  Google formats are simply not offered. No new OAuth scope (no `setup` run needed).
- Tests: `tests/convert.test.mjs` (menus, names, caps, PDF xref offsets, .docx parts, wiring, every text has a note),
  `tests/convert-backend.test.mjs` (fake Drive: tmp only, trashed at once, original unchanged, refusals, sweep, rate
  limit); `softdelete` allows the one guarded `convTrash` line. Real headless-Chrome run: outputs checked with
  pypdf / python-docx / Pillow (EN/TH/FA, 1440 px and 390 px).
- CLAUDE.md "Current deployment" cleaned up (frontend line was still v5.6.2; backend rollback list).

## v5.7.0 (2026-12-18) — bill reads the policy from the customer's saved files (no backend change)

- **Why v5.5.1's "saved policy" was not visible**: it listed only files of the row's exact vehicle record in folders
  1 / 5.2, so "vehicle #1" rows, earlier months, v3 folders and other folders showed nothing (only the upload button).
  A bill opened from an older month's vehicle card also fell back to the newest vehicle.
- **New in the bill form: "Policy from saved files"**: every PDF / photo of the customer, grouped by vehicle (every
  month) and folder, then customer documents, old v3 folders and other files (bills never listed). The newest policy
  of each bill vehicle is ticked; preview with the eye (full-screen viewer, memory only); "For vehicle" per file, so
  several vehicles of one insurer each use their own policy. "Read with AI" = one read per vehicle, Claude first,
  Gemini only after asking (as before); AI fields stay marked until checked. "Upload from computer" stays per row.
- **Fixes from the real test**: after "Mark as paid" the undo button said "Unpaid" in Thai / Persian (same word as the
  status) → now "Undo paid", and the row shows "Saving…" while Apps Script answers. The customer panel's Invoices
  box now lists the customer's BL bills too (it showed only old RI invoices).
- **Review fixes (Codex gpt-6.3-astra)**: Export waits while the AI is filling the form (the PDF and the saved record
  come from one snapshot); deleting a vehicle row unticks the files picked for it; the suggested policy is the row's
  own record first (a 2025 bill never gets the 2026 policy); the bills list never drops a good answer on a redraw;
  "Mark as paid" refreshes the lists even if the sheet was closed meanwhile; uploads above 8 files are refused (the
  backend reads 8); "Saving…" also for "All paid"; the picker keeps its scroll and uses cached thumbnails; the panel
  asks for the customer's own bills when the shared list is cut at 500.
- **Final review fixes (Codex gpt-6.3-astra)**: amounts typed with Thai / Persian digits are saved as the PDF shows
  them (they were saved empty); the PDF, the saved record and the "saved" mark come from one copy of the form; another
  vehicle's policy is never put on the only row by itself; two records of one plate keep their own policies and show
  their month in "For vehicle"; no vehicle can be added while the AI reads; a bill made from "vehicle #1" can be made
  again without reloading; a bill reopened while "paid" is saving waits for it; picker thumbnails stay after reopening.
- Frontend only (`js/billpick.js`, `js/billui.js`, `js/app.js`, `css/bill.css`, i18n). Live backend Version 29 unchanged.

## v5.6.2 (2026-12-18) — second review fixes, backend Version 29

- **Lock screen**: if the app locked itself (15 min) while a confirm box was open (Restore, plate change…), the sheet
  behind it was drawn again over the lock screen. Now nothing continues after a lock / sign-out.
- **Public links**: a file hidden again by a Restore (restore of a restore) kept its "anyone with the link" access, and
  a delete looked only at the first page of permissions. Now every hide removes it, on every page.
- **Share vs delete**: "Share" now runs under the same lock as delete, so a file deleted at that moment is never made public.
- **Vehicle #1**: a form still open on "vehicle #1" after it was deleted (or saved in another window) no longer creates
  a vehicle; it asks to reload.
- **Trash & History**: "Show older" works (it repeated the first page after 150 lines).
- **พ.ร.บ.**: after a Restore of a พ.ร.บ. row / insured, the section shows the fresh list.
- **Duplicates / delete vehicle**: if the vehicle got a new file meanwhile, the app says the files moved but the vehicle
  stayed (it no longer says "hidden").
- **Deploy Apps Script Version 29 on the existing deployment (New version, same /exec URL).** No new scopes.

## v5.6.1 (2026-12-18) — review fixes, backend Version 28

- **Speed**: since v5.6.0 the check "is this item hidden?" made one Drive call per folder when the app loaded the list
  (about 7 per customer; thousands for a big list, risk of the Apps Script time limit). Now the app's folders are read
  once per request (one listing per folder type). Same result, far fewer calls.
- **พ.ร.บ.**: the Delete buttons are admin-only (the backend already refused editors); texts no longer say "Drive trash".
- **Trash & History**: replaced profile photos / backgrounds / layouts are no longer listed (kept in the history file).
- Deleting "vehicle #1" writes its history line first (like every other delete), so it can always be restored.
- **Deploy Apps Script Version 28 on the existing deployment (New version, same /exec URL).** No new scopes.

## v5.6.0 (2026-12-18) — vehicle edit fix, safe delete, Trash & History, backend Version 27

- **Fix: Edit made a second vehicle.** Cause: editing "vehicle #1" (kept in the customer details) created a vehicle
  record; when its plate or month differed (or it was later renamed / month-moved), vehicle #1 showed again and could
  not be deleted. Now the customer gets the optional marker `legacyHidden` (= the new record id, or '1' when deleted)
  and vehicle #1 stays hidden. The customer details are never changed otherwise.
- **Plate change** asks first and renames ONLY the plate folder (never the files). A corrected start date that belongs
  to another month: the app asks (admin) and moves the SAME folder (`vehicleMonthMove`, files untouched, undo).
  A new vehicle's month now follows the start date until a month is picked by hand.
- **Soft delete only** (admin): customers, vehicles (also vehicle #1), files, พ.ร.บ. rows/insured get the tag
  `del='1'` (+ `delAt`, `delH`) and vanish from every list and action; their Drive folders and files stay. Nothing in
  the app sends customer data to the Drive trash any more (replaced profile photos / backgrounds / layouts are tagged
  too). Only the two temporary Google Docs of the old invoice PDF builder are still trashed right after use.
- **Trash & History** (Settings, OWNER ONLY, enforced in Code.gs = the script owner, no email in the code): every
  delete, edit (old → new), move, merge and restore, newest first, one line each, simple search, one Restore button.
  A restore is itself a line that can be restored. If a field changed again later, both values are shown and the owner
  chooses. History = JSON per month in root/_app/history (Drive only).
- **Find duplicate vehicles** (admin): same customer + same plate side by side, choose the one to keep, preview, then
  the files move into the same folders of the kept vehicle (names unchanged) and the empty duplicate is hidden
  (`vehMerge`). **Delete vehicle** (admin) offers to move its files to another vehicle first.
- Backend: `histList` / `histRestore` (owner), `vehMerge` (admin); delete actions now need admin. **Deploy Apps Script
  Version 27 on the existing deployment (New version, same /exec URL).** No new scopes.

## v5.5.1 (2026-12-03)

- Normalize insurer Unicode, legal suffixes and punctuation; match optional Thai/English aliases in Bill settings. Unmatched vehicle/AI names ask for confirmation instead of blocking.
- Read saved policies from the same vehicle's folders 1 and 5.2, newest upload preselected, through the existing Claude-first / ask-before-Gemini flow. Manual uploads remain available.
- Block company bill exports when an amount is entered without the net premium needed for 1% withholding. Personal bills retain the warning.
- Backend: add-only optional insurer aliases. **Deploy Apps Script Version 26 on the existing deployment before merge.** No new scopes, setup run, or file-read action.

## v5.5.0 (2026-12-03) — new bills (ใบแจ้งหนี้ / ใบวางบิล), backend Version 25

- **New Motor bill** (model 2, A4, Thai): form + live preview, company / personal (1% WHT), up to 6 instalments and
  per-instalment bills (`-k`), all maths in integer satang (`js/bill.js`, tested). Layout editor (move, A−/A+, hide,
  edit wording, undo, reset); the last edit of a bill type becomes the person's default (`billLayoutSave`).
- **Preview**: Fit page (default) / Fit width / 100 % + full screen; the editor works at every zoom. Phone: fit width.
- **Export** PDF (vector text, harfbuzz shaping) / PNG / Word. Every export saves the bill: `BL-{BE year}-NNNN`
  (`BL_SEQ`, numbers never reused, trashed bills count), record JSON in `_app/bills`, ONE PDF per number in the vehicle's
  folder 4 (updated in place) + shortcuts in the other vehicles' folders. Test series `TEST-BL-…` via `BL_TEST_CID`.
- **Paid**: whole bill or each instalment (`billStatus`); status pill in the bill and the Invoices list.
- **AI read** (`billAiRead`): fills a row from a policy (net / stamp / VAT / total, policy no., period, plate, insurer,
  insured). Claude first; when Claude fails the app asks every time (retry / Gemini once / cancel). Marked fields until
  edited; nothing saved before Export. Unknown insurer → admin can add it to the insurer table.
- **Bill settings** (Settings): bank accounts (import box, default), issuer, VAT / credit / reminder / instalments,
  insurer table; admin "Reset counter" (`blSeqReset`, refused while any BL bill exists, also in the trash).
- **Old invoices**: creating RI-… / PRB-… invoices and the RI "Edit" are removed in every section; existing ones stay
  listed, viewable, downloadable and can be marked paid. Non-Motor and พ.ร.บ. get the new bill later.
  "Company details" in Settings is now labelled "for old invoices".
- **Cache**: SW cache `bimeyar-v5.5.0`; every bill JS / CSS / font / harfbuzz file is in the network-first shell
  (`tests/sw-shell.test.mjs`). `serve.py` = local no-cache dev server.
- **Backend Version 25** (add-only; v5.4.0 keeps working with it): bill settings / layouts / save / list / get / status /
  counter reset (Version 24) + `billAiRead` (shared transport with `aiExtract`, which is unchanged). No new scopes.
  Rollback: tag `v5.4.0-stable` + Version 23.

## v5.2.0 (2026-11-30) — section pages and inline viewer

- **Motor / Non-Motor / พ.ร.บ.** (`#motor`, `#nonmotor`, `#prb`): numbered people list with search, Non-Motor chips
  per policy kind → policy cards → View. Desktop ≥1180 px: viewer docked in a third column; smaller: full screen.
  Phone: list screen → detail screen with Back. Demo data includes Non-Motor samples.
- **Optional insurance tags**: `ptype` (`motor|nonmotor|prb`) and `nmtype` (`carrier|cargo|fire|pa|liability|other`),
  edited through "Insurance type" / "Kind of Non-Motor policy" in the file sheet. Without tags, vehicle folders
  1 / 2 / 3 mean Motor / Non-Motor carrier / พ.ร.บ., customer `nm` means Non-Motor other, and v3 `policy` folder +
  type `policy` means Motor (`kindOf` / `nmKindOf` in `js/sections.js`). Existing files are never automatically re-tagged.
- **พ.ร.บ.** shows insured rows and customers' vehicle-folder-3 files read only (never moved or copied); a customer
  with the same name as an insured shares one entry. The chosen insured's old table, invoice creation, share and delete
  tools stay under **Records & invoices**.
- **Invoices & Receipts**: existing RI and PRB invoices under Motor / Non-Motor / พ.ร.บ. tabs (`invKind`: read-only
  policy-class / item-line classification; PRB invoices always พ.ร.บ.). Creation unchanged; no quotations, receipts or
  instalments. **Payment**: "Coming soon".
- **Viewer** (`js/viewer.js`): pdf.js **4.10.38** from cdnjs with SHA-384 fetch integrity (`PDFJS_SRI`); blob module
  and module worker via `workerPort`, `Promise.withResolvers` polyfill, eval and XFA disabled. PDF pages at device pixel
  ratio (canvas capped at 16 M pixels), page navigation, button / pinch / ctrl+wheel / double-tap zoom, swipe / arrows
  between a person's files; images at full resolution. Backend `getFile` / `prbGetFile`, memory only, file object URLs
  revoked; SW never caches cdnjs or customer files. Browser PDF fallback uses an `application/pdf` blob. Copy share link
  kept (`shareFile` / `prbShare`, cloud + editor); phone Back closes the full-screen viewer.
- **Backend Version 21 (pending deploy)**: `upload` writes valid tags only; `updateFile` changes them only when sent
  ('' removes them for folder fallback), never on invoices; `toFile` returns them. Same deployment / URL, no new scopes.
  v5.1.3 works with Version 21; v5.2 works with Version 20 using folder fallback, so frontend can go first.
  Rollback: `v5.1.3-stable` (create on `main` before merge) + Version 20.
- `APP_VERSION` **5.2.0**, SW cache `bimeyar-v5.2.0`; shell adds `js/sections.js` and `js/viewer.js`.
  Tests: `node tests/sections.test.mjs` (classification, grouping and backend tag persistence / compatibility).

## v5.1.1 (2026-11-30) — photo wallpapers

- The owner's photos in `assets/wallpapers/` are built-in wallpapers next to the generated ones: **Sky, Meadow, Moss
  layers, Moss tiles, Glowing forest** (`wall` ids `sky`, `meadow`, `moss-layers`, `moss-tiles`, `glow-forest`,
  whitelisted in `js/appearance.js` and `backend/Code.gs`). "My own photo" and Neon etc. stay.
- Default per theme: Black & Lime = Moss layers, White & Blue = Sky, RICH Gold = Meadow, Graphite = Glowing forest.
- Drawn "cover" (centre crop) into the glass wallpaper; loaded only when chosen, kept in memory, in the service-worker
  app-shell list; Settings → Background shows the `-thumb` pictures.
- Readability: the average brightness of the drawn photo decides a soft dark veil (dark scheme) or light veil (light
  scheme), also for your own photo; text straight on the wallpaper gets a soft shadow.

## v5.1.0 (2026-11-30) — dashboard and case file as in the approved design

- **Dashboard** (`design-ref/1-dashboard-desktop.png`, `2-dashboard-phone.png`): time-based greeting with the first name,
  date and "N things need your attention"; New customer + Smart upload. Exactly three equal chart cards, each opening its
  own page: **Quotations** (Coming soon, `#quotations`), **Payments due** (this month, overdue pill, Now + weekly bars;
  page `#payments` grouped overdue / 7 days / later, "Paid" kept), **Policies expiring** (Motor + Non‑Motor + พ.ร.บ.
  within 30 days, expired pill, stacked bar + legend; the Renewals page now lists all three types grouped expired /
  7 / 30 days). Phone: swipe carousel with dots.
- Removed from the dashboard: the title, the overdue chip, the wide payments chart, the four stat cards (storage numbers
  moved to Settings → All files) and the filter row.
- **Customers panel**: count, search, All / Expiring / Expired chips, round +; rows numbered, no file count.
- **Case file**: big profile photo with camera badge (tap to change), name + status pill, chips (vehicles, nickname,
  phone), "…" menu (total files, folder size, policy expiry, invoice, camera, AI), edit, Upload file. **Customer box**
  "saved once for all vehicles" with the customer details and three **customer-level folders** (ID card, company
  certificate, Non‑Motor of the customer). **Vehicles N** with month chips as a filter; one list of vehicle cards with
  type chips (Motor / Non‑Motor / พ.ร.บ.); the selected one is open with a lime border and the folder grid (3 columns,
  2 on the phone); folders with files are green with a count, empty ones dim. Phone: the case file is its own screen with
  "‹ Customers".
- Smart upload / AI: an ID card or a company certificate is suggested for the customer-level folder (shown on the
  review screen first; the folder can be changed).
- **Backend (additive, same Version 20 as v5.0)**: customer folder → `00 เอกสารลูกค้า` (`bimeyar='cdocs'`) → `cslot`
  folders `id` / `cert` / `nm`, created only by the first upload / move into them; `upload` / `moveFile` accept `cslot`;
  `list` returns `cslot`; the move tool and Edit with AI never move those files. Existing files stay where they are.
- Tests: `tests/cslot.test.mjs` (new), `tests/dash.test.mjs` (greeting, this month, expiring of all types).

## v5.0.0 (2026-11-30) — new design system, liquid glass, app shell

- **Complete redesign** (owner's decision, retires the "keep the v2 design" rule): Apple-style, minimal, token-based CSS
  (`css/app.css` written from scratch). Default theme **Black & Lime** (`#C8F53C` on `#050607`); presets **White & Blue**,
  **RICH Gold**, **Graphite**; Light / Dark / Auto; accent colour; text size; spacing. Large corners (cards 36 px),
  spring motion (250–400 ms), 44 px touch targets, 16 px inputs. Thai always Noto Sans Thai Looped, Persian Vazirmatn.
- **Liquid glass** (`js/glass.js`, ported from the approved glass lab, "iOS 26" preset): one WebGL canvas behind the
  app draws the wallpaper and a refracting glass shape for each main surface (top bar, section tabs, phone tab bar,
  chart cards, customers panel, case file, round buttons). Max 16 shapes, drawn only when something moves, DPR ≤ 2,
  paused when hidden. Without WebGL or with **Glass quality: Simple** the CSS backdrop-filter glass is used.
- **App shell**: transparent RICH logo (→ Dashboard), five section tabs with fixed labels in every language
  (Motor · Non‑Motor · พ.ร.บ. · Invoices & Receipts · Payment), Search, Drive status chip, language, Settings, Lock.
  Every page has its own address (`#home`, `#motor`, `#nonmotor`, `#prb`, `#invoices`, `#payment`, `#customers`,
  `#files`, `#renewals`). Phone: compact top bar, section pills, floating glass tab bar (Home · Customers · Smart upload ·
  Search · Alerts). Files → Settings → All files; Renewals → from the expiry card; Non‑Motor and Payment: "Coming soon".
- **Sliding tabs (1.3b)** (`js/tabslide.js`): one accent pill per bar moves with a sub-stepped spring and stretches with
  its speed; hover highlight; press and drag shows a liquid-glass lens (clamped in the bar) that snaps to the nearest tab;
  ← / → keys; no spring with reduced motion.
- **Settings → Appearance**: theme, Light / Dark / Auto, accent, text size, spacing; **Glass** sliders (refraction, bezel,
  chromatic edge, blur, tint, specular, shadow, thickness, corner) + tint + Reset; **Background**: generated wallpapers
  (Neon, Aurora, Ocean, Gold, White, Graphite) or your own photo (Choose from Photos / Files), made smaller on the device
  (≤ 2560 px, WebP/JPEG ≤ 1.5 MB). Saved per account (same on phone and laptop), painted before the first frame.
- Folder buttons that contain files are green; the open vehicle card is highlighted.
- Invoice paper / print styles moved unchanged to `css/print.css` (always white).
- **Backend (Version 20, additive)**: `PREF_LISTS` += `theme`, `scheme`, `wall`, `gq`, `gtint`, accent `lime`;
  `PREF_NUMS` (glass values, clamped; only numbers count); new actions `bgGet` / `bgRemove` (viewer, own photo only), `bgSet` (editor):
  root → `_app` → `backgrounds`, tag `bimeyar='bg'` + email hash, ≤ 1.5 MB, real image bytes only, max 10 per hour,
  new photo saved before the old one is trashed; removing a person's access trashes their background.
- Tests: `tests/theme.test.mjs` (rewritten for the token sets), `tests/glass.test.mjs`, `tests/background.test.mjs` (new),
  `tests/appearance.test.mjs` (extended). `tools/dark-theme.py` removed (no generated CSS any more).

## v4.10.0 (2026-11-28)

- **Profile photos** for customers (customer form → Profile photo): stored only in the root folder "_app/avatars"
  (never inside a customer folder), replaced/removed photos go to the Drive trash; the initial stays as fallback.
  Shown in the customer list, the case file and the assistant lists.
- **Vehicle cards**: each card gets its own colour (automatic and different per vehicle of a customer, or chosen) and a
  vehicle-type icon (car / pickup / SUV / van / truck / motorcycle, guessed from the model, changeable in the vehicle form).
  New optional vehicle fields `vtype`, `vcolor` (old records unchanged).
- **Settings → Appearance**: themes Violet (default) / **RICH** (gold + green of the logo) / Ocean / Emerald / Rose,
  accent colour, cards (glass / tinted / solid), text size (S / M / L / XL), spacing (comfortable / compact), reset.
  Saved with the signed-in account and cached on the device, applied before the first paint (no flash). Light / dark
  themes keep working with every preset; contrast checked automatically (presets have fewer weak spots than the default).
- **Dark polish**: brighter dashboard bars with a soft glow; the green "connected" dot is visible again.
- **Backend (Version 19)**: `avatarList`, `avatarGet`, `avatarSet`, `avatarRemove`, `prefsGet`, `prefsSave`;
  `VFIELDS` += `vtype`, `vcolor` (only known values). After the security review: `assertCustomer` accepts only folders
  tagged as customers; photos ≤ 64 KB and checked by their bytes; a new photo is saved before the old one is trashed;
  deleting a customer trashes the photo; photos of deleted customers are never sent; prefs writes limited and removed
  with the person's access.
- Tests: `tests/appearance.test.mjs` (new); `tools/dark-theme.py` also generates the accent recolour block.

## v4.9.0 (2026-11-28)

- **Dark theme**: Settings → Appearance = Light / Dark / **Auto** (default: follows the phone or computer, also live
  when it changes). Set before the first paint, so there is no white flash; the phone status bar colour follows too.
  Same identity: violet accents, violet case file, dark customer panel and nav; cards, tables, forms, sheets and the
  พ.ร.บ. section readable (automatic contrast check: fewer weak spots than the light theme on every screen).
  The invoice preview / PDF stay white paper. Light theme unchanged (CSS only added, all under `html[data-theme=dark]`).
- **Phone**: the พ.ร.บ. records are cards (label + value) instead of a wide table with sideways scrolling; the
  language button shows EN / ไทย / فا so it fits.
- `tools/dark-theme.py` generates the dark rules from the light CSS; `tests/theme.test.mjs` (new).
- No backend change.

## v4.8.0 (2026-11-28)

- **Stay unlocked** (fixes "the app asks for the device password after every reload / app update"). Cause: the
  device key lived only in page memory, so every reload, every app update (the new service worker reloads the page)
  and iOS closing the app in the background needed the password again; plus a 15-minute auto-lock.
  - After the server accepts the password, the key is kept in IndexedDB, encrypted (AES-GCM) with a non-extractable
    WebCrypto key. Reload, update and switching apps open the app directly for the chosen time:
    1 / 7 / **30 days (default)** / until "Lock" (Settings → My devices).
  - **Lock** button next to the account chip at the top and in Settings: the password is needed next time.
  - 15-minute auto-lock is now an option in Settings, default **off**.
  - The password is still checked only by the server, which still counts wrong attempts (5 = signed out).
- **Backend (Version 18)**: device sessions renew themselves (sliding): 30 days after the last use, at most 180 days
  after the Google sign-in; `me` returns `devExp`. Existing sessions keep working (180 days from their creation).
- Tests: `tests/device-stay.test.mjs` (new), `tests/device-session.test.mjs` (sliding renewal).

## v4.7.2 (2026-11-28)

- **Thai font**: Thai text uses only the looped "Noto Sans Thai Looped" (all weights 400–800 load); the loopless
  "Noto Sans Thai" fallback is removed from the font stack and the Thai font now comes before Vazirmatn. The พ.ร.บ. nav
  labels get `lang="th"`. Five Persian strings with "พ.ร.บ." inside a sentence get an invisible LRM after it, so the
  last dot stays after "บ" in RTL ("همهٔ พ.ร.บ.ها معتبرند", "هنوز พ.ร.บ.ای ثبت نشده", …).
- **Payments due card**: the bars use the full card width in every language (number above, bars below). Week labels
  are the first day of the week without the year ("28/11"; Persian with the Jalali date setting: "۹/۷").

## v4.7.0 (2026-11-23)

- **Dashboard charts** (top of the home screen, compact, phone friendly):
  - **พ.ร.บ. expiring**: expired / 7 / 30 / 60 / 90 days and a bar per month (this + next 5 months); tap -> list,
    a row opens the พ.ร.บ. tab with that insured. Data: พ.ร.บ. section, newest PRB per chassis / plate only.
  - **Payments due** (main policy): due = policy start + "payment due after (days)" (default 30, in code only).
    Overdue count in red, bars per week (8 weeks) or per day (14 days); list with a "Paid" button.
  - Alert strip: "tomorrow is the payment due date for {customer} {plate}", due today, overdue (red) + badge.
- **New optional vehicle fields** `payDays`, `paid`, `paidDate` (vehicle form, "Payment" box). Old records are not
  changed; only the current policy of each plate, unpaid, with a due date not older than 60 days is shown.
- Shared date helper: `addDays`, `monthStart` in `js/dates.js`. Renewals unchanged.
- Backend: `VFIELDS` accepts the 3 new fields (Code.gs, additive).

## v4.6.0 (2026-11-23)

- **Rebrand to "RICH INSURANS"** (visible name only): page title, header, sign-in / unlock screens, PWA manifest
  name / short_name, EN / TH / FA texts (new tagline), privacy page.
- **Logo** (`assets/rich-logo.png`, gold infinity on dark green): header mark (`assets/rich-mark-128.png`), sign-in /
  unlock / loading screens (`assets/rich-logo-320.png`), favicon (`icons/favicon-64.png`), apple-touch-icon,
  PWA icons 192 / 512 (tight crop) and maskable 512 (full logo, safe zone). Invoice PDFs already show the logo once it
  is uploaded in Settings → "Company & invoice details" → "Upload logo" (no code change).
- Not changed: repo name, URL path, API_URL, OAuth client, storage keys, Script Properties, Drive names, file naming,
  colour scheme. Service-worker cache `bimeyar-v4.6.0` so phones get the new name and icons.

## v4.5.4 (2026-11-23)

- **Name spelling suggestions (พ.ร.บ. review)**: a spelling with extra Thai tone marks (e.g. "พี่ พี่") is never offered
  when the batch majority has none; the "pick one spelling" buttons show the majority spelling first (`spellingChoices`,
  `stripMarks`, `markCount` in `js/prb.js`). A saved name with extra marks no longer beats the batch.
- **Trash (Drive trash only, in-app confirm)**: PRB invoices (button in the invoice sheet, existing `prbDelete`) and an
  insured with 0 records and 0 invoices (new action `prbDeleteInsured`, only `prbins` folders inside the พ.ร.บ. folder).
- **Admin: reset PRB invoice numbers** (new action `prbSeqReset`): only when no PRB invoice exists (not trashed);
  numbers of trashed invoices are still skipped, so no duplicates.
- Sign-in / unlock screens: no "Try the demo on this device" button (private company app); demo code kept.
- CLAUDE.md: current deployment (backend Version 15, frontend v4.5.3) and the history cleanup.

## v4.5.3 (2026-11-23)

- **Branch prefix of Viriyah policy numbers** (the 5-digit number under "VIB"): new AI field `branchCode`, and the prompt says
  the first group is that number. When it is still missing, the suggestion uses the batch consensus, else the branch number
  the AI read, else the known branch of the code part (`VIB_BRANCH`: 69100 -> 00283). Always a suggestion (one click).
- **cc / seats / weight** are split in code from the raw "C.C./No. of Seats/Weight" text (new AI field `cswText`);
  separately read values are not trusted ("0/0/21" -> 0 / 0 / 21). Raw text that is not a triple: no cc at all.
- **Name consensus by sub-part** (`consensusName`): names are also compared by their parts after "/", "(" and "โดย",
  across all rows of the batch and the insured names already saved; a misread or cut part (e.g. "หจก.เท") gets the
  spelling used elsewhere (allowed difference relative to the length, so different short names are never merged).
- Cache prefix `ai7_`. More synthetic cases in `tests/prb-accuracy.test.mjs`.

## v4.5.2 (2026-11-23)

พ.ร.บ. reading accuracy: code post-processing after the AI (`prbPost` in `js/prb.js`), not only prompt wording.
- **Policy number** (Viriyah, companyCode VIB or insurer วิริยะ): a near-miss of `กธ` (กซ, กษ, กช, กฐ, …) is corrected
  automatically and the cell is marked "auto-corrected (was: …)". A number without its first group, a 13-digit barcode
  in the policy field, or a number that does not end with the PRB number gets a one-click suggestion built from the batch
  consensus prefix (`AAAAA BBBBB/กธ/`) + this row's PRB number. Prompt: keep all groups.
- **Names in one batch**: a name that differs from the majority by 1–4 characters (or only in spacing, e.g. a space after
  บริษัท) is highlighted with a one-click "use the spelling of the other rows". Prompt: same spacing as printed.
- **cc**: integer only, from the "C.C./No. of Seats/Weight" triple; the vehicle code (e.g. 2.40D) is never kept as cc.
- **Province**: only from the plate cell (new AI field `plateText`, text after the number); never from the address.
  Cache prefix `ai6_`.
- Test `tests/prb-accuracy.test.mjs`: 8 synthetic cases with the real error patterns and the expected output.

## v4.5.1 (2026-11-23)

- **Fix: data of one พ.ร.บ. appearing on another** (e.g. a policy number of the previous truck). Root cause: the AI prompt
  contained real example numbers (policy no., PRB no., barcode, chassis, company name); documents of one customer look
  alike and differ in single digits, so the model copied the example. The prompt now has patterns only and says to read
  every number from THIS document. Each file was already read on its own (cache key = SHA-256 of that file's bytes);
  cache prefix `ai5_`. Test `tests/prb-batch.test.mjs`: 8 files in one batch, no field leaks, 8 distinct cache keys.
- **Checks per พ.ร.บ.** (`prbSanity`): errors block saving (no insured name, duplicate PRB no./barcode also within the
  batch, invalid date); red warnings: PRB no. ≠ last part of the policy no., ≠ receipt no. (Viriyah), barcode without the
  PRB no., VAT/total, plate/chassis that do not match another row, end not after start.
- **Many files: one review table** (one editable row per file, warnings per row, "All fields" with Previous/Next).
  "Save all" saves only rows without errors, one by one; a failing row never stops the others; the reasons are shown.
- **Field mapping**: "C.C./No. of Seats/Weight" `0/3/15` → cc 0, seats 3, weight 15; body type exactly as printed;
  insurer name in Thai as printed.
- **Insured name**: suggestions of existing names (spaces, company words, brackets and "/" ignored), and rows of one batch
  that look like the same insured get a "pick one spelling" choice, so one company never gets two folders.
- **Security (old code)**: file preview shows a "PDF" only as a PDF-typed blob (an HTML file renamed .pdf cannot run);
  `thumbs` checks the file before a cached thumbnail is returned; `unshareFile` reads all permission pages.
- Repo is public: test data is synthetic only (real numbers/names removed from prompt, tests and docs).

## v4.5.0 (2026-11-23)

- **New "พ.ร.บ." section** (compulsory motor insurance), separate from Customers (see `backend/PRB.md`).
  Drive: `RICH INSURANSE / พ.ร.บ. / {insured name, exact} / files + PRB invoices`, with its own tags
  (`prbroot`, `prbins`, `prb`), so no existing tool (list, rename, move, restore names, Edit with AI, migration)
  sees or changes these items. The "พ.ร.บ." folder is made at the first upload or import.
- One row per พ.ร.บ.: PRB no., barcode, plate, model, chassis, engine no., dates, net premium, stamps, VAT, total…
  (JSON in the file description). Rows sorted by PRB no.; status active / expiring / expired; open file;
  copy share link (one file only, as before). Duplicates (PRB no. or barcode) are refused.
- Upload with a review screen (AI fills, you check; VAT and duplicate warnings; nothing saved before Save).
  Smart upload sends documents detected as พ.ร.บ. to this review instead of the customer folder (can be turned off per file).
- File names with the existing `buildName`: `{plate} - {insured}({purchase month}) - พ.ร.บ.` (company words removed as
  for the main files; the insured folder keeps the full name).
- Separate PRB invoice: number `PRB-YYYY-NNNN` (Script property `PRB_SEQ`, under the lock; `INV_SEQ` and RI invoices
  unchanged), several rows of one insured, per-vehicle net / stamps / VAT / total and grand total (integer satang,
  `prbTotals` in backend and `js/prb.js`), PDF in the insured's folder.
- Import tool (admin): preview of the พ.ร.บ. files already in the vehicles' folder 3, then a COPY into the section after
  confirmation. Originals are never moved, renamed or changed.
- `assertCustomer` also refuses พ.ร.บ.-tagged folders (they are never customers).
- Tests: `node tests/prb.test.mjs` (backend, fake Drive), `node tests/prb-front.test.mjs`.

## v4.4.1 (2026-11-22)

- **One shared date helper** `js/dates.js` (parse / compare / format, Buddhist Era <-> CE). `validate.js`
  (`toIsoDate`, `beToCe`, `realDate`) and `util.js` (`daysLeft`, `fmtDay`) now use it; their names did not change.
  Thai shows DD/MM/YYYY with the Buddhist year by default (the Settings choice still wins).
- **Fix "Expired" on a file tile while the vehicle is Active**: Smart upload took the file's expiry from the raw AI
  value, not from the reviewed (corrected) value of the new vehicle record. Now the file gets the reviewed date, and a
  doubtful AI date (end not after start, or more than 3 years later: BE/CE mix-up) is flagged and not used for the file.
- **Policy class rule** when no class is printed: own damage covered -> ชั้น 1; only theft/fire -> ชั้น 2; neither ->
  ชั้น 3 (new AI fields `odCover`, `tfCover`); a printed class always wins.
- **Body type and vehicle value**: new optional vehicle field `carValue` (VFIELDS, backend + app); body type always read.
- **พ.ร.บ. (compulsory) documents**: new AI docType `prb` (title "ตารางกรมธรรม์ประกันภัยคุ้มครองผู้ประสบภัยจากรถ"), no class;
  two-line chassis cell = VIN + engine number (an engine number is never kept as VIN); plate as NN-NNNN; insured name
  only as printed after "ชื่อ :"; new optional fields (PRB no., barcode, receipt no., vehicle code, cc/seats/weight,
  tax ID, period time, issue date, net premium, discount, stamps, VAT, total, broker + licence). The review screen
  warns when (net + stamps) x 7% != VAT (±0.01) or net + stamps + VAT != total. A พ.ร.บ. never changes a customer's name.
- **Wrong customer name on พ.ร.บ.**: a document found by plate / chassis but naming someone else is no longer attached
  silently: the row gets low confidence and a warning "the name on the document is …".
- AI cache key prefix `ai4_` (new answer shape). `ai.slowHint` no longer mentions Google.
- Test: `node tests/dates.test.mjs`.

## v4.4.0 (2026-11-22)

- **AI now runs on Claude** (`claude-haiku-5-5`, constant `CLAUDE_MODEL` in `backend/Code.gs`) for every AI feature:
  "Add customer with AI", Smart upload (customer, vehicle / plate, month, folder, document type), auto-detect vehicles,
  file naming and "Edit with AI". They all use the one backend action `aiExtract`, so the app logic did not change.
  PDFs go to Claude as `document` blocks and photos as `image` blocks (base64): Claude reads the files directly.
  No strict json_schema for Claude (this schema is too big: "compiled grammar is too large"): the JSON shape (keys and
  descriptions from `AI_FIELDS`, allowed docType / slot values) is in the prompt, and the reply is parsed robustly
  (```json fences and text around it are ignored, the first `{…}` block is used) and normalized into exactly the
  structure the app already gets from Gemini (missing field = null / confidence 0, invalid docType / slot = other /
  unknown, confidence 0–1). A reply that cannot be parsed counts as a Claude failure, so Gemini is used.
- **Gemini stays as automatic fallback**: when Script property `CLAUDE_API_KEY` is missing, or Claude is busy
  (429 / 5xx / 529 / timeout, after the same retries), rejects the request (bad key, no credit, 400), refuses, or a
  photo type Claude cannot read (HEIC) is sent, the Gemini models in `AI_MODELS` are used as before.
- Same retries, time budget and 10-minute cache. `AI_LOG` entries now have `prov` (`claude` / `gemini`) next to `model`.
- `aiModelsCheck` (run in the Apps Script editor) also tests Claude with the same request, prompt and parsing as `aiExtract`; `setup` shows whether
  `CLAUDE_API_KEY` is set.
- App texts no longer say "Google AI"; the Settings card says "Claude, Gemini as backup". No design change.
- **Backend changed → Version 10**. New Script property `CLAUDE_API_KEY` (set by the owner). No new permission, no `setup`.
  The v4.3 app works with this backend; without `CLAUDE_API_KEY` this backend works exactly like Version 9.
- Rollback tag of `main` before this change: `v4.3-pre-claude` (= `v4.3.0`).
- Test: `node tests/ai-provider.test.mjs`.

## v4.3.0 (2026-11-21)

- **Edit with AI** (admin and editor): in the file window ("Edit with AI", that file) and on the customer screen
  ("Re-check all files with AI", every photo and PDF of the customer; two at a time, progress bar, **Stop**; the AI's
  answers stay 10 minutes in the cache). The existing Gemini `aiExtract` reads the file again; the app works out the
  folder (1–4, 5.1–5.5), the vehicle (chassis no. → plate; "Add vehicle" for a new plate or a new month), the month and
  the name `{plate} - {customer's real name}({M}) - {folder name}.{ext}` (never the nickname, so misspellings like
  `สมมตชัย`, wrong spacing like `-สมมติ…` and nicknames like `k.bbb` are fixed), plus, for policies, the vehicle data.
- **Preview before anything changes**: before → after for name, vehicle, month, folder (changes highlighted) and the
  vehicle data; everything editable, rows can be unticked; already correct = "OK, no change"; low confidence or an AI
  error = "Please choose" (unchanged unless you choose). **Back** = nothing changes. **Save** in small batches.
- **Undo AI edit** in the file window (that file), on the customer screen (its newest AI edit) and in Settings (admin:
  the last 5 AI edits, each can be undone): puts back the exact previous state (names, folders, file types, vehicle
  data). Something changed again since then is left as it is. A vehicle made by the edit stays (empty); nothing is deleted.
- **Backend changed → Version 9**: new actions `aiEditApply`, `aiEditUndo` (editor), `aiEditList` (admin); Script
  property `AIEDIT_LOG` (last 5); file / vehicle tag `aib`; file description line `AI edit <batch>: old ⇒ new [from>to|type]`;
  vehicle JSON `_ai` (old values of the last 5 edits). The plate (folder name) is never changed by an AI edit.
  No new permission, no `setup`.
- Tests: `node tests/aiedit.test.mjs` (107, incl. the real names), 21 new browser checks.

## v4.2.0 (2026-11-21)

- **Settings → Restore original file names** (admin): lists every file inside the root whose name was changed by the
  rename or move tools ("Renamed: old ⇒ new" lines), with the name it had BEFORE the first change. Names given at
  upload are not listed; invoices never. Preview per customer: current name → old name (editable), tick boxes,
  Tick all / Untick all, and per row "Name only" (default) or "Name + previous folder" (the folder before the move tool,
  from the "Moved from:" line). **Back** changes nothing; nothing changes before **Apply**.
- Apply (batches of 15, progress bar) only renames, and moves back when chosen. If the previous folder no longer exists
  (or is not this customer's), only the name is restored, the file stays where it is and the report lists it; old
  folders are never re-created. A name already in the folder gets " (2)". Never deletes, never changes the content.
  History lines stay; "Restored: new ⇒ old" is added. **Undo restore** puts the last batch back.
- The description now always keeps the FIRST "Renamed:" line (plus the last 9), so the oldest name is never lost again.
- **Backend changed → Version 8**: new actions `restorePlan` (read only), `restoreNames`, `restoreUndo`; Script property
  `RESTORE_LAST`; file tags `rsb` / `rsf` / `rst`. No new permission, no `setup`.
- Tests: `node tests/restore.test.mjs` (30), 14 new browser checks.

## v4.1.0 (2026-11-21)

- **Move to new folders → "Detect vehicles automatically"** (per customer): builds the customer's vehicles from what is
  already there, so nothing has to be entered again:
  - plates and months in file names that follow the pattern (`99-0016 - …(11) - …`), the year from the file's date
    (a file saved in January named `(12)` = December of the year before),
  - the customer's details (plate, contract date, policy start) and vehicles that already exist,
  - policy PDFs without a plate in the name, read by the existing AI (plate, chassis no., contract / start date).
  One vehicle per plate; month = contract date → policy start → the `(month)` of a file name.
- Preview first: detected vehicles (plate, month, where it came from, number of files) and every file → plate → month →
  folder → name. Months editable, vehicles and rows can be unticked. Nothing is created or moved before **Apply**.
  Apply creates the ticked vehicles (with the chassis no. / dates the AI read), then moves the files with the same rules
  (correct names kept, never deleted, **Undo last move** for the whole batch; the vehicles made stay, nothing is deleted).
  A file with no plate anywhere (e.g. company certificate) stays "please choose" and is not moved.
- **Backend unchanged** (still Version 7): uses `getFile`, `aiExtract`, `saveVehicle`, `moveNew`.
- Tests: 12 new checks in `tests/vehicles.test.mjs` (4 plates in 2 months from file names only, a policy PDF without a
  plate in its name, year from the file date), 10 new browser checks.

## v4.0.0 (2026-11-21)

- **Many vehicles per customer** (1 to 100+): plate, province, brand/model, chassis no., engine no., year, body type,
  insurer, policy no., contract date, start, expiry, premium (all optional except the plate). Add / edit / remove
  (remove = Drive trash only). Each vehicle's data is JSON in the description of its plate folder, MERGED on save.
  Customers from before v4: their single plate/policy in the customer details is shown as vehicle #1 and becomes a
  real vehicle the first time a file is saved into it; the customer details are never changed or removed.
- **Drive folders per customer / month / vehicle**: `{customer}/07 July 2026/99-0016/` with `1. กรมธรรม์รถยนต์`,
  `2. กรมธรรม์ขนส่งสินค้า`, `3. พรบ.`, `4. ใบวางบิล/ใบเสนอราคา`, `5. เอกสารตัวรถยนต์` (5.1–5.5 inside). Month = contract
  date, else policy start, else the day the vehicle is added (Buddhist years → CE). Created when first needed, found by
  tags only (`bimeyar` = `month` / `vehicle` / `slot`). Files go only into 1–4 and 5.1–5.5. Invoices go into folder 4
  of their vehicle (name `RI-YYYY-NNNN.pdf` unchanged).
- **File names never use the nickname**: `{plate} - {customer name without บริษัท/จำกัด/…}({M}) - {folder name}.{ext}`,
  e.g. `99-0016 - สมมติชัย ทรานสปอร์ต(7) - กรมธรรม์รถยนต์.pdf` (`พรบ` without its dot, `/` becomes `-`).
  Names that already follow the pattern are never changed (upload, rename tool, move tool).
- **Case file**: month cards → vehicle cards → the 5 folders → 5.1–5.5, with file counts; tabs per month and
  "Old folders" while v2/v3 files are still there. Same v2 design and classes.
- **Search** by name, nickname, plate, chassis no. or month; one result per vehicle ("customer · 99-0016 · July 2026").
  **Renewals**: one row per vehicle (latest month of each plate). The daily e-mail also lists vehicles.
- **Smart upload** (home screen, drop anywhere): one or many files without choosing a customer. The AI (same
  `aiExtract`, key and models; new `slot`, `insuredName`, `bodyType`) gives the folder; the app finds the customer by
  chassis no., then plate, then insured name / nickname, the vehicle (a policy of the same plate in a new month =
  renewal), and the month. Review list: file → customer → vehicle → month → folder → new name, with a confidence label,
  everything editable. New customer / new vehicle are only created when ticked. Photos without plate get the vehicle of
  the other files of the batch. AI failed or busy: choose by hand, the upload is never blocked. The normal upload in a
  case file uses the same list with the customer fixed.
- **Move to new folders** (Settings, admin): preview (file → from → plate / month / folder / name), editable rows, tick
  boxes, Apply per customer in batches of 10. Only moves: nothing deleted, copied or changed; the old folder is written
  in the description (`Moved from: …`) and tags `mvb` / `mvf` / `mvt` / `mvo`; **Undo last move**. Rows without a plate
  are not moved. **Empty old folders** lists the v3 folders that are empty (the owner deletes them in Drive).
- Backend (Version 7): new actions `saveVehicle`, `deleteVehicle`, `moveNew`, `moveUndo`, `oldFolders`; `list` returns
  `vehicles`; `upload` / `moveFile` / `createInvoice` accept a vehicle; `ownerOf` / `assertFile` check the whole chain
  (5.x → 5 → plate → month → customer → root). New customers no longer get the 4 v3 folders. No new permission
  (`appsscript.json` unchanged), no `setup` run. The v3.3 frontend keeps working with this backend.
- Tests: `node tests/vehicles.test.mjs` (133 checks incl. the security chain), headless-Chrome checks in demo mode.

## v3.3.0 (2026-11-21)

- **Device password**: sign in with Google once per device, then open the app with a password (at least 6 characters)
  or a 6-digit PIN. Right after "Sign in with Google" the app asks for it; **Skip** keeps the old behaviour
  (Settings → My devices → "Set a device password" sets it later).
- The backend gives the device its own session (`createDeviceSession`, only with a Google ID token): a random 256-bit
  secret that is shown once; Script property `DEVICE_SESSIONS` keeps only its SHA-256, email, device name, created,
  last used and expiry (30 days). Every request sends either the Google ID token or the session; the role is read from
  the ACL on every request, so a person removed from the ACL is blocked at once (and their sessions are deleted).
- On the device the secret is encrypted with PBKDF2-SHA-256 (250 000 rounds, random salt) + AES-CTR; only that blob is in
  localStorage. AES-CTR has no check value, so a wrong password cannot be tested on the device: the **server** counts
  wrong attempts and deletes the session after 5 (the device then deletes the blob and asks for Google). A copied blob
  cannot be guessed offline. The password is never stored or sent.
- Unlock screen (v2 design), **Forgot password** (Google again, new password, the old session is removed),
  auto-lock after 15 minutes without use (password, no Google), **Sign out** removes the blob and ends the session.
- Settings → **My devices**: device name, last used, expires, sign out any device. Admins also see every user's devices.
- At most 5 devices per person (a 6th replaces the one not used for the longest time).
- Backend changed (new actions `createDeviceSession`, `listMySessions`, `revokeSession`, `listAllSessions`, `revokeAny`;
  `doPost` accepts `dev: { sid, key }`). No new permissions, no `setup` run. Demo mode unchanged.

## v3.2.0 (2026-11-20)

- **Automatic file names on upload**: `{plate} - {customer}({month}) - {document}.{ext}`,
  e.g. `99-0016 - สมมติชัย(11) - กรมธรรม์.pdf`. The plate is shown without the province; with several plates
  (customer's plate, plates in the customer's file names, the plate the AI read) a "Vehicle (plate)" choice appears.
  Customer = nickname if set, else the name without บริษัท / จำกัด / (มหาชน) / หจก. / ห้างหุ้นส่วนจำกัด / บจก.
  Month = contract date, else policy start, else upload month (no leading zero). Document name comes from the AI
  (`docName`), else from the folder (01 กรมธรรม์, 02 เอกสาร, 03 กรมธรรม์เดิม, 04 หลักฐานการชำระเงิน); the upload is never blocked.
  The name is shown before saving and can be edited. The backend removes `/ \ : * ? " < > |`, keeps the extension,
  adds ` (2)`, ` (3)`… for a name already in the folder (never overwrites) and keeps the original file name in the description.
- **Rename files** (Settings, admin): list old → new name, edit or untick rows, Apply. Only names change (no move,
  delete or content change); invoices keep their number. The old name is kept in the description; **Undo last rename**.
- **Nickname** (`nick`, "ชื่อเล่น / Nickname") and **contract date** (`contractDate`, วันทำสัญญาประกันภัย) customer fields (optional; the AI reads the contract date).
- **Copy share link** / **Stop sharing** in the file window: only that one file becomes "Anyone with the link: Viewer";
  a 🔗 icon marks shared files.
- Backend changed (new actions `shareFile`, `unshareFile`, `renameFiles`, `renameUndo`; `upload`, `updateFile`, AI schema updated). No new permissions.
