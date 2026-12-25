# Bimeyar: rules for changing this app safely

Bimeyar is the live case-file app of **RICH INSURANS** (car insurance, Bangkok). It holds real customer
data: policies, ID scans, vehicle documents, claim photos and payment receipts. Treat every change as a change
to a production system. Talk to the owner (Pejman) in Persian.

## How it works (do not change the architecture without asking)

- **Frontend**: static PWA on GitHub Pages: https://ghosmali22-prog.github.io/bimeyar/ (repo: ghosmali22-prog/bimeyar, branch `main`).
  Every push to `main` goes live for every user within about a minute. There is no staging site.
- **Backend**: Google Apps Script web app "Bimeyar backend", owned by ghosmali22@gmail.com, deployed as
  *Execute as: Me*, *Who has access: Anyone*. Source: `backend/Code.gs` + `backend/appsscript.json`.
  The live URL is `API_URL` in `js/config.js`.
- **Data**: all files are in the root folder (named **"RICH INSURANSE"** in Drive since v4, found only by `ROOT_ID`) in the owner's Google Drive and are owned by the owner.
  Customer = a folder inside "Bimeyar" (details as JSON in the folder description; all fields except the name are optional,
  see `CFIELDS` in `backend/Code.gs`). `saveCustomer` MERGES into the existing JSON: never write code that replaces it.
  **v5.4 customer number**: `no` (integer) in that JSON, NOT in `CFIELDS` (the client can never set it; merges keep it).
  Changed only by `cnoInit` (admin app, once, in the list's order; only customers without a number) / `cnoSwap` /
  `cnoUndo` (admin, under the lock, check the numbers the app saw → `changed`), and by `saveCustomer` for a NEW customer
  (next number) once Script property `CNO_SEQ` (highest number ever given) exists. Numbers are never reused; a trashed
  customer keeps its number (`taken`). `CNO_LAST` = the last change for Undo. Pure app helpers: `js/custno.js`.
  The existing-customer path of `saveCustomer` runs under the lock (so a swap is never overwritten).
  Sub-folders (v3) = 4 folders inside a customer folder, tagged `appProperties.bimeyar = 'sub'` + `slot` (`policy`, `docs`, `prev`, `pay`).
  They are found by `slot`, never by name. Names live in `SUBFOLDERS` (backend) and `FOLDERS` (`js/config.js`).
  File = a file inside a customer folder OR one of its sub-folders, tagged with `appProperties.bimeyar = 'item'` and with type, expiry, uploader (`by`) and date (`at`).
  Files from v2 sit directly in the customer folder (`folder: ''`, shown as "Other / ไม่ระบุ"). They must stay there unless the user moves one.
  v3.2 file extras: `appProperties.link = '1'` while the file is shared "anyone with the link: viewer" (only via `shareFile`, never a folder);
  `appProperties.rnb` = batch id of the last rename-tool run (Script property `RENAME_LAST` = last batch, for "Undo last rename").
  v4.2 "Restore original file names" (admin): `restorePlan` (read only) / `restoreNames` / `restoreUndo`; the oldest name is the
  "old" of the FIRST `Renamed:` line (descJoin always keeps it), the previous folder comes from the `Moved from: name [id]` line and
  is used only if it still exists for the same customer (never re-created). Adds `Restored: new ⇒ old`, tags `rsb`/`rsf`/`rst`,
  Script property `RESTORE_LAST`. Names given at upload and invoices are never restored.
  v4.3 "Edit with AI" (editor; list = admin): `aiEditApply` / `aiEditUndo` / `aiEditList`. Only renames, moves within ITS OWN
  customer's vehicles and MERGES ticked vehicle data (never the plate); keeps the previous state (file line
  `AI edit <batch>: old ⇒ new [from>to|type]`, vehicle JSON `_ai`, tag `aib`, Script property `AIEDIT_LOG` = last 5) so the
  undo is exact. The preview is computed in the app (`aiEditSuggest` in `js/vehicles.js`); nothing changes before Save.
  The description may end with lines `Original file name: …` and `Renamed: old ⇒ new`: the app shows them apart from the note and
  `updateFile` keeps them (`descSplit` / `descJoin`). Never write them into an invoice description (that is JSON).
  File names are built in `js/naming.js` (`{plate} - {customer}({month}) - {document}.{ext}`); the backend only cleans the name and
  adds " (2)", " (3)"… (`uniqueName`): never overwrite, never delete. Customer fields `nick` and `contractDate` are optional (v3.2).
  **Vehicles (v4)**: customer folder → month folder (`bimeyar = 'month'`, `year`, `month` = '07'; name "07 July 2026",
  month of the contract date, else policy start, else the day added) → plate folder (`bimeyar = 'vehicle'`, `plate`, `year`,
  `month`; name = plate only) → folders `1`…`5` and `5.1`…`5.5` inside `5` (`bimeyar = 'slot'`, `slot`). Names in `VSLOTS`
  (backend) and `VSLOTS` (`js/vehicles.js`); found by tags only. Files go only into 1–4 and 5.1–5.5, never into 5.
  The vehicle's data (`VFIELDS`) is JSON in the plate folder's description and `saveVehicle` MERGES it (never replace).
  One record = one plate in one month; a renewal is a new record in the new month. A customer's old single plate/policy
  in the customer JSON is shown as "vehicle #1" (`L:<id>`, js only) and becomes a record when first used; the customer
  JSON is never changed for this. File names (v4): `{plate} - {customer name, never the nickname}({M}) - {folder name}`.
  `upload` / `moveFile` / `createInvoice` take `vehicleId` + `slot`; without them they work as in v3.
  Invoice = a PDF file in the `pay` sub-folder (v3) or folder `4` of a vehicle (v4) with `appProperties.kind = 'invoice'`, `invNo`, `status`; the invoice data is JSON in its description.
  Invoice numbers come from Script property `INV_SEQ` under `LockService` only.
  **พ.ร.บ. section (v4.5)**: separate from the customers, contract in `backend/PRB.md`. Root → folder "พ.ร.บ."
  (`bimeyar = 'prbroot'`, Script property `PRB_ROOT_ID`, made at the first upload/import only) → one folder per insured
  (`bimeyar = 'prbins'`, `ik` = hash of the exact name; insured JSON merged) → files `bimeyar = 'prb'`, `kind = 'prb'`
  (row JSON in the description: PRB no., barcode, plate, chassis, dates, net/stamps/VAT/total…) and PRB invoices
  `kind = 'prbinv'` (`PRB-YYYY-NNNN`, Script property `PRB_SEQ`; never `INV_SEQ`). These tags are never `item`, so no
  customer tool sees them; `assertCustomer` refuses `prb*` folders. Only `prb*` actions touch them (`prbAssertFile` checks the
  chain). The import tool only COPIES files from a vehicle's folder 3 (`src` tag); the original is never changed.
  Duplicates (PRB no. or barcode) are refused. Totals in integer satang: `prbTotals` (backend) = `prbTotals` in `js/prb.js`.
  File names via the existing `buildName` (company words removed); the insured folder keeps the full name.
  The root folder is tagged `appProperties.bimeyar = 'root'`. The company logo file is tagged `bimeyar = 'logo'`.
  **Appearance (v4.10, purely visual)**: customer profile photos live ONLY in root → folder "_app" (`bimeyar = 'app'`)
  → folder "avatars" (`bimeyar = 'avatars'`), one file per customer (`bimeyar = 'avatar'`, `cid`), created by the first
  `avatarSet` only (read paths never create it), never inside a customer folder; a replaced/removed photo goes to the
  trash (also when the customer is deleted). Actions `avatarList` / `avatarGet` (viewer; only photos of live customers,
  max 40 per call) and `avatarSet` / `avatarRemove` (editor; ≤ 64 KB, only real JPEG/PNG/WebP bytes, new photo saved before
  the old one is trashed). Since v4.10 `assertCustomer` accepts ONLY folders tagged `item` directly in the root (so `_app`,
  `avatars` and untagged folders are never customers). Photos
  are kept in memory only on the device. Display settings per person: `prefsGet` / `prefsSave`, Script property
  `PREFS_<hash of the email>` (whitelisted values, no write when unchanged, max 30 writes/hour/person, removed by `aclRemove`; `PREF_LISTS` in Code.gs = `PREF_LISTS` in `js/appearance.js`), cached
  in localStorage `by_prefs` / `by_look` and painted before the first frame by the script in `index.html`.
  **v5.1.2 accent migration**: each theme owns its accent (`accent: ''`). Settings saved by v5.1.2+ carry the marker
  `preset: 'rose'` + `card: 'solid'` (`V5_MARK`, the two v4-only keys, so no backend change); settings without it are v4
  ones: `migratePrefs` drops their accent once and the app saves once. Every `setLook` uses `markV5`, so an accent picked
  in Settings afterwards is kept. Never use `cleanPrefs` alone for settings that get saved.
  Optional vehicle fields `vtype` (card icon) and `vcolor` (card colour index); without them the type is guessed and the
  colours are automatic and distinct per customer (`js/appearance.js`).
  **v5.1 customer-level folders** (saved once for all vehicles): customer folder → `00 เอกสารลูกค้า`
  (`bimeyar = 'cdocs'`) → folders `bimeyar = 'cslot'`, `slot` = `id` (สำเนาบัตรประชาชน) | `cert` (หนังสือรับรองบริษัท) | `nm`
  (Non-Motor ของลูกค้า); names in `CSLOTS` (backend + `js/config.js`), found by tags only, created only by the first
  `upload` / `moveFile` with `cslot` (customer verified before the lock). Files there carry `cslot` in `list`; never an
  invoice; `moveNew` and `aiEditApply` never move them; `moveFile` writes no description (the restore tool reads
  "Moved from:" lines). Old ID / certificate files stay where they are (5.5 etc.); the user may move single files.
  **Sections (v5.2)**: `js/sections.js` (`kindOf` / `nmKindOf`, pure and tested) reads optional file tags
  `appProperties.ptype` = `motor|nonmotor|prb`, `nmtype` = `carrier|cargo|fire|pa|liability|other`. Without tags:
  vehicle folders 1 / 2 / 3 = Motor / Non-Motor carrier / พ.ร.บ.; customer `nm` = Non-Motor other; v3 `policy`
  folder + type `policy` = Motor. Existing files are never automatically re-tagged. `upload` writes only valid tags;
  `updateFile` changes them only when sent ('' removes the tag = folder fallback), never on invoices; `toFile` returns
  them. File sheet: "Insurance type" / "Kind of Non-Motor policy". The พ.ร.บ. page combines insured rows and customers'
  folder-3 files read only (never moved or copied); matching insured/customer names share one entry. "Records & invoices"
  keeps the chosen insured's existing tools. `invKind` classifies RI invoices read only by policy class / item lines;
  PRB invoices always use the พ.ร.บ. tab. `js/viewer.js`: pdf.js **4.10.38** from cdnjs, SHA-384 fetch `integrity`
  (`PDFJS_SRI`), blob module + module worker via `workerPort`, `Promise.withResolvers` polyfill, `isEvalSupported:false`,
  `enableXfa:false`; DPR rendering (16 M pixel canvas cap), page / file navigation and zoom; full-resolution images.
  Files use `getFile` / `prbGetFile`, memory only, file object URLs revoked; nothing saved on the device. The SW never
  caches cdnjs or customer files. Fallback: browser PDF view of an `application/pdf` blob. Copy share link uses
  `shareFile` / `prbShare` (cloud + editor); phone Back closes the full-screen viewer.
  **v5.0 display settings + background photo**: `PREF_LISTS` (old keys kept) += `theme`, `scheme`, `wall`, `gq`, `gtint`
  and accent `lime`; `PREF_NUMS` = glass values clamped on the server (same lists in `js/appearance.js`, tested).
  A person's own background photo lives ONLY in root → "_app" → "backgrounds" (`bimeyar = 'backgrounds'`, made by the
  first `bgSet` only) as files tagged `bimeyar = 'bg'` + `uh` (hash of the email, never the email itself): `bgGet`
  (viewer, own photo only), `bgSet` (editor; ≤ 1.5 MB, real JPEG/PNG/WebP bytes, max 10 per hour, new file saved before
  the old one is trashed), `bgRemove` (viewer, trashes only the caller's own photo). `aclRemove` trashes the person's background. Kept in memory only on the device.
- **AI** (v4.4; v5.3: Gemini ONLY when the user allows it for that one request, see "v5.3.0" below): Claude first, called only from the backend (`aiExtract`, used by every AI feature).
  Keys are Script properties `CLAUDE_API_KEY` and `GEMINI_API_KEY`: never in the repo, never in the frontend, never in logs.
  Claude model: `CLAUDE_MODEL` (`claude-haiku-5-5` only, owner's decision: no Sonnet); PDFs as `document` blocks, photos as
  `image` blocks; NO strict json_schema for Claude (a schema this big gives "compiled grammar is too large"): the shape
  is in `AI_PROMPT_CLAUDE`, the reply is parsed by `claudeParse` and normalized by `claudeNormalize` into the same
  structure as Gemini's (unparseable = Claude failure -> Gemini). Without `CLAUDE_API_KEY`, or when Claude fails, the Gemini `AI_MODELS` are used.
  Models are tried in order (`aiChain`), with retries on 429/5xx/529/timeouts inside a time budget; see `aiExtract`. The AI never saves anything by itself: every value is shown
  to the user first (review screen / "old → new" list). Log AI usage without customer data (`aiLog`).
- **Login**: "Sign in with Google" (openid/email/profile only). The backend verifies the ID token on every
  request (audience = `CLIENT_ID`) and checks the access list.
- **Device password (v3.3)**: after the first Google sign-in a device can get its own session (`createDeviceSession`,
  Google ID token only). Script property `DEVICE_SESSIONS` keeps only the SHA-256 of the secret (+ email, device name,
  created, last used, expires, wrong attempts). **v4.8 sliding expiry**: every use moves `x` to 30 days after that use
  (written with "last used", at most every 10 min), never past `c` + 180 days (`DS_MAX_DAYS`); `me` returns `devExp`
  and the app copies it into the blob (`setExp`). Requests then send `dev: { sid, key }` instead of `token`;
  the role is still read from the ACL on every request, never cached. The device keeps an AES-CTR blob
  (PBKDF2 250k) in localStorage (`by_dev`); there is no check value on purpose, so only the server can tell a wrong
  password and it deletes the session after 5. Never add a check value/hash to the blob.
  **v4.8 "stay unlocked" (owner's decision, replaces "key only in memory")**: only AFTER the server accepted the key
  (`enterCloud` → `remember()`, or right after `createDeviceSession`), the key is also kept in IndexedDB `bimeyar-unlock`
  (record `cur`: AES-GCM ciphertext + a NON-EXTRACTABLE CryptoKey + unlock time `at`). `restore()` at start reopens the
  device without the password while `at` + the chosen time (`by_dev_stay`: 1 / 7 / 30 days, default 30, or 0 = until
  Lock) has not passed; reopening never moves `at`. "Lock" (top bar + Settings), the optional 15-minute auto-lock
  (`by_dev_idle`, default OFF), a wrong key (`bad_pin`), sign out and an ended session delete the record (`lock()` /
  `forget()`); `lock(true)` (no network at start) keeps it. Never store the key or the password in clear, never make
  the wrapping key extractable, never remember a key the server has not accepted.
  Code: `js/device.js`, `sessionAuth` / `dsEdit` in `backend/Code.gs`. Tests: `node tests/device-session.test.mjs`
  (server) + `node tests/device-stay.test.mjs` (stay unlocked, real WebCrypto, fake IndexedDB).
- **Access list**: Script Properties key `ACL` = `{ "email": "admin" | "editor" | "staff" | "viewer" }`. The script owner is always admin.
  **v6.0 Staff** = editor rank minus `STAFF_DENY` (public links, Edit with AI); every Staff response goes through
  `staffRedact` (keys in Script property `STAFF_HIDE`, default phone/email/lineId/contact2/idNo); Staff writes drop
  hidden keys except when creating a customer. New actions that return customer data need NO extra code, but an
  action that returns the company's own contact data must be added to the exemption list in `doPost` on purpose.
  Never return customer data inside a binary/base64 string. Test: `node tests/staff.test.mjs` (canary over ALL actions).

## Hard rules

1. **Never delete or rewrite customer data in a migration.** Never permanently delete anything. Since v5.6 deletes
   never use the Drive trash either: admin-only soft delete (tag `del`), restorable by the owner in Trash & History.
   Only exceptions (temporary copies made by the app, never customer data): the two temp Google Docs of the old invoice
   builder and v5.8 `convTrash` (only files tagged `bimeyar='tmp'` + `conv='1'` directly in root/_app/tmp), and v6.0
   `backupTrash` (only backup files tagged `bimeyar='backup'` directly in root/_app/backups, beyond the newest 30).
2. **Keep the data format backwards compatible.** Do not rename or remove `appProperties` keys, folder-description
   fields, file types (`policy, car, id, claim, payment, other`) or action names. Only add new optional fields,
   and make the code work when they are missing on old items.
3. **Never put customer data, screenshots of real customers, tokens or exports in this repo.** The repo is public.
4. **Requests to Apps Script must stay "simple" CORS requests**: POST, `Content-Type: text/plain`, JSON body,
   no custom headers and **no `xhr.upload` listeners** (they force a CORS preflight, which Apps Script cannot
   answer, and uploads fail with "Could not reach the server").
5. **Do not change `CLIENT_ID`, the OAuth project, the Apps Script project or the deployment URL** unless the owner asks.
6. Keep security checks in the backend: token verification, role checks per action, `assertCustomer` / `assertFile` / `ownerOf`
   (only items inside the Bimeyar folder can be touched). Never trust an email sent by the client.
7. **Folder migration only creates.** `migrateFolders` / `ensureSubs` / `vehicleSlots` / `monthFolder` may create folders
   or add a tag to an exact-name folder. They must never move, rename or delete files. Files move only through `moveFile`,
   after the user confirms one file, or through the owner-approved one-time **move tool** (`moveNew`, admin only, v4):
   it only moves a file into a folder of ITS OWN customer's vehicle, writes the old folder in the description and
   `mvf`/`mvt`/`mvb` tags, gives a pattern name only to names that do not follow the pattern, never touches an invoice's
   name or description, and `moveUndo` can put the last batch back. Old empty folders are never deleted by the app.
8. **Money and dates**: invoice totals are calculated in integer satang in `invoiceTotals` (backend). `calcTotals` in
   `js/invoice.js` is an exact copy for the preview; `node tests/invoice-totals.test.mjs` must pass after any change to either.
   Dates are stored as ISO `YYYY-MM-DD` in CE; Buddhist years (2400+) are converted with `beToCe`.
9. The service worker caches only the app shell list in `sw.js`. Never cache API responses or customer files.

## How to make a change

1. `git pull` first (some fixes were made directly on GitHub).
2. Work on a branch, not on `main`. Test locally (`python3 -m http.server 8765`, origin is allowed in the OAuth client)
   and in "This device only" demo mode, in English, Thai and Persian (RTL), on desktop and phone sizes.
3. Before merging to `main`, tag the current `main` so there is a rollback point:
   `git tag -a vX.Y.Z-stable -m "before <change>" && git push --tags`.
4. Bump `APP_VERSION` in `js/config.js` and `CACHE` in `sw.js` when frontend files change.
5. **Backend changes** (`backend/*`): follow `backend/DEPLOY.md`. If `appsscript.json` scopes change, the owner must run
   `setup` once in the editor before deploying. Paste the new code in the Apps Script editor, then
   **Deploy → Manage deployments → edit (pencil) → Version: New version → Deploy**.
   This keeps the same `/exec` URL. Never create a *new* deployment for an update (that makes a new URL).
   Old versions stay in Apps Script, so a bad backend change can be rolled back by selecting the previous version.
   Keep `backend/Code.gs` in the repo identical to what is deployed.
6. After deploying, test with the owner's account: sign in, list, add a customer, upload a photo and a PDF,
   open a file, then delete the test items.

## v6.2 bills with files, net income, quotations, "not renewed" (own files + own "MONEY SECTION" at the end of Code.gs)

- **Net income = OWNER AND ADMINS ONLY.** Files tagged `income` in root/_app/incomes. Only the `income*` actions
  (need `admin`), the owner's history and the owner's backup may read them. Never add income to `list`, search, bills,
  quotations, files, logs, CacheService, the device or a "something changed" signal: other roles must not even learn that a
  record exists (`me.inc` is sent to admins only). `tests/income.test.mjs` calls EVERY action as editor / staff / viewer /
  no access. One record per vehicle + policy year; name and plate are snapshots, so the history survives a move or delete.
- **Prospects / quotations**: tags `prospect`, `quote`, `quotepdf` in root/_app/prospects and /quotes, never `item`, so they are
  never customers. `QT_SEQ` is their only counter. `items` is a JSON string (scalar changes = undo works). A quotation has
  `pid` or `cid`, never both. Pure rules: `js/quotes.js` = the block in Code.gs (parity test). Paper: `js/quotepaper.js`.
- **`prospectConvert`** creates the customer hidden (`del` + `cvp`), tagged with the prospect (`cvq`), makes the vehicle, then
  shows it with ONE last write. Keep that order; the test stops it at every Drive write.
- **Bill draft** (`js/billdraft.js`): never store it unencrypted, never for another account; `clearDrafts()` at sign-out.
- **Convert dates**: `starts` = { motor, nonmotor, prb } → `policyStart`, `nmOtherStart`, `prbStart`. `{ cid }` without the plate
  in that file answers `{ askCar }` (nothing written) until `car: true / false` is sent.
- **"Not renewed"** (`lapse`, js/lapses.js pure + js/quoteui.js + the block in Code.gs): a mark in root/_app/lapses points to ONE
  insurance (kind + nm + end date) of one vehicle or one พ.ร.บ. section row. It never writes to a policy, date or file.
  `openLapses()` decides each time which marks count (a newer policy, a deleted car / customer ends them); `lapseOf()` hides
  rows through `expiringAll({ hide })` and `computeStatus()` (status `lapsed`). A new list of end dates must use them too.
  Marks travel with `list` (`lapses`; tags `lapses` + `lapse` are in `LIVE_TAGS`). `lid` on a prospect / quotation = the mark.
  `lapseUndo` is for editors (it takes back a mark, not customer data), soft and in History.
- **News**: prospects / quotations = kind `quote`, marks = kind `lapse`. Income actions are `NO_NEWS` in `CHANGES`; `newsOff()` keeps a
  history or backup restore of income silent. Never give income a kind.
- Flags in `me`: `bdraft`, `qt`, `lapse`, `inc` (admin). With an older backend the new screens stay hidden.
- **Status**: LIVE (PR #46 merged 25 Dec 2026 = `dc867f1`; backend **Version 35** DEPLOYED 25 Dec 2026, Code.gs from 0cfd010). The
  v6.1.1 app also works completely with it (`node tests/compat-v611.test.mjs`). `APP_VERSION` 6.2.0, SW cache `bimeyar-v6.2.0`.
  **Rollback**: frontend tag **`v6.1.1-stable`** first, then backend **Version 34**; the new
  folders in root/_app stay, unused, and nothing is lost (marked policies then show as expired again).

## v6.1: saving, live updates, separate policies (read this before adding a write action)

- **One shared change marker**: `changed(kind, ids)` in `backend/Code.gs` is the ONLY place that says "something was
  saved" (customer, vehicle, file, invoice, พ.ร.บ., delete, restore, …). `doPost` calls it for every action listed in
  `CHANGES`, so **a new write action (quotations, income, …) needs exactly one line in `CHANGES`**, for example
  `quoteSave: () => [['quote']]`. Code that saves without `doPost` (a trigger) calls `changed('quote')` itself. Never
  write `CHG_N` or the cache key `chg` directly. `node tests/sync.test.mjs` fails for an action that is neither in
  `CHANGES` nor in the test's list of read-only / personal actions.
  Kinds with ids = `customer`, `vehicle`, `file` (the app fetches these records again); `prb`, `bill`, `avatar`,
  `settings`, `access` = that part is loaded again; `all` = everybody loads the list again. Any other word is allowed:
  the app gives it to `onKind` in `js/live.js`: `onKind.set('quote', () => …)`. The marker holds ids only, no data.
- **Light check** (`sync`, `js/live.js`): every 12 s while the app is visible (30 s / 60 s when nobody touches it), one
  tab per browser asks for all. "Nothing changed" is answered by `syncQuick` from CacheService only and holds no data;
  anything else runs the normal sign-in and role check. The access list is never cached. `list` / `sync` never put
  customer data in the cache. Never redraw while a form is open: use `softDraw()` / `inUse()`.
- **Saving**: `saveEdit` / `saveNew` (js/app.js, `js/saver.js`) run in the background; "saved" is shown only after the
  server's answer, a failed save stays in the card at the bottom (`#tray`) with what was typed. After a save never call
  `reload()`: use `putRec` or `thenNews`. Edits send only the changed fields + `base` (the values the form showed);
  `checkBase` refuses with `edit_conflict` when somebody else changed the same field. Requests without `base` (apps
  before v6.1) are not checked.
- **Sent twice = saved once**: a new file / customer carries a `uid` (tag on the item); `retry: true` returns the saved one.
- **Uploads**: 3 at a time (`limiter`); only the data writing is under the lock (`withLock`), never the whole upload.
- **Policies** (`js/policies.js`): Motor (`policyNo`, `policyStart`, `policyExpiry`, …) is the source of truth of a vehicle.
  A พ.ร.บ. or Non-Motor policy fills only its own optional fields (`prb*`, `nm*`). Missing or mixed dates are only
  listed to check, never changed by the app.
- **v6.1.1 (frontend only)**: plate search goes through `plateQuery` / `plateHits` / `plateHas` (js/vehicles.js) in every
  search, also `ask()` (js/assistant.js, test `ask`): never compare plates with `norm()` only. End dates live only on the
  page `exp` (`drawExp`, `expiryPage` in js/dash.js); the home card opens it with `exp-open` (`data-k` type, `data-w` time).
  A row's own button goes first in `.eacts` of `expRow` with its own `data-act`; the row has `data-kind`, `data-veh`,
  `data-exp`. Rollback: tag `v6.1.0-stable`, backend stays Version 34.
- **Status**: LIVE (PR #47 merged 25 Dec 2026; backend Version 34 DEPLOYED 25 Dec 2026, Code.gs from 6b0ed52), `APP_VERSION` 6.1.0, SW cache `bimeyar-v6.1.0`, shell adds `js/policies.js`,
  `js/live.js`, `js/saver.js`; needs backend **Version 34**
  (the v6.0.1 app also works completely with it: `node tests/compat-v601.test.mjs`).
  **Rollback**: tag **`v6.0.1-stable`** + backend **Version 33**; the new optional fields stay in the records and older
  versions keep them. Tests: `sync`, `compat-v601`, `policies`, `search`, `dash`.
- **Quota** (consumer account, per day: 50,000 property reads/writes, 20,000 UrlFetch, 30 requests at the same time):
  5 people × 8 h × every 12 s = 12,000 checks ≈ 2,000 property reads (worst case, cache always empty: ≈ 48,000);
  every save = 1 read + 1 write for the marker; no UrlFetch per check (sign-in tokens are cached up to 1 h).

## Current deployment

- **v6.0.1 (branch `feature/v6.0.1-unshare-log`, PR pending; needs backend Version 33)**: `unshareFile` writes a
  history line (kind `unshare`, no Restore). `APP_VERSION` 6.0.1, SW cache `bimeyar-v6.0.1`. Order: deploy Version 33
  first (the v6.0.0 app shows the new line with the plain verb key), then merge. Rollback: v6.0.0 + Version 32.
- **v6.0.0 (PR #43 merged; backend Version 32)**: Staff role, hidden contact fields,
  Staff lines in Trash & History, daily records backup + owner restore with preview (see CHANGELOG). `APP_VERSION`
  6.0.0, SW cache `bimeyar-v6.0.0`, shell adds `js/backupui.js`. Order: deploy Version 32 first (works with v5.8.1:
  `staff` is just unknown to the old app), then merge. After deploy the owner turns on Settings → Backup → Daily.
  **Rollback**: tag **`v5.8.1-stable`** + backend **Version 31**. ⚠ FIRST change every Staff person to Viewer (or
  remove them) in Team & access: Version 31 has no rank for `staff` (`undefined < n` is false), so a Staff entry
  would pass EVERY role check there, admin ones included. Version 32 refuses unknown roles. Backups stay, unused.
- **v5.8.1 (PR #41 merged 19 Dec 2026; backend Version 31 DEPLOYED 19 Dec 2026 22:47, Code.gs from ea9b8d1)**: real test on
  "ทดสอบ TEST" passed (delete with Paid warning, restore from Trash & History). `APP_VERSION` 5.8.1, SW cache
  `bimeyar-v5.8.1`. Delete a bill (admin): `billDelete` soft-deletes the record + every PDF of its number + `billsc`
  shortcuts with ONE history line (`type:'bill'`, `extra.ops`, written first; record tagged LAST); `histRestore`
  restores all. `billRead` → `meta()` refuses deleted bills. Numbers never reused (`billRecordsAll` counts deleted).
  `me.bdel = 1` shows the button (`billDelOk` in app.js; `deleteBill` in billui.js). Tests `billdelete`,
  `billdelete-local`. **Rollback**: tag **`v5.8.0-stable`** + backend **Version 30**.
- **v5.8.0 (PR #40 merged 19 Dec 2026 = `3a35da1`; backend Version 30 DEPLOYED 18 Dec 2026 21:33, Code.gs from 580236e)**:
  real test passed (Word → PDF with Thai text, PDF → editable Word, both temp copies went to the Drive trash). `APP_VERSION` 5.8.0, SW cache `bimeyar-v5.8.0`, shell
  adds `js/convert.js` + `js/convertui.js`. "Download as…" (viewer toolbar `.vw-conv`, file window, พ.ร.บ. window, tile
  button `.tile-cv` = a sibling of the tile `<button>` inside `.tile-w`, never nested). Browser only: PDF → JPG/PNG
  (ZIP for several pages, ≤ 100 pages, 200/300 DPI), PDF → picture Word, picture → PDF / JPG / PNG (pdf.js via the
  exported `pdfjs()` of viewer.js, same SRI). Google (Version 30, `me.conv === 1`, cloud only): Word → PDF and PDF →
  editable Word with Thai OCR through `convertFile` (viewer role; `assertFile` / `prbAssertFile`; ≤ 20 MB; 30/hour/person).
  The temp Google Doc lives ONLY in root → `_app` → `tmp` (`bimeyar='tmp'`, created by the first conversion) and goes to
  the Drive trash in `finally` (`convTrash` checks the tags and the parent; `convSweep` = leftovers > 1 h). The original
  file is never written. Results are never cached. Tests: `convert`, `convert-backend`. Without Version 30 the app
  just hides the two Google formats. **Rollback**: tag **`v5.7.0-stable`** + backend **Version 29** (only `convertFile`
  and `me.conv` were added; `_app/tmp` may stay, empty).
- **v5.7.0 (PR #39 merged 18 Dec 2026; frontend only, backend stays Version 29)**: `APP_VERSION` 5.7.0, SW cache
  `bimeyar-v5.7.0`, shell adds `js/billpick.js`. Bill "Policy from saved files": `js/billpick.js` (pure, tested:
  `readable`, `pickGroups`, `rowFor`, `suggestPicks`, `readPlan`) + picker UI in `js/billui.js` (`pickHtml`, `pickRead`,
  `aiRead(i, files, savedIds)` only for this customer's readable files). The browser downloads the picked files
  (`getBlob`, memory only) and sends them to the existing `billAiRead` (max 8 files per vehicle). Context from app.js:
  `allVehicles` (every month + vehicle #1), `thumbs`, `preview`. Customer panel Invoices box lists `S.bills` of the
  customer (`loadBills` reloads when a bill changes, never keeps a stale answer). Real test passed on "ทดสอบ TEST"
  (TEST-BL-2569-0002). **Rollback**: tag **`v5.6.2-stable`** (backend unchanged, Version 29).
- **v5.6.2 (PR #38 merged 18 Dec 2026; backend Version 29 DEPLOYED 18 Dec 2026 17:34, Code.gs from d94787e)**: second review of v5.6.x (Codex gpt-6.3-astra).
  Frontend `APP_VERSION` 5.6.2, SW cache `bimeyar-v5.6.2`. Backend: `unshareUnder` reads every permission page;
  `histApply` calls `unshareUnder` when a restore sets `del='1'`; `shareFile` runs in `withLock`; `saveVehicle` with
  `fromLegacy` refuses (`deleted`) when the customer already has `legacyHidden`. Frontend: `confirmBox` never resumes
  after a lock / sign-out / store change; history paging keeps the `more` cursor string; PRB data reset after a PRB
  restore; merge checks `deleted`. Test `tests/v562.test.mjs`. **Rollback**: tag **`v5.6.1-stable`** + backend **Version 28**.
- **v5.6.1 (PR #36 merged 18 Dec 2026; backend Version 28 DEPLOYED 18 Dec 2026 13:19, Code.gs from 55155cb)**: review fixes of v5.6.0. Frontend `APP_VERSION`
  5.6.1, SW cache `bimeyar-v5.6.1`. Backend: the "hidden?" check of `listAll` (`liveWalk` → `liveParent`) loads the app
  folders once per request (`liveIndex`, one listing per tag in `LIVE_TAGS`) after 12 single lookups: the main `list`
  no longer makes one Drive call per folder (test `tests/v561.test.mjs` limits it to 20). New folder tags that can hold
  customer data must be added to `LIVE_TAGS`. `histList` hides `extra.internal` lines (replaced photos / backgrounds /
  layouts, still in the file). Legacy delete writes its history line first. PRB delete buttons admin-only.
  **Rollback**: tag **`v5.6.0-stable`** + backend **Version 27**.
- **v5.6.0 (PR #35 merged 18 Dec 2026; backend Version 27 DEPLOYED 18 Dec 2026 12:44, Code.gs from b33fc12)**: frontend **v5.6.0** (`APP_VERSION` 5.6.0, SW
  cache `bimeyar-v5.6.0`, shell adds `js/trash.js` + `js/history.js`). **Soft delete only (owner's rule)**: deletes are
  admin-only and set `appProperties.del='1'` (+ `delAt`, `delH`); `isDel` / `listAll(q, includeDeleted)` hide them in
  every path; NEVER add `trashed: true` (tests check it; only the two temp Google Docs of the old invoice PDF builder).
  Customer marker `legacyHidden` (outside CFIELDS, set only by the backend: `saveVehicle` with `fromLegacy`, legacy
  delete, restore) hides "vehicle #1". **History**: root/_app/history (`bimeyar='history'`) → `history-YYYY-MM.json`
  (`bimeyar='hist'`, `ym`), entries `{id, at, by, byName, kind, type, target, changes[{k,old,new}], extra.ops, undoOf,
  undone}`; every edit/delete/move/merge writes one (`histRecord`, failures only logged). `histList` / `histRestore`
  need `'owner'` (= `ownerEmail()`, the script owner; admin is not enough); conflicts return `{conflict}` and the app
  lets the owner pick per field. `saveVehicle`: plate change → `plate_confirm` unless `confirmPlate`; month mismatch
  → `monthMove` hint (nothing moves). `vehMerge` (admin) moves files into the same slot of the kept vehicle (names never
  change) and soft-deletes the empty one. UI: `js/trash.js`. Tests: `softdelete`, `history`, `history-local`.
  **Rollback**: tag **`v5.5.1-stable`** + backend **Version 26** (items hidden by v5.6 then show again; nothing lost).
- **v5.5.1 (PR #34; backend Version 26 DEPLOYED)**: frontend **v5.5.1** (`APP_VERSION` 5.5.1,
  SW cache `bimeyar-v5.5.1`): insurer normalization and aliases, saved vehicle policy AI reading, and company
  withholding-tax export safety. Owner confirmed Version 26 was deployed on **3 Dec 2026 at 15:20**,
  using `backend/Code.gs` from commit `8f4450c`. **Rollback**: tag **`v5.5.0-stable`** (`44c0f17`) + **Version 25**.
- **v5.5.0 (PR feature/invoice-v2; backend Version 25 DEPLOYED)**: new bills (ใบแจ้งหนี้ / ใบวางบิล), see CHANGELOG.
  Frontend **v5.5.0** (`APP_VERSION` 5.5.0, SW cache `bimeyar-v5.5.0`, shell lists every bill JS/CSS/font/harfbuzz file,
  checked by `tests/sw-shell.test.mjs`). Code: `js/bill*.js` (`bill.js` satang maths = `blTotals` in Code.gs; parity test),
  `js/billui.js` (form, preview zoom, paid, AI read), `js/billpaper.js` + `css/bill.css` (paper, fixed colours, self-hosted
  OFL fonts), `js/billedit.js` / `billlayout.js` (layout editor, A4 px), `js/billexport.js` / `billpdf.js` / `billglyph.js`
  (vector PDF, harfbuzz) / `billdocx.js` / `zip.js`, `js/billset*.js` (Bill settings), `js/billai.js`.
  Backend (add-only): `billSettingsGet/Save`, `billLayoutGet/Save`, `billSave/List/Get/Status`, `blSeqReset` (Version 24)
  + `billAiRead` (Version 25; shares `aiReadCore` with `aiExtract`, which is unchanged; cache `bl1_`, aiLog `kind:'bill'`).
  Data: record JSON root/_app/bills (tag `bill`), ONE PDF per number in vehicle folder 4 (`kind:'bill'`, `blid`, `invNo`),
  shortcuts `billsc` in the other vehicles' folders; `BL_SEQ` = { BE year: n }, numbers never reused (trash counts);
  `BL_TEST_CID` (set by hand) → `TEST-BL-…` from `BL_TEST_SEQ`. NO BigInt in Code.gs (`tests/gs-syntax.test.mjs`).
  Old RI-/PRB- invoices: creating and the RI "Edit" removed; existing ones listed / viewable / Paid. Non-Motor and
  พ.ร.บ. bills come later (owner's answers in the local docs/invoice/PROGRESS.md: Non-Motor columns, PRB on the shared BL
  series, PRB PDF in the insured's folder). **Rollback**: frontend tag **`v5.4.0-stable`** + backend **Version 23**
  (bills already in Drive stay; v5.4.0 does not show them).
- **v5.4.0 (live; backend Version 23)**: fixed customer numbers. Frontend **v5.4.0** (`APP_VERSION`
  5.4.0, SW cache `bimeyar-v5.4.0`, shell adds `js/custno.js`) + backend **Version 23** (`cnoInit` / `cnoSwap` / `cnoUndo`,
  `list` returns `cno`, `toCustomer` returns `no`). The list, the section pages (Motor / Non-Motor / พ.ร.บ.) and search
  show the same fixed number and sort by it; before numbering, the shown numbers = the old row numbers (name order), so
  nothing moves. The first admin load with Version 23 numbers every customer in that order (≤150 per call, repeated).
  Admin "…" menu → "Change number" (swap with the holder, confirm with both names) and "Undo number change".
  v5.4 works with Version 22 (no numbering: old row numbers, no menu rows). Tests: `node tests/custno.test.mjs`.
  **Rollback**: Version 22 (numbers stay in the JSON, unused) + frontend tag **`v5.3.0-stable`**.
- **v5.3.0 (frontend live, backend Version 22)**: (1) one month rule everywhere: month folder = `policyStart`
  (วันเริ่มคุ้มครอง), else `contractDate`, else the day added, BE→CE safe (`ymOf` backend, `ymForVehicle` js, tested in
  `tests/month.test.mjs`). Existing month folders are never moved automatically: admin tool "Check month folders"
  (`monthMismatches`, read only) + per-row `vehicleMonthMove` / `vehicleMonthUndo` (admin; moves ONLY that plate folder
  into its own customer's correct month folder under the lock, refuses `conflict` when the plate is already there, tags
  `mmf`/`mmo`/`mmb`, files never renamed or moved one by one, old folder never deleted). (2) **Claude only by default**:
  `aiExtract` without `allowGemini === true` never calls Gemini; when Claude fails (or no Claude key / HEIC) it returns
  `claude_failed`. The app asks EVERY time (`js/aiconsent.js` serialized asks + `js/aiask.js` dialog): Try Claude again /
  Use Gemini this time / Cancel; only that one request is re-sent with `allowGemini:true`; no "always". `aiLog` adds
  `allowGemini`. (3) the AI also returns `ptype` / `nmtype` / `cslot` (whitelisted, cache key `ai8_`), shown on the Smart
  upload review row (badge "AI"), saved only after Save. Order: frontend first (v5.3 works with Version 21, which still
  falls back silently and has no month move), then deploy Version 22. Rollback: tag `v5.2.0-stable` + Version 21.
  With Version 22, deleting `CLAUDE_API_KEY` no longer switches to Gemini silently: every request asks.
- **Backend**: Apps Script deployment **Version 35** (v6.2.0, deployed 25 Dec 2026) live, same `/exec` URL.
  Roll back: Manage deployments → edit → choose the version: Version 34 = v6.1.0 (also v6.1.1), Version 33 = v6.0.1, Version 32 = v6.0.0, Version 31 = v5.8.1 (`billDelete`), Version 30 = v5.8.0 (`convertFile`, 18 Dec 21:33),
  Version 29 = v5.6.2 (also v5.7.0), Version 28 = v5.6.1, Version 27 = v5.6.0, Version 26 = v5.5.1 (optional insurer
  aliases), Version 25 = v5.5.0 bills + billAiRead, Version 24 = bills without billAiRead, Version 23 = v5.4.0,
  Version 22 = v5.3.0, Version 21 = v5.2.0, Version 20 = v5.1.1.
  `backend/Code.gs` on `main` must stay identical to the deployed version (compare before the next backend deploy).
  Version 19 = v4.10.0 (appearance), Version 18 = v4.8.0 (sliding device sessions), Version 17 = v4.7.x.
  Version 15 = v4.5.3 (พ.ร.บ. section + accuracy fixes).
  Quick AI rollback without a deployment: delete Script property `CLAUDE_API_KEY` (Gemini is used at once).
  Version 10 = v4.4.0 (Claude AI + Gemini fallback). Version 9 = v4.3.0 (Edit with AI; "Edit with AI" / "Undo AI edit" need Version 9+). Version 8 = v4.2.0 (restore original file names). Version 7 = v4.0.0 (vehicles, folders per month/plate, Smart upload, move tool). Version 6 = v3.3.0: roll back the
  frontend first; files already moved into the v4 folders stay in Drive but the v3 app does not show them.
  Version 5 = v3.2.0 (incl. the v3.1.2 AI fixes), Version 2 = v3.0.0, Version 1 = the v2 backend.
- **Frontend**: `main` = v6.2.0 after PR #46 (tag `v6.2.0-stable`). Rollback: tag **`v6.1.1-stable`** first, then backend **Version 34**.
  Older rollback: tag **`v6.0.1-stable`** + Version 33; tag **`v5.8.0-stable`** (= v5.8.0, `3a35da1`) + Version 30;
  tag **`v5.7.0-stable`** (= v5.7.0) +
  Version 29; tag **`v5.6.2-stable`** (= v5.6.2) + Version 29; tag
  **`v5.6.1-stable`** (= v5.6.1) + backend **Version 28**; tag **`v5.6.0-stable`** (= v5.6.0) + Version 27;
  tag **`v5.5.1-stable`** (= v5.5.1) + Version 26; tag **`v5.5.0-stable`** (= v5.5.0) +
  backend **Version 25**. Earlier: tag **`v5.4.0-stable`** (= v5.4.0) + Version 23; tag **`v5.3.0-stable`** (= v5.3.0) +
  backend **Version 22**; `v5.2.0-stable` + Version 21. v5.2.0 = PR #29 (shell adds `js/sections.js` and `js/viewer.js`);
  `v5.1.3-stable` (= v5.1.3, PR #28 = v5.1.2 + v5.1.3) + backend **Version 20**.
  Before the v5 redesign: tag **`v4.10.0-stable`** + backend Version 19. `v5.1.1-stable` = v5.1.1.
  Older rollback tags of `main`:
  `v4.9.0-stable` (= v4.9.0), `v4.8.0-stable` (= v4.8.0), `v4.7.2-stable` (= v4.7.2), `v4.7.1-stable` (= v4.7.1), `v4.7.0-stable`, `v4.6.0-stable`, `v4.5.4-stable`, `v4.5.3-stable`, `v4.5.2-pre-fix`,
  `v4.5.1-pre-acc`, `v4.5.0-pre-fix`, `v4.4.1-pre-prb`, `v4.4.0-pre-v4.4.1`. The git history was rewritten on 2026-11-23 to remove real
  customer data from old commits/tests: commit ids before that date are no longer valid; use the tags. Never put real
  names, plates, policy numbers or barcodes in code, prompts, tests or commit messages (use 99-0001, "บริษัท ทดสอบ จำกัด").
  Older: `v4.3-pre-claude` (= `v4.3.0`). Before that: `v4.2.0-stable` (= `v4.2.0`), `v4.1.0-stable` (= `v4.1.0`), `v4.0.0-stable` (= `v4.0.0`), `v3.3.0-stable` (= `v3.3.0`), `v3.2-pre-device` (= `v3.2.0`),
  `v3.1-pre-naming` (= `v3.1.0`), `v3.0.1-stable` (v3.0 look).
  The v2 frontend is tag `v2.0.1-pre-upgrade`.
- **Dashboard (v4.7)**: `js/dash.js` (pure, tested in `tests/dash.test.mjs`): payment due = vehicle `policyStart` + `payDays`
  (optional vehicle fields `payDays`, `paid` ('1'), `paidDate`; missing payDays = 30 IN CODE ONLY, never written to old
  records). Only the current policy of each plate, unpaid, due not older than 60 days (owner's decision). The พ.ร.บ.
  expiring chart uses the พ.ร.บ. section rows (`prbList`), newest PRB per chassis/plate only.
- Tests (v5.5 bills): `node tests/bill.test.mjs` (satang maths, all spec cases), `billset`, `billlayout`, `billsave`
  (backend save / numbering / PDF per number on the fake Drive), `billexport`, `billai`, `gs-syntax` (no BigInt), `sw-shell`.
  Local testing: `python serve.py` (no-cache, port 8765).
- Tests (v5.8): `node tests/convert.test.mjs` + `node tests/convert-backend.test.mjs` ("Download as…"); v5.8.1:
  `billdelete`, `billdelete-local`, `billstatus` (Paid reaches the list summary, survives re-export and delete + restore).
- Tests: `node tests/custno.test.mjs` (v5.4 customer numbers: migration order, next number, swap, undo, no duplicates) + `node tests/custno-guard.test.mjs` (a customer whose description is not a JSON object is skipped, never overwritten), `node tests/sections.test.mjs` (v5.2 classification + backend tags), `node tests/cslot.test.mjs` (v5.1 customer-level folders), `node tests/glass.test.mjs` (v5 glass rects, bezel rule, tab spring, wallpapers; v5.1.2 canvas sized from its own box, never innerWidth), `node tests/accent-migration.test.mjs` (v5.1.2), `node tests/motion.test.mjs` (v5.1.3 page transitions; tab motion + glass presets are in glass.test.mjs), `node tests/background.test.mjs` (v5 background photo),
  `node tests/appearance.test.mjs` (v4.10 photos, prefs + v5 keys, vehicle colours), `node tests/theme.test.mjs` (v5 design tokens, no flash, print paper), `node tests/device-stay.test.mjs` (v4.8 stay unlocked), `node tests/dash.test.mjs`, `node tests/prb.test.mjs` + `node tests/prb-front.test.mjs` (v4.5 พ.ร.บ. section), `node tests/dates.test.mjs` (v4.4.1 dates + AI rules), `node tests/ai-provider.test.mjs` (v4.4 Claude + Gemini fallback), `node tests/aiedit.test.mjs` (v4.3 Edit with AI), `node tests/restore.test.mjs` (v4.2 restore names), `node tests/vehicles.test.mjs` (v4 vehicles, folders, security chain, move tool + undo), `node tests/device-session.test.mjs` (device password, v3.3), `node tests/naming.test.mjs` (naming + backend upload/rename/undo/share on a fake Drive) and `node tests/invoice-totals.test.mjs`.

## Design (owner's decision)

- **30 Nov 2026**: Pejman asked for a **complete redesign** (Apple-style, minimal, liquid glass). The old "keep the v2
  design" rule is retired. Plan and phases: `design-ref/PROMPT-RICH-v5-redesign.md` (reference images + the approved
  glass lab `design-ref/glass-lab.html`, fake sample data only).
- Default theme **Black + neon lime** (`#C8F53C` on `#050607`); presets White & Blue, RICH Gold, Graphite; Light / Dark /
  Auto; liquid glass on the main surfaces.
- **Wallpapers (v5.1.1)**: the owner's photos in `assets/wallpapers/` (`sky`, `meadow`, `moss-layers`, `moss-tiles`,
  `glow-forest`, each with a `-thumb.webp`) plus the generated ones. Theme defaults: lime = moss-layers, blue = sky,
  gold = meadow, graphite = glow-forest. Photos are drawn "cover" with a veil from their brightness (`veilFor`), loaded
  only when chosen and listed in `sw.js`. New `wall` ids must be added to `PREF_LISTS.wall` in BOTH appearance.js and Code.gs.
- **Tokens (v5.0)**: `css/app.css` is built from CSS custom properties: neutrals per `html[data-theme=dark|light]`, accent
  per `html[data-look=lime|blue|gold|graphite]`, optional `html[data-acc=…]`, spacing `data-density`, text size `data-fs`
  (zoom of #app / #tabbar / #sheet-root / #toast-root, never the print sheet). Never hard-code colours in new rules: use
  the tokens (`--ink`, `--s1..3`, `--acc`, `--ok-ink` …). `node tests/theme.test.mjs` checks every token set. The inline
  script at the top of `index.html` paints the cached look (`by_look`, `v: 5`) before the CSS loads (no flash).
- **Glass**: main surfaces carry `data-glass="1".."9"` (priority) and are drawn by `js/glass.js` (WebGL, max 16 shapes,
  topmost-first, idle when nothing moves). Long lists, rows and tiles use the cheap CSS style (`--s1`), never
  `data-glass`. Approved defaults = the "iOS 26" preset; the bezel is always ≤ the corner radius and ≤ 70 % of the half
  height. Sheets use strong CSS glass. The fixed phone tab bar also blurs the content under it.
  v5.1.3: each shape fades with its element (shader `A[]` = product of the opacities up to `<body>`). Never put
  `data-glass` inside a sheet (the sheet's blur hides it): the Settings preview (`.gp` / `#gpStage`, `.gp-shape`)
  has its own small WebGL canvas (`mountPreview` / `previewInvalidate`, same shader, values and wallpaper), kept for
  the session and moved into each new rendering of the sheet; sticky, opaque strip only while pinned (`.gp.stuck`).
  Glass sliders redraw once per frame and are saved on `change` (release). Presets: `GLASS_PRESETS` in appearance.js.
- **Tabs**: the five section tabs always read `Motor · Non‑Motor · พ.ร.บ. · Invoices & Receipts · Payment` in every
  language; the selection slides (`js/tabslide.js`, section 1.3b of the plan). v5.1.3: a ResizeObserver call while the
  pill moves only retargets it (`resizeInstant`); a click right after the bar resized used to snap it. Reduced motion =
  a 150 ms ease (`motionFor`), never a jump; only the first appearance snaps.
- **Section pages (v5.2)** (`design-ref/4-motor-desktop.png`): Motor / Non-Motor / พ.ร.บ. numbered people list with
  search (Non-Motor chips per `nmtype`) → policy cards → View. Desktop ≥1180 px: viewer in a third column; smaller:
  full-screen viewer. Phone: list screen → detail screen with Back.
- **Page change (v5.1.3)**: `goView` / popstate → `swapView`: old page fades out 90 ms, new one fades / slides in 210 ms
  by 8 px from the side of the chosen tab (`js/motion.js`, RTL mirrored; reduced motion = fade). Only `#view` is
  animated (Web Animations, transform + opacity); `mount(true)` skips the staggered `.enter` entrance.
- **Vehicle cards (v5.1.3, owner's decision)**: all cards start closed (no auto-open); a tap on a closed card opens it,
  a tap on the open card's header closes it (`toggleVehCards`, height + opacity ≈ 200 ms, no panel re-render). An open
  card shows the key info first (`vehKey`: vehicle, insurer, policy no., class, premium, period + status), then the
  folders; VIN, engine no., year, colour, body, province and contract date stay in "Details" (`VEH_MORE`).
- Fonts: Inter first (Latin), then **Noto Sans Thai Looped** (Thai, every weight; -apple-system must never come before it,
  or iOS shows a loopless Thai font), Vazirmatn (Persian). Phone: 44 px touch targets, 16 px inputs. Check English, Thai
  and Persian (RTL) at 1440 px and 390 px, light AND dark, Liquid and Simple glass.
- The invoice preview / PDF and print rules live in `css/print.css` and stay white paper. Phone: the พ.ร.บ. records
  table is one card per row (`.prb-cards`, cells carry `data-l` labels).

## Rollback

- Frontend: `git revert <commit>` (or reset `main` to the last `*-stable` tag) and push.
  Full rollback of v3: revert to tag `v2.0.1-pre-upgrade` (e.g. `git revert -m 1 <v3 merge commit>`) and push.
- Backend: Apps Script → Deploy → Manage deployments → edit → choose the previous version → Deploy.
  Full rollback of v3: choose **Version 1**. (The v3 backend also works with the v2 frontend, so roll back the frontend first.)
- Data: deleted items are in the Drive trash for 30 days.
