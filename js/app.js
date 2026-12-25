import { APP_VERSION, API_URL, MAX_UPLOAD_MB, FOLDERS, CSLOTS } from './config.js';
import { t, num, lang, setLang, applyDir, LANGS } from './i18n.js';
import { $, $$, esc, digits, norm, fmtDay, dateFmt, setDateFmt, todayIso, monthKey, monthName, daysLeft, fmtSize, TYPES, typeLabel, isImage, isPdf, icon, hue, makeThumb, compressImage } from './util.js';
import { LocalStore } from './store-local.js';
import { ApiStore } from './store-remote.js';
import * as auth from './auth.js';
import * as device from './device.js';
import { ask } from './assistant.js';
import { seedDemo } from './demo.js';
import { baht, invoiceHtml, INVOICE_CSS } from './invoice.js';
import { prepare, normalize, diff, fileNote, FIELD_GROUPS, DATE_FIELDS } from './ai.js';
import { checkCustomer, findDuplicates, thaiPhone, money, latinDigits } from './validate.js';
import { buildName, docNameFromOld, plateOnly, plateFromName, followsPattern, monthOf, extOf, withExt, safeName, uniqueIn } from './naming.js';
import { VSLOTS, VSLOT, FILE_SLOTS, VFIELDS, VGROUPS, NM_KINDS, polKeys, policyOf, policiesOf, vehiclesOf, latestOf, byMonth, ymText, ymFolder, ymForVehicle, vehicleFileName, slotFromAi, allVehicles, monthMismatches, searchVehicles, plateHits, plateQuery, plateHas, movePlan, moveName, plateKey, nameKey, needsAiRead, detectVehicles, aiEditSuggest } from './vehicles.js';
import { PRB_FIELDS, prbStatus, sortRows, prbTotals, vatCheck, prbFileName, rowFromAi, isPrbDoc, findDup, prbSanity, suggestInsured, groupInsured, prbPost, suggestPolicyNo, majorityName, consensusName, spellingChoices } from './prb.js';
import { parseDate, isoToday, fmtDMY } from './dates.js';
import * as look from './appearance.js';
import { payDue, paymentItems, paymentBuckets, greetingOf, payThisMonth, expiringAll, expiryPage, EXP_WINS, datesToCheck, prbLinks } from './dash.js';
import * as glass from './glass.js';
import { attachSlider, syncSliders } from './tabslide.js';
import { viewDir, pageFrames } from './motion.js';
import { docKind, policyDiff, bestDiff, fieldsToSave, composeVehicle, markBasics, basicFrom, planBatch, newVehicle, choices, rowConf, isC, BASICS } from './policies.js';
import { PTYPES, aiTypeOf, NMTYPES, kindOf, nmKindOf, motorOf, nonmotorOf, prbPeople, invKind, customersWith, stOfDays, daysTo } from './sections.js';
import { openViewer, closeViewer, viewerOpen, viewerDocked, pdfjs } from './viewer.js';
import { openConvert } from './convertui.js';
import { canConvert } from './convert.js';
import { setAiAsk } from './aiconsent.js';
import { askClaudeFailed } from './aiask.js';
import { noOf, sortByNo, custNos, nextFreeInfo } from './custno.js';
import { initBill, openBill, openSavedBill, billDrafts } from './billui.js';
import { clearDrafts } from './billdraft.js';
import { initIncome, incomeOn, incomeBox, incomePage, incomeAdd, resetIncome } from './incomeui.js';
import { initQuotes, quotesOn, quoteCard, quotePage, quoteBox, quoteFor, resetQuotes, staleQuotes } from './quoteui.js';
import { initBillSettings } from './billsetui.js';
import { Saver, newUid, limiter } from './saver.js';
import { applyNews, startLive, onKind } from './live.js';
import { openLapses, lapseOf, lapseOfVehicle } from './lapses.js';
import { initTrash, deleteVehicleSheet } from './trash.js';
import { initBackups, backupChange } from './backupui.js';

/*
 * Layout (v5.0): app shell with the five section tabs (Motor, Non-Motor, พ.ร.บ., Invoices & Receipts, Payment), each
 * page has its own address (#motor …); Dashboard (#home), Customers, All files and Renewals stay reachable.
 * Main surfaces are liquid glass (js/glass.js), tab bars slide (js/tabslide.js). Data and actions are unchanged.
 */

const cloudReady = () => auth.configured() && !!API_URL;
let savedMode = null;
try { savedMode = localStorage.getItem('by_mode'); } catch { }

const S = {
  prbDash: null, prbDashStore: null, prbDashRequest: 0, payScale: 'weeks',
  view: 'dash', customers: [], files: [], invoices: [], vehicles: [], exp: {}, vexp: {}, renew: [], company: null, sel: null, store: null,
  allVeh: '',            // v6.1: customer whose "show all vehicles" was pressed during a plate search
  expKind: '', expWin: '',   // page "Policies expiring": type and time filter ('' = all, time: expired | d30)
  openVeh: '', openSlot: '', openCslot: '',   // v4: the open vehicle card and folder in the case file; v5.1 customer-level folder
  gate: null,            // null | 'loading' | 'signin' | 'expired' | 'deny' | 'config' | 'gis' | 'unlock' | 'setpin' (v3.3)
  pinLeft: null, pinMsg: '',   // unlock screen: wrong attempts left / message
  denied: '', role: 'admin', me: null,
  mode: savedMode === 'local' || !cloudReady() ? 'local' : 'cloud',
  filters: { customer: '', type: '', period: '', q: '', status: '', inv: '' },
  folderTab: '', mobileDetail: false,
  // v5.2 section pages: chosen person + search per page, Non-Motor kind chip, phone detail screen, invoice tab
  sec: { motor: { sel: '', q: '' }, nonmotor: { sel: '', q: '', nm: '' }, prb: { sel: '', q: '' } }, secDetail: false, invTab: 'motor',
};
const cust = id => S.customers.find(c => c.id === id);
/** v4: vehicles of a customer (records + the legacy "vehicle #1" from the customer details), newest month first */
const vehOf = c => vehiclesOf(typeof c === 'string' ? cust(c) : c, S.vehicles);
const vehById = id => !id ? null : S.vehicles.find(v => v.id === id) || (String(id).startsWith('L:') ? vehOf(String(id).slice(2)).find(v => v.id === id) || null : null);
const vehLabel = v => v ? `${v.plate || t('vh.noPlate')} · ${ymText(v.ym)}` : '';
const slotName = id => VSLOT[id] ? iso(VSLOT[id].th) : '';
const narrow = () => matchMedia('(max-width: 820px)').matches;
/** v5: pages that show the customers panel (Dashboard, Customers); v5.2: Motor has its own section page */
const PANEL_VIEWS = new Set(['dash', 'customers']);
const SEC_VIEWS = new Set(['motor', 'nonmotor', 'prb']);
const hasPanel = () => PANEL_VIEWS.has(S.view);
/** v5.4: the list is sorted by the fixed customer number; not yet numbered = after them by name (the old order) */
const byName = (a, b) => a.name.localeCompare(b.name, lang);
function sortCustomers() { S.customers = sortByNo(S.customers, byName); S.cnos = custNos(S.customers, byName); }
/** the number shown for a customer everywhere (main list, section pages, search) */
const cnoText = id => S.cnos?.has(id) ? num(S.cnos.get(id)) : '';
const canEdit = () => S.role === 'admin' || S.role === 'editor' || S.role === 'staff';
/** v6.0: Staff = editor rights, but no public links, no Edit with AI and no hidden contact fields (Code.gs enforces all) */
const isStaff = () => S.role === 'staff';
const staffHidden = k => isStaff() && (S.me?.hide || []).includes(k);
const isAdmin = () => S.role === 'admin';
/** v5.6: the script owner (cloud: `me.owner` from the backend; Code.gs enforces it). This device: the only user. */
const isOwner = () => S.mode === 'cloud' ? !!S.me?.owner && S.role === 'admin' : S.role === 'admin';
const delTip = () => t(isOwner() ? 'del.softOwner' : 'del.soft');
const setMode = m => { S.mode = m; try { localStorage.setItem('by_mode', m); } catch { } };
const aiOn = () => !!S.store?.aiReady && canEdit();
const initial = s => (String(s || '').trim()[0] || '?').toUpperCase();
const FOLDER = Object.fromEntries(FOLDERS.map(f => [f.slot, f]));
// keep folder and file names in their own direction inside Persian (RTL) text: "01_กรมธรรม์" must not flip
const iso = s => '⁨' + s + '⁩';
const dfmt = () => dateFmt() === 'be' ? 'be' : 'ce';

const PROVINCES = 'กรุงเทพมหานคร กระบี่ กาญจนบุรี กาฬสินธุ์ กำแพงเพชร ขอนแก่น จันทบุรี ฉะเชิงเทรา ชลบุรี ชัยนาท ชัยภูมิ ชุมพร เชียงราย เชียงใหม่ ตรัง ตราด ตาก นครนายก นครปฐม นครพนม นครราชสีมา นครศรีธรรมราช นครสวรรค์ นนทบุรี นราธิวาส น่าน บึงกาฬ บุรีรัมย์ ปทุมธานี ประจวบคีรีขันธ์ ปราจีนบุรี ปัตตานี พระนครศรีอยุธยา พะเยา พังงา พัทลุง พิจิตร พิษณุโลก เพชรบุรี เพชรบูรณ์ แพร่ ภูเก็ต มหาสารคาม มุกดาหาร แม่ฮ่องสอน ยโสธร ยะลา ร้อยเอ็ด ระนอง ระยอง ราชบุรี ลพบุรี ลำปาง ลำพูน เลย ศรีสะเกษ สกลนคร สงขลา สตูล สมุทรปราการ สมุทรสงคราม สมุทรสาคร สระแก้ว สระบุรี สิงห์บุรี สุโขทัย สุพรรณบุรี สุราษฎร์ธานี สุรินทร์ หนองคาย หนองบัวลำภู อ่างทอง อำนาจเจริญ อุดรธานี อุตรดิตถ์ อุทัยธานี อุบลราชธานี'.split(' ');
const POLICY_TYPES = ['ชั้น 1', 'ชั้น 2+', 'ชั้น 2', 'ชั้น 3+', 'ชั้น 3', 'พ.ร.บ.'];

/* ================= connect & load ================= */
async function connect() {
  resetPrb(); resetIncome(); resetQuotes();
  S.store = null; S.gate = null;
  if (S.mode === 'local') {
    const l = new LocalStore();
    await l.init();
    S.store = l; S.role = 'admin'; S.me = null;
    applyRole();
    return reload(true);
  }
  if (!cloudReady()) return showGate('config');
  // Device password (v3.3): this device signed in with Google before -> only the password, no Google
  // v4.8: a device that was unlocked before stays open (reload, app update, switching apps) for the chosen time
  if (device.has()) {
    if (device.unlocked()) return enterCloud();
    showGate('loading');
    return (await device.restore()) ? enterCloud() : showGate('unlock');
  }
  showGate('loading');
  let has;
  try { has = await auth.init(lang); }
  catch { return showGate('gis'); }
  if (has) return enterCloud();
  showGate('signin');
  auth.getToken().then(tok => { if (tok && S.gate === 'signin') enterCloud(); });   // One Tap / silent sign-in
}

let entering = false;
async function enterCloud() {
  if (entering) return;
  entering = true;
  try {
    showGate('loading');
    const st = new ApiStore();
    const me = await st.init();
    S.store = st; S.me = me; S.role = me.role; S.sel = null;
    applyRole();
    S.pinLeft = null; S.pinMsg = '';
    // v4.8: the server accepted this device's key: keep it for "stay unlocked" and take the renewed expiry
    if (me.dev) { device.setExp(me.devExp); device.remember(); }   // not awaited: a slow IndexedDB never blocks the start
    syncPrefs(st);   // v4.10 display settings saved with the account (not awaited)
    // Right after "Sign in with Google": offer a device password (once; "Skip" keeps the old behaviour)
    if (!me.dev && !device.has() && !device.skipped()) return showGate('setpin');
    await reload(true);
  } catch (e) {
    handleError(e);
  } finally { entering = false; }
}

auth.onSignIn(() => { if (S.mode === 'cloud' && S.gate && S.gate !== 'loading' && S.gate !== 'unlock' && S.gate !== 'setpin') enterCloud(); });

/** Google sign-in screen. Sets up Google sign-in first (not loaded when the device was opened with its password). */
async function googleGate(kind = 'signin') {
  showGate('loading');
  try { await auth.init(lang); } catch { return showGate('gis'); }
  showGate(kind);
}

/** Auto-lock (15 min without use) and the device locking for any other reason: data leaves the screen and memory. */
function lockNow() {
  device.lock();
  closeSheet(); resetIncome(); resetQuotes();
  dropBg();
  S.store = null; S.me = null; S.customers = []; S.files = []; S.invoices = []; S.lapses = []; S.lap = []; lapOwn.clear(); S.company = null; S.pinLeft = null; S.pinMsg = '';
  showGate('unlock');
}
device.watchIdle(() => { if (S.mode === 'cloud' && device.has()) lockNow(); });

function showGate(g, email = '') {
  S.gate = g; S.denied = email || S.denied;
  closeSheet(); if (!S.store) { resetIncome(); resetQuotes(); } mount(); drawTray();
}

async function reload(remount = false) {
  const { customers, files, invoices, vehicles, cno, lapses } = await S.store.loadAll();
  S.customers = customers; sortCustomers();
  S.cno = cno || null;
  S.vehicles = vehicles || [];
  S.files = files.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  S.invoices = (invoices || []).sort((a, b) => String(b.no).localeCompare(String(a.no)));
  S.bills = null;   // v5.5 bills: loaded again when the Invoices page needs them
  S.lapses = ownLapses(lapses || []);   // v6.2 "not renewed"
  staleQuotes();   // v6.2
  S.gate = null;
  keepPending();
  computeStatus();
  if (!cust(S.sel)) S.sel = S.customers[0]?.id || null;
  if (S.filters.customer && !cust(S.filters.customer)) S.filters.customer = '';
  S.quota = await S.store.quota().catch(() => null);
  loadAvatars();   // v4.10 profile photos, in the background
  if (!S.company) S.store.getSettings().then(c => { S.company = c; }).catch(() => { });
  if (remount) mount(); else drawAll(false);
  loadPrbDash();
  cnoNumberAll();
  goLive(); drawTray();
}

/**
 * v5.4 one-time numbering: an admin's app gives the customers without a number exactly the numbers they show now
 * (the list order), in the background. Only with a backend that knows numbers (cno in the list answer).
 * Nothing on screen changes: the shown numbers were already these.
 */
let cnoBusy = null;
function cnoNumberAll() {
  const store = S.store;
  if (cnoBusy === store || !isAdmin() || !S.cno || !store?.cnoInit || !S.customers.some(c => !noOf(c))) return;
  cnoBusy = store;
  (async () => {
    for (let i = 0; i < 40; i++) {
      const r = await store.cnoInit(S.customers.filter(c => !noOf(c)).map(c => c.id));
      if (S.store !== store) return;
      for (const d of r.done || []) { const c = cust(d.id); if (c) c.no = d.no; }
      if (!r.more) break;
    }
    S.cno = { ...S.cno, ready: true };
    sortCustomers(); drawAll(false);
  })().catch(e => console.warn('customer numbering', e?.code || e)).finally(() => { if (cnoBusy === store) cnoBusy = null; });
}

// Optional dashboard data must never delay or block the customer dashboard.
function loadPrbDash() {
  const store = S.store, request = ++S.prbDashRequest;
  if (S.prbDashStore !== store) S.prbDash = null;
  S.prbDashStore = store;
  drawDues();
  Promise.resolve().then(() => store.prbList()).then(data => {
    if (S.store !== store || request !== S.prbDashRequest) return;
    S.prbDash = data; S.prbDashErr = false;
    if (S.lapses?.length) computeStatus();   // v6.2
    drawCharts(); if (S.view === 'exp') drawExp(); syncChrome();
  }).catch(() => {
    if (S.store === store && request === S.prbDashRequest) { S.prbDash = null; S.prbDashErr = true; drawDues(); drawStats(false); }
  });
}

/* ================= v6.1 saving in the background, live updates ================= */
/**
 * A change is on the screen at once, marked "saving…"; only the server's answer makes it "saved". If the save fails the
 * old values come back, a card at the bottom keeps what was typed ("Try again" / "Open the form").
 * PEND: record id -> { srv: the record as the server knows it, jobs: running saves whose values lie on top }.
 */
const SV = new Saver(job => { drawTray(); if (job.state === 'done') softDraw(); });
const PEND = new Map(), REC_LIST = { customer: 'customers', vehicle: 'vehicles', file: 'files' };
const who = () => S.mode === 'cloud' ? S.me?.email || '' : 'local';
const sheetOpen = () => !!$('#sheet-root .overlay.in');
function showRec(kind, id) {
  const p = PEND.get(id); if (!p) return;
  const list = S[REC_LIST[kind]], i = list.findIndex(x => x.id === id), rec = { ...p.srv };
  for (const j of p.jobs) Object.assign(rec, j.patch);
  if (p.jobs.size) rec._saving = true; else { delete rec._saving; PEND.delete(id); }
  if (i >= 0) list[i] = rec;
}
/** News about a record that is being saved: remembered below the values on their way (see applyNews) */
const holdNews = (kind, rec) => { const p = PEND.get(rec.id); if (!p) return false; p.srv = { ...p.srv, ...rec }; showRec(kind, rec.id); return true; };
/** After the list was loaded again: running saves stay on top of the fresh records */
function keepPending() {
  for (const [id, p] of PEND) for (const kind of Object.keys(REC_LIST)) {
    const rec = S[REC_LIST[kind]].find(x => x.id === id);
    if (rec) { p.srv = rec; showRec(kind, id); }
  }
}
/** One record from a server answer into the lists */
function putRec(kind, rec) { applyNews(S, { [REC_LIST[kind]]: [rec] }, holdNews); if (kind === 'customer') sortCustomers(); }

/** Draws again after a change that did not come from a click: never while a form, an open file or a text field is in use */
let dirty = false;
function inUse() {
  const a = document.activeElement;
  return sheetOpen() || viewerOpen() || !!(a?.closest('#view') && a.matches('input, textarea, select, [contenteditable]') && a.dataset.f !== 'q')
    || (!getSelection()?.isCollapsed && !!getSelection()?.anchorNode?.parentElement?.closest('#view'));
}
function softDraw() {
  if (S.gate || !S.store) return;
  computeStatus();
  if (!cust(S.sel)) S.sel = S.customers[0]?.id || null;
  if (inUse()) { dirty = true; return; }
  dirty = false;
  drawDues(); drawStats(false); drawFilters(false); drawResults(false); syncChrome();
}
setInterval(() => { if (dirty && !document.hidden && !inUse()) softDraw(); }, 700);

const FILE_KEYS = ['name', 'type', 'expiry', 'note', 'ptype', 'nmtype'];
const AUTH_CODES = ['auth', 'locked', 'bad_pin', 'forbidden'];
const errText = e => { const k = e?.key || MSG_ERR[e?.message] || ERR[e?.code] || (e?.code === 'busy' ? 'sv.busy' : ''); return k ? t(k) : e?.message || t('err.generic'); };
const theStore = () => { if (!S.store) throw Object.assign(new Error('locked'), { code: 'locked' }); return S.store; };
const SEND = {
  customer: j => theStore().saveCustomer({ id: j.rid, ...(theStore().fast ? {} : { name: cust(j.rid)?.name }), ...j.patch }, { base: j.base }),
  vehicle: j => theStore().saveVehicle({ id: j.rid, ...j.patch }, { ...j.opts, base: j.base, lite: true }),
  file: j => theStore().updateFile({ ...S.files.find(f => f.id === j.rid), ...j.patch, id: j.rid }, { base: j.base }),
};
/**
 * Saves changed fields of ONE existing record. patch = only the changed fields, was = the record as the form showed it.
 * o = { label, opts, form (to open it again), done(answer) }
 */
function saveEdit(kind, id, patch, was, o = {}) {
  return SV.add({
    kind, rid: id, key: id, who: who(), patch, base: Object.fromEntries((kind === 'file' ? FILE_KEYS : Object.keys(patch)).map(k => [k, was?.[k] ?? ''])),   // a file is sent whole: the server keeps the fields this form did not touch
    label: o.label || '', opts: o.opts || {}, form: o.form,
    start(j) {
      let p = PEND.get(id);
      if (!p) { const rec = S[REC_LIST[kind]].find(x => x.id === id); if (!rec) return; PEND.set(id, p = { srv: rec, jobs: new Set() }); }
      p.jobs.add(j); showRec(kind, id); softDraw();
    },
    run: j => SEND[kind](j),
    done(r, j) {
      const p = PEND.get(id);
      if (p) { p.srv = { ...p.srv, ...r, ...(kind === 'vehicle' ? { folders: p.srv.folders } : {}), ...(kind === 'file' ? { thumb: p.srv.thumb } : {}) }; p.jobs.delete(j); showRec(kind, id); }
      if (kind === 'customer') sortCustomers();
      if (S.gate || who() !== j.who) return;
      if (o.done) o.done(r); else toast(t('t.saved'));
    },
    fail(e, j) {
      const p = PEND.get(id); if (p) { p.jobs.delete(j); showRec(kind, id); }
      saveFailed(e, j);
    },
  });
}
function saveFailed(e, j) {
  if (kindOfErr(e) === 'conflict') j.ask = 'conflict';
  else if (e.code === 'plate_confirm') j.ask = 'plate';
  if (AUTH_CODES.includes(e.code) || e.auth) return S.store ? handleError(e) : undefined;
  if (['not_found', 'deleted'].includes(e.code) && S.store) reload().catch(() => { });   // the record is gone: show what is really there
  softDraw();
  if (j.ask && !sheetOpen()) return askJob(j);
  toast(j.ask ? t('sv.needYou', { x: j.label }) : t('sv.failedT', { x: j.label, y: errText(e) }), 'err');
}
const kindOfErr = e => e?.code === 'edit_conflict' && e.fields?.length ? 'conflict' : '';
/** A new record: nothing is on the screen before the server confirmed it, only the card "saving…" */
function saveNew(o) { return SV.add({ who: who(), fail: saveFailed, ...o }); }
const unsaved = () => [...SV.jobs, ...UPS].some(x => !who() || x.who === who());
addEventListener('beforeunload', e => { if (unsaved()) { e.preventDefault(); e.returnValue = ''; } });

/** The card(s) at the bottom: running saves, failed saves, uploads */
function drawTray() {
  const el = $('#tray'); if (!el) return;
  const me = who(), jobs = S.gate ? [] : SV.jobs.filter(j => j.who === me), ups = S.gate ? [] : UPS.filter(u => u.who === me);
  el.innerHTML = jobs.map(j => j.state === 'busy'
    ? `<div class="tr" role="status"><span class="spin sm"></span><span class="tr-t">${t('sv.saving', { x: `<bdi>${esc(j.label)}</bdi>` })}</span></div>`
    : `<div class="tr err" role="alert">${icon('alert', 17)}<span class="tr-t"><b>${t(j.ask ? 'sv.needYou' : 'sv.failed', { x: `<bdi>${esc(j.label)}</bdi>` })}</b>${j.ask ? '' : `<small>${esc(errText(j.err))}</small>`}</span>
      <span class="tr-b">${j.ask ? `<button class="btn primary sm" data-act="sv-ask" data-id="${j.id}">${t('sv.show')}</button>` : `<button class="btn primary sm" data-act="sv-retry" data-id="${j.id}">${t('sv.retry')}</button>${j.form ? `<button class="btn ghost sm" data-act="sv-form" data-id="${j.id}">${t('sv.form')}</button>` : ''}`}
      <button class="icon-btn sm" data-act="sv-drop" data-id="${j.id}" aria-label="${t('sv.drop')}">${icon('x', 15)}</button></span></div>`).join('') + ups.map(upCard).join('');
}
async function dropJob(j) {
  if (!j || j.state === 'busy') return;
  if (await confirmBox(t('sv.dropQ', { x: `<b><bdi>${esc(j.label)}</bdi></b>` }), t('sv.drop'))) SV.drop(j);
}
/** Opens the form again with everything that was typed */
function openJobForm(j) {
  if (!j?.form || j.state === 'busy') return;
  SV.drop(j); j.form();
}
/** The save needs an answer: somebody else changed the same field, or the server saw another plate */
async function askJob(j) {
  if (!j?.ask) return;
  if (j.ask === 'plate') {
    const e = j.err;
    if (!await confirmBox(t('vh.plateQ', { a: `<b dir="ltr">${esc(e.old || '')}</b>`, b: `<b dir="ltr">${esc(e.new || j.patch.plate || '')}</b>` }), t('vh.plateOk'), false)) return;
    j.ask = ''; j.opts.confirmPlate = true; return void SV.go(j);
  }
  const show = (k, v) => k === 'type' ? esc(typeLabel(v)) : v ? esc(fmtVal(k, v)) : `<i>${t('sv.empty')}</i>`;
  const lab = k => ({ type: t('fl.type'), expiry: t('fl.expiry'), ptype: t('fl.ptype'), nmtype: t('fl.nmtype') })[k] || (j.kind === 'file' && k === 'name' ? t('u.fileName') : fieldLabel(k));
  CFL = j;
  sheet({ title: t('sv.confT'), sub: `<bdi>${esc(j.label)}</bdi>`, cls: 'wide', body: `<p class="note warn">${icon('alert', 15)}<span>${t('sv.confTip', { x: `<bdi>${esc(j.err.by || t('sv.someone'))}</bdi>` })}</span></p>
    <form id="cflForm">${j.err.fields.map(f => `<fieldset class="fgroup cfl"><legend>${esc(lab(f.k))}</legend>
      <label class="cfl-o"><input type="radio" name="${esc(f.k)}" value="now" checked><span><small>${t('sv.now')}</small><b><bdi>${show(f.k, f.now)}</bdi></b></span></label>
      <label class="cfl-o"><input type="radio" name="${esc(f.k)}" value="mine"><span><small>${t('sv.mine')}</small><b><bdi>${show(f.k, f.mine)}</bdi></b></span></label></fieldset>`).join('')}</form>`,
    foot: `<span class="sp"></span><button class="btn ghost" data-act="close-sheet">${t('sv.later')}</button><button class="btn primary" data-act="sv-pick">${t('btn.save')}</button>` });
  sheetClose = () => { CFL = null; };
}
let CFL = null;
function pickConflict() {
  const j = CFL, form = $('#cflForm'); if (!j || !form) return;
  for (const f of j.err.fields) {
    if (form.elements[f.k].value === 'mine') j.base[f.k] = f.now; else { delete j.patch[f.k]; delete j.base[f.k]; }
  }
  // the other person's values are the ones to show from now on
  const p = S[REC_LIST[j.kind]].find(x => x.id === j.rid);
  if (p) putRec(j.kind, { id: j.rid, ...Object.fromEntries(j.err.fields.map(f => [f.k, f.now])) });
  j.ask = ''; closeSheet();
  if (Object.keys(j.patch).length) return void SV.go(j);
  SV.drop(j); softDraw(); toast(t('sv.keptOther'));
}
/** Runs a save that has its own code path, then fetches only what it changed (no full reload) */
async function thenNews(fn) {
  const st = S.store, from = st.revs?.n;
  const out = await fn();
  if (S.store !== st) return out;
  const news = st.fast && st.sync && from != null ? await st.sync(from).catch(() => null) : null;
  if (!news || news.full) await reload().catch(() => { });
  else { onNews(news); }
  return out;
}

/* ---- live updates: what other people saved ---- */
let live = null, lastFull = 0;
onKind.set('lapse', () => {   // v6.2 somebody marked / took back "not renewed"; Drive's search can be some seconds late: asked twice
  const st = S.store, get = () => S.store === st && st.lapseList?.().then(l => { if (S.store === st) { S.lapses = ownLapses(l); softDraw(); } }).catch(() => { });
  get(); setTimeout(get, 8000);
});
/** Own marks of the last minute stay on the screen while Drive's search is late. id → [record | null = taken back, time] */
const lapOwn = new Map();
function ownLapses(list) {
  for (const [id, [r, at]] of lapOwn) if (Date.now() - at > 60000) lapOwn.delete(id); else if (!r) list = list.filter(l => l.id !== id); else if (!list.some(l => l.id === id)) list = [...list, r];
  return list;
}
function lapsePut(id, r) {
  lapOwn.set(id, [r, Date.now()]); S.lapses = (S.lapses || []).filter(l => l.id !== id).concat(r ? [r] : []);
  computeStatus(); drawDues(); drawStats(false); drawResults(false); syncChrome();
}
onKind.set('quote', () => staleQuotes(true));   // v6.2 prospects + quotations of other people. Net income has no kind: nobody is told about it.
function onNews(n) {
  const st = S.store; if (!st || S.gate) return;
  if (n.role && n.role !== S.role) return accessChanged();
  if (n.full) return void reload().catch(e => console.warn('live reload', e?.code || e));
  const kinds = new Set(n.kinds || []);
  if (applyNews(S, n, holdNews)) { sortCustomers(); sortFiles(); softDraw(); }
  if (n.rev > st.revs.n) st.revs.reset(n.rev);
  if (kinds.has('prb')) { if (S.view === 'prb' && P.data && !sheetOpen()) loadPrb(); else loadPrbDash(); }
  if (kinds.has('bill')) { if (S.view === 'inv' && !sheetOpen()) loadBills(true); else S.bills = null; }
  if (kinds.has('avatar')) loadAvatars();
  if (kinds.has('settings')) st.getSettings().then(c => { S.company = c; }).catch(() => { });
  if (kinds.has('access') && isStaff()) st.refreshMe().then(me => { S.me = me; return reload(); }).catch(() => { });
  for (const k of kinds) onKind.get(k)?.(n);
}
/** The owner changed this person's role: start again with the new rights (after open forms are finished) */
function accessChanged() {
  if (sheetOpen() || unsaved()) return;   // asked again by the next check
  toast(t('lv.role')); enterCloud();
}
function goLive() {
  lastFull = Date.now();
  live ||= startLive({
    who: () => S.mode === 'cloud' && !S.gate && S.store?.fast && S.me ? S.me.email + '|' + S.role : '',
    rev: () => S.store?.revs?.n ?? 0,
    ask: async () => {
      // changes made directly in Google Drive have no change number: the whole list again every 30 minutes
      if (Date.now() - lastFull > 30 * 60000 && !unsaved()) { await reload(); return null; }
      return S.store.sync(S.store.revs.n);
    },
    news: onNews,
    error: e => {
      if (AUTH_CODES.includes(e?.code) || e?.auth) handleError(e);
      return false;
    },
  });
  // Drive's search can be some seconds late right after a change: the newest records are read once more, one by one
  const st = S.store;
  if (st?.fast && st.soon != null) setTimeout(() => { if (S.store === st && !S.gate) st.sync(st.soon, true).then(n => { if (n && !n.full) onNews({ ...n, rev: 0 }); }).catch(() => { }); }, 4000);
}
const sortFiles = () => {
  S.files.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  S.invoices.sort((a, b) => String(b.no).localeCompare(String(a.no)));
};

function applyRole() {
  document.body.classList.toggle('ro', !canEdit());
  document.body.classList.toggle('adm', isAdmin() && S.mode === 'cloud');
}

const ERR = { network: 'err.network', offline: 'err.offline', timeout: 'err.timeout', role: 'err.role', not_found: 'err.not_found', server: 'err.server', too_big: 'err.tooBig' };
const MSG_ERR = { 'Insured folder is not empty': 'prb.notEmpty', 'PRB invoices exist': 'prb.invExist' };
function handleError(e) {
  const code = e?.code;
  if (code !== 'bad_pin' && code !== 'locked') console.error(e);   // a wrong device password is not an app error
  if (S.gate === 'deny' && (code === 'auth' || e?.auth)) return;   // a second request after "No access": keep that screen
  if (code === 'locked') { if (S.gate !== 'unlock') lockNow(); return; }
  if (code === 'bad_pin') { S.store = null; S.pinLeft = e.left ?? null; S.pinMsg = ''; return showGate('unlock'); }
  if ((code === 'auth' || e?.auth) && e?.session === 'gone') {
    // the device session ended: 5 wrong passwords, signed out from another device, or 30 days passed
    S.store = null; S.pinMsg = S.pinLeft === 1 ? 'dv.tooMany' : 'dv.gone'; S.pinLeft = null;
    setTimeout(clearDrafts);   // v6.2: this device was signed out
    auth.drop(); return googleGate('expired');
  }
  if (code === 'auth' || e?.auth) { auth.drop(); return showGate('expired'); }
  if (code === 'forbidden') { S.store = null; setTimeout(clearDrafts); return showGate('deny', e.email || auth.user()?.email || ''); }
  if (code === 'sessions_full') return toast(t('dv.full'), 'err');
  const msgKey = e?.key || MSG_ERR[e?.message] || ERR[code];
  toast(msgKey ? t(msgKey) : e?.message || t('err.generic'), 'err');
  if (code === 'not_found' && S.store) reload().catch(() => { });
  if (!S.store && S.mode === 'cloud' && S.gate === 'loading') {
    if (device.has()) { device.lock(true); showGate('unlock'); } else showGate('signin');   // v4.8: no network is not a lock
  }
}

async function run(fn) {
  try { await fn(); } catch (e) { handleError(e); }
}

/* ================= policy status ================= */
/**
 * v4: every vehicle has its own expiry (the latest month of each plate counts). The customer's status is the vehicle
 * that needs attention first. Customers without any vehicle expiry: the latest expiry of a policy file (v2).
 * S.renew = one row per vehicle (Renewals page, stat card).
 */
const stOf = d => d == null ? 'none' : d < 0 ? 'expired' : d <= 30 ? 'soon' : 'active';
function computeStatus() {
  const legacy = {};
  for (const f of S.files) if (f.expiry && f.type === 'policy' && f.folder !== 'prev' && f.vslot !== '5.2' && !f.cslot && !f.invoice && (!legacy[f.customerId] || f.expiry > legacy[f.customerId])) legacy[f.customerId] = f.expiry;
  S.lap = openLapses(S.lapses, { customers: S.customers, vehicles: allVeh(), files: S.files, prbRows: prbRowsNow(), prbReady: !!S.prbDash && S.prbDashStore === S.store, legacy });   // v6.2
  const off = v => v.policyExpiry && lapseOfVehicle(S.lap, v);
  S.exp = {}; S.vexp = {}; S.renew = [];
  for (const c of S.customers) {
    const all = vehOf(c), latest = latestOf(all);
    for (const v of all) {
      const d = v.policyExpiry ? daysLeft(v.policyExpiry) : null;
      S.vexp[v.id] = { exp: v.policyExpiry || '', d, st: latest.includes(v) ? off(v) ? 'lapsed' : stOf(d) : 'old' };
    }
    let best = null, gone = null;
    for (const v of latest) if (v.policyExpiry) {
      const x = { c, v, exp: v.policyExpiry, d: daysLeft(v.policyExpiry) };
      if (off(v)) { if (!gone || x.d < gone.d) gone = x; continue; }   // v6.2 "not renewed": out of every list and counter
      S.renew.push(x); if (!best || x.d < best.d) best = x;
    }
    const b = best || gone;
    if (b) { S.exp[c.id] = { exp: b.exp, legacy: false, d: b.d, st: best ? stOf(b.d) : 'lapsed', plate: b.v.plate }; continue; }
    const exp = legacy[c.id] || '';
    const d = exp ? daysLeft(exp) : null;
    const lap = exp && lapseOf(S.lap, { kind: 'motor', nm: '', cid: c.id, vid: '', exp });
    if (exp && !lap) S.renew.push({ c, v: null, exp, d });
    S.exp[c.id] = { exp, legacy: !!exp, d, st: lap ? 'lapsed' : stOf(d) };
  }
}
const ST_CLS = { expired: 'bad', soon: 'warn', active: 'ok', none: 'none' };
const INV_CLS = { unpaid: 'bad', partial: 'warn', paid: 'ok' };
const daysText = d => d < 0 ? t('e.past', { n: -d }) : d === 0 ? t('e.today') : t('e.left', { n: d });
const stPill = st => `<em class="pill st ${ST_CLS[st]}">${t('st.' + st)}</em>`;
const invPill = s => `<em class="pill st ${INV_CLS[s] || ''}">${t('is.' + s)}</em>`;

/* ================= filters ================= */
/** v6.1 plate search: the text names plates -> { k, ids: Set of matching vehicle ids }, else null (name search as before) */
let pfMemo = null;   // one drawing asks many times: remembered until the current task ends
function plateFind(q) {
  if (pfMemo?.q === q) return pfMemo.r;
  if (!pfMemo) queueMicrotask(() => { pfMemo = null; });
  const hits = q ? plateHits(q, S.customers, S.vehicles) : [];
  const r = hits.length ? { k: plateQuery(q), hits, ids: new Set(hits.map(h => h.v.id)) } : null;
  pfMemo = { q, r };
  return r;
}
const FKEYS = { dash: ['customer', 'status', 'q'], customers: ['customer', 'status', 'q'], files: ['customer', 'type', 'period', 'q'], exp: ['customer', 'q'], inv: ['customer', 'inv', 'q'] };
function matchFile(f, { skipCustomer = false, skipType = false } = {}) {
  const F = S.filters;
  if (!skipCustomer && F.customer && f.customerId !== F.customer) return false;
  if (!skipType && F.type && f.type !== F.type) return false;
  if (F.period && Date.now() - new Date(f.createdAt) > F.period * 864e5) return false;
  if (F.q) {
    const pf = plateFind(F.q);
    if (pf) return pf.ids.has(f.vehicleId) || (!f.vehicleId && plateHas(plateFromName(f.name), pf.k));
    const c = cust(f.customerId) || {};
    if (!norm(`${f.name} ${f.note || ''} ${c.name || ''} ${c.plate || ''} ${c.phone || ''} ${c.car || ''}`).includes(norm(F.q))) return false;
  }
  return true;
}
function custMatch(c, q) {
  if (!q) return true;
  const qd = latinDigits(q).replace(/[\s-]/g, '');
  const vs = vehOf(c);
  const h = norm(`${c.name} ${c.nick || ''} ${c.nameEn || ''} ${c.plate || ''} ${c.province || ''} ${c.brand || ''} ${c.model || ''} ${c.car || ''} ${c.policyNo || ''} ${c.insurer || ''} ${vs.map(v => `${v.plate} ${v.vin} ${v.brand} ${v.model} ${v.policyNo} ${ymText(v.ym)}`).join(' ')}`);
  if (h.includes(norm(q))) return true;
  if (searchVehicles(q, [c], S.vehicles).length) return true;
  if (qd.length >= 3 && /^\+?\d+$/.test(qd)) {
    const p = (c.phone || '').replace(/\D/g, ''), id = (c.idNo || '').replace(/\D/g, '');
    if (p.includes(qd.replace(/^\+?66/, '0')) || id.includes(qd)) return true;
  }
  return qd.length >= 2 && latinDigits(c.plate || '').replace(/[\s-]/g, '').toLowerCase().includes(qd.toLowerCase());
}
const activeFilters = () => (FKEYS[S.view] || []).filter(k => S.filters[k]).length;
const noFilters = () => ({ customer: '', type: '', period: '', q: '', status: '', inv: '' });

/* ================= views ================= */
/** v5.0 "Coming soon" page (Non-Motor and Payment until their own versions) */
const soonHtml = (ic, k) => `<section class="soon" data-glass="3"><div class="gate-ico">${icon(ic, 36)}</div><em class="soon-tag">${t('soon.tag')}</em><h2>${t(k + '.title')}</h2><p>${t(k + '.text')}</p>
  <div class="gate-actions"><button class="btn ghost" data-act="go" data-view="dash">${icon('home', 18)}<span>${t('tab.home')}</span></button></div></section>`;
/* v5.0 pages have their own address (#motor …), so the browser back button and links work */
const ROUTES = { home: 'dash', customers: 'customers', motor: 'motor', nonmotor: 'nonmotor', prb: 'prb', invoices: 'inv', payment: 'payment', files: 'files', renewals: 'exp', quotations: 'quotes', payments: 'dues' };
const HASH_OF = Object.fromEntries(Object.entries(ROUTES).map(([h, v]) => [v, h]));
const viewOfHash = () => { const k = location.hash.replace(/^#\/?/, ''); return Object.hasOwn(ROUTES, k) ? ROUTES[k] : null; };   // own keys only (#toString …)
function routeSet() { const h = '#' + (HASH_OF[S.view] || 'home'); if (location.hash !== h) history.pushState(null, '', h); }
const titleRow = (k, actions = '', sub = '') => `<section class="title-row"><div><h1>${t(k + '.title')}</h1><p>${sub || t(k + '.sub')}</p></div>${actions ? `<div class="title-actions" data-need="edit">${actions}</div>` : ''}</section>`;
const addBtn = () => `<button class="btn primary" data-act="upload">${icon('plus')}<span>${t('btn.addFile')}</span></button>`;
/** v5.2 section page (design-ref/4-motor-desktop.png): title + live counts + actions, then list | policies | viewer */
const secTitle = (k, actions = '') => `<section class="title-row sec-title"><div><h1>${t(k + '.title')}</h1><p>${t(k + '.sub')}</p></div>
  <div class="sec-tr"><div class="sec-stats" id="secStats" aria-live="polite"></div>${actions ? `<div class="title-actions" data-need="edit">${actions}</div>` : ''}</div></section>`;
const VIEWS = {
  prb: () => `${secTitle('prb', `<button class="btn ghost" data-act="prb-camera">${icon('camera')}<span>${t('btn.camera')}</span></button>${isAdmin() ? `<button class="btn ghost" data-act="prb-import">${t('prb.import')}</button>` : ''}<button class="btn primary" data-act="prb-upload">${icon('plus')}<span>${t('btn.addFile')}</span></button>`)}<section class="sec" id="sec" data-kind="prb"></section>`,
  // v5.1 dashboard (design-ref/1-dashboard-desktop.png): greeting, three chart cards, the customers panel
  dash: () => `<section class="title-row hello" id="hello"></section>
    <section class="charts" id="charts"></section><div class="ch-dots" id="chartDots" aria-hidden="true"></div>
    <section class="panel" id="panel" data-glass="3"></section>`,
  quotes: () => quotesOn() ? `${titleRow('quotes', `<button class="btn ghost" data-act="qt-pnew">${icon('userplus')}<span>${t('qt.pNew')}</span></button><button class="btn primary" data-act="qt-pick">${icon('plus')}<span>${t('qt.new')}</span></button>`)}<section id="qtpage"></section>` : `${titleRow('quotes')}${soonHtml('file', 'soon.quotes')}`,   // v6.2
  dues: () => `${titleRow('pd')}<section id="duespage"></section>`,
  // v5.0: own pages for the sections (the content of Motor / Non-Motor / Payment comes in v5.2)
  customers: () => `${titleRow('cu', `<button class="btn ghost" data-act="new-customer">${icon('userplus')}<span>${t('btn.newCustomer')}</span></button><button class="btn primary" data-act="smart">${icon('sparkle')}<span>${t('su.btn')}</span></button>`)}
    <section class="panel" id="panel" data-glass="3"></section>`,
  motor: () => `${secTitle('motor', `<button class="btn primary" data-act="smart">${icon('plus')}<span>${t('sec.addMotor')}</span></button>`)}
    <section class="sec" id="sec" data-kind="motor"></section>`,
  nonmotor: () => `${secTitle('nonmotor', `<button class="btn primary" data-act="smart">${icon('plus')}<span>${t('sec.addNm')}</span></button>`)}
    <section class="sec" id="sec" data-kind="nonmotor"></section>`,
  payment: () => incomeOn() ? `${titleRow('payment', '', t('inc.sub'))}<section id="incpage"></section>` : `${titleRow('payment')}${paySoon()}`,   // v6.2: admins see their net income
  files: () => `${titleRow('files', `<button class="btn ghost" data-act="camera">${icon('camera')}<span>${t('btn.camera')}</span></button>${addBtn()}`)}
    <section class="filters" id="filters"></section>
    <section class="grid" id="grid"></section>`,
  exp: () => `${titleRow('exp', '', t('ex.sub30'))}
    <section class="filters" id="filters"></section>
    <section class="explist" id="explist"></section>`,
  inv: () => {
    const due = S.invoices.filter(i => i.status !== 'paid').reduce((a, i) => a + (i.t?.bal || 0), 0);
    // v5.2: the existing invoices (RI-… and PRB-…) by insurance type; creating an invoice is unchanged
    return `<section class="title-row"><div><h1>${t('inv.title')}</h1><p>${S.invoices.length ? t('inv.outstanding', { x: `<b>${baht(due)}</b>` }) : t('inv.noneText')}</p></div>
      <div class="title-actions" data-need="edit"><button class="btn primary" id="invCreate" data-act="new-invoice" ${S.invTab === 'motor' ? '' : 'hidden style="display:none"'}>${icon('plus')}<span>${t('inv.create')}</span></button></div></section>
    <div class="itabs-row"><div class="itabs" id="invTabs" role="tablist" aria-label="${esc(t('inv.tabs'))}"></div></div>
    <section class="filters" id="filters"></section>
    <section class="explist" id="invDrafts"></section>
    <section class="explist" id="invlist" role="tabpanel"></section>`;
  },
};

let enterT;
/** Renders the current page. swap = a page change animated by swapView (no staggered entrance on top of it). */
function mount(swap = false) {
  const v = $('#view');
  if (viewerDocked() || S.gate) closeViewer(true);   // v5.2: the docked viewer lives inside the page being replaced
  v.innerHTML = S.gate ? gateHtml() : VIEWS[S.view]();
  clearTimeout(enterT);
  v.className = swap ? '' : 'enter';
  document.body.classList.toggle('gated', !!S.gate);
  if (S.gate === 'signin' || S.gate === 'expired') auth.button($('#gbtn'), lang).catch(() => { });
  if (S.gate === 'unlock' || S.gate === 'setpin') setTimeout(() => $('.gate-form input[type=password]')?.focus({ preventScroll: true }), 60);
  if (!S.gate) drawAll(!swap);
  syncChrome();
  if (!swap) enterT = setTimeout(() => v.classList.remove('enter'), 1700);
}
/**
 * v5.1.3 page change: the tabs move at once, the old page fades out (90 ms), the new one fades / slides in (210 ms)
 * from the side of the chosen tab (js/motion.js). Only #view is animated; the glass follows (opacity + position).
 */
let swapN = 0;
function swapView(from) {
  const el = $('#view'), n = ++swapN;
  const running = el.getAnimations?.() || [];
  if (from === S.view || S.gate || !el.childElementCount || !el.animate) {
    for (const a of running) a.cancel();
    mount(); scrollTo({ top: 0, behavior: from === S.view ? 'smooth' : 'auto' }); return;
  }
  syncChrome();   // the tab pill starts sliding with the click
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const p = pageFrames(viewDir(from, S.view, document.documentElement.dir === 'rtl'), reduced);
  const enter = () => {
    mount(true);
    scrollTo({ top: 0 });   // while the page is invisible
    for (const a of el.getAnimations()) a.cancel();
    el.animate(p.in.frames, { duration: p.in.ms, easing: p.in.easing });
    glass.invalidate(p.in.ms + 120);
  };
  if (running.length) return enter();   // a quick second tap: no second fade-out, the new page comes in at once
  const out = el.animate(p.out.frames, { duration: p.out.ms, easing: p.out.easing, fill: 'forwards' });
  glass.invalidate(p.out.ms + p.in.ms + 120);
  out.finished.then(() => { if (n === swapN) enter(); }, () => { });   // cancelled / superseded: the newer swap renders
}
function drawAll(anim) {
  if (S.gate || !S.store) return;
  drawDues(); drawStats(anim); drawFilters(true); drawResults(anim);
  syncChrome();
}
function drawResults(anim) {
  if (SEC_VIEWS.has(S.view)) drawSection(anim);
  if (hasPanel()) drawPanel(anim);
  if (S.view === 'files') drawGrid();
  if (S.view === 'exp') drawExp();
  if (S.view === 'dues') drawDuesPage();
  if (S.view === 'inv') drawInv();
  if (S.view === 'payment') incomePage();
  if (S.view === 'quotes') quotePage();
  loadThumbs();
}

function applyStatic() {
  applyDir();
  document.title = t('brand');
  for (const el of $$('[data-i18n]')) el.textContent = t(el.dataset.i18n);
  for (const el of $$('[data-i18n-title]')) { el.title = t(el.dataset.i18nTitle); el.setAttribute('aria-label', el.title); }
  $('#langSel').value = lang;
}
function syncChrome() {
  // v5.0: the section tabs, the phone pills and the phone tab bar (Customers is also "on" for its own page only)
  for (const b of $$('#nav [data-view], #pills [data-view], #tabbar [data-view]')) b.classList.toggle('on', b.dataset.view === S.view);
  syncSliders();
  const pill = $('#pills button.on'), bar = $('#pills');   // phone: the active section pill is always visible
  if (pill && bar && bar.offsetParent) bar.scrollTo({ left: pill.offsetLeft - (bar.clientWidth - pill.offsetWidth) / 2, behavior: 'smooth' });
  const cloud = S.mode === 'cloud', who = cloud && !S.gate && S.me ? S.me.email : '';
  $('#storeLbl').textContent = 'Drive';
  $('#storeDot').className = 'dot ' + (cloud ? (S.gate ? 'warn' : 'ok') : '');
  const chip = $('#storeChip');
  chip.title = cloud ? (who ? t('store.on', { x: who }) : t('store.off')) : t('store.local');
  chip.setAttribute('aria-label', chip.title);
  const lb = $('#lockBtn'); if (lb) lb.hidden = !(cloud && !S.gate && device.has() && device.unlocked());   // v4.8
  const n = S.gate || !S.store ? 0 : alertRows().length, badge = $('#alertsBadge');
  if (badge) badge.hidden = !n;
}

/* ---------- v5.0 alerts (phone tab bar): payments overdue / due today–tomorrow + policies expiring in 30 days ---------- */
function alertRows() {
  const today = isoToday(), items = paymentItems(S.customers, S.vehicles, today);
  const pay = items.filter(x => x.d <= 1).map(x => ({ kind: 'pay', d: x.d, x }));
  const exp = S.renew.filter(x => x.d <= 30).map(x => ({ kind: 'exp', d: x.d, x }));
  return [...pay, ...exp].sort((a, b) => a.d - b.d);
}
function alertsSheet() {
  const rows = alertRows();
  sheet({ title: t('tab.alerts'), sub: t('al.sub'), cls: 'wide', body: `<div class="dues-list">${rows.map(({ kind, x }) => {
    const v = x.v, c = x.c;
    const line = kind === 'pay' ? `${t('pay.due')}: ${fmtDay(x.due)} · ${daysText(x.d)}` : `${t('e.expiry')}: ${fmtDay(x.exp)} · ${daysText(x.d)}`;
    const tone = x.d < 0 ? 'bad' : x.d <= (kind === 'pay' ? 1 : 7) ? 'warn' : 'ok';
    return `<div class="dues-row">${avaHtml(c)}<button class="dues-row-main" data-act="open-customer" data-id="${esc(c.id)}" ${v ? `data-veh="${esc(v.id)}"` : ''}>
      <b>${esc(c.name)}${v?.plate ? ` · <bdi dir="ltr">${esc(v.plate)}</bdi>` : ''}</b><small>${esc(t(kind === 'pay' ? 'al.pay' : 'al.exp'))} · ${line}</small></button><em class="pill ${tone}">${esc(t(kind === 'pay' ? 'pay.state.' + x.state : x.d < 0 ? 'st.expired' : 'p.renew'))}</em></div>`;
  }).join('') || `<div class="empty"><div class="gate-ico">${icon('check', 34)}</div><h3>${t('al.none')}</h3></div>`}</div>` });
}

/* ---------- v4.10 appearance: profile photos, vehicle cards, display settings ---------- */
const AV = new Map(), AVV = new Map();   // customer id -> data URL / version (memory only: photos are never kept on the device)
const avaHtml = c => { const src = c && AV.get(c.id); return `<span class="ava${src ? ' has-img' : ''}" style="--h:${hue(c?.id)}">${src ? `<img src="${esc(src)}" alt="" loading="lazy" decoding="async">` : esc(initial(c?.name))}</span>`; };
let avLoading = null;
function loadAvatars() {
  const store = S.store;
  if (!store?.avatarList || avLoading) return avLoading;
  avLoading = (async () => {
    try {
      const idx = await store.avatarList();
      if (store !== S.store) return;
      let changed = false;
      for (const id of [...AV.keys()]) if (!idx[id]) { AV.delete(id); AVV.delete(id); changed = true; }
      const need = Object.keys(idx).filter(id => AVV.get(id) !== idx[id].v && cust(id));
      for (let i = 0; i < need.length; i += 40) {
        const got = await store.avatarGet(need.slice(i, i + 40));
        if (store !== S.store) return;
        for (const [id, a] of Object.entries(got || {})) { AV.set(id, a.data); AVV.set(id, a.v); changed = true; }
      }
      if (changed && !S.gate) drawAll(false);
    } catch (e) { console.warn('avatars', e?.code || e); }
    finally { avLoading = null; }
  })();
  return avLoading;
}
function avatarEditor(id, c) {
  const can = canEdit();
  return `<div class="av-edit">${avaHtml({ ...c, id })}<div class="av-edit-txt"><b>${t('av.photo')}</b><small>${t('av.note')}</small>
    ${can ? `<div class="av-btns"><label class="btn ghost sm">${icon('camera', 15)}<span>${t('av.choose')}</span><input type="file" accept="image/*" data-av-file data-id="${esc(id)}" hidden></label>
    ${AV.has(id) ? `<button type="button" class="btn danger-ghost sm" data-act="av-remove" data-id="${esc(id)}">${icon('trash', 15)}<span>${t('av.remove')}</span></button>` : ''}</div>` : ''}</div></div>`;
}
async function avatarUpload(id, file) {
  if (!canEdit() || !cust(id)) return;
  const url = await makeThumb(file, 320);
  if (!url) return toast(t('av.bad'), 'err');
  const r = await S.store.avatarSet(id, url.split(',')[1], 'image/jpeg');
  AV.set(id, url); AVV.set(id, r?.v || '');
  toast(t('av.saved'));
  if (CF?.id === id) drawCustomerSheet();
  drawAll(false);
}
async function avatarRemove(id) {
  if (!canEdit()) return;
  if (!await confirmBox(t('av.removeQ'), t('av.remove'))) return;
  await S.store.avatarRemove(id);
  AV.delete(id); AVV.delete(id);
  toast(t('av.removed'));
  if (CF?.id === id) drawCustomerSheet();
  drawAll(false);
}
function vehCardFields(v) {
  const auto = look.guessType({ ...v, vtype: '' }), cur = look.VTYPES.includes(v.vtype) ? v.vtype : '';
  const colors = look.vehicleColors(vehOf(cust(VF.cid)).filter(x => x.id !== VF.id).concat([{ ...v, id: VF.id || '_new' }]));
  const autoC = look.VEH_COLORS[colors[VF.id || '_new'] ?? 0];
  const sel = v.vcolor === undefined || v.vcolor === '' ? '' : String(v.vcolor);
  return `<fieldset class="fgroup"><legend>${t('vc.card')}</legend><div class="fgrid">
    <label class="fld"><span class="fl">${t('vc.type')}</span><select name="vtype"><option value="">${t('vc.t.auto')} · ${t('vc.t.' + auto)}</option>${look.VTYPES.map(k => `<option value="${k}" ${cur === k ? 'selected' : ''}>${t('vc.t.' + k)}</option>`).join('')}</select></label>
    <div class="fld"><span class="fl">${t('vc.color')}</span><div class="vc-pick" role="radiogroup" aria-label="${esc(t('vc.color'))}">
      <label class="${sel === '' ? 'on' : ''}" title="${esc(t('vc.c.auto'))}" style="--sw:${autoC}"><input type="radio" name="vcolor" value="" ${sel === '' ? 'checked' : ''}><span class="sw auto">A</span></label>
      ${look.VEH_COLORS.map((c, i) => `<label class="${sel === String(i) ? 'on' : ''}" style="--sw:${c}"><input type="radio" name="vcolor" value="${i}" ${sel === String(i) ? 'checked' : ''} aria-label="${esc(t('vc.color'))} ${i + 1}"><span class="sw"></span></label>`).join('')}
    </div></div></div></fieldset>`;
}
/* display settings (v5.0: theme, Light / Dark / Auto, accent, text size, spacing, liquid glass, wallpaper) */
S.look = look.cachedPrefs();
const BG = { img: null, v: '', busy: null };   // the person's own background photo: memory only, never kept on the device
/** Puts the settings on the page: colours (html attributes), glass values and the wallpaper. */
function applyLook(p = S.look) {
  const c = look.apply(p), scheme = look.schemeOf(c);
  glass.setGlass(Object.fromEntries([...look.GLASS_KEYS, 'gtint'].map(k => [k, c[k]])), c.gq);
  const id = c.wall === 'photo' ? (BG.img ? 'photo' : look.THEMES[c.theme].wall) : look.wallOf(c);
  if (id === 'photo') return glass.setWall({ id, scheme, photo: BG.img });
  if (look.PHOTO_WALLS.includes(id)) {   // v5.1 built-in photo: loaded only when chosen, kept in memory
    glass.setWall({ id, scheme, photo: WALL_IMG.get(id) || null });
    if (!WALL_IMG.has(id)) look.loadPhotoWall(id).then(img => { if (img) { WALL_IMG.set(id, img); applyLook(); } });
    return;
  }
  glass.setWall({ id, scheme, photo: null });
}
const WALL_IMG = new Map();   // built-in photo wallpapers already decoded (memory only)
const segRow = (k, vals, label, lbl = v => t(`look.${k}.${v}`)) => `<span class="lbl">${t(label)}</span><div class="seg look-seg" role="group" aria-label="${esc(t(label))}">${vals.map(v => `<button class="${S.look[k] === v ? 'on' : ''}" data-act="look" data-k="${k}" data-v="${v}" aria-pressed="${S.look[k] === v}">${lbl(v)}</button>`).join('')}</div>`;
function lookControls() {
  const p = S.look;
  return `<div class="set-card"><span class="lbl">${t('look.theme')}</span>
    <div class="look-presets" role="group" aria-label="${esc(t('look.theme'))}">${look.PREF_LISTS.theme.map(k => `<button class="look-preset ${p.theme === k ? 'on' : ''}" data-act="look-theme" data-v="${k}" aria-pressed="${p.theme === k}" style="--sw1:${look.THEMES[k].swatch[0]};--sw2:${look.THEMES[k].swatch[1]}"><i></i><span>${t('look.theme.' + k)}</span></button>`).join('')}</div>
    ${segRow('scheme', ['light', 'dark', 'auto'], 'look.scheme', v => t('theme.' + v))}
    <span class="set-note">${t('theme.note')}</span>
    <span class="lbl">${t('look.accent')}</span><div class="look-accents" role="group" aria-label="${esc(t('look.accent'))}">${['', ...Object.keys(look.ACCENTS)].map(k => `<button class="look-dot ${p.accent === k ? 'on' : ''}" data-act="look" data-k="accent" data-v="${k}" aria-pressed="${p.accent === k}" title="${esc(t('look.accent.' + (k || 'auto')))}" aria-label="${esc(t('look.accent.' + (k || 'auto')))}" style="--dot:${k ? look.ACCENTS[k] : 'conic-gradient(#C8F53C, #2D6BFF, #E2B54E, #E5E5EA, #C8F53C)'}">${k ? '' : 'A'}</button>`).join('')}</div>
    ${segRow('fs', ['s', 'm', 'l', 'xl'], 'look.fs')}
    ${segRow('density', look.PREF_LISTS.density, 'look.density')}</div>
  <h3 class="set-sec">${t('gl.title')}</h3>
  <div class="set-card gl-card">
    <div class="gp" aria-hidden="true"><div class="gp-stage" id="gpStage">
      <span class="gp-shape gp-pill"><i class="gp-dot"></i><b>${t('gl.preview')}</b></span>
      <span class="gp-shape gp-btn">${icon('sliders', 20)}</span>
      <span class="gp-shape gp-card"><i></i><i></i><i></i></span>
    </div></div>
    ${segRow('gq', look.PREF_LISTS.gq, 'gl.quality', v => t('gl.q.' + v))}
    <span class="set-note">${t(glass.hasWebGL() ? 'gl.qNote' : 'gl.noWebgl')}</span>
    ${segRow('gtint', look.PREF_LISTS.gtint, 'gl.tint', v => t('gl.tint.' + v))}
    <div class="gl-ctls">${look.GLASS_KEYS.map(k => { const [min, max] = look.PREF_NUMS[k]; return `<label class="gl-ctl"><span>${t('gl.' + k)}</span><output id="go-${k}">${glassVal(k, p[k])}</output><input type="range" dir="ltr" min="${min}" max="${max}" step="1" value="${p[k]}" data-gk="${k}"></label>`; }).join('')}</div>
    <div class="sh-actions gl-presets" role="group" aria-label="${esc(t('gl.presets'))}">${Object.keys(look.GLASS_PRESETS).map(k => `<button class="gp-chip ${look.glassPresetOf(p) === k ? 'on' : ''}" data-act="look-glass-preset" data-v="${k}" aria-pressed="${look.glassPresetOf(p) === k}">${t('gl.p.' + k)}</button>`).join('')}<span class="sp"></span><button class="btn ghost sm" data-act="look-glass-reset">${icon('history', 15)}<span>${t('gl.reset')}</span></button></div></div>
  <h3 class="set-sec">${t('bg.title')}</h3>
  <div class="set-card">
    <div class="walls" role="group" aria-label="${esc(t('bg.title'))}">
      <button class="wall-tile ${p.wall === '' ? 'on' : ''}" data-act="look" data-k="wall" data-v="" aria-pressed="${p.wall === ''}"><span class="wall-auto">A</span><span>${t('bg.auto')}</span></button>
      ${look.PHOTO_WALLS.map(k => `<button class="wall-tile ${p.wall === k ? 'on' : ''}" data-act="look" data-k="wall" data-v="${k}" aria-pressed="${p.wall === k}"><img src="${look.photoThumb(k)}" alt="" loading="lazy" decoding="async"><span>${t('bg.' + k)}</span></button>`).join('')}
      ${look.WALL_IDS.map(k => `<button class="wall-tile ${p.wall === k ? 'on' : ''}" data-act="look" data-k="wall" data-v="${k}" aria-pressed="${p.wall === k}"><canvas data-wall="${k}" width="120" height="90"></canvas><span>${t('bg.' + k)}</span></button>`).join('')}
      ${BG.img ? `<button class="wall-tile ${p.wall === 'photo' ? 'on' : ''}" data-act="look" data-k="wall" data-v="photo" aria-pressed="${p.wall === 'photo'}"><canvas data-wall="photo" width="120" height="90"></canvas><span>${t('bg.photo')}</span></button>` : ''}
    </div>
    <div class="wall-btns" data-need="edit">
      <label class="btn ghost sm">${icon('photo', 15)}<span>${t('bg.photos')}</span><input type="file" accept="image/*" data-bg-file hidden></label>
      <label class="btn ghost sm">${icon('folder', 15)}<span>${t('bg.files')}</span><input type="file" accept="image/*" data-bg-file hidden></label>
      ${BG.img ? `<button class="btn danger-ghost sm" data-act="bg-remove">${icon('trash', 15)}<span>${t('bg.remove')}</span></button>` : ''}
    </div>
    <span class="set-note">${t(S.mode === 'cloud' ? 'bg.noteCloud' : 'bg.noteLocal')}</span></div>
  <div class="sh-actions"><span class="set-note">${t(S.mode === 'cloud' ? 'look.noteCloud' : 'look.noteLocal')}</span><span class="sp"></span><button class="btn ghost sm" data-act="look-reset">${icon('history', 15)}<span>${t('look.reset')}</span></button></div>`;
}
const glassVal = (k, v) => `${num(v)}${['bezel', 'blur', 'corner'].includes(k) ? 'px' : '%'}`;
/** Draws the small wallpaper previews in Settings. */
function drawWallPreviews() {
  const scheme = look.schemeOf(S.look);
  for (const cv of $$('canvas[data-wall]')) look.drawWall(cv, { id: cv.dataset.wall, scheme, photo: cv.dataset.wall === 'photo' ? BG.img : null, dpr: .4 });
}
let lookTimer = 0, lookRaf = 0;
function saveLookSoon() {
  clearTimeout(lookTimer);
  const store = S.store;
  if (store?.prefsSave && S.mode === 'cloud' && !S.gate) lookTimer = setTimeout(() => store.prefsSave(S.look).then(() => toast(t('look.saved'))).catch(handleError), 900);
}
function setLook(p, redraw = true) {
  S.look = look.markV5(p);   // v5.1.2: everything saved from Settings carries the v5 marker (the accent is then kept)
  applyLook();
  if (redraw && $('.sheet [data-act="look"]')) settingsSheet();
  saveLookSoon();
}
function syncPrefs(store) {
  store.prefsGet?.().then(p => {
    if (store !== S.store) return;
    const { prefs: c, changed } = look.migratePrefs(p);   // v5.1.2: a v4 accent is dropped once and saved once
    if (changed && store.prefsSave && S.mode === 'cloud' && !S.gate) store.prefsSave(c).catch(() => { });
    if (c.wall === 'photo') loadBg(store);
    if (JSON.stringify(c) === JSON.stringify(S.look)) return;
    S.look = c; applyLook();
    if ($('.sheet [data-act="look"]')) settingsSheet();
  }).catch(() => { });
}
/** The person's background photo from Drive (root/_app/backgrounds), decoded in memory only. */
function loadBg(store = S.store) {
  if (!store?.bgGet || BG.busy) return BG.busy;
  BG.busy = (async () => {
    try {
      const r = await store.bgGet();
      if (store !== S.store) return;
      if (!r?.data) { BG.img = null; BG.v = ''; applyLook(); return; }
      if (r.v === BG.v && BG.img) return;
      const img = new Image(); img.decoding = 'async'; img.src = r.data;
      await img.decode();
      if (store !== S.store) return;
      BG.img = img; BG.v = r.v; applyLook();
      if ($('.sheet [data-act="look"]')) settingsSheet();
    } catch (e) { console.warn('background', e?.code || e); }
    finally { BG.busy = null; }
  })();
  return BG.busy;
}
async function bgUpload(file) {
  if (!canEdit() || !S.store?.bgSet) return toast(t('err.role'), 'err');
  toast(t('bg.saving'));
  const r = await look.shrinkPhoto(file);
  if (!r) return toast(t('bg.bad'), 'err');
  const data = await new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(',')[1]); fr.onerror = rej; fr.readAsDataURL(r.blob); });
  const out = await S.store.bgSet(data);
  const img = new Image(), u = URL.createObjectURL(r.blob);
  try { img.src = u; await img.decode(); } finally { URL.revokeObjectURL(u); }   // the decoded image stays usable
  BG.img = img; BG.v = out?.v || '';
  setLook({ ...S.look, wall: 'photo' });
  toast(t('bg.saved'));
}
/** Lock, sign out, other account: the photo leaves memory and the screen (the theme's wallpaper is drawn instead). */
function dropBg() { BG.img = null; BG.v = ''; applyLook(); }
async function bgRemove() {
  if (!canEdit()) return;
  if (!await confirmBox(esc(t('bg.removeQ')), t('bg.remove'))) return;
  await S.store.bgRemove();
  BG.img = null; BG.v = '';
  setLook({ ...S.look, wall: S.look.wall === 'photo' ? '' : S.look.wall });
  toast(t('bg.removed'));
}
function gateHtml() {
  const g = S.gate;
  // v4.5.4: no "Try the demo on this device" on the sign-in / unlock screens (private company app); demo code stays
  if (g === 'loading') return `<section class="gate card" data-glass="2"><img class="gate-logo" src="assets/rich-logo-transparent.png" alt="RICH INSURANS" width="160" height="160"><h1>${t('gate.loading')}</h1><div class="spin"></div></section>`;
  if (g === 'deny') return `<section class="gate card" data-glass="2">
      <div class="gate-ico deny">${icon('lock', 38)}</div><h1>${t('deny.title')}</h1>
      <p>${t('deny.text', { x: `<b dir="ltr">${esc(S.denied)}</b>` })}</p>
      <div class="gate-actions"><button class="btn primary" data-act="retry">${t('deny.retry')}</button><button class="btn ghost" data-act="switch-account">${t('deny.switch')}</button></div></section>`;
  if (g === 'config' || g === 'gis') return `<section class="gate card" data-glass="2"><div class="gate-ico">${icon('cloud', 38)}</div><h1>${t('gate.title')}</h1><p>${t('gate.' + g)}</p>
      <div class="gate-actions">${g === 'gis' ? `<button class="btn primary" data-act="reload">${t('gate.retry')}</button>` : ''}</div></section>`;
  if (g === 'unlock') {
    const b = device.info() || {};
    const msg = S.pinLeft != null ? t('dv.wrong', { n: S.pinLeft }) : '';
    return `<section class="gate card" data-glass="2">
      <img class="gate-logo" src="assets/rich-logo-transparent.png" alt="RICH INSURANS" width="160" height="160">
      <h1>${t('dv.unlockTitle')}</h1>
      <p>${t('dv.unlockText', { x: `<b dir="ltr">${esc(b.email || '')}</b>` })}</p>
      <form class="form gate-form" data-form="unlock" id="ulform" novalidate>
        <input type="email" name="username" autocomplete="username" value="${esc(b.email || '')}" hidden>
        <label>${t('dv.pin')}<input type="password" name="pin" autocomplete="current-password" dir="ltr" required aria-describedby="pinMsg" enterkeyhint="go"></label>
        <p class="gate-err" id="pinMsg" role="alert">${msg}</p>
        <button class="btn primary block" id="ulbtn">${icon('lock', 18)}<span>${t('dv.unlock')}</span></button>
      </form>
      <div class="gate-actions"><button class="btn ghost" data-act="dv-forgot">${t('dv.forgot')}</button></div>
    </section>`;
  }
  if (g === 'setpin') return `<section class="gate card" data-glass="2">
      <div class="gate-ico">${icon('shield', 38)}</div>
      <h1>${t('dv.setTitle')}</h1>
      <p>${t('dv.setText')}</p>
      <form class="form gate-form" data-form="setpin" id="spform" novalidate>
        <input type="email" name="username" autocomplete="username" value="${esc(S.me?.email || '')}" hidden>
        <label>${t('dv.newPin')}<input type="password" name="pin" autocomplete="new-password" dir="ltr" required minlength="6" maxlength="128"></label>
        <label>${t('dv.pin2')}<input type="password" name="pin2" autocomplete="new-password" dir="ltr" required></label>
        <label>${t('dv.name')}<input name="name" maxlength="40" value="${esc(device.guessName())}" autocomplete="off"></label>
        <p class="gate-err" id="spMsg" role="alert"></p>
        <button class="btn primary block" id="spbtn">${icon('check', 18)}<span>${t('dv.save')}</span></button>
      </form>
      <p class="gate-note">${t('dv.setNote')}</p>
      <div class="gate-actions"><button class="btn ghost" data-act="dv-skip">${t('dv.skip')}</button></div>
    </section>`;
  return `<section class="gate card" data-glass="2">
      <img class="gate-logo" src="assets/rich-logo-transparent.png" alt="RICH INSURANS" width="160" height="160">
      <h1>${t('gate.title')}</h1>
      <p>${S.pinMsg && g === 'expired' ? t(S.pinMsg) : t(g === 'expired' ? 'gate.expired' : 'gate.text')}</p>
      <div class="gbtn" id="gbtn"><div class="spin"></div></div>
    </section>`;
}

/* ---------- stat cards ---------- */
/* Dashboard groups contain references only; opening charts never writes records. */
let duesGroups = [];
function duesGroup(kind, title, rows) {
  return duesGroups.push({ kind, title, rows }) - 1;
}
/* v4.7.1: month label without thousand separators: TH "พ.ย. 69" (Buddhist), EN "Nov 2026", FA Gregorian month + year */
function fmtYm(ym, short = false) {
  const [y, m] = String(ym).split('-').map(Number); if (!y || !m) return '';
  const loc = lang === 'th' ? 'th-TH' : lang === 'fa' ? 'fa-IR-u-ca-gregory' : 'en-GB';
  return new Intl.DateTimeFormat(loc, short ? { month: 'short' } : { month: 'short', year: lang === 'th' ? '2-digit' : 'numeric' }).format(new Date(y, m - 1, 15));
}
/* v4.7.2: week bar label = first day of the week without the year ("28/11"; Jalali date setting: "۹/۷") */
function fmtDayShort(iso) {
  const p = fmtDay(iso).split('/'); if (p.length !== 3) return fmtDay(iso);
  const strip = x => x.replace(/^[0۰]+(?=.)/, '');
  return dateFmt() === 'fa' ? `${strip(p[1])}/${strip(p[2])}` : `${strip(p[0])}/${strip(p[1])}`;
}
/* v4.7.1: the same gradient bars as the stat cards; empty buckets stay a thin stub, numbers only in the tooltip */
function duesBars(kind, title, buckets) {
  const max = Math.max(1, ...buckets.map(b => b.n));
  return `<div class="bars due-bars" role="group" aria-label="${esc(title)}">${buckets.map((b, i) => {
    const label = `${b.label}: ${num(b.n)}`, h = b.n ? Math.max(18, b.n / max * 100) : 6;
    const bar = `<i class="${b.n ? 'now' : ''} ${b.n && b.tone ? b.tone : ''}" style="--h:${h}%;--i:${i}"></i><small>${esc(b.short)}</small>`;
    return b.n ? `<button type="button" data-act="dues-list" data-group="${duesGroup(kind, b.label, b.rows)}" title="${esc(label)}" aria-label="${esc(label)}">${bar}</button>` : `<div title="${esc(label)}">${bar}</div>`;
  }).join('')}</div>`;
}
/* ---------- v5.1 dashboard: greeting + three equal chart cards (design-ref/1-dashboard-desktop.png) ---------- */
const dateLoc = () => lang === 'th' ? 'th-TH' : lang === 'fa' ? (dateFmt() === 'fa' ? 'fa-IR' : 'fa-IR-u-ca-gregory') : 'en-GB';
/** First name of the signed-in person (from Google); remembered on this device for the device-password start */
function firstName() {
  if (S.mode !== 'cloud') return '';
  let f = String(auth.user()?.name || '').trim().split(/\s+/)[0] || '';
  try { if (f) localStorage.setItem('by_fname', f); else f = localStorage.getItem('by_fname') || ''; } catch { }
  return f;
}
/** v6.0 owner badge: Staff wrote history after the owner last opened Trash & History (on this device) */
const staffNew = () => { try { return isOwner() && !!S.me?.staffLast && S.me.staffLast > (localStorage.getItem('by_staff_seen') || ''); } catch { return false; } };
function staffSeen() {
  try { if (S.me?.staffLast) localStorage.setItem('by_staff_seen', S.me.staffLast); } catch { }
  $('#hello .staff-new')?.remove();
}
const prbRowsNow = () => S.prbDash && S.prbDashStore === S.store ? S.prbDash.rows || [] : [];
const allVeh = () => S.customers.flatMap(vehOf);
const expNow = () => expiringAll({ renew: S.renew, vehicles: allVeh(), files: S.files, prbRows: prbRowsNow(), today: isoToday(), hide: S.lap?.length ? (x, v) => !!lapseOf(S.lap, x, v) : null });
const rowKey = x => [x.kind, x.nm, x.cid, x.vid, x.row?.id, x.exp].join('|');
const lapseOn = () => !!S.store?.lapseSave && (S.store.kind === 'local' || !!S.me?.lapse);
const KIND_LABEL = { motor: 'Motor', nonmotor: 'Non‑Motor', prb: 'พ.ร.บ.' };
const kindChip = k => `<em class="kchip k-${k}" ${k === 'prb' ? 'lang="th"' : ''}>${KIND_LABEL[k]}</em>`;
function drawCharts() {
  const el = $('#charts'), hl = $('#hello'); if (!el || S.gate || !S.store) return;
  duesGroups = [];
  const today = isoToday(), items = paymentItems(S.customers, S.vehicles, today), bk = paymentBuckets(items, today);
  const overdue = bk.overdueRows, month = payThisMonth(items, today), ex = expNow(), n = alertRows().length, name = firstName();
  if (hl) {
    const g = greetingOf(new Date().getHours());
    const date = new Intl.DateTimeFormat(dateLoc(), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date());
    hl.innerHTML = `<div><h1>${esc(name ? t('hi.' + g, { x: name }) : t('hi.' + g + '0'))}</h1><p>${esc(date)} · ${esc(n ? t('hi.attn', { n }) : t('hi.attn0'))}</p>${staffNew() ? `<button class="staff-new" data-act="hs-open"><i aria-hidden="true"></i>${icon('history', 15)}<span>${t('st.newWork')}</span>${icon('chev', 14)}</button>` : ''}</div>
      <div class="title-actions" data-need="edit"><button class="btn ghost" data-act="new-customer">${icon('userplus')}<span>${t('btn.newCustomer')}</span></button><button class="btn primary" data-act="smart">${icon('sparkle')}<span>${t('su.btn')}</span></button></div>`;
  }
  const head = (ic, tone, title, sub, subTh, act) => `<header class="ch-h"><span class="ch-ico ${tone}">${icon(ic, 18)}</span><span class="ch-t"><b>${title}</b><small ${subTh ? 'lang="th"' : ''}>${sub}</small></span>${act ? `<button type="button" class="mini-btn" data-act="${act}" aria-label="${esc(title)}">${icon('out', 15)}</button>` : `<span class="mini-btn" aria-hidden="true">${icon('out', 15)}</span>`}</header>`;
  // payments: "Now" = overdue (red), then the next 7 weeks
  const bars = duesBars('pay', t('pay.title'), [{ n: overdue.length, rows: overdue, label: t('pay.overdue'), short: t('ch.now'), tone: 'bad' },
    ...bk.weeks.slice(0, 7).map(b => ({ ...b, label: `${fmtDay(b.start)} – ${fmtDay(b.end)}`, short: fmtDayShort(b.start), tone: '' }))]);
  const tot = Math.max(1, ex.soon.length), seg = k => ex.counts[k] ? `<i class="k-${k}" style="flex:${Math.max(ex.counts[k] / tot, .06)}"></i>` : '';
  el.innerHTML = `
  ${quoteCard(head('file', 'lime', t('ch.quotes'), lang === 'th' ? '' : 'ใบเสนอราคา', true))}
  <article data-glass="4" class="card chart c-pay" data-act="go" data-view="dues" style="--i:1">
    ${head('wallet', 'warn', t('pay.title'), t('ch.paySub'))}
    <div class="ch-big"><b>${num(month.length)}</b><span>${t('ch.payMonth')}</span>${overdue.length ? `<button type="button" class="pill bad dotted" data-act="dues-list" data-group="${duesGroup('pay', t('pay.overdue'), overdue)}">${esc(t('ch.overdue', { n: overdue.length }))}</button>` : ''}</div>
    ${bars}
  </article>
  <article data-glass="4" class="card chart c-exp" data-act="exp-open" style="--i:2">
    ${head('clock', 'bad', t('ch.exp'), '<bdi dir="ltr">Motor · Non‑Motor · <span lang="th">พ.ร.บ.</span></bdi>', false, 'exp-open')}
    <div class="ch-big"><b>${num(ex.soon.length)}</b><span>${t('ch.next30')}</span>${ex.expired.length ? `<button type="button" class="pill bad dotted" data-act="exp-open" data-w="expired">${esc(t('ch.expired', { n: ex.expired.length }))}</button>` : ''}</div>
    <div class="stack" aria-hidden="true">${seg('motor')}${seg('nonmotor')}${seg('prb')}${ex.soon.length ? '' : '<i class="k-none" style="flex:1"></i>'}</div>
    <ul class="legend">${['motor', 'nonmotor', 'prb'].map(k => `<li><button type="button" data-act="exp-open" data-k="${k}"><i class="k-${k}"></i><span ${k === 'prb' ? 'lang="th"' : ''}>${KIND_LABEL[k]}</span><b>${num(ex.counts[k])}</b></button></li>`).join('')}</ul>
  </article>`;
  const dots = $('#chartDots');
  if (dots) dots.innerHTML = [0, 1, 2].map(i => `<i class="${i === 0 ? 'on' : ''}"></i>`).join('');
  el.onscroll = () => {   // phone carousel: the dot of the card in view
    const w = (el.firstElementChild?.offsetWidth || 1) + 12, k = Math.min(2, Math.round(Math.abs(el.scrollLeft) / w));
    $$('i', dots || document.createElement('div')).forEach((d, j) => d.classList.toggle('on', j === k));
  };
}
const drawDues = drawCharts;
/* ---------- v6.1 end dates of Motor, Non-Motor and พ.ร.บ. together (page "Policies expiring") ---------- */
const kindOfRow = x => `${kindChip(x.kind)}${x.nm && x.nm !== 'other' ? ` <span>${esc(t('nm.' + x.nm))}</span>` : ''}`;
/** Filters of the page: type of insurance, and expired / next 30 days / all; with the number of rows of each (expiryPage) */
const expTabs = pg => {
  const tab = (act, k, on, label, n, th) => `<button type="button" class="${on ? 'on' : ''}" data-act="${act}" data-k="${k}" aria-pressed="${on}" ${th ? 'lang="th"' : ''}>${label} <i>${num(n)}</i></button>`;
  return `<div class="xtabs"><div class="mchips" role="group" aria-label="${esc(t('fl.ptype'))}">${['', 'motor', 'nonmotor', 'prb'].map(k => tab('exp-kind', k, S.expKind === k, k ? KIND_LABEL[k] : t('ex.allKinds'), pg.kinds[k], k === 'prb')).join('')}</div>
    <div class="mchips" role="group" aria-label="${esc(t('ex.when'))}">${EXP_WINS.map(w => tab('exp-win', w, S.expWin === w, t(w ? 'ex.' + w : 'ex.all'), pg.wins[w])).join('')}</div></div>`;
};
const insuredOf = id => S.prbDash?.insured?.find(i => i.id === id);
/** One row: type, plate, customer, end date, days left; it opens that vehicle (a พ.ร.บ. without a vehicle: its insured) */
function expRow(x, i = 0) {
  const c = x.cid ? cust(x.cid) : null, v = x.vid ? vehById(x.vid) : null, d = x.d;
  const name = c?.name || insuredOf(x.insuredId)?.name || x.row?.insuredName || '—', plate = v?.plate || x.row?.plate || '';
  const act = c ? `data-act="open-customer" data-id="${esc(c.id)}" ${v ? `data-veh="${esc(v.id)}"` : ''}` : `data-act="dues-prb" data-id="${esc(x.insuredId || '')}"`;
  // the whole row opens the vehicle. `.eacts` is the place for the row's own buttons: a button in it with its own data-act
  // (first in the group, e.g. "not renewed") does only its own action; data-kind / data-veh / data-exp name the policy.
  return `<div class="erow frost xrow ${d < 0 ? 'late' : ''}" ${act} data-kind="${x.kind}" data-exp="${esc(x.exp)}" style="--i:${Math.min(i, 14)}">${c ? avaHtml(c) : `<span class="ft">${icon('shield', 20)}</span>`}
    <button class="emain" ${act}><b>${plate ? `<bdi dir="ltr">${esc(plate)}</bdi> · ` : ''}${esc(name)}</b><small>${kindOfRow(x)} ${esc([x.insurer, x.no].filter(Boolean).join(' · '))}</small></button>
    <span class="edate"><small>${t('e.expiry')}</small><b>${fmtDay(x.exp)}</b></span>
    <em class="pill st ${d < 0 ? 'bad' : d <= 30 ? 'warn' : 'ok'}">${daysText(d)}</em>
    <span class="eacts">${d <= 30 && lapseOn() && canEdit() ? `<button type="button" class="btn ghost sm lp-btn" data-act="lp-ask" data-key="${esc(rowKey(x))}">${t('lp.btn')}</button>` : ''}${c?.phone ? `<a class="icon-btn" href="tel:${esc(c.phone)}" title="${esc(t('e.call', { x: c.name }))}" aria-label="${esc(t('e.call', { x: c.name }))}">${icon('phone', 17)}</a>` : ''}
      <button class="icon-btn" ${act} title="${t('a.open')}" aria-label="${t('a.open')}">${icon('chev', 17)}</button></span></div>`;
}
const checkNow = () => datesToCheck({ vehicles: allVeh(), files: S.files, prbRows: prbRowsNow() });
/** "To check": old records with missing or mixed dates; opening the vehicle is all it does, nothing is changed */
function checkBox(open = false, keep = () => true) {
  const list = checkNow().filter(keep); if (!list.length) return '';
  const byV = new Map(); for (const x of list) byV.set(x.vid, [...(byV.get(x.vid) || []), x]);
  return `<details class="xcheck" ${open ? 'open' : ''}><summary>${icon('alert', 16)}<b>${t('ex.check')}</b> <em class="cnt">${num(byV.size)}</em><small>${t('ex.checkSub')}</small></summary>
    <div class="dues-list">${[...byV].map(([vid, a]) => { const v = vehById(vid), c = cust(a[0].cid); return `<div class="dues-row"><button class="dues-row-main" data-act="open-customer" data-id="${esc(a[0].cid)}" data-veh="${esc(vid)}"><b><bdi dir="ltr">${esc(v?.plate || '—')}</bdi> · ${esc(c?.name || '')}</b>${a.map(x => `<small>${t('ex.why.' + x.why)}</small>`).join('')}</button></div>`; }).join('')}</div></details>`;
}
/** Payments due page (from the chart): overdue, the next 7 days, later */
function drawDuesPage() {
  const el = $('#duespage'); if (!el) return;
  duesGroups = [];
  const today = isoToday(), items = paymentItems(S.customers, S.vehicles, today);
  const groups = [['overdue', x => x.d < 0], ['d7', x => x.d >= 0 && x.d <= 7], ['later', x => x.d > 7]];
  el.innerHTML = items.length ? groups.map(([k, fn]) => { const g = items.filter(fn); return g.length ? `<h2 class="egroup g-${k === 'overdue' ? 'expired' : k}">${t('pd.' + k)}<span>${num(g.length)}</span></h2><div class="dues-list frost-list">${g.map(dueRow).join('')}</div>` : ''; }).join('')
    : `<div class="empty"><div class="gate-ico">${icon('check', 34)}</div><h3>${t('pay.allClear')}</h3></div>`;
}
function duesList(index) {
  const group = duesGroups[index]; if (!group) return;
  sheet({ title: group.title, cls: 'wide', body: `<div class="dues-list">${group.rows.map(x => {
    if (group.kind === 'prb') {
      const name = S.prbDash?.insured?.find(i => i.id === x.row.insuredId)?.name || x.row.insuredName || '';
      return `<button class="dues-row dues-row-main" data-act="dues-prb" data-id="${esc(x.row.insuredId || '')}"><b><bdi>${esc(x.row.plate || '—')}</bdi> · ${esc(name)}</b><small>${fmtDay(x.end)} · ${daysText(x.d)}</small></button>`;
    }
    return dueRow(x);
  }).join('') || `<p class="muted">${t('dash.empty')}</p>`}</div>` });
}
function dueRow(x) {
  return `<div class="dues-row">${avaHtml(x.c)}<button class="dues-row-main" data-act="open-customer" data-id="${esc(x.c.id)}" data-veh="${esc(x.v.id)}"><b>${esc(x.c.name)} · <bdi>${esc(x.v.plate || '—')}</bdi></b><small>${t('pay.start')}: ${fmtDay(parseDate(x.v.policyStart))} · ${t('pay.due')}: ${fmtDay(x.due)}</small><small>${t('pay.term', { n: payDue(x.v).days })} · ${daysText(x.d)}</small><em class="pill ${x.d < 0 ? 'bad' : x.d <= 1 ? 'warn' : 'ok'}">${t('pay.state.' + x.state)}</em></button>
      ${canEdit() ? `<button class="btn ghost sm" data-act="dues-paid" data-id="${esc(x.v.id)}">${t('cf.paid')}</button>` : ''}</div>`;
}
async function duesPaid(el) {
  if (!canEdit() || el.disabled) return;
  const v = vehById(el.dataset.id); if (!v) return;
  el.disabled = true;
  try {
    const real = await realVehicle(v, v.customerId);
    if (v.legacy) putRec('vehicle', real);
    closeSheet();
    saveEdit('vehicle', real.id, { paid: '1', paidDate: isoToday() }, real, { label: v.plate });
  } finally { el.disabled = false; }
}

/** v5.1: storage numbers (moved from the old dashboard card to Settings → All files) */
function storageLine() {
  const bytes = S.files.reduce((a, f) => a + (f.size || 0), 0);
  const nPdf = S.files.filter(isPdf).length, nImg = S.files.filter(isImage).length;
  const q = S.store?.kind === 'cloud' && S.quota?.limit ? ' · ' + t('s4.quota', { a: fmtSize(S.quota.used), b: fmtSize(S.quota.limit) }) : '';
  return `${t('p.nfiles', { n: S.files.length })} · ${fmtSize(bytes)} · PDF ${num(nPdf)} · ${t('kind.photo')} ${num(nImg)}${q}`;
}
const drawStats = () => { };   // v5.1: the old stat cards are gone (charts: drawCharts)

/* ---------- filter row ---------- */
function drawFilters(force = false) {
  const el = $('#filters'); if (!el) return;
  if (!force && el.contains(document.activeElement) && document.activeElement.dataset.f === 'q') { $('.f-count', el).textContent = num(activeFilters()); return; }
  const F = S.filters, keys = FKEYS[S.view] || [], opt = (v, l, cur) => `<option value="${esc(v)}" ${String(cur) === String(v) ? 'selected' : ''}>${esc(l)}</option>`;
  el.innerHTML = `
    <div class="f-label">${t('f.active')} <b class="f-count">${num(activeFilters())}</b>${activeFilters() ? `<button class="link" data-act="clear-filters">${t('f.clear')}</button>` : ''}</div>
    <label class="f"><select data-f="customer" aria-label="${t('u.customer')}">${opt('', t('f.allCustomers'), F.customer)}${S.customers.map(c => opt(c.id, c.name, F.customer)).join('')}</select></label>
    ${keys.includes('status') ? `<label class="f"><select data-f="status" aria-label="${t('f.allStatus')}">${opt('', t('f.allStatus'), F.status)}${['active', 'soon', 'expired', 'none'].map(k => opt(k, t('st.' + k), F.status)).join('')}</select></label>` : ''}
    ${keys.includes('type') ? `<label class="f"><select data-f="type" aria-label="${t('fl.type')}">${opt('', t('f.allTypes'), F.type)}${Object.keys(TYPES).map(k => opt(k, typeLabel(k), F.type)).join('')}</select></label>` : ''}
    ${keys.includes('period') ? `<label class="f"><select data-f="period" aria-label="${t('f.allTime')}">${opt('', t('f.allTime'), F.period)}${[7, 30, 90, 365].map(d => opt(d, t('f.d' + d), F.period)).join('')}</select></label>` : ''}
    ${keys.includes('inv') ? `<label class="f"><select data-f="inv" aria-label="${t('is.all')}">${opt('', t('is.all'), F.inv)}${['unpaid', 'partial', 'paid'].map(k => opt(k, t('is.' + k), F.inv)).join('')}</select></label>` : ''}
    <label class="f grow search">${icon('search', 18)}<input data-f="q" type="search" enterkeyhint="search" placeholder="${S.view === 'inv' ? t('inv.search') : S.view === 'files' ? t('f.search') : t('c.search')}" value="${esc(F.q)}" autocomplete="off" autocorrect="off" spellcheck="false"></label>`;
}

/* ---------- dark panel: customers + case file ---------- */
function ftBadge(f, size = 26, cls = '') {
  if (f.invoice) return `<span class="ft inv ${cls}">${icon('invoice', size)}</span>`;
  return `<span class="ft ${cls} ${isPdf(f) ? 'pdf' : ''}">${isPdf(f) ? 'PDF' : icon(isImage(f) ? 'image' : (TYPES[f.type] || TYPES.other).icon, size)}</span>`;
}
const linkFlag = () => `<em class="link-flag" title="${t('sh.on')}">${icon('link', 12)}</em>`;
const thumbImg = (src, ic) => `<img class="th" src="${esc(src)}" alt="" loading="lazy" decoding="async" data-ic="${ic}">`;
const folderName = f => f.cslot && CSLOT_LABEL[f.cslot] ? iso(CSLOT_LABEL[f.cslot]) : VSLOT[f.vslot] ? `${esc(vehById(f.vehicleId)?.plate || '')} · ${slotName(f.vslot)}` : FOLDER[f.folder] ? t('fo.' + f.folder) : t('fo.other');
function fileTile(f, i, light = false) {
  const ty = TYPES[f.type] || TYPES.other, c = light ? cust(f.customerId) : null;
  const left = f.expiry && !f.invoice ? daysLeft(f.expiry) : null;
  // v5.8: the "Download as…" button is a sibling of the tile's <button> (never nested), in the thumbnail's free corner
  const cv = convOk(f) ? `<button type="button" class="tile-cv" data-act="conv-file" data-id="${esc(f.id)}" title="${esc(t('cv.title'))}" aria-label="${esc(t('cv.title') + ': ' + f.name)}">${icon('download', 16)}</button>` : '';
  return `<div class="tile-w"><button class="tile" data-act="open-file" data-id="${esc(f.id)}" style="--i:${Math.min(i, 14)}">
    <span class="thumb">${f.thumb ? thumbImg(f.thumb, ty.icon) : ftBadge(f)}
      ${left !== null && left <= 30 ? `<em class="flag ${left < 0 ? 'bad' : 'warn'}">${left < 0 ? t('flag.expired') : t('flag.days', { n: left })}</em>` : ''}${f.invoice ? `<em class="inv-flag">${t('q.invoice')}</em>` : ''}${f.shared ? linkFlag() : ''}</span>
    <b>${esc(f.name)}</b>
    <small>${c ? esc(c.name) + ' · ' : ''}${light ? folderName(f) : typeLabel(f.type)} · ${fmtDay(f.createdAt)}</small>
  </button>${cv}</div>`;
}

// Thumbnails come from the backend (files are private), a batch at a time for what's on screen
let thumbBusy = false;
async function loadThumbs() {
  if (thumbBusy || S.store?.kind !== 'cloud') return;
  const ids = $$('.tile[data-id]').map(el => el.dataset.id).filter(id => { const f = S.files.find(x => x.id === id); return f && !f.thumb && (isImage(f) || isPdf(f)) && !S.store.thumbCache.has(id); });
  if (!ids.length) return;
  thumbBusy = true;
  try {
    const got = await S.store.thumbs(ids);
    for (const [id, url] of Object.entries(got)) {
      const f = S.files.find(x => x.id === id); if (f) f.thumb = url;
      for (const tb of $$(`.tile[data-id="${CSS.escape(id)}"] .thumb`)) {
        const old = tb.querySelector('.ft'); if (!old) continue;
        old.outerHTML = thumbImg(url, (TYPES[f?.type] || TYPES.other).icon);
        tb.querySelector('img').classList.add('fadein');
      }
    }
  } catch (e) { if (e.code === 'auth' || e.code === 'forbidden') handleError(e); }
  finally { thumbBusy = false; }
  setTimeout(loadThumbs, 50);   // next batch, if any are left
}

function infoRows(c, keys) {
  return keys.map(k => {
    let v = c[k];
    if (!v) return '';
    if (DATE_FIELDS.has(k)) v = fmtDay(v);
    if (k === 'coverage' || k === 'premium') v = baht(+v);
    const val = k === 'phone' ? `<a href="tel:${esc(c.phone)}" dir="ltr">${esc(v)}</a>` : k === 'email' && /^[^\s@]+@[^\s@]+$/.test(v) ? `<a href="mailto:${esc(v)}" dir="ltr">${esc(v)}</a>` : `<span${['idNo', 'vin', 'engineNo', 'policyNo', 'lineId'].includes(k) ? ' dir="ltr"' : ''}>${esc(v)}</span>`;
    return `<div class="irow"><small>${t('cf.' + k)}</small>${val}</div>`;
  }).join('');
}

function drawPanel(anim) {
  const el = $('#panel'); if (!el) return;
  if (!S.customers.length) {
    el.innerHTML = `<div class="empty dark">
      <div class="gate-ico">${icon('users', 34)}</div><h3>${t('p.empty.title')}</h3>
      <p>${canEdit() ? t('p.empty.text') : ''}</p>
      <div class="gate-actions" data-need="edit"><button class="btn white" data-act="new-customer">${icon('userplus')}<span>${t('p.empty.first')}</span></button>
      <button class="btn glassy" data-act="smart">${icon('wand')}<span>${t('su.btn')}</span></button>
      ${S.store.kind === 'local' ? `<button class="btn glassy" data-act="seed">${t('p.empty.demo')}</button>` : ''}</div></div>`;
    return;
  }
  // v5.1 (design-ref/1-dashboard-desktop.png): header with count, search, All / Expiring / Expired, round +; rows numbered
  const F = S.filters, q = F.q.trim(), st = F.status === 'soon' || F.status === 'expired' ? F.status : '';
  // v6.1: a plate search lists only the matching vehicles (with their customer), never the customer's other vehicles
  const pf = plateFind(q), hitC = pf && new Set(pf.hits.map(h => h.c.id));
  const vst = v => S.vexp[v.id]?.st;
  const found = pf ? S.customers.filter(c => hitC.has(c.id)) : S.customers.filter(c => !q || custMatch(c, q) || S.files.some(f => f.customerId === c.id && matchFile(f, { skipCustomer: true, skipType: true })));
  const cnt = pf ? { '': pf.hits.length, soon: pf.hits.filter(h => vst(h.v) === 'soon').length, expired: pf.hits.filter(h => vst(h.v) === 'expired').length }
    : { '': found.length, soon: found.filter(c => S.exp[c.id]?.st === 'soon').length, expired: found.filter(c => S.exp[c.id]?.st === 'expired').length };
  const pfHits = pf ? pf.hits.filter(h => !st || vst(h.v) === st) : [];
  const list = pf ? found.filter(c => pfHits.some(h => h.c.id === c.id)) : found.filter(c => !st || S.exp[c.id]?.st === st);
  if (list.length && !list.some(c => c.id === S.sel)) S.sel = list[0].id;
  const c = list.length ? cust(S.sel) : null;
  const mine = c ? S.files.filter(f => f.customerId === c.id) : [];
  // v4 search: one row per vehicle ("customer · plate · July 2026")
  const hits = pf ? list.flatMap(c => pfHits.filter(h => h.c.id === c.id)) : q ? searchVehicles(q, list, S.vehicles) : [];
  const hitIds = new Set(hits.map(h => h.c.id));
  const rowsHtml = (q && hits.length ? [...hits.map(h => ({ x: h.c, v: h.v })), ...list.filter(x => !hitIds.has(x.id)).map(x => ({ x }))] : list.map(x => ({ x }))).map(({ x, v }, i) => {
    const m = v ? S.vexp[v.id] || { st: 'none' } : S.exp[x.id] || { st: 'none' };
    const pill = m.st === 'lapsed' ? `<em class="pill">${t('lp.pill')}</em>` : m.st === 'expired' ? `<em class="pill bad">${t('st.expired')}</em>` : m.st === 'soon' ? `<em class="pill warn">${t('p.renew')}</em>` : m.st === 'active' ? `<em class="pill ok">${t('st.active')}</em>` : '';
    const vs = vehOf(x), nv = vs.length;
    const sub = v ? `<bdi dir="ltr">${esc(v.plate || '—')}</bdi> · ${ymText(v.ym)}` : esc((nv > 1 ? [t('vh.count', { n: nv }), x.nick] : [vs[0]?.plate || x.car || x.phone, x.nick]).filter(Boolean).join(' · ') || t('p.noinfo'));
    const on = x.id === S.sel && (!v || v.id === S.openVeh);
    return `<li><button class="citem ${on ? 'on' : ''}" data-act="select" data-id="${esc(x.id)}" ${v ? `data-veh="${esc(v.id)}"` : ''} style="--i:${Math.min(i, 12)}">
        <span class="cnum">${cnoText(x.id)}</span>${avaHtml(x)}
        <span class="cmain"><b>${esc(x.name)}</b><small>${sub}</small></span>${pill}</button></li>`;
  }).join('');
  const chips = [['', t('p.all')], ['soon', t('p.expiring')], ['expired', t('st.expired')]].map(([k, l]) => `<button class="${st === k ? 'on' : ''}" data-act="cust-status" data-v="${k}" aria-pressed="${st === k}">${esc(l)} <i>${num(cnt[k])}</i></button>`).join('');
  const body = `<ul class="clist">${rowsHtml || `<li class="none">${t('p.nomatch')}</li>`}</ul>
    <div class="detail ${anim ? 'anim' : ''}" id="detail">${c ? caseFile(c, mine) : `<div class="empty dark"><p>${t(list.length ? 'p.pick' : 'p.nomatch')}</p></div>`}</div>`;
  el.classList.toggle('case-open', !!(S.mobileDetail && c));
  // phone: the open case file is its own screen without the outer glass panel (3-case-file-phone.png)
  if (narrow() && S.mobileDetail && c) el.removeAttribute('data-glass'); else el.setAttribute('data-glass', '3');
  // typing in the search box: keep the box (and the keyboard) — only the chips and the list change
  const typing = document.activeElement?.id === 'custQ' && el.contains(document.activeElement);
  if (typing && $('.panel-body', el)) { $('.pchips', el).innerHTML = chips; $('.panel-head h3 span', el).textContent = num(list.length); const pb = $('.panel-body', el); pb.className = `panel-body ${S.mobileDetail ? 'show-detail' : ''}`; pb.innerHTML = body; return; }
  el.innerHTML = `
  <header class="panel-head">
    <h3>${t('p.customers')} <span>${num(list.length)}</span></h3>
    <label class="psearch">${icon('search', 18)}<input id="custQ" data-f="q" type="search" enterkeyhint="search" placeholder="${esc(t('c.search2'))}" value="${esc(F.q)}" autocomplete="off" autocorrect="off" spellcheck="false" aria-label="${esc(t('c.search2'))}"></label>
    <div class="pchips" role="group" aria-label="${esc(t('f.allStatus'))}">${chips}</div>
    <button class="icon-btn add-round" data-act="new-customer" data-need="edit" title="${t('btn.newCustomer')}" aria-label="${t('btn.newCustomer')}">${icon('plus', 20)}</button>
  </header>
  <div class="panel-body ${S.mobileDetail ? 'show-detail' : ''}">${body}</div>`;
}

/** One folder button of a vehicle card (1–4, 5, 5.1–5.5) with its file count */
function slotBtn(v, s, files, open) {
  const n = s.group ? files.filter(f => VSLOT[f.vslot]?.in === '5').length : files.filter(f => f.vslot === s.id).length;
  return `<button class="vslot ${open ? 'on' : ''} ${n ? 'has' : ''} ${s.in ? 'sub' : ''}" data-act="veh-slot" data-veh="${esc(v.id)}" data-slot="${s.id}" aria-expanded="${open}">
    <span class="fico">${icon(s.icon, 15)}</span><b>${iso(s.th)}</b><em class="cnt">${num(n)}</em></button>`;
}
/** v5.1.3: the long / rare vehicle fields stay in the "Details" expander; the key ones are shown by vehKey. */
const VEH_MORE = ['vin', 'engineNo', 'year', 'color', 'body', 'province', 'contractDate'];
/** v6.1: the พ.ร.บ. and Non-Motor policies of a vehicle, each with its own number and dates */
function otherPolicies(v) {
  const list = policiesOf(v).filter(p => p.kind !== 'motor' && !p.old), today = isoToday();
  const row = list.some(p => p.kind === 'prb') ? null : prbLinks(prbRowsNow(), allVeh()).get(v.id);
  if (row) list.unshift({ kind: 'prb', nm: '', no: row.policyNo || row.prbNo || '', insurer: row.insurer || '', start: parseDate(row.start) || '', end: parseDate(row.end) || '', premium: '', section: true });
  return list.map(p => { const st = isLapsed({ kind: p.kind, nm: p.nm, cid: v.customerId, vid: v.id, exp: p.end }, v) ? 'lapsed' : stOfDays(daysTo(p.end, today));
    return `<div class="vk wide"><dt>${p.kind === 'prb' ? '<span lang="th">พ.ร.บ.</span>' : `${KIND_LABEL.nonmotor} · ${esc(t('nm.' + p.nm))}`}${p.section ? ` <small>${t('vh.fromSection')}</small>` : ''}</dt><dd>
      ${[p.insurer, p.no].some(Boolean) ? `<span class="vk-sub">${[esc(p.insurer), p.no ? `<bdi dir="ltr">${esc(p.no)}</bdi>` : ''].filter(Boolean).join(' · ')}</span>` : ''}
      <span class="vk-period"><bdi>${p.start ? fmtDay(p.start) : '…'}</bdi><span class="vk-to" aria-hidden="true">→</span><bdi>${p.end ? fmtDay(p.end) : '…'}</bdi>${p.end ? secPill(st) : ''}</span></dd></div>`; }).join('');
}
/** v5.1.3 key info at the top of an open vehicle card: vehicle, insurer, policy no., class, premium, period + status. */
function vehKey(v, pill) {
  const cell = (label, val, cls = '') => val ? `<div class="vk ${cls}"><dt>${label}</dt><dd>${val}</dd></div>` : '';
  const car = [v.brand, v.model].filter(Boolean).join(' ');
  const period = v.policyStart || v.policyExpiry
    ? `<span class="vk-period"><bdi>${v.policyStart ? fmtDay(v.policyStart) : '…'}</bdi><span class="vk-to" aria-hidden="true">→</span><bdi>${v.policyExpiry ? fmtDay(v.policyExpiry) : '…'}</bdi>${pill}</span>` : '';
  const cells = cell(t('vh.car'), esc(car)) + cell(t('cf.insurer'), esc(v.insurer || '')) + cell(t('cf.policyNo'), v.policyNo ? `<bdi dir="ltr">${esc(v.policyNo)}</bdi>` : '')
    + cell(t('cf.policyType'), esc(v.policyType || '')) + cell(t('cf.premium'), v.premium ? baht(+v.premium) : '') + cell(t('vh.period'), period, 'wide') + otherPolicies(v);
  return cells ? `<dl class="vkey">${cells}</dl>` : `<p class="vkey none">${t('g.notFilled')}</p>`;
}
/** A vehicle (one plate in one month) inside the case file (v5.1: design-ref/1-dashboard-desktop.png): plate + type
 *  chips, the folder grid (1–4 and 5.1–5.5; folders with files are green), the open folder's files, details */
function vehicleCard(c, v, mine, i) {
  const files = mine.filter(f => f.vehicleId === v.id && f.vslot);
  const open = S.openVeh === v.id;
  const m = S.vexp[v.id] || { st: 'none' };
  const pill = m.st === 'old' ? `<em class="pill">${t('vh.renewed')}</em>` : m.st === 'lapsed' ? `<em class="pill">${t('lp.pill')}</em>` : m.st === 'expired' ? `<em class="pill bad">${t('st.expired')}</em>` : m.st === 'soon' ? `<em class="pill warn">${t('p.renew')}</em>` : m.st === 'active' ? `<em class="pill ok">${t('st.active')}</em>` : '';
  const what = [[v.brand, v.model].filter(Boolean).join(' '), v.insurer, v.policyExpiry ? t('vh.until', { d: fmtDay(v.policyExpiry) }) : ''].filter(Boolean).join(' · ');
  const has = s => files.some(f => f.vslot === s);
  const pk = new Set(policiesOf(v).map(p => p.kind));
  const kinds = [has('1') || v.policyNo ? 'motor' : '', has('2') || pk.has('nonmotor') ? 'nonmotor' : '', has('3') || pk.has('prb') ? 'prb' : ''].filter(Boolean);
  let body = '';
  if (open) {
    const slot = FILE_SLOTS.includes(S.openSlot) ? S.openSlot : '';
    const tiles = slot ? files.filter(f => f.vslot === slot) : [];
    body = `<div class="vbody">
      ${vehKey(v, pill)}
      <div class="vslots g3">${VSLOTS.filter(s => FILE_SLOTS.includes(s.id)).map(s => slotBtn(v, s, files, slot === s.id)).join('')}</div>
      ${slot ? `<div class="tiles" data-veh="${esc(v.id)}" data-slot="${slot}">${tiles.map((f, j) => fileTile(f, j)).join('')}
        <button class="tile add" data-act="add-file" data-veh="${esc(v.id)}" data-slot="${slot}" data-need="edit">${icon('plus', 22)}<b>${t('btn.addFile')}</b><small>${t('p.drop')}</small></button></div>` : ''}
      <details class="vmore"><summary>${icon('info', 15)}<span>${t('vh.details')}</span></summary>
        <div class="vinfo">${infoRows(v, VEH_MORE) || `<p class="muted">${t('g.notFilled')}</p>`}</div>
        ${v.legacy ? `<p class="dnote">${icon('info', 15)}<span>${t('vh.legacyNote')}</span></p>` : ''}</details>
      ${incomeBox(c, v)}
      <div class="vactions" data-need="edit">
        <button class="btn ghost sm" data-act="veh-edit" data-id="${esc(v.id)}">${icon('edit', 15)}<span>${t('vh.edit')}</span></button>
        <button class="btn ghost sm" data-act="new-invoice" data-id="${esc(c.id)}" data-veh="${esc(v.id)}">${icon('invoice', 15)}<span>${t('q.invoice')}</span></button>
        <button class="btn primary sm" data-act="add-file" data-veh="${esc(v.id)}" data-slot="${slot}">${icon('plus', 15)}<span>${t('btn.upload')}</span></button></div>
    </div>`;
  }
  const vc = look.VEH_COLORS[look.vehicleColors(vehOf(c))[v.id] ?? 0];   // v4.10 distinct colour per card + type icon
  return `<article class="vcard vc ${open ? 'open' : ''}" data-veh="${esc(v.id)}" style="--i:${Math.min(i, 12)};--vc:${vc}">
    <button class="vcard-h" data-act="veh-open" data-id="${esc(v.id)}" aria-expanded="${open}">
      <span class="fico vtype" title="${esc(t('vc.t.' + look.guessType(v)))}">${icon(look.guessType(v), 20)}</span>
      <span class="cmain"><span class="vplate"><b dir="ltr">${esc(v.plate || t('vh.noPlate'))}</b>${kinds.map(kindChip).join('')}</span><small>${esc(what) || t('g.notFilled')}</small></span>
      ${v._saving ? `<em class="sv-mini"><span class="spin sm"></span>${t('sv.mini')}</em>` : ''}${pill}${icon('chev', 18)}</button>${body}</article>`;
}
/**
 * v5.1.3 smooth open / close of vehicle cards without re-rendering the case file: the closing card's body shrinks
 * and fades out, the opening card is re-rendered alone and its body grows in (≈200 ms; reduced motion: fade only).
 * Returns false when the cards are not on screen (the caller then re-renders the panel).
 */
function toggleVehCards(prev, next) {
  const c = cust(S.sel), box = $('.dcard .vcards');
  if (!c || !box) return false;
  const card = id => id ? [...box.querySelectorAll('.vcard')].find(a => a.dataset.veh === id) : null;
  const oldCard = card(prev), newCard = card(next);
  if ((prev && !oldCard) || (next && !newCard)) return false;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches, ms = reduced ? 120 : 200, easing = 'cubic-bezier(.2, .8, .2, 1)';
  const frames = (body, opening) => {
    const cs = getComputedStyle(body), full = { height: `${body.offsetHeight}px`, paddingTop: cs.paddingTop, paddingBottom: cs.paddingBottom, opacity: 1 };
    const none = reduced ? { ...full, opacity: 0 } : { height: '0px', paddingTop: '0px', paddingBottom: '0px', opacity: 0 };
    return opening ? [none, full] : [full, none];
  };
  if (oldCard) {
    const body = oldCard.querySelector('.vbody'), head = oldCard.querySelector('.vcard-h');
    oldCard.classList.remove('open'); head?.setAttribute('aria-expanded', 'false');
    if (body) {
      body.style.overflow = 'hidden';
      body.animate(frames(body, false), { duration: ms, easing }).finished.then(() => body.remove(), () => body.remove());
    }
  }
  if (newCard) {
    const mine = S.files.filter(f => f.customerId === c.id), v = vehById(next);
    if (!v) return false;
    // only the body goes into the existing card: the header keeps focus and the card's entrance animation is not replayed
    const tmp = document.createElement('div');
    tmp.innerHTML = vehicleCard(c, v, mine, +newCard.style.getPropertyValue('--i') || 0).trim();
    const body = tmp.firstElementChild.querySelector('.vbody');
    newCard.querySelector('.vbody')?.remove();   // a body still closing from a quick second tap
    newCard.classList.add('open'); newCard.querySelector('.vcard-h')?.setAttribute('aria-expanded', 'true');
    if (body) {
      newCard.append(body);
      body.style.overflow = 'hidden';
      body.animate(frames(body, true), { duration: ms, easing }).finished.then(() => { body.style.overflow = ''; }, () => { });
    }
  }
  glass.invalidate(ms + 120);   // the case file's glass follows its new height
  return true;
}
/** v5.1 customer-level folder button (ID card, company certificate, Non-Motor of the customer) */
function cslotBtn(x, mine) {
  const n = mine.filter(f => f.cslot === x.slot).length, on = S.openCslot === x.slot;
  return `<button class="vslot ${n ? 'has' : ''} ${on ? 'on' : ''}" data-act="cslot" data-slot="${x.slot}" aria-expanded="${on}"><span class="fico">${icon(x.icon, 15)}</span><b>${iso(CSLOT_LABEL[x.slot])}</b><em class="cnt">${num(n)}</em></button>`;
}
/** v5.1 "…" menu of the case file: the numbers of the old footer and the less used actions */
function caseMoreSheet() {
  const c = cust(S.sel); if (!c) return;
  const mine = S.files.filter(f => f.customerId === c.id), m = S.exp[c.id] || { st: 'none' };
  const row = (k, v) => `<div class="irow"><small>${k}</small><span>${v}</span></div>`;
  sheet({ title: esc(c.name), sub: t('cm.sub'), cls: 'small', body: `<div class="dinfo cm-info"><section>
      ${row(t('cn.no'), `#${cnoText(c.id)}`)}${row(t('p.total'), num(mine.length))}${row(t('p.size'), fmtSize(mine.reduce((a, f) => a + (f.size || 0), 0)))}
      ${row(t('cf.policyExpiry'), m.exp ? `${fmtDay(m.exp)} · ${daysText(m.d)}` : t('st.notSet'))}${row(t('vh.months'), num(byMonth(vehOf(c)).size))}</section></div>
    <div class="alist" data-need="edit">
      <button class="as-row" data-act="new-invoice" data-id="${esc(c.id)}"><span class="aico">${icon('invoice', 19)}</span><span><b>${t('inv.create')}</b><small>${esc(c.name)}</small></span>${icon('chev', 16)}</button>
      <button class="as-row" data-act="camera"><span class="aico">${icon('camera', 19)}</span><span><b>${t('btn.camera')}</b><small>${t('cm.camera')}</small></span>${icon('chev', 16)}</button>
      ${mine.some(aeReadable) && !isStaff() ? `<button class="as-row" data-act="ae-cust" data-id="${esc(c.id)}"><span class="aico">${icon('wand', 19)}</span><span><b>${t('ae.cust')}</b><small>${t('cm.ai')}</small></span>${icon('chev', 16)}</button>` : ''}
      ${lastAib(c.id) && !isStaff() ? `<button class="as-row" data-act="ae-undo" data-b="${esc(lastAib(c.id))}"><span class="aico">${icon('history', 19)}</span><span><b>${t('ae.undo')}</b><small>${t('cm.undo')}</small></span>${icon('chev', 16)}</button>` : ''}
    </div>${cnoMenu(c)}` });
}
/** v5.4 admin rows of the "…" menu: Change number, and Undo when the last change involved this customer */
function cnoMenu(c) {
  if (!isAdmin() || !S.cno || !S.store?.cnoSwap) return '';
  const last = S.cno.last, mine = last?.a?.some(e => e.id === c.id);
  return `<div class="alist">
      <button class="as-row" data-act="cn-change" data-id="${esc(c.id)}"><span class="aico">${icon('edit', 19)}</span><span><b>${t('cn.change')}</b><small>${t('cn.no')} #${cnoText(c.id)}</small></span>${icon('chev', 16)}</button>
      ${mine ? `<button class="as-row" data-act="cn-undo"><span class="aico">${icon('history', 19)}</span><span><b>${t('cn.undo')}</b><small>${cnoLastText(last)}</small></span>${icon('chev', 16)}</button>` : ''}
    </div>`;
}
const cnoLastText = last => last.a.map(e => `${esc(e.name || '')} #${num(e.from)} ${lang === 'fa' ? '←' : '→'} #${num(e.to)}`).join(' · ');
/** v5.4 "Change number" sheet: type the new number; who has it now is shown live; Save asks with both names first */
function cnoSheet(id) {
  const c = cust(id); if (!c) return;
  if (!noOf(c)) return toast(t('cn.notReady'), 'err');
  const top = nextFreeInfo(S.customers, id, 0).top;
  sheet({ title: esc(c.name), sub: t('cn.changeSub', { n: noOf(c) }), cls: 'small',
    body: `<form class="form cn-form" id="cnForm" data-form="cn" data-id="${esc(id)}" autocomplete="off">
      <label class="field"><span>${t('cn.new')}</span><input id="cnTo" type="text" inputmode="numeric" maxlength="6" dir="ltr" required aria-describedby="cnHint" placeholder="${esc(t('cn.range', { n: top }))}"></label>
      <p class="cn-hint" id="cnHint" role="status">${esc(t('cn.range', { n: top }))}</p></form>`,
    foot: `<span class="sp"></span><button class="btn ghost" data-act="close-sheet">${t('btn.cancel')}</button><button class="btn primary" data-act="cn-save" id="cnSave" disabled>${t('cn.save')}</button>` });
  requestAnimationFrame(() => $('#cnTo')?.focus());
}
const cnoParse = v => latinDigits(String(v || '')).trim();
function cnoHint() {
  const f = $('#cnForm'), inp = $('#cnTo'); if (!f || !inp) return null;
  const to = cnoParse(inp.value), info = nextFreeInfo(S.customers, f.dataset.id, to), me = cust(f.dataset.id);
  const h = $('#cnHint');
  h.classList.toggle('bad', !!to && !info.ok);
  h.textContent = !to ? t('cn.range', { n: info.top }) : !info.ok ? t('cn.bad', { n: info.top })
    : info.holder ? t('cn.swapHint', { x: info.holder.name, a: num(+to), b: num(noOf(me)) }) : t('cn.freeHint', { a: num(+to) });
  $('#cnSave').disabled = !info.ok;
  return info.ok ? { me, to: +to, holder: info.holder } : null;
}
async function cnoSave() {
  const x = cnoHint(); if (!x) return;
  const { me, to, holder } = x, from = noOf(me);
  const q = holder ? t('cn.swapQ', { x: esc(me.name), y: esc(holder.name), a: num(from), b: num(to) }) : t('cn.moveQ', { x: esc(me.name), a: num(from), b: num(to) });
  if (!await confirmBox(q, t('cn.save'), false)) return;
  try {
    await S.store.cnoSwap(me.id, to, from, holder?.id || '');
    await reload(); toast(t('cn.done'));
  } catch (e) { cnoErr(e); }
}
async function cnoUndo() {
  const last = S.cno?.last; if (!last) return;
  if (!await confirmBox(t('cn.undoQ', { x: cnoLastText(last) }), t('cn.undo'), false)) return;
  try { await S.store.cnoUndo(); await reload(); toast(t('cn.undone')); } catch (e) { cnoErr(e); }
}
async function cnoErr(e) {
  if (['changed', 'conflict', 'undo_unavailable', 'taken'].includes(e?.code)) {
    await reload().catch(() => { });
    return toast(t(e.code === 'taken' ? 'cn.taken' : 'cn.changed'), 'err');
  }
  if (e?.code === 'bad_request') return toast(t('cn.bad', { n: nextFreeInfo(S.customers, '', 0).top }), 'err');
  handleError(e);
}

function caseFile(c, mine) {
  const m = S.exp[c.id] || { st: 'none' };
  // v5.7: the customer's v5.5 bills (BL-…) are listed too; they load once, then the panel draws again
  if (!S.bills) loadBills();
  const bills = custBillList(c.id).slice().sort((a, b) => String(b.no).localeCompare(String(a.no)))
    .map(b => ({ id: b.id, bill: true, no: b.no, issue: b.issue, status: b.status || 'unpaid', t: { total: (+b.payable || 0) / 100 } }));
  const invs = bills.concat(S.invoices.filter(i => i.customerId === c.id));
  const custRows = infoRows(c, CUST_KEYS.filter(k => k !== 'name'));
  const all = vehOf(c), months = [...byMonth(all).keys()];
  const oldFiles = mine.filter(f => !f.vslot && !f.cslot);
  if (S.folderTab && !(S.folderTab === 'old' ? oldFiles.length : months.includes(S.folderTab.slice(2)))) S.folderTab = '';
  const tab = S.folderTab;
  // v5.1: one list of vehicle cards (no month headings); the months are filter chips
  // v6.1: during a plate search only the matching vehicles; one button shows the others
  const pf = hasPanel() && S.allVeh !== c.id ? plateFind(S.filters.q.trim()) : null, only = pf && all.some(v => pf.ids.has(v.id)) && !all.every(v => pf.ids.has(v.id)) ? pf.ids : null;
  const vlist = tab === 'old' ? [] : all.filter(v => (!tab || tab === 'm:' + v.ym) && (!only || only.has(v.id)));
  // v5.1.3: every vehicle card starts closed; one opens only when tapped or when a link / search / upload names it.
  // An open vehicle hidden by the month filter is closed, so it can never stay the (invisible) upload target.
  if (S.openVeh && !vlist.some(v => v.id === S.openVeh)) { S.openVeh = ''; S.openSlot = ''; }
  const mchips = [['', t('p.all')], ...months.map(ym => ['m:' + ym, ymText(ym)]), ...(oldFiles.length ? [['old', t('vh.oldFolders')]] : [])]
    .map(([k, l]) => `<button class="${tab === k ? 'on' : ''}" data-act="tab" data-folder="${k}" aria-pressed="${tab === k}">${esc(l)}</button>`).join('');
  const nv = latestOf(all).length;
  const stp = m.st === 'lapsed' ? `<em class="pill">${t('lp.pill')}</em>` : m.st === 'expired' ? `<em class="pill bad dotted">${t('st.expired')}</em>` : m.st === 'soon' ? `<em class="pill warn dotted">${t('p.renew')}</em>` : m.st === 'active' ? `<em class="pill ok dotted">${t('st.active')}</em>` : '';
  const cs = CSLOT[S.openCslot] ? S.openCslot : '';
  // files that are still in the old v3 folders / directly in the customer folder (v2)
  const oldSec = F => {
    const list = mine.filter(f => !f.vslot && !f.cslot && f.folder === F.slot);
    return list.length ? `<section class="dsec" data-folder="${F.slot}">
      <header class="dsec-h"><span class="fico">${icon(F.icon, 16)}</span><div><b>${iso(F.th)}</b><small>${t('fo.' + F.slot)}</small></div><em class="cnt">${num(list.length)}</em></header>
      <div class="tiles">${list.map((f, i) => fileTile(f, i)).join('')}</div></section>` : '';
  };
  const loose = mine.filter(f => !f.vslot && !f.cslot && !FOLDER[f.folder]);
  const oldHtml = oldFiles.length ? `<div class="vold"><p class="dsec-hint">${icon('info', 13)} ${t('vh.oldHint')}</p>${FOLDERS.map(oldSec).join('')}
    ${loose.length ? `<section class="dsec"><header class="dsec-h"><span class="fico">${icon('folder', 16)}</span><div><b>ไม่ระบุ</b><small>${t('fo.other')}</small></div><em class="cnt">${num(loose.length)}</em></header>
      <div class="tiles">${loose.map((f, i) => fileTile(f, i)).join('')}</div></section>` : ''}</div>` : '';
  return `
      <div class="dcard" ${narrow() ? '' : 'data-glass="3"'} data-customer="${esc(c.id)}">
        <div class="cf-top"><button class="cf-back" data-act="back">${icon('chev', 18)}<span>${t('p.customers')}</span></button><span class="sp"></span>
          <button class="icon-btn" data-act="cf-more" title="${esc(t('cm.title'))}" aria-label="${esc(t('cm.title'))}">${icon('more', 18)}</button>
          <button class="icon-btn" data-act="edit-customer" data-need="edit" title="${t('p.edit')}" aria-label="${t('p.edit')}">${icon('edit', 17)}</button></div>
        <header class="cf-head">
          <label class="cf-ava ${canEdit() ? 'can' : ''}" title="${esc(t('av.photo'))}">${avaHtml(c)}${canEdit() ? `<span class="cam">${icon('camera', 14)}</span><input type="file" accept="image/*" data-av-file data-id="${esc(c.id)}" hidden>` : ''}</label>
          <div class="cf-id"><h2><span class="cf-name">${esc(c.name)}</span>${stp}</h2>${c.nameEn ? `<small class="cf-en">${esc(c.nameEn)}</small>` : ''}
            <div class="cf-chips">${nv ? `<span>${icon('truck2', 15)}<span class="d-only">${t('vh.count', { n: nv })}</span><span class="p-only">${num(nv)}</span></span>` : ''}${c.nick ? `<span>${icon('users', 15)}${esc(c.nick)}</span>` : ''}${c.phone ? `<a href="tel:${esc(c.phone)}">${icon('phone', 15)}<bdi class="d-only">${esc(digits(c.phone))}</bdi><span class="p-only">${t('cf.call')}</span></a>` : ''}</div></div>
          <div class="cf-acts">
            <button class="icon-btn" data-act="cf-more" title="${esc(t('cm.title'))}" aria-label="${esc(t('cm.title'))}">${icon('more', 18)}</button>
            <button class="icon-btn" data-act="edit-customer" data-need="edit" title="${t('p.edit')}" aria-label="${t('p.edit')}">${icon('edit', 17)}</button>
            <button class="btn primary" data-act="upload" data-need="edit">${icon('upload', 18)}<span>${t('cf.upload')}</span></button></div>
        </header>
        <section class="cbox" ${narrow() ? 'data-glass="4"' : ''}>
          <h4>${icon('users', 16)}<b>${t('g.customer')}</b><small>${t('cb.once')}</small></h4>
          <div class="cgrid">${custRows || `<p class="none">${t('g.notFilled')}</p>`}</div>
          <div class="vslots cslots">${CSLOTS.map(x => cslotBtn(x, mine)).join('')}</div>
          ${cs ? `<div class="tiles" data-slot="c:${cs}">${mine.filter(f => f.cslot === cs).map((f, j) => fileTile(f, j)).join('')}
            <button class="tile add" data-act="add-file" data-slot="c:${cs}" data-need="edit">${icon('plus', 22)}<b>${t('btn.addFile')}</b><small>${esc(CSLOT_LABEL[cs])}</small></button></div>` : ''}
        </section>
        <div class="vhead"><h3>${t('vh.title')} <span>${num(all.length)}</span></h3><span class="sp"></span>
          ${months.length > 1 || oldFiles.length ? `<div class="mchips" role="group">${mchips}</div>` : ''}
          <button class="icon-btn sm" data-act="veh-add" data-id="${esc(c.id)}" data-need="edit" title="${t('vh.add')}" aria-label="${t('vh.add')}">${icon('plus', 16)}</button></div>
        ${all.length ? '' : `<p class="dnote">${icon('info', 15)}<span>${t('vh.none')}</span></p>`}
        <div class="vcards">${vlist.map((v, i) => vehicleCard(c, v, mine, i)).join('')}</div>
        ${only ? `<button class="btn ghost sm veh-all" data-act="veh-all">${icon('car', 15)}<span>${t('vh.showAll', { n: all.length })}</span></button>` : ''}
        ${(!tab && !only) || tab === 'old' ? oldHtml : ''}
        <section class="dsec">
          <header class="dsec-h"><span class="fico">${icon('invoice', 16)}</span><div><b>${t('inv.title')}</b></div><em class="cnt">${num(invs.length)}</em>
            ${!['nonmotor', 'prb'].includes(S.view) ? `<button class="icon-btn glassy sm" data-act="new-invoice" data-id="${esc(c.id)}" data-need="edit" title="${t('inv.create')}">${icon('plus', 16)}</button>` : ''}</header>
          <div class="dinv">${invs.length ? invs.map(inv => `<button class="dinv-row" data-act="${inv.bill ? 'open-bill' : 'open-invoice'}" data-id="${esc(inv.id)}">
            <span class="cmain"><b dir="ltr">${esc(inv.no)}</b><small>${fmtDay(inv.issue)}${inv.veh?.plate ? ` · <bdi dir="ltr">${esc(inv.veh.plate)}</bdi>` : ''}</small></span><b class="amt">${baht(inv.t?.total || 0)}</b>${invPillDark(inv.status)}</button>`).join('') : `<p class="none">${t('inv.noneHere')}</p>`}</div>
        </section>
        ${quoteBox(c)}
      </div>`;
}
const invPillDark = s => `<em class="pill ${INV_CLS[s] === 'ok' ? 'ok' : INV_CLS[s] === 'bad' ? 'bad' : 'warn'}">${t('is.' + s)}</em>`;

/* ---------- all files ---------- */
function drawGrid() {
  const el = $('#grid'); if (!el) return;
  const list = S.files.filter(f => matchFile(f)), k = S.files.length ? 'g.none' : 'g.empty';
  el.innerHTML = list.length ? list.map((f, i) => fileTile(f, i, true)).join('')
    : `<div class="empty"><div class="gate-ico">${icon('folder', 34)}</div><h3>${t(k)}</h3><p>${t(k + '.text')}</p></div>`;
}

/* ---------- renewals: one row per vehicle (v4), grouped ---------- */
function drawExp() {
  const el = $('#explist'); if (!el) return;
  const F = S.filters, q = F.q.trim();
  const pf = plateFind(q), pk = plateQuery(q);
  // a search that names vehicles (plate, chassis, month) shows only those; a customer name shows all of their vehicles
  const hit = x => {
    if (!q) return true;
    if (pf) return !!x.v && pf.ids.has(x.v.id);
    const vs = searchVehicles(q, [x.c], S.vehicles);
    return x.v && vs.length ? vs.some(h => h.v.id === x.v.id) || vs.every(h => h.c.id === x.c.id) && vs.length === vehOf(x.c).length : custMatch(x.c, q);
  };
  // the end dates of all three types: expired first, then the nearest; grouped expired / 7 / 30 days / later
  const ins = insuredOf;
  const found = expNow().rows.map(x => ({ ...x, c: x.cid ? cust(x.cid) : null, v: x.vid ? vehById(x.vid) : null })).filter(x => {
    if (x.kind === 'prb' && !x.c) { if (F.customer) return false; if (pk && plateHas(plateOnly(x.row.plate, x.row.province), pk)) return true; if (pf) return false; const n = norm(`${ins(x.insuredId)?.name || x.row.insuredName || ''} ${x.row.plate || ''} ${x.row.vin || ''}`); return !q || n.includes(norm(q)); }
    return x.c && (!F.customer || x.c.id === F.customer) && (x.v || x.kind === 'motor' || pf ? hit(x) : !q || custMatch(x.c, q));
  });
  const pg = expiryPage(found, { kind: S.expKind, win: S.expWin });
  const check = checkBox(!!$('.xcheck', el)?.open, x => (!F.customer || x.cid === F.customer) && (pf ? pf.ids.has(x.vid) : !q || custMatch(cust(x.cid) || {}, q)));
  let i = 0;
  const last = pg.groups.some(g => g.k === 'later') ? 'later' : '';   // "To check" comes after the urgent rows, before "Later"
  el.innerHTML = expTabs(pg) + (pg.n ? pg.groups.map(({ k, rows }) =>
    `${k === last ? check : ''}<h2 class="egroup g-${k}">${t('ex.' + k)}<span>${num(rows.length)}</span></h2>${rows.map(x => expRow(x, i++)).join('')}`).join('') + (last ? '' : check) : `<div class="empty"><div class="gate-ico">${icon('clock', 34)}</div><h3>${t('ex.none')}</h3><p>${t('ex.emptyText')}</p></div>` + check);
}

/* ================= v5.2 section pages: Motor, Non-Motor, พ.ร.บ. (design-ref/4-motor-desktop.png) ================= */
const NM_ICON = { carrier: 'truck2', cargo: 'truck', fire: 'shield', pa: 'users', liability: 'shield', other: 'file' };
const worstSt = a => ['expired', 'soon', 'active'].find(s => a.includes(s)) || 'none';
const secPill = st => st === 'lapsed' ? `<em class="pill">${t('lp.pill')}</em>` : st === 'old' ? `<em class="pill">${t('vh.renewed')}</em>` : st === 'expired' ? `<em class="pill bad dotted">${t('st.expired')}</em>` : st === 'soon' ? `<em class="pill warn dotted">${t('p.renew')}</em>` : st === 'active' ? `<em class="pill ok dotted">${t('st.active')}</em>` : '';
/** v6.2: exactly this policy is marked "not renewed" (older policies of the same car stay "expired") */
const isLapsed = (x, v) => !!x.exp && !!S.lap?.length && lapseOf(S.lap, x, v)?.end === parseDate(x.exp);
const fileSt = f => isLapsed({ kind: kindOf(f), nm: nmKindOf(f), cid: f.customerId, vid: f.vehicleId || '', exp: f.expiry }, vehById(f.vehicleId)) ? 'lapsed' : stOfDays(daysTo(f.expiry, isoToday()));
const rowSt = r => isLapsed({ kind: 'prb', nm: '', cid: '', vid: '', row: r, exp: r.end }) ? 'lapsed' : prbStatus(r);
/** Motor policy status: the vehicle's expiry (incl. "renewed"), else the latest expiry of its policy files (v2 / v3) */
function motorSt(p) {
  const m = p.v && S.vexp[p.v.id];
  if (m?.exp) return m.st;
  if (!p.v && S.exp[p.files[0]?.customerId]?.st === 'lapsed') return 'lapsed';
  const exp = p.files.map(f => f.expiry || '').sort().pop();
  return exp ? stOfDays(daysTo(exp, isoToday())) : m?.st || 'none';
}
const wideView = () => matchMedia('(min-width: 1180px)').matches;
/** the พ.ร.บ. data of the page (the section's own list, else the dashboard's copy) */
function prbData() {
  if (P.store && P.store !== S.store) resetPrb();
  if (!P.data && S.prbDash && S.prbDashStore === S.store) { P.data = S.prbDash; P.store = S.store; }
  return P.data;
}
/** People of a section page with their policies and statuses; q = search text */
function secPeople(kind, q = '') {
  q = q.trim(); const nq = norm(q), today = isoToday();
  // v6.1 plate search: only the policies of the matching vehicles, not all policies of their customer
  const k = plateQuery(q), pf = plateFind(q), rowHit = r => plateHas(plateOnly(r.plate, r.province), k);
  if (kind === 'prb' && k && (pf || (prbData()?.rows || []).some(rowHit))) {
    return secPeople('prb').map(x => {
      const e = { ...x.e, rows: x.e.rows.filter(rowHit), files: x.e.files.filter(f => pf?.ids.has(f.vehicleId)) };
      const sts = [...e.rows.map(rowSt), ...e.files.map(fileSt)];
      return { ...x, e, n: sts.length, sts, st: worstSt(sts) };
    }).filter(x => x.n);
  }
  if (kind !== 'prb' && pf) {
    return secPeople(kind).map(x => {
      const pol = x.pol.filter(p => pf.ids.has(kind === 'motor' ? p.v?.id : p.vid));
      const sts = kind === 'motor' ? pol.map(motorSt) : pol.map(p => fileSt(p.f));
      return { ...x, pol, n: pol.length, sts, st: worstSt(sts) };
    }).filter(x => x.n);
  }
  if (kind === 'prb') {
    return prbPeople(S.customers, S.files, prbData()).map(e => {
      const sts = [...e.rows.map(rowSt), ...e.files.map(fileSt)];
      return { key: e.key, name: e.name, c: e.c, e, n: e.rows.length + e.files.length, sts, st: worstSt(sts) };
    }).filter(x => !nq || norm([x.name, ...x.e.rows.flatMap(r => [r.plate, r.prbNo, r.vin, r.barcode, r.model]), ...x.e.files.map(f => `${f.name} ${vehById(f.vehicleId)?.plate || ''}`)].join(' ')).includes(nq))
      // v5.4: customers by their fixed number, then insured people who are not customers (no number) by name
      .sort((a, b) => (a.c ? S.cnos?.get(a.c.id) || 1e9 : 2e9) - (b.c ? S.cnos?.get(b.c.id) || 1e9 : 2e9) || a.name.localeCompare(b.name, lang));
  }
  const nm = kind === 'nonmotor' ? S.sec.nonmotor.nm : '';
  return customersWith(kind, S.customers, c => vehOf(c), S.files).map(c => {
    const pol = kind === 'motor' ? motorOf(c.id, vehOf(c), S.files) : nonmotorOf(c.id, S.files).filter(p => !nm || p.nm === nm);
    if (!pol.length) return null;
    const sts = kind === 'motor' ? pol.map(motorSt) : pol.map(p => fileSt(p.f));
    return { key: c.id, name: c.name, c, pol, n: pol.length, sts, st: worstSt(sts) };
  }).filter(Boolean).filter(x => !q || custMatch(x.c, q) || (kind === 'nonmotor' && x.pol.some(p => norm(p.f.name).includes(nq))));
}
const statPill = (n, k, cls) => `<span class="sstat ${cls}"><b>${num(n)}</b><span>${esc(t(k).replace('{n}', '').trim())}</span></span>`;

function drawSection(anim) {
  const el = $('#sec'); if (!el || !S.store) return;
  const kind = el.dataset.kind, st = S.sec[kind];
  if (kind === 'prb' && !prbData() && !P.loading && !P.error) loadPrb();
  const all = secPeople(kind), list = st.q.trim() ? secPeople(kind, st.q) : all;
  const sts = all.flatMap(x => x.sts);
  const stats = $('#secStats');
  if (stats) stats.innerHTML = statPill(sts.length, 'sec.policies', '') + statPill(sts.filter(s => s === 'soon').length, 'sec.expiring', 'warn') + statPill(sts.filter(s => s === 'expired').length, 'sec.expired', 'bad');
  if (!list.some(x => x.key === st.sel)) st.sel = narrow() ? '' : list[0]?.key || '';
  const cur = list.find(x => x.key === st.sel) || null;
  if (kind === 'prb' && cur?.e?.ins && P.insured !== cur.e.ins.id) { P.insured = cur.e.ins.id; }
  if (!cur) S.secDetail = false;
  if (!$('.sec-grid', el)) {
    el.innerHTML = `<div class="sec-grid">
      <aside class="sec-list" data-glass="3">
        <label class="psearch">${icon('search', 18)}<input id="secQ" type="search" enterkeyhint="search" placeholder="${esc(t('sec.search'))}" value="${esc(st.q)}" autocomplete="off" autocorrect="off" spellcheck="false" aria-label="${esc(t('sec.search'))}"></label>
        ${kind === 'nonmotor' ? `<div class="pchips sec-chips" id="secChips" role="group" aria-label="${esc(t('sec.cnt.nonmotor', { n: '' }))}"></div>` : ''}
        <ol class="clist sec-people" id="secList"></ol>
      </aside>
      <section class="sec-main" id="secMain" aria-live="polite"></section>
      <aside class="sec-view" id="secView" data-glass="3"></aside></div>`;
  }
  if (kind === 'nonmotor') {
    const cnt = {}; for (const c of S.customers) for (const p of nonmotorOf(c.id, S.files)) cnt[p.nm] = (cnt[p.nm] || 0) + 1;
    const total = Object.values(cnt).reduce((a, b) => a + b, 0);
    $('#secChips').innerHTML = [['', t('nm.all'), total], ...NMTYPES.filter(k => cnt[k] || k === st.nm).map(k => [k, t('nm.' + k), cnt[k] || 0])]
      .map(([k, l, n]) => `<button class="${st.nm === k ? 'on' : ''}" data-act="sec-nm" data-v="${k}" aria-pressed="${st.nm === k}">${esc(l)} <i>${num(n)}</i></button>`).join('');
  }
  const loading = kind === 'prb' && !P.data ? `<li class="none">${P.error ? `${t('prb.loadError')} ${prbButton('prb-refresh', 'prb.retry', '', 'ghost sm')}` : `<span class="spin sm"></span> ${t('team.loading')}`}</li>` : '';
  $('#secList').innerHTML = list.map((x, i) => {
    const on = x.key === st.sel;
    const ava = x.c ? avaHtml(x.c) : `<span class="ava" style="--h:${hue(x.key)}">${esc(initial(x.name))}</span>`;
    const dot = x.st === 'expired' || x.st === 'soon' ? `<i class="sdot ${x.st === 'expired' ? 'bad' : 'warn'}" title="${esc(t(x.st === 'expired' ? 'st.expired' : 'p.renew'))}"></i>` : '';
    return `<li><button class="citem ${on ? 'on' : ''}" data-act="sec-pick" data-key="${esc(x.key)}" aria-current="${on}" style="--i:${Math.min(i, 12)}">
      <span class="cnum">${x.c ? cnoText(x.c.id) : ''}</span>${ava}<span class="cmain"><b>${esc(x.name)}</b><small>${t('sec.cnt.' + kind, { n: x.n })}</small></span>${dot}${icon('chev', 16)}</button></li>`;
  }).join('') + (loading || (list.length ? '' : `<li class="none">${t(all.length ? 'p.nomatch' : 'sec.none')}</li>`));
  const main = $('#secMain');
  main.className = `sec-main ${anim ? 'anim' : ''}`;
  main.innerHTML = cur ? secMain(kind, cur) : `<div class="sec-empty">${all.length ? `<div class="gate-ico">${icon('users', 30)}</div><p>${t('sec.pick')}</p>`
    : `<div class="gate-ico">${icon(kind === 'motor' ? 'car' : kind === 'nonmotor' ? 'truck2' : 'shield', 32)}</div><h3>${t('sec.none')}</h3><p>${t('sec.noneText')}</p>`}</div>`;
  el.classList.toggle('show-detail', !!(S.secDetail && cur));
  const sv = $('#secView');
  if (sv && !sv.classList.contains('has-vw')) sv.innerHTML = `<div class="vw-empty"><div class="vw-empty-ico">${icon('eye', 26)}</div><p>${t('vw.empty')}</p><small>${t('sec.viewHint')}</small></div>`;
  glass.invalidate(400);
}

/** A file line of a policy card (name + View); its item goes into the viewer's list in card order */
function secFile(x) {
  S.secItems.push(x);
  const on = x.id === S.viewing;
  const badge = x.f ? (x.f.thumb ? `<img src="${esc(x.f.thumb)}" alt="" loading="lazy" decoding="async">` : ftBadge(x.f, 18)) : `<span class="ft ${x.pdf ? 'pdf' : ''}">${x.pdf ? 'PDF' : icon(x.image ? 'image' : 'file', 18)}</span>`;
  return `<div class="pc-file ${on ? 'on' : ''}" data-fid="${esc(x.id)}"><span class="pc-th">${badge}</span><span class="pc-fn" title="${esc(x.name)}"><bdi>${esc(x.name)}</bdi></span>
    <button class="btn ${on ? 'primary' : 'ghost'} sm pc-view" data-act="sec-view" data-id="${esc(x.id)}" aria-label="${esc(t('sec.view') + ': ' + x.name)}">${icon('eye', 16)}<span>${t('sec.view')}</span></button></div>`;
}
const fileItem = f => ({ id: f.id, name: f.name, mime: f.mime, pdf: isPdf(f) && !isImage(f), image: isImage(f), src: 'item', f });
/* v5.8 "Download as…": converts a COPY for download only (js/convert.js + js/convertui.js); the file in Drive never
   changes. Word -> PDF and PDF -> editable Word need backend Version 30 (me.conv) and a cloud store. */
const convDrive = () => S.mode === 'cloud' && !!S.me?.conv && S.store?.kind === 'cloud';
const convFile = it => ({ id: it.id, name: it.name || '', mime: it.mime || '' });
function convOk(it) { return !!it && canConvert(convFile(it), { drive: convDrive() }); }
function downloadAs(it, blob = null) {
  const store = S.store; if (!store || !convOk(it)) return;
  const prb = it.src === 'prb';
  openConvert({ file: convFile(it), drive: convDrive(), pdfjs,
    load: () => blob ? Promise.resolve(blob) : prb ? store.prbGetBlob(it.id) : store.getBlob(it.id),
    driveConvert: to => store.convertFile(it.id, to, prb ? 'prb' : ''),
    fail: handleError, done: name => toast(t('cv.done', { x: name })) });
}
function pcard({ ic, head, pill = '', meta = [], items = [], i = 0, note = '', vc = '' }) {
  const files = items.map(secFile).join('');
  const on = items.some(x => x.id === S.viewing);
  const cells = meta.filter(m => m[1]).map(([k, v, cls]) => `<div class="${cls || ''}"><dt>${k}</dt><dd>${v}</dd></div>`).join('');
  return `<article class="pcard ${on ? 'on' : ''}" style="--i:${Math.min(i, 12)}${vc ? `;--vc:${vc}` : ''}">
    <header class="pc-h"><span class="pc-ico">${icon(ic, 20)}</span><span class="cmain">${head}</span>${pill}</header>
    ${cells ? `<dl class="pc-meta">${cells}</dl>` : ''}${note ? `<p class="pc-note">${icon('info', 13)}<span>${note}</span></p>` : ''}
    ${files || `<p class="pc-nofile">${icon('file', 15)}<span>${t('sec.noFile')}</span></p>`}</article>`;
}
const period = (a, b) => a || b ? `<span class="pc-period"><bdi>${a ? fmtDay(a) : '…'}</bdi><span aria-hidden="true">–</span><bdi>${b ? fmtDay(b) : '…'}</bdi></span>` : '';
function secMain(kind, x) {
  S.secItems = [];
  let cards = '', tools = '';
  if (kind === 'motor') {
    const colors = look.vehicleColors(vehOf(x.c));
    cards = x.pol.map((p, i) => {
      const v = p.v, m = { st: motorSt(p) };
      return pcard({ i, ic: v ? look.guessType(v) : 'folder', vc: v ? look.VEH_COLORS[colors[v.id] ?? 0] : '',
        head: v ? `<b dir="ltr">${esc(v.plate || t('vh.noPlate'))}</b><small>${esc([v.insurer, v.policyType].filter(Boolean).join(' · ') || [v.brand, v.model].filter(Boolean).join(' ') || ymText(v.ym))}</small>`
          : `<b>${t('sec.noVehicle')}</b><small>${t('vh.oldFolders')}</small>`,
        pill: secPill(m.st),
        meta: v ? [[t('sec.policyNo'), v.policyNo ? `<bdi dir="ltr">${esc(v.policyNo)}</bdi>` : ''], [t('sec.period'), period(v.policyStart, v.policyExpiry)], [t('sec.premium'), v.premium ? baht(+v.premium) : '']] : [],
        items: p.files.map(fileItem) });
    }).join('');
  } else if (kind === 'nonmotor') {
    cards = x.pol.map((p, i) => {
      const f = p.f, v = p.vid ? vehById(p.vid) : null;
      return pcard({ i, ic: NM_ICON[p.nm] || 'file',
        head: `<b>${esc(t('nm.' + p.nm))}</b><small>${v ? `<bdi dir="ltr">${esc(v.plate || t('vh.noPlate'))}</bdi> · ${esc(ymText(v.ym))}` : iso(CSLOT_LABEL.nm)}</small>`,
        pill: secPill(fileSt(f)),
        meta: [[t('fl.expiry'), f.expiry ? fmtDay(f.expiry) : ''], [t('sec.added', { x: '' }).trim(), fmtDay(f.createdAt)], [t('fl.note'), f.note ? esc(f.note) : '', 'wide']],
        items: [fileItem(f)] });
    }).join('');
  } else {
    const e = x.e;
    cards = sortRows(e.rows).map((r, i) => {
      const tot = prbTotals([r]);
      return pcard({ i, ic: 'shield',
        head: `<b dir="ltr">${esc(r.plate || '—')}</b><small>${esc([r.brand, r.model].filter(Boolean).join(' ') || r.vin || '')}</small>`,
        pill: secPill(rowSt(r)),
        meta: [[t('prb.prbNo'), r.prbNo ? `<bdi dir="ltr">${esc(r.prbNo)}</bdi>` : ''], [t('sec.period'), period(r.start, r.end)], [t('prb.total'), baht(tot.total)]],
        items: [{ id: r.id, name: r.name, mime: r.mime, pdf: /pdf/.test(r.mime || '') || /\.pdf$/i.test(r.name || ''), image: /^image\//.test(r.mime || ''), src: 'prb' }] });
    }).join('') + e.files.map((f, i) => {
      const v = vehById(f.vehicleId);
      return pcard({ i: i + e.rows.length, ic: 'shield',
        head: `<b dir="ltr">${esc(v?.plate || t('vh.noPlate'))}</b><small>${esc(e.c?.name || '')}${v ? ' · ' + esc(ymText(v.ym)) : ''}</small>`,
        pill: secPill(fileSt(f)), note: t('sec.readOnly'),
        meta: [[t('fl.expiry'), f.expiry ? fmtDay(f.expiry) : ''], [t('sec.added', { x: '' }).trim(), fmtDay(f.createdAt)]],
        items: [fileItem(f)] });
    }).join('');
    if (e.ins && P.data) tools = `<details class="sec-tools" ${P.toolsOpen ? 'open' : ''}><summary>${icon('grid', 16)}<span><b>${t('sec.tools')}</b><small>${t('sec.toolsHint')}</small></span>${icon('chev', 16)}</summary><div id="prbView">${prbToolsHtml()}</div></details>`;
  }
  const c = x.c;
  return `<header class="sec-head">
      <button class="cf-back" data-act="sec-back">${icon('chev', 18)}<span>${t('p.customers')}</span></button>
      <h2><span class="sec-name">${esc(x.name)}</span><em class="cnt">${num(x.n)}</em></h2>
      ${c ? `<button class="btn ghost sm" data-act="open-customer" data-id="${esc(c.id)}">${icon('users', 15)}<span>${t('sec.openCase')}</span></button>` : ''}
    </header>
    <div class="pcards">${cards || `<p class="sec-none">${t('sec.noPolicies')}</p>`}</div>${tools}`;
}
/** Marks the file on screen in the cards without re-rendering them */
function markViewing(id) {
  S.viewing = id;
  for (const r of $$('#secMain .pc-file')) {
    const on = r.dataset.fid === id;
    r.classList.toggle('on', on);
    const b = r.querySelector('.pc-view'); b?.classList.toggle('primary', on); b?.classList.toggle('ghost', !on);
  }
  for (const c of $$('#secMain .pcard')) c.classList.toggle('on', !!id && !!c.querySelector(`.pc-file[data-fid="${CSS.escape(id)}"]`));
}
function secView(id) {
  const items = (S.secItems || []).slice(), i = items.findIndex(x => x.id === id);
  if (i < 0 || !S.store) return;
  const store = S.store, host = wideView() ? $('#secView') : null;
  const cloudEdit = () => store.kind === 'cloud' && canEdit() && S.store === store;
  openViewer({ host, items, index: i,
    load: it => it.src === 'prb' ? store.prbGetBlob(it.id) : store.getBlob(it.id),
    // a full-screen viewer closes first, so a confirmation / link sheet is never hidden under it
    share: cloudEdit() && !isStaff() ? it => { if (!host && it.src === 'prb') closeViewer(); run(() => it.src === 'prb' ? ACT['prb-share']({ dataset: { id: it.id } }) : shareLink(S.files.find(f => f.id === it.id))); } : null,
    canShare: it => it.src === 'prb' ? !!P.data?.rows.some(r => r.id === it.id) : !!S.files.find(f => f.id === it.id),
    details: it => { if (!host) closeViewer(); run(() => it.src === 'prb' ? prbOpen(it.id) : openFile(it.id)); },
    convert: it => downloadAs(it), canConvert: convOk,
    onShow: it => { markViewing(it.id); glass.invalidate(300); },
    onClose: () => { markViewing(''); if ($('#secView')) drawSection(false); glass.invalidate(300); } });
}
/** v5.2 "Coming soon" for Payment (quotations, receipts and instalments are planned as a separate project) */
const paySoon = () => `<section class="soon pay-soon" data-glass="3"><div class="pay-art" aria-hidden="true"><span class="pa-card">${icon('wallet', 26)}</span><span class="pa-coin c1"></span><span class="pa-coin c2"></span></div>
  <em class="soon-tag">${t('soon.tag')}</em><h2>${t('soon.payment.title')}</h2><p>${t('pay.soonText')}</p>
  <div class="gate-actions"><button class="btn ghost" data-act="go" data-view="dues">${icon('clock', 18)}<span>${t('pd.title')}</span></button><button class="btn primary" data-act="go" data-view="dash">${icon('home', 18)}<span>${t('tab.home')}</span></button></div></section>`;

/* ---------- invoices (v5.2: tabs Motor / Non-Motor / พ.ร.บ.; RI-… by what the invoice says, PRB-… from the พ.ร.บ. section) ---------- */
const INV_TABS = ['motor', 'nonmotor', 'prb'];
function drawInv() {
  const el = $('#invlist'); if (!el) return;
  const F = S.filters, q = norm(F.q), tab = INV_TABS.includes(S.invTab) ? S.invTab : 'motor';
  const create = $('#invCreate');
  if (create) { create.hidden = tab !== 'motor'; create.style.display = create.hidden ? 'none' : ''; }
  const prbInv = (prbData()?.invoices || []).slice().sort((a, b) => String(b.no).localeCompare(String(a.no)));
  if (!prbData() && !P.loading && !P.error && S.store) loadPrb().then(() => { if (S.view === 'inv') drawInv(); });
  const ri = k => S.invoices.filter(i => invKind(i) === k);
  if (!S.bills) loadBills();
  const bills = (S.bills || []).slice().sort((a, b) => String(b.no).localeCompare(String(a.no)));
  const counts = { motor: ri('motor').length + bills.length, nonmotor: ri('nonmotor').length, prb: ri('prb').length + prbInv.length };
  const tabs = $('#invTabs');
  if (tabs) {
    if (!tabs.childElementCount) tabs.innerHTML = '<span class="itabs-pill" aria-hidden="true"></span>' + INV_TABS.map(k => `<button role="tab" data-act="invlist-tab" data-v="${k}" ${k === 'prb' ? 'lang="th"' : ''}><span>${KIND_LABEL[k]}</span><i></i></button>`).join('');
    for (const b of tabs.querySelectorAll('button')) {
      const on = b.dataset.v === tab;
      b.classList.toggle('on', on); b.setAttribute('aria-selected', on); b.tabIndex = on ? 0 : -1;
      b.querySelector('i').textContent = num(counts[b.dataset.v]);
    }
    requestAnimationFrame(() => placeInvPill(tabs));
  }
  // v6.1.1: a plate in any spelling also finds the invoices and bills of that vehicle
  const pk = plateQuery(F.q), pids = plateFind(F.q.trim())?.ids;
  const hit = (s, plates = [], vids = []) => !q || norm(s).includes(q) || (!!pk && (plates.some(p => plateHas(p, pk)) || vids.some(id => pids?.has(id))));
  const riRows = ri(tab).filter(i => (!F.customer || i.customerId === F.customer) && (!F.inv || i.status === F.inv) && hit(`${i.no} ${i.cust?.name} ${cust(i.customerId)?.name || ''} ${i.veh?.plate}`, [i.veh?.plate]));
  const prbRowsL = tab === 'prb' && !F.customer ? prbInv.filter(i => (!F.inv || (i.status || 'unpaid') === F.inv) && hit(`${i.no} ${i.cust?.name || ''} ${(i.lines || []).map(l => l.plate).join(' ')}`, (i.lines || []).map(l => l.plate))) : [];
  let n = 0;
  const row = (inv, prb) => {
    const c = prb ? null : cust(inv.customerId), act = prb ? 'inv-prb-open' : 'open-invoice';
    const who = prb ? inv.cust?.name : c?.name || inv.cust?.name;
    const sub = [esc(who || '—'), fmtDay(inv.issue), prb ? t('sec.cnt.prb', { n: (inv.lines || []).length }) : inv.veh?.plate ? `<bdi dir="ltr">${esc(inv.veh.plate)}</bdi>` : ''].filter(Boolean).join(' · ');
    return `<div class="erow card inv-row" style="--i:${Math.min(n++, 14)}">
      <span class="ft ${prb ? 'prb' : ''}">${icon(prb ? 'shield' : 'invoice', 20)}</span>
      <button class="emain" data-act="${act}" data-id="${esc(inv.id)}"><b dir="ltr">${esc(inv.no)}</b><small>${sub}</small></button>
      <span class="edate"><small>${t('inv.total')}</small><b class="amt">${baht(inv.t?.total || 0)}</b></span>
      ${prb ? (inv.status ? invPill(inv.status) : '') : invPill(inv.status)}
      <button class="icon-btn" data-act="${act}" data-id="${esc(inv.id)}" title="${t('inv.open')}" aria-label="${t('inv.open')}">${icon('chev', 17)}</button></div>`;
  };
  const billRows = tab !== 'motor' ? '' : bills.filter(b => (!F.customer || b.cid === F.customer) && (!F.inv || (b.status || 'unpaid') === F.inv) && hit(`${b.no} ${b.name} ${cust(b.cid)?.name || ''}`, [], b.vids))
    .map(b => `<div class="erow card inv-row" style="--i:${Math.min(n++, 14)}"><span class="ft">${icon('invoice', 20)}</span>
      <button class="emain" data-act="open-bill" data-id="${esc(b.id)}"><b dir="ltr">${esc(b.no)}</b><small>${[esc(cust(b.cid)?.name || b.name || '—'), fmtDay(b.issue), b.n > 1 ? `${num(b.n)} ×` : ''].filter(Boolean).join(' · ')}</small></button>
      <span class="edate"><small>${t('bill.payable')}</small><b class="amt">${baht((+b.payable || 0) / 100)}</b></span>${invPill(b.status || 'unpaid')}
      ${billDelOk() ? `<button class="icon-btn danger inv-del" data-act="bill-del" data-id="${esc(b.id)}" data-no="${esc(b.no)}" data-amt="${esc(String(+b.payable || 0))}" data-st="${esc(b.status || 'unpaid')}" title="${t('bill.del')}" aria-label="${esc(t('bill.del') + ' ' + b.no)}">${icon('trash', 17)}</button>` : ''}
      <button class="icon-btn" data-act="open-bill" data-id="${esc(b.id)}" title="${t('bill.open')}" aria-label="${t('bill.open')}">${icon('chev', 17)}</button></div>`).join('');
  const rows = billRows + riRows.map(i => row(i, false)).join('') + prbRowsL.map(i => row(i, true)).join('');
  const empty = () => {
    if (tab === 'prb') return `<div class="empty"><div class="gate-ico">${icon('shield', 34)}</div><h3>${t('inv.prbNone')}</h3><p>${t('inv.prbHint')}</p>
      <div class="gate-actions"><button class="btn ghost" data-act="go" data-view="prb"><span lang="th">พ.ร.บ.</span></button></div></div>`;
    if (tab === 'nonmotor' && !counts.nonmotor) return `<div class="empty"><div class="gate-ico">${icon('truck2', 34)}</div><h3>${t('inv.nmNone')}</h3><p>${t('inv.nmHint')}</p></div>`;
    return `<div class="empty"><div class="gate-ico">${icon('invoice', 34)}</div><h3>${S.invoices.length ? t('inv.nomatch') : t('inv.none')}</h3><p>${S.invoices.length ? '' : t('inv.noneText')}</p></div>`;
  };
  drawDrafts(tab === 'motor');
  el.innerHTML = rows || (tab === 'prb' && !prbData() && !P.error ? `<div class="set-card"><span class="spin sm"></span> ${t('team.loading')}</div>` : empty());
}
/** v6.2 unfinished bills on this device, above the list (its own box: the list never waits for it) */
async function drawDrafts(show) {
  const store = S.store, list = show && canEdit() ? await billDrafts().catch(() => []) : [];
  const el = $('#invDrafts'); if (!el || S.store !== store) return;
  el.innerHTML = list.map(d => `<div class="erow card inv-row dr-row"><span class="ft">${icon('history', 20)}</span>
    <button class="emain" data-act="bl-dr-open" data-slot="${esc(d.slot)}"><b>${esc(t('dr.title'))}${d.no ? ` · <bdi dir="ltr">${esc(d.no)}</bdi>` : ''}</b><small><bdi>${esc(d.name || cust(d.cid)?.name || '—')}</bdi></small></button>
    <button class="icon-btn danger" data-act="bl-dr-del" data-slot="${esc(d.slot)}" aria-label="${esc(t('dr.del'))}" title="${esc(t('dr.del'))}">${icon('trash', 17)}</button>
    <button class="btn ghost sm" data-act="bl-dr-open" data-slot="${esc(d.slot)}">${t('dr.go')}</button></div>`).join('');
}
/** v5.8.1: delete a bill = admin only, and on the cloud only with backend Version 31 (me.bdel); Code.gs checks the role again */
const billDelOk = () => isAdmin() && !!S.store?.billDelete && (S.store.kind === 'local' || !!S.me?.bdel);
/** v5.5 bills (BL-…): summaries only; an older backend without billList simply shows none */
/* v5.7: one request per store; a change (force) starts a new one and any older answer is ignored */
let billsGen = 0, billsReq = null;
function loadBills(force = false) {
  const store = S.store; if (!store?.billList) return;
  if (!force && billsReq && billsReq.store === store) return;   // a redraw while loading reuses the running request
  const gen = ++billsGen; billsReq = { store, gen };
  store.billList().then(r => r?.bills || [], () => []).then(list => {
    if (gen !== billsGen || S.store !== store) return;
    billsReq = null; S.bills = list; S.custBills = {};
    if (S.view === 'inv') drawInv(); else if (hasPanel() && S.sel) drawPanel(false);
  });
}
/** the customer panel's bills: the shared list, or (when it is cut at 500) this customer's own list */
const BILLS_CAP = 500;
function custBillList(cid) {
  if (!S.bills) return [];
  if (S.bills.length < BILLS_CAP) return S.bills.filter(b => b.cid === cid);
  S.custBills ||= {};
  const shared = S.bills.filter(b => b.cid === cid);
  if (!S.custBills[cid] && S.store?.billList) {
    const store = S.store, box = S.custBills; box[cid] = 'loading';
    store.billList(cid).then(r => { if (S.store === store && S.custBills === box) { box[cid] = r?.bills || []; if (hasPanel() && S.sel === cid) drawPanel(false); } },
      () => { if (S.custBills === box) delete box[cid]; });   // an error: the shared copy is shown, the next draw asks again
  }
  return Array.isArray(S.custBills[cid]) ? S.custBills[cid] : shared;
}
/** The tab pill slides to the chosen tab (one element; its position and width follow the button) */
function placeInvPill(bar) {
  const on = bar.querySelector('button.on'), pill = bar.querySelector('.itabs-pill');
  if (!on || !pill) return;
  pill.style.width = `${on.offsetWidth}px`;
  pill.style.transform = `translateX(${on.offsetLeft}px)`;
  if (!bar.classList.contains('ready')) { void pill.offsetWidth; bar.classList.add('ready'); }   // the first placement never slides
}

/** v5.0: opens a page (and gives it its own address) */
function goView(v) {
  if (!VIEWS[v]) v = 'dash';
  const from = S.view;
  closeViewer(true);
  S.view = v; S.mobileDetail = false; S.secDetail = false; closeSheet(); routeSet(); swapView(from);
}
addEventListener('popstate', () => { const v = viewOfHash() || 'dash'; if (v !== S.view && Object.hasOwn(VIEWS, v)) { const from = S.view; closeViewer(true); S.view = v; S.mobileDetail = false; S.secDetail = false; closeSheet(); swapView(from); } });
// v5.2: a docked viewer whose column disappears (window made narrower) closes; it reopens full screen on the next View
matchMedia('(min-width: 1180px)').addEventListener?.('change', e => { if (!e.matches && viewerDocked()) { closeViewer(true); markViewing(''); drawSection(false); } });
// "Records & invoices" of the พ.ร.บ. page stays open / closed across re-renders
document.addEventListener('toggle', e => { if (e.target.classList?.contains('sec-tools')) P.toolsOpen = e.target.open; }, true);

/** Shows a customer's case file on the dashboard */
function openCustomer(id, vid = '') {
  closeSheet();
  if (S.sel !== id || vid) { S.openVeh = vid || ''; S.openSlot = ''; S.folderTab = ''; S.openCslot = ''; }
  if (!hasPanel()) S.view = 'dash';
  S.sel = id; S.mobileDetail = true; routeSet();
  const st = S.exp[id]?.st;
  if (S.filters.status && S.filters.status !== st) S.filters.status = '';
  if (S.filters.customer && S.filters.customer !== id) S.filters.customer = '';
  const pf = plateFind(S.filters.q.trim());   // v6.1: opened from elsewhere = never hidden by an old plate search
  if (S.filters.q && (pf ? !(vid ? pf.ids.has(vid) : pf.hits.some(h => h.c.id === id)) : !custMatch(cust(id) || {}, S.filters.q.trim()))) S.filters.q = '';
  mount();
  requestAnimationFrame(() => (vid && $(`.vcard[data-veh="${CSS.escape(vid)}"]`) || $(narrow() ? '#panel' : '#detail'))?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
}

/* ================= sheets ================= */
let urls = [], confirmRes = null, sheetClose = null;
const head = (title, sub = '') => `<header class="sh-head"><div><h2>${title}</h2>${sub ? `<p>${sub}</p>` : ''}</div><button class="icon-btn" data-act="close-sheet" aria-label="${t('btn.close')}">${icon('x', 18)}</button></header>`;
/** v2 sheet. `foot` = action buttons that stay visible at the bottom. cls: '' | 'wide' | 'xwide' | 'small' */
function sheet({ title = '', sub = '', body = '', foot = '', cls = '', top = '' }) {
  const root = $('#sheet-root');
  const wasOpen = !!root.querySelector('.overlay.in');
  root.innerHTML = `<div class="overlay ${wasOpen ? 'in' : ''}" data-act="close-overlay"><div class="sheet ${cls}" role="dialog" aria-modal="true" aria-label="${esc(String(title).replace(/<[^>]+>/g, ''))}"><i class="grab"></i>${top || head(title, sub)}${body}${foot ? `<div class="sh-actions foot">${foot}</div>` : ''}</div></div>`;
  if (!wasOpen) requestAnimationFrame(() => requestAnimationFrame(() => root.firstElementChild?.classList.add('in')));
  else root.querySelector('.sheet').style.transition = 'none';
}
function closeSheet() {
  const o = $('#sheet-root .overlay');
  if (confirmRes) { confirmRes(false); confirmRes = null; }
  if (sheetClose) { const f = sheetClose; sheetClose = null; f(); }
  if (!o) return;
  o.classList.remove('in');
  setTimeout(() => { if (o.isConnected) o.remove(); }, 320);
  urls.forEach(u => URL.revokeObjectURL(u)); urls = [];
}
const objUrl = blob => { const u = URL.createObjectURL(blob); urls.push(u); return u; };

/** `text` is HTML: escape any user-supplied parts before passing it in */
function confirmBox(text, ok = t('btn.delete'), danger = true) {
  const store = S.store;
  return new Promise(res => {
    sheet({ title: t('sure'), cls: 'small', body: `<p class="sh-text">${text}</p>`,
      foot: `<span class="sp"></span><button class="btn ghost" data-act="close-sheet">${t('btn.cancel')}</button><button class="btn ${danger ? 'danger' : 'primary'}" data-act="confirm-yes">${ok}</button>` });
    confirmRes = res;
  }).then(yes => store && S.store !== store ? new Promise(() => { }) : yes);   // v5.6.2: locked / signed out while asking: the caller never goes on (no sheet over the lock screen)
}

let toastT;
function toast(msg, kind = '') {
  const r = $('#toast-root');
  r.innerHTML = `<div class="toast ${kind}" role="status">${icon(kind === 'err' ? 'alert' : 'check', 17)}<span>${esc(msg)}</span></div>`;
  clearTimeout(toastT);
  toastT = setTimeout(() => r.firstElementChild?.classList.add('out'), kind === 'err' ? 5200 : 3400);
}

/** Opens the system picker. capture=true opens the camera directly. Must be called from a tap. */
function pickFiles({ capture = false, accept = '', multiple = true } = {}) {
  return new Promise(res => {
    const i = document.createElement('input');
    i.type = 'file'; i.hidden = true;
    if (accept) i.accept = accept;
    if (multiple) i.multiple = true;
    if (capture) i.setAttribute('capture', 'environment');
    i.addEventListener('change', () => { const f = [...i.files]; i.remove(); res(f); }, { once: true });
    i.addEventListener('cancel', () => { i.remove(); res([]); }, { once: true });
    document.body.append(i);
    i.click();
  });
}
const DOC_ACCEPT = 'image/*,application/pdf';

/* ---------- "+" sheet ---------- */
function addSheet() {
  if (S.view === 'prb') return run(() => prbPick(false));
  const c = caseOnScreen() ? cust(S.sel) : null;
  sheet({ title: t('add.title'), cls: 'small', body: `
    <div class="set-card"><div class="set-h">${icon('wand', 22)}<div><b>${t('su.btn')}</b><small>${aiOn() ? t('su.addSub') : (S.mode === 'local' ? t('ai.localOnly') : t('ai.off')) + ' ' + t('su.byHand')}</small></div></div>
      <div class="two-btn"><button class="btn primary" data-act="smart" data-src="cam">${icon('camera', 18)}<span>${t('src.camera')}</span></button>
      <button class="btn ghost" data-act="smart" data-src="files">${icon('gallery', 18)}<span>${t('src.files')}</span></button></div></div>
    <div class="alist">
      <button class="as-row" data-act="new-customer"><span class="aico">${icon('userplus', 19)}</span><span><b>${t('add.manual')}</b><small>${t('add.manualSub')}</small></span>${icon('chev', 16)}</button>
      <button class="as-row" data-act="${c ? 'add-file' : 'pick-customer'}" data-next="file"><span class="aico">${icon('folder', 19)}</span><span><b>${t('add.file')}</b><small>${c ? esc(c.name) : t('add.fileSub')}</small></span>${icon('chev', 16)}</button>
      <button class="as-row" data-act="${c ? 'new-invoice' : 'pick-customer'}" data-next="invoice" ${c ? `data-id="${esc(c.id)}"` : ''}><span class="aico">${icon('invoice', 19)}</span><span><b>${t('inv.create')}</b><small>${c ? esc(c.name) : t('add.fileSub')}</small></span>${icon('chev', 16)}</button>
    </div>` });
}

/** Choose a customer, then continue with `next` ('file' | 'invoice') */
function pickCustomerSheet(next) {
  sheet({ title: t('pick.title'), cls: 'wide', body: `<label class="f grow search">${icon('search', 18)}<input id="pq" type="search" placeholder="${t('c.search')}" autocomplete="off"></label><div class="as-res" id="plist"></div>` });
  const draw = q => {
    const el = $('#plist'); if (!el) return;
    const pf = plateFind(q), plates = c => pf ? [...new Set(pf.hits.filter(h => h.c.id === c.id).map(h => h.v.plate))].join(' · ') : '';   // v6.1.1 a plate: only its customer, with that plate
    el.innerHTML = S.customers.filter(c => pf ? plates(c) : custMatch(c, q)).slice(0, 80).map(c => `<button class="as-row" data-act="picked" data-next="${next}" data-id="${esc(c.id)}">${avaHtml(c)}<span><b>${esc(c.name)}</b><small>${esc(plates(c) || c.plate || c.phone || '')}</small></span>${icon('chev', 16)}</button>`).join('') || `<p class="as-tip">${t('p.nomatch')}</p>`;
  };
  draw('');
  $('#pq').addEventListener('input', e => draw(e.target.value.trim()));
}

/** Camera or files? */
let srcCb = null;
function sourceSheet(onPick, { title = t('q.file'), accept = '' } = {}) {
  sheet({ title, cls: 'small', body: `<div class="two-btn">
    <button class="btn primary tall" data-act="src" data-src="cam">${icon('camera', 22)}<span>${t('src.camera')}</span></button>
    <button class="btn ghost tall" data-act="src" data-src="files">${icon('gallery', 22)}<span>${t('src.files')}</span></button></div>` });
  srcCb = { onPick, accept };
}

/* ---------- customer form (add / edit) ---------- */
const fieldInput = (k, v, { err = '', warn = '', conf = null, note = '', req = false } = {}) => {
  const val = esc(v || '');
  const attrs = `name="${k}" data-r="${k}"`;
  let inp;
  if (DATE_FIELDS.has(k) || k === 'paidDate') inp = `<input type="date" ${attrs} value="${val}">`;
  else if (k === 'paid') inp = `<input type="checkbox" ${attrs} value="1" ${v === '1' ? 'checked' : ''}>`;
  else if (k === 'payDays') inp = `<input type="number" ${attrs} value="${val}" placeholder="30" min="1" max="365" step="1" inputmode="numeric">`;
  else if (k === 'address' || k === 'note') inp = `<textarea ${attrs} rows="2" maxlength="${k === 'note' ? 500 : 300}">${val}</textarea>`;
  else {
    const extra = { phone: 'inputmode="tel" dir="ltr" autocomplete="tel"', email: 'type="email" inputmode="email" dir="ltr" maxlength="120"', lineId: 'dir="ltr" maxlength="60"', contact2: 'maxlength="120"', idNo: 'inputmode="numeric" dir="ltr"', year: 'inputmode="numeric" maxlength="4"', coverage: 'inputmode="decimal"', carValue: 'inputmode="decimal"', premium: 'inputmode="decimal"', vin: 'dir="ltr" autocapitalize="characters"', engineNo: 'dir="ltr" autocapitalize="characters"', policyNo: 'dir="ltr"', province: 'list="dl-prov"', policyType: 'list="dl-ptype"', name: 'required maxlength="120"', plate: 'maxlength="40"' }[k] || '';
    inp = `<input ${attrs} ${extra} value="${val}" autocomplete="off">`;
  }
  const level = conf == null ? '' : conf >= 0.85 ? 'hi' : conf >= 0.6 ? 'mid' : 'lo';
  const chip = level ? `<em class="conf c-${level}" title="${t('ai.conf')}">${t('conf.' + level)}</em>` : '';
  return `<label class="fld ${err ? 'has-err' : ''} ${level ? 'ai-' + level : ''}"><span class="fl">${t('cf.' + k)}${k === 'name' || req ? ' *' : ''}${chip}</span>${inp}
    ${err ? `<small class="ferr">${t(err)}</small>` : warn ? `<small class="fwarn">${t(warn)}</small>` : note ? `<small class="fwarn">${t(note)}</small>` : ''}</label>`;
};
const datalists = () => `<datalist id="dl-prov">${PROVINCES.map(p => `<option value="${p}">`).join('')}</datalist><datalist id="dl-ptype">${POLICY_TYPES.map(p => `<option value="${p}">`).join('')}</datalist>`;
const fieldset = (legend, keys, v, opts = {}) => `<fieldset class="fgroup"><legend>${legend}</legend><div class="fgrid">${keys.map(k => fieldInput(k, v[k], { err: opts.errors?.[k], warn: opts.warnings?.[k], conf: opts.conf?.[k] ?? null, note: opts.notes?.[k], req: k === 'plate' && opts.plateReq })).join('')}</div></fieldset>`;

let CF = null;   // customer form state
function customerSheet(c = {}) {
  CF = { id: c.id || '', v: { ...c }, was: { ...c } };
  drawCustomerSheet();
}
/** v4: the customer form has only the customer's own details; vehicles and policies are on the vehicles. */
function drawCustomerSheet(errors = {}, warnings = {}) {
  const c = CF.v;
  sheet({ title: t(CF.id ? 'c.edit' : 'c.new'), sub: t('c.sub'), cls: 'wide',
    body: `<form class="form" data-form="customer" id="cform" novalidate>${CF.id ? avatarEditor(CF.id, c) : ''}${fieldset(t('g.customer'), formKeys(FIELD_GROUPS.customer), c, { errors, warnings, notes: staffNotes() })}
      ${formKeys(CONTACT_KEYS).length ? fieldset(t('g.contact'), formKeys(CONTACT_KEYS), c, { errors, warnings, notes: staffNotes() }) : ''}
      ${formKeys(['note']).length ? `<fieldset class="fgroup">${fieldInput('note', c.note, { note: staffNotes().note })}</fieldset>` : ''}
      ${CF.id ? '' : `<p class="note">${icon('car', 15)}<span>${t('vh.afterCustomer')}</span></p>`}</form>`,
    foot: `${CF.id && isAdmin() ? `<button type="button" class="btn danger-ghost" data-act="del-customer" data-id="${esc(CF.id)}">${icon('trash', 17)}<span>${t('c.delete')}</span></button>` : ''}<span class="sp"></span>
      <button type="button" class="btn ghost" data-act="close-sheet">${t('btn.cancel')}</button><button class="btn primary" type="submit" form="cform">${t('btn.save')}</button>` });
  if (!CF.id) setTimeout(() => $('#cform input[name=name]')?.focus(), 350);
}
const CONTACT_KEYS = ['email', 'lineId', 'contact2'];
/** v6.0 Staff: hidden fields are shown only when CREATING a customer (write-only; Code.gs ignores them on an edit) */
const formKeys = keys => keys.filter(k => !(CF?.id && staffHidden(k)));
const staffNotes = () => CF?.id || !isStaff() ? {} : Object.fromEntries((S.me?.hide || []).map(k => [k, 'st.writeOnly']));   // v6.0 optional contact fields (not read by the AI)
const CUST_KEYS = [...FIELD_GROUPS.customer, ...CONTACT_KEYS];
const CUSTOMER_FORM_KEYS = [...CUST_KEYS, 'note'];
function readForm(form, keys) {
  const out = {};
  for (const k of keys) { const el = form.elements[k]; if (el) out[k] = el.value.trim(); }
  return out;
}
function tidy(v) {
  const p = thaiPhone(v.phone); if (p) v.phone = p;
  if (v.idNo) v.idNo = latinDigits(v.idNo).replace(/[\s-]/g, '');
  for (const k of ['coverage', 'premium']) if (v[k]) { const m = money(v[k]); if (m != null) v[k] = String(m); }
  if (v.year) v.year = latinDigits(v.year);
  return v;
}
async function saveCustomerForm(form) {
  const v = tidy({ ...CF.v, ...readForm(form, CUSTOMER_FORM_KEYS) });
  const { errors, warnings } = checkCustomer(v);
  CF.v = v;
  if (Object.keys(errors).length) { drawCustomerSheet(errors, warnings); return toast(t('v.fix'), 'err'); }
  if (!CF.id) {
    const d = findDuplicates(v, S.customers);
    if (d.length) {
      const keep = CF;
      const ok = await confirmBox(t('dup.text', { x: d.map(x => `<b>${esc(x.customer.name)}</b> (${x.why.map(w => t('cf.' + w)).join(', ')})`).join(', ') }), t('dup.createAnyway'), false);
      CF = keep;
      if (!ok) { drawCustomerSheet(errors, warnings); return; }
    }
  }
  // only the fields the form shows are sent; the backend merges them into the saved details (old vehicle fields stay)
  const payload = { id: CF.id || undefined, name: v.name };
  for (const k of CUSTOMER_FORM_KEYS) if (k in v && !(CF.id && staffHidden(k))) payload[k] = v[k];
  const form0 = CF, id = CF.id, was = CF.was || {};
  const again = () => { CF = form0; drawCustomerSheet(); };
  CF = null; closeSheet();
  if (id) {
    const patch = {};
    for (const k of ['name', ...CUSTOMER_FORM_KEYS]) if (k in payload && (payload[k] || '') !== (was[k] || '')) patch[k] = payload[k];
    if (Object.keys(patch).length) saveEdit('customer', id, patch, was, { label: v.name, form: again, done: () => toast(t('t.customerUpdated')) });
    else toast(t('sv.same'));
    return openCustomer(id);
  }
  // v6.1 a new customer: the form for the first vehicle opens at once; its save waits until the customer is saved
  const sel = S.sel, uid = newUid();
  const job = saveNew({ label: v.name, form: again,
    run: j => theStore().saveCustomer(payload, { uid, retry: j.tries > 1 }),
    done: c => {
      putRec('customer', c);
      if (VF?.cjob === job) { VF.cid = c.id; VF.cjob = null; }
      if (S.gate) return;
      toast(t('t.customerAdded'));
      if (S.sel === sel) { S.sel = c.id; if (!sheetOpen()) openCustomer(c.id); }
    } });
  if (canEdit()) vehicleSheet('', null, job);
}

/* ---------- vehicle form (v4): add / edit / remove ---------- */
let VF = null;
/** v = a vehicle record, a legacy vehicle ("L:…": saving makes a real record, the customer details stay) or nothing (new) */
function vehicleSheet(cid, v = null, cjob = null) {
  VF = { cid, cjob, id: v && !v.legacy ? v.id : '', legacy: !!v?.legacy, v: { ...(v || {}) }, was: { ...(v || {}) } };
  drawVehicleSheet();
}
function drawVehicleSheet(errors = {}) {
  const v = VF.v, c = cust(VF.cid);
  const ym = VF.id ? v.ym : v.ym || ymForVehicle(v, todayIso());
  sheet({ title: t(VF.id ? 'vh.edit' : 'vh.new'), sub: esc(c?.name || VF.cjob?.label || ''), cls: 'wide',
    body: `<form class="form" data-form="vehicle" id="vform" novalidate>
      ${VF.legacy ? `<p class="note">${icon('info', 15)}<span>${t('vh.legacyEdit')}</span></p>` : ''}
      ${fieldset(t('g.vehicle'), VGROUPS.vehicle, v, { errors, plateReq: true, notes: Object.fromEntries(BASICS.filter(k => basicFrom(v, k)).map(k => [k, 'vh.from.' + basicFrom(v, k)])) })}
      ${fieldset(t('g.motor'), VGROUPS.policy, v, { errors })}
      ${policyFields(v, errors)}
      <fieldset class="fgroup"><legend>${t('pay.payment')}</legend><div class="fgrid">${['payDays', 'paid', 'paidDate'].map(k => fieldInput(k, v[k], { err: errors[k] })).join('')}</div><p class="muted" id="payDueHint" aria-live="polite"></p></fieldset>
      <fieldset class="fgroup"><legend>${t('vh.month')}</legend>
        ${VF.id ? `<p class="sh-text"><b>${iso(ymFolder(v.ym))}</b></p><p class="muted">${t('vh.monthFixed')}</p>`
          : `<label class="fld"><span class="fl">${t('vh.monthFolder')}</span><input type="month" name="ym" value="${esc(ym)}" data-vf-ym></label><p class="muted">${t('vh.monthHint')}</p>`}</fieldset>
      ${vehCardFields(v)}
      ${staffHidden('note') ? '' : `<fieldset class="fgroup">${fieldInput('note', v.note)}</fieldset>`}${datalists()}</form>`,
    foot: `${(VF.id || VF.legacy) && isAdmin() ? `<button type="button" class="btn danger-ghost" data-act="del-vehicle" data-id="${esc(VF.id || VF.v.id)}">${icon('trash', 17)}<span>${t('vh.remove')}</span></button>` : ''}<span class="sp"></span>
      <button type="button" class="btn ghost" data-act="close-sheet">${t('btn.cancel')}</button><button class="btn primary" type="submit" form="vform">${t('btn.save')}</button>` });
  sheetClose = () => { VF = null; };
  const form = $('#vform');
  const updatePayment = event => {
    if (event.target === form.elements.paid && form.elements.paid.checked && !form.elements.paidDate.value) form.elements.paidDate.value = isoToday();
    const due = payDue({ policyStart: form.elements.policyStart.value, payDays: form.elements.payDays.value }).due;
    $('#payDueHint').textContent = t('pay.dueHint', { date: due ? fmtDay(due) : '—' });
  };
  form.addEventListener('input', updatePayment);
  form.addEventListener('change', updatePayment);
  // v5.6: a new record's month follows the coverage start until the user picks a month by hand
  const ymIn = form.elements.ym;
  if (ymIn) {
    let picked = false;
    ymIn.addEventListener('input', () => { picked = true; });
    const follow = () => { if (picked) return; const y = ymForVehicle({ ...VF?.v, policyStart: form.elements.policyStart?.value || '', contractDate: form.elements.contractDate?.value || '' }, todayIso()); if (y) ymIn.value = y; };
    form.elements.policyStart?.addEventListener('change', follow);
    form.elements.contractDate?.addEventListener('change', follow);
  }
  // Opening the form only computes the hint; a payment date is filled on user input.
  $('#payDueHint').textContent = t('pay.dueHint', { date: payDue(v).due ? fmtDay(payDue(v).due) : '—' });
  if (!VF.id) setTimeout(() => $('#vform input[name=plate]')?.focus(), 350);
}
/** v6.1: own dates of the พ.ร.บ. and of each kind of Non-Motor policy (a kind is folded until it has data) */
function policyFields(v, errors) {
  const grid = keys => `<div class="fgrid">${keys.map(k => fieldInput(k, v[k], { err: errors[k] })).join('')}</div>`;
  const kinds = NM_KINDS.map(nm => { const K = Object.values(polKeys('nonmotor', nm)), on = K.some(k => v[k] || errors[k]); return { nm, K, on }; });
  return `<fieldset class="fgroup"><legend lang="th">พ.ร.บ.</legend>${grid(Object.values(polKeys('prb')))}</fieldset>
    <fieldset class="fgroup"><legend>${KIND_LABEL.nonmotor}</legend>${kinds.map(x => `<details class="nmf" ${x.on ? 'open' : ''}><summary>${icon(NM_ICON[x.nm], 16)}<span>${esc(t('nm.' + x.nm))}</span></summary>${grid(x.K)}</details>`).join('')}</fieldset>`;
}
async function saveVehicleForm(form) {
  const v = tidy({ ...VF.v, ...readForm(form, VFIELDS) });
  v.paid = form.elements.paid.checked ? '1' : '';
  if (v.paid && !v.paidDate) v.paidDate = isoToday();
  v.plate = plateOnly(v.plate, v.province);
  const errors = {};
  if (form.elements.payDays.validity.badInput || (v.payDays && (!Number.isInteger(Number(v.payDays)) || +v.payDays < 1 || +v.payDays > 365))) errors.payDays = 'pay.invalidDays';
  if (v.paidDate && !parseDate(v.paidDate)) errors.paidDate = 'pay.invalidDate';
  if (v.paidDate && !errors.paidDate) v.paidDate = parseDate(v.paidDate);
  if (!v.plate) errors.plate = 'vh.needPlate';
  if (v.policyStart && v.policyExpiry && v.policyExpiry <= v.policyStart) errors.policyExpiry = 'v.order';
  for (const K of [polKeys('prb'), ...NM_KINDS.map(k => polKeys('nonmotor', k))]) if (v[K.start] && v[K.end] && v[K.end] <= v[K.start]) errors[K.end] = 'v.order';
  if (v.basicFrom) v.basicFrom = markBasics(v, BASICS.filter(k => (v[k] || '') !== (VF.was?.[k] || '')));   // typed by hand: no longer "from the พ.ร.บ."
  VF.v = v;
  if (form.ym?.value) VF.v.ym = form.ym.value;
  if (Object.keys(errors).length) { drawVehicleSheet(errors); return toast(t('v.fix'), 'err'); }
  const payload = { customerId: VF.cid }, was = VF.was || {};
  // v6.1: an existing vehicle sends only what changed in this form
  for (const k of VFIELDS) if (!VF.id || (v[k] || '') !== (was[k] || '')) payload[k] = v[k] || '';
  if (!VF.id) payload.ym = form.ym?.value || ymForVehicle(v, todayIso());
  const cid = VF.cid, keep = VF, old = VF.id ? vehById(VF.id) : null;
  const opts = { fromLegacy: VF.legacy || undefined };
  // v5.6: a changed plate renames ONLY the plate folder (never the files), after the user confirms
  if (old && payload.plate !== undefined && plateKey(old.plate) !== plateKey(payload.plate)) {
    sheetClose = null;
    const ok = await confirmBox(t('vh.plateQ', { a: `<b dir="ltr">${esc(old.plate)}</b>`, b: `<b dir="ltr">${esc(payload.plate)}</b>` }), t('vh.plateOk'), false);
    VF = keep;
    if (!ok) return drawVehicleSheet();
    opts.confirmPlate = true;
  }
  // v6.1: the save runs in the background (js/saver.js); a failure keeps the form's values
  const again = () => { VF = keep; drawVehicleSheet(); };
  sheetClose = null; VF = null; closeSheet();
  if (old) {
    delete payload.customerId;
    if (!Object.keys(payload).length) { toast(t('sv.same')); return openCustomer(cid, old.id); }
    saveEdit('vehicle', old.id, payload, was, { label: v.plate, opts, form: again, done: x => { toast(t('vh.saved')); monthAsk(x, cid); } });
    return openCustomer(cid, old.id);
  }
  const cjob = keep.cjob, sel = S.sel, fromLegacy = !!opts.fromLegacy;
  saveNew({ label: v.plate, form: again,
    run: async () => {
      const id = cid || cjob?.result?.id || (await cjob.promise.catch(() => { throw Object.assign(new Error('sv.waitCust'), { key: 'sv.waitCust' }); })).id;
      keep.cid = id; keep.cjob = null;
      return theStore().saveVehicle({ ...payload, customerId: id }, { ...opts, lite: true });
    },
    done: async x => {
      const { monthMove, ...rec } = x;
      putRec('vehicle', rec);
      theStore().vehicleFolders(x.id).catch(e => console.warn('vehicle folders', e?.code || e));   // also made by the first upload if this fails
      if (fromLegacy) await reload().catch(() => { });
      if (S.gate) return;
      toast(t('vh.saved'));
      if (!sheetOpen() && (S.sel === sel || S.sel === x.customerId)) openCustomer(x.customerId, x.id);
      monthAsk(x, x.customerId);
    } });
}
/** v5.6: the corrected start date belongs to another month: ask before moving the SAME folder (files untouched, undo) */
async function monthAsk(x, cid) {
  const mm = x.monthMove;
  if (mm?.to && mm.to !== mm.from) {
    if (sheetOpen()) return;   // v6.1: another form is open by now; the month tool in Settings shows this vehicle too
    if (!isAdmin() || !S.store.vehicleMonthMove) return toast(t('vh.monthAskAdmin', { x: ymText(mm.to) }));
    const go = await confirmBox(t('vh.monthQ', { x: `<b dir="ltr">${esc(x.plate || '')}</b>`, a: `<b>${esc(ymText(mm.from))}</b>`, b: `<b>${esc(ymText(mm.to))}</b>` }), t('mc.move'), false);
    if (!go) return;
    try { await thenNews(() => S.store.vehicleMonthMove(x.id, mm.to)); toast(t('mc.moved', { x: ymText(mm.to) }), 'ok'); openCustomer(cid, x.id); }
    catch (e) { if (e.code === 'conflict') toast(t('mc.conflict', { x: ymText(mm.to) }), 'err'); else handleError(e); }
  }
}
/** A legacy vehicle becomes a real record (plate folder in its month) the first time something is saved into it */
async function realVehicle(v, cid) {
  if (!v.legacy) return v;
  const data = { customerId: cid, ym: v.ym };
  for (const k of VFIELDS) if (v[k]) data[k] = v[k];
  if (!data.plate) throw Object.assign(new Error('vh.needPlate'), { key: 'vh.needPlate' });
  const x = await S.store.saveVehicle(data, { fromLegacy: true, lite: true }), c = cust(cid);
  if (c) c.legacyHidden = x.id;
  return x;   // v5.6: the customer gets legacyHidden = this record (no second "vehicle #1")
}

/* ---------- upload: normal (inside a customer) and Smart upload (v4) ---------- */
/*
 * One review list for both. Every row: file -> customer -> vehicle (plate + month) -> folder -> new name.
 * Smart upload: no customer chosen; the AI reads every file and the app finds customer, vehicle, month and folder.
 * Nothing is saved before "Save". New customers and new vehicles are only made when their box is ticked.
 */
let U = null;
const MAX = MAX_UPLOAD_MB * 1048576;
const compressible = f => /^image\/(jpeg|png|webp|heic|heif)$/i.test(f.type);
const readable = f => compressible(f) || f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
/** Name to save: cleaned, original extension kept (a compressed photo becomes .jpg as before) */
function saveName(name, file, blob) {
  let n = withExt(safeName(name) || file.name, extOf(file.name));
  if (blob !== file && blob.type === 'image/jpeg') n = n.replace(/\.(png|webp|heic|heif|jpe?g)$/i, '') + '.jpg';
  return n;
}
function sizeFilter(files) {
  const ok = [];
  for (const f of files) {
    if (f.size > MAX && !compressible(f)) toast(t('u.tooBig', { x: f.name, n: MAX_UPLOAD_MB }), 'err');
    else if (f.size > 0) ok.push(f);
  }
  return ok;
}
/** Customer of a row: an existing id or "C:<key>" (a new customer the user still has to confirm) */
const rowCust = it => it.cid?.startsWith('C:') ? { id: it.cid, name: U.newCust[it.cid.slice(2)]?.data.name || '', nick: '', isNew: true } : cust(it.cid);
/** Vehicle choices for a customer: records + legacy + new ones of this upload ("N:<key>") */
const vehChoices = cid => choices(U, cid, S.customers, S.vehicles);
const rowVeh = it => it.vkey ? vehChoices(it.cid).find(v => v.id === it.vkey) || null : null;
/* v5.1 customer-level folders (saved once for all vehicles): row slot 'c:id' | 'c:cert' | 'c:nm', no vehicle needed */
const CSLOT = Object.fromEntries(CSLOTS.map(x => [x.slot, x]));
const CSLOT_LABEL = { id: 'บัตรประชาชน · ID card', cert: 'หนังสือรับรองบริษัท', nm: 'Non‑Motor (customer)' };
const slotText = s => isC(s) ? CSLOT_LABEL[s.slice(2)] : VSLOT[s]?.th || '';
function newRow(file, { cid = '', vid = '', slot = '' } = {}) {
  return { file, name: file.name, cid, vkey: vid, slot, touched: !!vid, picked: { cid: !!cid, veh: !!vid, slot: !!slot },
    cconf: cid ? 'high' : 'none', vconf: vid ? 'high' : 'none', sconf: slot ? 'high' : 'none', conf: 'none',
    ai: aiOn() && readable(file) ? 'wait' : 'skip', n: null, url: isImage({ mime: file.type }) ? objUrl(file) : '', done: false, p: 0 };
}
/** The suggested name (kept as it is once the user typed in the name box) */
function autoName(it) {
  if (it.nameEdited) return;
  const c = rowCust(it), v = rowVeh(it);
  if (isC(it.slot)) { it.name = c?.name ? withExt(safeName(`${c.name} - ${CSLOT[it.slot.slice(2)].th}`), extOf(it.file.name)) : it.file.name; return; }
  it.name = c && v && it.slot ? vehicleFileName({ vehicle: v, customer: c, slot: it.slot, ext: extOf(it.file.name) }) : it.file.name;
}
/** Works out customer, vehicle and folder of every row again, from all files together (js/policies.js) */
function planUpload() {
  if (!U || U.busy) return;
  planBatch(U, { customers: S.customers, vehicles: S.vehicles, today: todayIso() });
  for (const it of U.items) autoName(it);
}

function startUpload(fileList, { cid = '', vid = '', slot = '', smart = false } = {}) {
  if (!canEdit()) return toast(t('err.role'), 'err');
  if (S.gate || !S.store) return toast(t('u.connect'), 'err');
  const files = sizeFilter([...fileList]);
  if (!files.length) return;
  if (!smart && !cust(cid)) return startUpload(fileList, { smart: true });
  if (vid && !vehOf(cid).some(v => v.id === vid)) vid = '';
  U = { smart, fixedCid: smart ? '' : cid, busy: false, items: [], newCust: {}, newVeh: {}, toggles: {} };
  U.items = files.map(f => newRow(f, { cid: smart ? '' : cid, vid, slot }));
  if (!smart) for (const it of U.items) { const list = vehOf(cid); if (!it.vkey && list.length === 1 && !isC(it.slot)) { it.vid0 = it.vkey = list[0].id; it.vconf = 'high'; } it.conf = rowConf(it); autoName(it); }
  sheet({ title: smart ? t('su.title') : t('u.title'), sub: smart ? t('su.sub') : esc(cust(cid).name), cls: 'xwide',
    body: `${smart && !aiOn() ? `<p class="note warn">${icon('alert', 15)}<span>${S.mode === 'local' ? t('ai.localOnly') : t('ai.off')} ${t('su.byHand')}</span></p>` : ''}
      <div id="upNew"></div><div class="up-list" id="upList"></div><div id="upDiff"></div>`,
    foot: `<button class="btn ghost" data-act="up-more">${icon('plus', 17)}<span>${t('u.more')}</span></button><span class="sp"></span>
      <button class="btn ghost" data-act="close-sheet">${t('btn.cancel')}</button><button class="btn primary" data-act="do-upload" id="upGo"></button>` });
  sheetClose = () => { U = null; };
  drawUpload();
  aiQueue();
}
/** The AI reads the files, two at a time. A failed or busy AI never blocks: the row is filled in by hand. */
async function aiQueue() {
  const u = U;
  const worker = async () => {
    for (;;) {
      if (U !== u) return;
      const it = u.items.find(x => x.ai === 'wait');
      if (!it) return;
      it.ai = 'busy'; it.since = Date.now(); drawUpload();
      try {
        it.prepared ||= await prepare([it.file]);   // kept: "Try again" sends the same bytes, so a late result comes from the cache
        const r = await S.store.aiExtract(it.prepared);
        if (U !== u) return;
        it.n = normalize(r);
        it.ai = 'done';
      } catch (e) { it.ai = e.code === 'ai_cancel' ? 'skip' : 'err'; it.err = e.code === 'ai_cancel' ? '' : aiErr(e); it.cancel = e.code === 'ai_cancel'; }
      if (U !== u) return;
      planUpload();
      drawUpload();
    }
  };
  await Promise.all([worker(), worker()]);
}
function aiErr(e) {
  if (e?.key) return t(e.key);
  return t({ offline: 'ai.offline', timeout: 'ai.stillWorking', network: 'ai.offline', ai_nokey: 'ai.nokey', ai_quota: 'ai.busy', ai_busy: 'ai.busy', too_big: 'ai.tooBig', role: 'err.role' }[e?.code] || 'ai.failed');
}
/** "old -> new" for existing vehicles and customers, from what the AI read (each change can be unticked) */
function uploadDiff() {
  const best = {}, rows = U.items.filter(it => it.n && it.slot && !it.done && !it.prbRoute);
  const motor = new Set(rows.filter(it => docKind(it.n, it.slot, it).kind === 'motor').map(it => it.vkey));
  for (const it of rows) {
    const folder = it.slot === '5.2' ? 'prev' : it.slot === '5.4' ? 'pay' : 'policy';
    const v = isC(it.slot) ? null : rowVeh(it);
    it.other = false;
    if (v && !v.isNew) {
      const list = policyDiff(v, it.n, { slot: it.slot, ptype: it.ptype, nmtype: it.nmtype, motorHere: motor.has(it.vkey) });
      it.other = !!list.other;   // this vehicle already has the policy of another year: it is never replaced
      for (const d of list) { const k = 'V|' + v.id + '|' + d.key; bestDiff(best, k, { ...d, k, label: `${v.plate} · ${ymText(v.ym)}` }); }
    }
    const c = rowCust(it);
    if (c && !c.isNew) for (const d of diff(c, it.n, folder)) if (FIELD_GROUPS.customer.includes(d.key) && d.key !== 'name') {
      const k = 'C|' + c.id + '|' + d.key;
      bestDiff(best, k, { ...d, rank: 1, k, label: c.name });
    }
  }
  return Object.values(best).map(d => ({ ...d, on: U.toggles[d.k] ?? d.on }));
}
function aiLine(it) {
  if (it.ai === 'skip') return it.cancel ? `<p class="ai-line">${icon('info', 14)}${t('ai.cancelled')}</p>` : '';
  if (it.ai === 'wait' || it.ai === 'busy') return `<p class="ai-line busy"><span class="spin sm"></span>${t('ai.reading')} <span class="elapsed" data-since="${it.since || ''}"></span><span class="slow-hint">${t('ai.slowHint')}</span></p>`;
  if (it.ai === 'err') return `<p class="ai-line err">${icon('alert', 14)}${esc(it.err)} · ${t('su.manual')} <button type="button" class="link" data-act="up-ai-retry">${t('ai.retry')}</button></p>`;
  const why = it.how ? ` · ${t('su.by.' + it.how)}` : '';
  const nd = it.nameDiff && !it.picked.cid ? `<p class="ai-line err">${icon('alert', 14)}${esc(t('su.nameDiff', { x: it.nameDiff }))}</p>` : '';
  const pc = it.n?.prb?.check, pb = pc && pc.ok === false ? `<p class="ai-line err">${icon('alert', 14)}${esc(t('su.prbBad', { v: pc.vatExpected.toFixed(2), t: pc.totalExpected.toFixed(2) }))}</p>` : '';
  const ask = it.ask && !it.vkey ? `<div class="up-ask"><p class="ai-line err">${icon('alert', 14)}${t('su.askRenew')}</p><div class="up-ask-b">${it.ask.ids.map(id => vehChoices(it.cid).find(v => v.id === id)).filter(Boolean).map(v =>
    `<button type="button" class="btn ghost sm" data-act="up-ask" data-v="${esc(v.id)}">${icon('car', 15)}<span>${t('su.askSame', { x: `<bdi>${esc(vehLabel(v))}</bdi>` })}</span></button>`).join('')}
    <button type="button" class="btn ghost sm" data-act="up-ask" data-v="__renew">${icon('plus', 15)}<span>${t('su.askNew', { x: esc(ymText(it.ask.ym)) })}</span></button></div></div>` : '';
  const other = it.other ? `<p class="ai-line err">${icon('alert', 14)}${t('su.otherYear')}</p>` : '';
  return `<p class="hint">${icon('sparkle', 13)} ${t('ai.found', { x: t('dt.' + (it.n?.docType || 'other')) })}${why}</p>${nd}${pb}${ask}${other}`;
}
const confChip = c => `<em class="conf ${{ high: 'c-hi', mid: 'c-mid', low: 'c-lo', hint: 'c-mid', none: 'c-lo' }[c] || 'c-lo'}">${t('su.conf.' + c)}</em>`;
const fmtVal = (k, v) => !v ? '' : DATE_FIELDS.has(k) ? fmtDay(v) : v;
function diffRows(list, attr) {
  return list.map(x => `<label class="drow ${x.conf < 0.6 ? 'lo' : x.conf < 0.85 ? 'mid' : ''}"><input type="checkbox" ${attr}="${esc(x.k || x.key)}" ${x.on ? 'checked' : ''}>
    <span class="d-k">${x.label ? `<bdi>${esc(x.label)}</bdi> · ` : ''}${t('cf.' + x.key)}${x.note ? ` <em class="conf c-lo">${t(x.note)}</em>` : x.conf < 0.85 ? ` <em class="conf c-${x.conf < 0.6 ? 'lo' : 'mid'}">${t(x.conf < 0.6 ? 'conf.lo' : 'conf.mid')}</em>` : ''}</span>
    <span class="d-v"><s>${esc(fmtVal(x.key, x.old)) || '—'}</s>${icon('chev', 14)}<b>${esc(fmtVal(x.key, x.new))}</b>${x.by && BASICS.includes(x.key) ? ` <em class="conf c-mid">${t('vh.from.' + x.by)}</em>` : ''}</span></label>`).join('');
}
const opt = (v, l, cur, extra = '') => `<option value="${esc(v)}" ${String(cur) === String(v) ? 'selected' : ''} ${extra}>${esc(l)}</option>`;
/** New customers / vehicles this upload would make: shown on top, each with its own "make it" box */
function drawPending() {
  const el = $('#upNew'); if (!el) return;
  const used = new Set(U.items.filter(x => !x.done && !x.prbRoute).flatMap(x => [x.cid, isC(x.slot) ? '' : x.vkey]));
  const cs = Object.values(U.newCust).filter(n => used.has('C:' + n.key));
  const vs = Object.values(U.newVeh).filter(n => used.has('N:' + n.key));
  el.innerHTML = cs.length || vs.length ? `<section class="su-new">
    ${cs.map(n => `<div class="su-card ${n.ok ? 'ok' : ''}" data-nc="${esc(n.key)}">
      <label class="su-ok"><input type="checkbox" data-nc-ok ${n.ok ? 'checked' : ''}><b>${icon('userplus', 15)} ${t('su.newCust')}</b></label>
      <div class="su-f"><label>${t('cf.name')} *<input data-nc-f="name" value="${esc(n.data.name)}" maxlength="120"></label>
        <label>${t('cf.phone')}<input data-nc-f="phone" value="${esc(n.data.phone)}" inputmode="tel" dir="ltr"></label>
        <label>${t('cf.idNo')}<input data-nc-f="idNo" value="${esc(n.data.idNo)}" dir="ltr"></label></div></div>`).join('')}
    ${vs.map(n => { const c = n.cid.startsWith('C:') ? U.newCust[n.cid.slice(2)]?.data.name : cust(n.cid)?.name; return `<div class="su-card ${n.ok ? 'ok' : ''}" data-nv="${esc(n.key)}">
      <label class="su-ok"><input type="checkbox" data-nv-ok ${n.ok ? 'checked' : ''}><b>${icon('car', 15)} ${t(vehOf(n.cid).some(v => plateKey(v.plate) === plateKey(n.data.plate)) ? 'su.renew' : 'su.newVeh')}</b><small>${esc(c || '')}</small></label>
      <div class="su-f"><label>${t('cf.plate')} *<input data-nv-f="plate" value="${esc(n.data.plate || '')}" maxlength="40"></label>
        <label>${t('vh.monthFolder')}<input type="month" data-nv-f="ym" value="${esc(n.ym)}"></label>
        <label>${t('cf.brand')} / ${t('cf.model')}<input data-nv-f="model" value="${esc([n.data.brand, n.data.model].filter(Boolean).join(' '))}"></label>
        <label>${t('cf.vin')}<input data-nv-f="vin" value="${esc(n.data.vin || '')}" dir="ltr"></label></div>${n.data.basicFrom ? `<p class="hint">${icon('info', 13)} ${t('vh.from.' + n.data.basicFrom.split(':')[0])}: ${n.data.basicFrom.split(':')[1].split(',').map(k => t('cf.' + k)).join(', ')}</p>` : ''}</div>`; }).join('')}</section>` : '';
}
function drawUpload() {
  const el = $('#upList'); if (!el || !U) return;
  drawPending();
  el.innerHTML = U.items.map((it, i) => {
    const route = U.smart && isPrbDoc(it.n) ? `<label class="prb-route"><input type="checkbox" data-prb-route="${i}" ${it.prbRoute ? 'checked' : ''}>${t('prb.route')}</label>` : '';
    if (it.prbRoute) return `<div class="up-row" data-i="${i}"><div class="up-main"><b>${esc(it.file.name)}</b>${route}<p>${t('prb.routeHint')}</p><p>${esc(rowFromAi(it.n).insured.name)}</p></div><button class="icon-btn" data-act="up-remove" aria-label="${t('u.remove')}">${icon('x')}</button></div>`;
    const c = rowCust(it), cs = isC(it.slot), v = cs ? null : rowVeh(it), list = vehChoices(it.cid);
    const missing = !it.cid || !it.slot || (!cs && !it.vkey);
    return `
    <div class="up-row su-row ${it.done ? 'done' : ''} ${missing && !it.done ? 'need' : ''}" data-i="${i}" style="--i:${Math.min(i, 8)}">
      <span class="up-th">${it.url ? `<img src="${it.url}" alt="">` : ftBadge({ mime: it.file.type, name: it.file.name }, 22)}</span>
      <div class="up-main">
        <div class="up-top"><small class="su-file" title="${esc(it.file.name)}">${esc(it.file.name)} · ${fmtSize(it.file.size)}</small>${it.ai === 'done' || it.ai === 'err' || it.ai === 'skip' ? confChip(missing ? 'none' : it.conf) : ''}
          <button class="icon-btn sm" data-act="up-remove" aria-label="${t('u.remove')}">${icon('x', 15)}</button></div>
        ${aiLine(it)}
        ${route}
        <div class="su-grid">
          ${U.fixedCid ? '' : `<label>${t('u.customer')}<select data-u="cid">${opt('', t('su.choose'), it.cid)}${S.customers.map(x => opt(x.id, x.name + (x.nick ? ` (${x.nick})` : ''), it.cid)).join('')}
            ${Object.values(U.newCust).map(n => opt('C:' + n.key, `${t('su.newCust')}: ${n.data.name}`, it.cid)).join('')}${opt('__new', '+ ' + t('su.newCust') + '…', '')}</select></label>`}
          <label>${t('vh.vehicle')}<select data-u="vkey" ${it.cid && !cs ? '' : 'disabled'}>${cs ? opt('', t('cb.allVeh'), '') : opt('', t('su.choose'), it.vkey)}${list.map(x => opt(x.id, (x.isNew ? t('su.newVeh') + ': ' : '') + vehLabel(x), it.vkey)).join('')}${it.cid ? opt('__new', '+ ' + t('vh.add') + '…', '') : ''}</select></label>
          <label>${t('vh.month')}<input value="${v ? esc(ymText(v.ym)) : '—'}" readonly tabindex="-1"></label>
          <label>${t('fo.choose')}<select data-u="slot">${opt('', t('su.choose'), it.slot)}<optgroup label="${esc(t('cb.title'))}">${CSLOTS.map(x => opt('c:' + x.slot, CSLOT_LABEL[x.slot], it.slot)).join('')}</optgroup><optgroup label="${esc(t('vh.vehicle'))}">${FILE_SLOTS.map(s => opt(s, VSLOT[s].th, it.slot)).join('')}</optgroup></select></label>
        </div>
        ${rowTypes(it)}
        <label class="su-name">${t('u.fileName')}<input data-u="name" maxlength="200" value="${esc(it.name)}" aria-label="${t('u.fileName')}"></label>
        ${it.done ? `<p class="ai-line ok">${icon('check', 14)}${t('u.saved')}</p>` : missing ? `<p class="ai-line err">${icon('alert', 14)}${t('su.pick')}</p>` : ''}
        <div class="prog"><i style="width:${it.done ? 100 : it.p * 100}%"></i></div>
      </div>
    </div>`;
  }).join('');
  const d = uploadDiff(), de = $('#upDiff');
  de.innerHTML = d.length ? `<section class="diff"><h3>${icon('wand', 16)}${t('diff.title')}</h3><p class="muted">${t('su.diffSub')}</p>${diffRows(d, 'data-diff')}</section>` : '';
  const go = $('#upGo');
  if (go) { const n = U.items.filter(x => !x.done).length; go.textContent = d.some(x => x.on) ? t('u.saveApply', { n }) : t('u.save', { n }); go.disabled = U.busy; }
}
/** v5.3: insurance type of an upload row as the folder alone would give it */
const rowFolderFile = it => isC(it.slot) ? { cslot: it.slot.slice(2) } : { vslot: it.slot };
/** v5.3: rows whose folder holds policies (1, 2, 3, customer Non-Motor) or where the AI named a type */
const rowHasType = it => !!it.slot && it.slot !== 'c:id' && it.slot !== 'c:cert' && (['1', '2', '3', 'c:nm'].includes(it.slot) || !!it.ptype);
/** "Insurance type" (+ "Kind of Non-Motor policy") on a Smart upload row: AI suggestion first, always changeable */
function rowTypes(it) {
  if (!rowHasType(it) || it.done) return '';
  const base = rowFolderFile(it), autoK = kindOf(base), cur = it.ptype || '';
  const kind = cur || autoK, autoN = nmKindOf({ ...base, ptype: 'nonmotor' });
  const ai = it.ptAi ? ` <em class="ai-sug" title="${esc(t('ai.typeHint'))}">${icon('sparkle', 12)}AI</em>` : '';
  const kOpts = opt('', t('fl.ptypeAuto', { x: autoK ? KIND_LABEL[autoK] : t('fl.ptypeNone') }), cur) + PTYPES.map(k => opt(k, KIND_LABEL[k], cur)).join('');
  const nm = kind === 'nonmotor' ? `<label>${t('fl.nmtype')}${it.ptAi && it.nmtype ? ai : ''}<select data-u="nmtype">${opt('', t('fl.ptypeAuto', { x: t('nm.' + autoN) }), it.nmtype || '')}${NMTYPES.map(k => opt(k, t('nm.' + k), it.nmtype || '')).join('')}</select></label>` : '';
  return `<div class="su-grid su-types"><label>${t('fl.ptype')}${ai}<select data-u="ptype">${kOpts}</select></label>${nm}</div>`;
}
/** A choice in a row changed (customer, vehicle, folder) */
function rowPick(it, k, val) {
  if (k === 'cid') {
    if (val === '__new') { const key = 'x' + Date.now().toString(36); U.newCust[key] = { key, ok: false, edit: {}, data: { name: '', nameEn: '', phone: '', idNo: '', address: '' } }; it.cid = 'C:' + key; }
    else it.cid = val;
    it.picked.cid = true; it.touched = true; it.cconf = 'high';
    it.picked.veh = false; it.vid0 = '';
    const list = vehChoices(it.cid);
    if (list.length === 1 && !list[0].isNew && !isC(it.slot)) it.vid0 = list[0].id;
  } else if (k === 'vkey') {
    if (val === '__new' || val === '__renew') it.vkey = newVehicle(U, {}, it.cid, it.n?.values || {}, it.ask?.ym || ymForVehicle(it.n?.values || {}, todayIso()), true);
    else it.vkey = val;
    it.picked.veh = true; it.touched = true; it.vconf = 'high';
  } else if (k === 'slot') { it.slot = val; it.picked.slot = true; it.sconf = 'high'; if (isC(val)) { it.vkey = ''; it.picked.veh = false; it.vconf = 'none'; } }
  else if (k === 'ptype') { it.ptype = PTYPES.includes(val) ? val : ''; if (it.ptype !== 'nonmotor') it.nmtype = ''; it.picked.ptype = true; it.ptAi = false; }
  else if (k === 'nmtype') { it.nmtype = NMTYPES.includes(val) ? val : ''; it.picked.ptype = true; it.ptAi = false; }
  planUpload();
  drawUpload();
}

function doUpload() {
  if (!U || U.busy) return;
  if (U.items.some(it => it.ai === 'busy' || it.ai === 'wait')) return toast(t('ai.reading'));
  const prbItems = U.items.filter(it => !it.done && it.prbRoute).map(it => ({ file: it.file, n: it.n, ...rowFromAi(it.n) }));
  const todo = U.items.filter(it => !it.done && !it.prbRoute);
  const missing = todo.find(it => !it.cid || !it.slot || (!isC(it.slot) && !it.vkey));
  if (missing) { toast(t('su.pickAll'), 'err'); $(`.up-row[data-i="${U.items.indexOf(missing)}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
  const nc = [...new Set(todo.map(it => it.cid).filter(x => x.startsWith('C:')))].map(k => U.newCust[k.slice(2)]);
  const nv = [...new Set(todo.filter(it => !isC(it.slot)).map(it => it.vkey).filter(x => x.startsWith('N:')))].map(k => U.newVeh[k.slice(2)]);
  const notOk = [...nc, ...nv].find(n => !n.ok);
  if (notOk) { toast(t('su.confirmNew'), 'err'); $('#upNew')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
  if (nc.some(n => !n.data.name.trim())) return toast(t('su.needName'), 'err');
  if (nv.some(n => !plateOnly(n.data.plate))) return toast(t('vh.needPlate'), 'err');
  const u = U;
  for (const it of u.items) if (it.ai === 'wait') it.ai = 'skip';   // save now; files not read yet are saved without AI
  // what the user saw and ticked, before any row is marked as saved
  u.ch = uploadDiff().filter(x => x.on);
  Object.assign(u, { id: newUid(), who: who(), made: {}, prbLater: prbItems, first: '', sel: S.sel });
  for (const it of todo) it.st = 'wait';
  for (const n of nc) n.uid = newUid();
  UPS.push(u);
  sheetClose = null; U = null; closeSheet();
  upRun(u);
  if (prbItems.length) { S.view = 'prb'; mount(); routeSet(); return prbStart(prbItems); }
  const f0 = todo[0];
  if (f0 && cust(f0.cid)) openCustomer(f0.cid, vehById(f0.vkey)?.id || '');
}

/* ---------- v6.1 uploads in the background: 3 at a time, each file with its own state and its own "Try again" ---------- */
const UPS = [];   // running uploads and uploads with failed files
const upSlot = limiter(3);
const upRows = u => u.items.filter(it => it.st);
function upCard(u) {
  const rows = upRows(u), done = rows.filter(it => it.st === 'done').length, bad = rows.filter(it => it.st === 'err'), busy = u.busy;
  return `<div class="tr up ${bad.length && !busy ? 'err' : ''}" role="${bad.length && !busy ? 'alert' : 'status'}"><div class="tr-h">${busy ? '<span class="spin sm"></span>' : icon('alert', 17)}
      <span class="tr-t"><b>${busy ? t('up.run', { n: done, m: num(rows.length) }) : t('up.bad', { n: bad.length })}</b></span>
      <span class="tr-b">${bad.length && !busy ? `<button class="btn primary sm" data-act="up-again" data-id="${u.id}">${t('sv.retry')}</button>` : ''}
        <button class="icon-btn sm" data-act="up-more-info" data-id="${u.id}" aria-expanded="${!!u.open}" aria-label="${t('up.info')}">${icon('chev', 16)}</button>
        ${busy ? '' : `<button class="icon-btn sm" data-act="up-drop" data-id="${u.id}" aria-label="${t('sv.drop')}">${icon('x', 15)}</button>`}</span></div>
    <div class="prog"><i style="width:${rows.length ? Math.round(done / rows.length * 100) : 0}%"></i></div>
    ${u.open || bad.length ? `<ul class="tr-l">${u.items.map((it, i) => !it.st || (!u.open && it.st !== 'err') ? '' : `<li class="${it.st}"><bdi>${esc(it.file.name)}</bdi><small>${it.st === 'err' ? esc(it.why) : t('up.st.' + it.st)}</small>${it.st === 'err' && !busy && bad.length > 1 ? `<button class="link" data-act="up-again" data-id="${u.id}" data-i="${i}">${t('sv.retry')}</button>` : ''}</li>`).join('')}</ul>` : ''}</div>`;
}
/** A customer / vehicle needed by several files is made once; after a failure the next try makes it (or finds the saved one) */
function upMake(u, key, make) {
  return u.made[key] ||= make().catch(e => { delete u.made[key]; throw e; });
}
const upCust = (u, key) => !key.startsWith('C:') ? key : upMake(u, key, async () => {
  const n = u.newCust[key.slice(2)], retry = !!n.sent; n.sent = true;
  const c = await theStore().saveCustomer({ ...tidy({ ...n.data }) }, { uid: n.uid, retry });
  putRec('customer', c); return c.id;
});
const upVeh = (u, it) => upMake(u, it.vkey, async () => {
  const cid = await upCust(u, it.cid);
  if (it.vkey.startsWith('N:')) {
    const n = u.newVeh[it.vkey.slice(2)];
    const { monthMove, ...v } = await theStore().saveVehicle({ customerId: cid, ym: n.ym, ...n.data, plate: plateOnly(n.data.plate) }, { lite: true });
    putRec('vehicle', v); return v.id;
  }
  const v = vehById(it.vkey);
  if (!v) return it.vkey;   // already a real record
  if (!v.legacy) return v.id;
  const { monthMove, ...real } = await realVehicle(v, cid);
  putRec('vehicle', real); return real.id;
});
async function upFile(u, it) {
  const st = s => { it.st = s; drawTray(); };
  try {
    st('prep');
    const cs = isC(it.slot), cid = await upCust(u, it.cid), vid = cs ? '' : await upVeh(u, it);
    let blob = it.file;
    if (compressible(blob)) blob = it.small ||= await compressImage(blob);
    if (blob.size > MAX) throw Object.assign(new Error('too_big'), { code: 'too_big' });
    const vals = it.n?.values || {};
    // v4.4.1: the file's expiry is the date the user saw and corrected on the review card (same as the vehicle header);
    // a doubtful AI date (end not after start, or years later: BE/CE mix-up) is not used for the file
    const nv = !cs && it.vkey.startsWith('N:') ? u.newVeh[it.vkey.slice(2)] : null;
    let exp = it.n?.notes?.policyExpiry ? '' : vals.policyExpiry || '';
    if (nv && docKind(it.n, it.slot, it).kind === 'motor' && nv.data.policyExpiry && (!vals.policyStart || nv.data.policyStart === vals.policyStart || !exp)) exp = nv.data.policyExpiry;
    const note = it.n ? fileNote(it.n, it.slot === '5.4' ? 'pay' : it.slot === '5.2' ? 'prev' : 'policy') : '';
    // v5.1: customer-level folder (ID card, company certificate, Non-Motor of the customer): no vehicle
    const meta = cs ? { name: saveName(it.name, it.file, blob), orig: it.file.name, customerId: cid, cslot: it.slot.slice(2), type: CSLOT[it.slot.slice(2)].type, expiry: it.slot === 'c:nm' ? exp : '', note }
      : { name: saveName(it.name, it.file, blob), orig: it.file.name, customerId: cid, vehicleId: vid, slot: it.slot, type: VSLOT[it.slot].type,
        expiry: ['1', '2', '3'].includes(it.slot) ? exp : '', note };
    // v5.3: the insurance type the user saw (AI suggestion or own choice) on this row; '' = the folder decides
    if (rowHasType(it) && PTYPES.includes(it.ptype)) { meta.ptype = it.ptype; if (it.ptype === 'nonmotor' && NMTYPES.includes(it.nmtype)) meta.nmtype = it.nmtype; }
    const thumb = it.thumb ??= await makeThumb(blob) || '';
    const store = theStore();
    if (store.kind === 'local') meta.thumb = thumb;
    meta.uid = it.uid ||= newUid();   // the same file sent again is never saved twice
    let f = null;
    for (let n = 0; !f; n++) {
      st(n || it.sent ? 'check' : 'send');
      meta.retry = !!it.sent; it.sent = true;
      try { f = await store.addFile(blob, meta); }
      catch (e) {
        // still being saved by the first request, or the answer was lost: ask again (only with a backend that knows the uid)
        if (!store.fast || store.kind !== 'cloud' || S.store !== store || !(e.code === 'busy' ? n < 40 : e.code === 'network' && n < 1)) throw e;
        await new Promise(r => setTimeout(r, e.code === 'busy' ? 9000 : 2500));
      }
    }
    if (thumb && store.thumbCache) store.thumbCache.set(f.id, thumb);
    if (S.store === store || !S.store) { if (S.store) { putRec('file', { ...f, thumb: thumb || f.thumb || '' }); sortFiles(); } }
    it.done = true; it.small = null; u.first ||= cid; u.firstVid ||= vid;
    st('done'); softDraw();
  } catch (e) {
    it.why = errText(e); st('err');
    if (AUTH_CODES.includes(e?.code) || e?.auth) { if (S.store) handleError(e); } else console.error(e);
  }
}
/** Uploads the files that are not saved yet (only = one row). Everything else in the app stays usable. */
async function upRun(u, only = null) {
  if (u.busy) return;
  u.busy = true;
  const list = u.items.filter((it, i) => it.st && it.st !== 'done' && (only === null || i === only));
  for (const it of list) it.st = 'wait';
  drawTray();
  // the ticked "old -> new" changes are saved on their own (each with its own "Try again")
  await Promise.all([upChanges(u), ...list.map(it => upSlot(() => upFile(u, it)))]);
  u.busy = false;
  const rows = upRows(u), done = rows.filter(it => it.st === 'done').length;
  if (done === rows.length) {
    UPS.splice(UPS.indexOf(u), 1); drawTray();
    if (S.gate || who() !== u.who || !done) return;
    toast(t('u.done', { n: done }));
    if (u.first && S.sel === u.sel && !u.prbLater.length && !inUse() && S.sel !== u.first) openCustomer(u.first, u.firstVid);
  } else { drawTray(); if (!S.gate) toast(t('up.bad', { n: rows.length - done }), 'err'); }
}
/** The ticked "old -> new" changes: merged into the vehicle / customer by the backend, once */
async function upChanges(u) {
  const ch = u.ch || []; u.ch = [];
  const upd = {};
  for (const x of ch) { const [kind, id, key] = x.k.split('|'), g = upd[kind + '|' + id] ||= { kind, id, v: {}, was: {}, rows: [] }; g.v[key] = x.new; g.was[key] = x.old; g.rows.push(x); }
  for (const g of Object.values(upd)) {
    if (g.kind === 'V') {
      const v = vehById(g.id), patch = fieldsToSave(v, g.rows), it = u.items.find(x => x.vkey === g.id);
      let id = g.id;
      if (id.startsWith('L:')) { try { id = await upVeh(u, it); } catch { u.ch = u.ch.concat(g.rows); continue; } }   // "vehicle #1" becomes a record first; tried again with its files
      saveEdit('vehicle', id, patch, { ...v, ...g.was }, { label: v.plate, done: () => { } });
    } else {
      const c = cust(g.id), chk = checkCustomer({ ...c, ...g.v });
      if (!Object.keys(chk.errors).length) saveEdit('customer', c.id, g.v, { ...c, ...g.was }, { label: c.name, done: () => { } }); else toast(t('diff.invalid'), 'err');
    }
  }
}
async function upDrop(u) {
  if (!u || u.busy) return;
  const n = upRows(u).filter(it => it.st === 'err').length;
  if (!await confirmBox(t('up.dropQ', { n }), t('sv.drop'))) return;
  const i = UPS.indexOf(u); if (i >= 0) UPS.splice(i, 1);
  drawTray();
}

/* ---------- file preview, edit & move ---------- */
let cur = null;
async function openFile(id) {
  const f = S.files.find(x => x.id === id); if (!f) return;
  const c = cust(f.customerId) || { name: '—' };
  const ro = !canEdit(), dis = ro ? 'disabled' : '';
  cur = { f, blob: null, url: '' };
  const by = f.by ? ` · ${t('up.by', { x: esc(f.by) })}` : '';
  const inv = f.invoice ? S.invoices.find(i => i.id === f.id) : null;
  const vs = vehOf(f.customerId);
  const where = f.cslot && CSLOT_LABEL[f.cslot] ? `${t('cb.title')} · ${iso(CSLOT_LABEL[f.cslot])}` : f.vslot ? `${esc(vehLabel(vehById(f.vehicleId)))} · ${slotName(f.vslot)}` : FOLDER[f.folder] ? iso(FOLDER[f.folder].th) : 'ไม่ระบุ · ' + t('fo.other');
  sheet({ title: esc(f.name), sub: `${esc(c.name)} · ${fmtSize(f.size)} · ${fmtDay(f.createdAt)}${by}`, cls: 'wide',
    body: `<div class="preview" id="preview"><div class="spin"></div></div>
    <p class="in-folder">${t('fo.in')}: <b>${where}</b><span id="shState" ${f.shared ? '' : 'style="display:none"'}> · ${icon('link', 13)} ${t('sh.on')}</span></p>
    ${canEdit() && !inv && vs.length ? `<details class="move" ${f.vslot || f.cslot ? '' : 'open'}><summary>${icon('move', 16)}${t('fo.move')}</summary>
      <label class="fld mv-veh"><span class="fl">${t('vh.vehicle')}</span><select id="mvVeh">${vs.map(v => opt(v.id, vehLabel(v), f.vehicleId || vs[0].id)).join('')}</select></label>
      ${slotPicker(f.vslot)}<p class="muted">${t('fo.moveNote')}</p></details>` : ''}
    ${inv ? `<button class="btn ghost block" data-act="open-invoice" data-id="${esc(inv.id)}">${icon('invoice', 18)}<span>${t('inv.open')}</span></button>` : `
    <form class="form" data-form="file" id="fform" data-id="${esc(f.id)}">
      <label>${t('u.fileName')}<input name="name" value="${esc(f.name)}" maxlength="200" required ${dis}></label>
      <div class="two">
        <label>${t('fl.type')}<select name="type" ${dis}>${Object.keys(TYPES).map(k => `<option value="${k}" ${k === f.type ? 'selected' : ''}>${typeLabel(k)}</option>`).join('')}</select></label>
        <label>${t('fl.expiry')}<input type="date" name="expiry" value="${esc(f.expiry || '')}" ${dis}></label>
      </div>
      <div class="two">${ptypeFields(f, dis)}</div>
      ${staffHidden('note') ? '' : `<label>${t('fl.note')}<input name="note" value="${esc(f.note || '')}" maxlength="2000" placeholder="${ro ? '' : t('fl.note.ph')}" ${dis}></label>`}
    </form>`}`,
    foot: `${isAdmin() ? `<button type="button" class="icon-btn danger" data-act="del-file" data-id="${esc(f.id)}" title="${t('btn.delete')}">${icon('trash', 17)}</button>` : ''}
      <button type="button" class="icon-btn" data-act="dl-file" title="${t('fl.download')}">${icon('download', 17)}</button>
      ${convOk(f) ? `<button type="button" class="btn ghost sm" data-act="conv-file" data-id="${esc(f.id)}">${icon('download', 16)}<span>${t('cv.title')}</span></button>` : ''}
      ${canEdit() && !isStaff() && !inv && aeReadable(f) ? `<button type="button" class="btn ghost sm" data-act="ae-file" data-id="${esc(f.id)}" title="${t('ae.file')}">${icon('wand', 16)}<span>${t('ae.file')}</span></button>` : ''}
      ${canEdit() && !isStaff() && f.aib ? `<button type="button" class="btn danger-ghost sm" data-act="ae-undo" data-b="${esc(f.aib)}" data-id="${esc(f.id)}">${icon('history', 16)}<span>${t('ae.undo')}</span></button>` : ''}
      ${S.store.kind === 'cloud' && canEdit() && !isStaff() ? `<button type="button" class="btn ghost sm sh-btn" data-act="share-link" title="${t('sh.copy')}" aria-label="${t('sh.copy')}">${icon('link', 16)}<span>${t('sh.copy')}</span></button>
      <button type="button" class="btn ghost sm sh-btn" data-act="share-stop" id="shStop" title="${t('sh.stop')}" aria-label="${t('sh.stop')}" ${f.shared ? '' : 'style="display:none"'}>${icon('unlink', 16)}<span>${t('sh.stop')}</span></button>` : ''}
      ${navigator.share ? `<button type="button" class="icon-btn" data-act="share-file" title="${t('fl.share')}">${icon('share', 17)}</button>` : ''}
      <span class="sp"></span>${inv ? '' : `<button class="btn primary" type="submit" form="fform" data-need="edit">${t('fl.saveChanges')}</button>`}` });
  let blob;
  try { blob = await S.store.getBlob(id); }
  catch (e) { const pv = $('#preview'); if (pv && cur?.f.id === id) pv.innerHTML = `<p class="sh-text">${t('fl.noContent')}</p>`; throw e; }
  if (cur?.f.id !== id) return;
  const pv = $('#preview'); if (!pv) return;
  if (!blob) { pv.innerHTML = `<p class="sh-text">${t('fl.noContent')}</p>`; return; }
  // v4.5.1 security: a "PDF" is always shown from a blob typed as PDF, so a file of another type renamed to .pdf
  // (e.g. HTML) can never run inside the app; download / share still use the original blob
  cur.blob = blob; cur.url = objUrl(isPdf(f) && !isImage(f) ? new Blob([blob], { type: 'application/pdf' }) : blob);
  // v5.2: images and PDFs open in the app's own viewer (full quality, zoom, pages); the sheet shows a calm preview
  pv.innerHTML = isImage(f) ? `<button class="pv-open" data-act="file-view" aria-label="${esc(t('sec.view') + ': ' + f.name)}"><img src="${cur.url}" alt="${esc(f.name)}"><span class="btn primary sm">${icon('eye', 16)}<span>${t('sec.view')}</span></span></button>`
    : isPdf(f) ? `<button class="pv-open pv-pdf" data-act="file-view" aria-label="${esc(t('sec.view') + ': ' + f.name)}">${ftBadge(f, 34)}<b><bdi>${esc(f.name)}</bdi></b><small>${t('sec.viewHint')}</small><span class="btn primary">${icon('eye', 17)}<span>${t('sec.view')}</span></span></button>`
      : `<div class="nopv">${ftBadge(f, 30)}<p>${t('fl.noPreview')}</p></div>`;
}
/** v5.2 insurance type of a file: automatic from its folder ('' = no tag) or chosen; Non-Motor kind likewise */
function ptypeFields(f, dis) {
  const autoK = kindOf({ ...f, ptype: '' }), autoN = nmKindOf({ ...f, ptype: 'nonmotor', nmtype: '' });
  const kOpts = opt('', t('fl.ptypeAuto', { x: autoK ? KIND_LABEL[autoK] : t('fl.ptypeNone') }), f.ptype || '') + ['motor', 'nonmotor', 'prb'].map(k => opt(k, KIND_LABEL[k], f.ptype || '')).join('');
  const nOpts = opt('', t('fl.ptypeAuto', { x: t('nm.' + autoN) }), f.nmtype || '') + NMTYPES.map(k => opt(k, t('nm.' + k), f.nmtype || '')).join('');
  return `<label>${t('fl.ptype')}<select name="ptype" ${dis}>${kOpts}</select></label><label>${t('fl.nmtype')}<select name="nmtype" ${dis}>${nOpts}</select></label>`;
}
/** v4: the 9 folders a file can go into */
function slotPicker(cur) {
  return `<div class="fpick">${FILE_SLOTS.map(s => `<button type="button" role="radio" aria-checked="${cur === s}" class="${cur === s ? 'on' : ''}" data-act="mv-slot" data-slot="${s}">
    <span class="fp-ico">${icon(VSLOT[s].icon, 18)}</span><b>${iso(VSLOT[s].th)}</b><small>${t('vs.' + s)}</small></button>`).join('')}</div>`;
}
/** Moves the open file (the user confirms) into a folder of one of its customer's vehicles */
async function moveCur(slot) {
  const f = cur?.f; if (!f) return;
  let v = vehById($('#mvVeh')?.value || f.vehicleId);
  if (!v) return toast(t('su.pick'), 'err');
  if (f.vehicleId === v.id && f.vslot === slot) return;
  if (!await confirmBox(t('fo.moveQ', { x: esc(f.name), y: `${esc(vehLabel(v))} · ${slotName(slot)}` }), t('fo.move'), false)) return;
  const real = await realVehicle(v, f.customerId);
  if (v.legacy) putRec('vehicle', real);
  putRec('file', await S.store.moveFile(f.id, { vehicleId: real.id, slot }));
  softDraw(); toast(t('fo.moved', { x: slotName(slot) }));
}
function download(blob, name) {
  const a = document.createElement('a'); a.href = objUrl(blob); a.download = name; document.body.append(a); a.click(); a.remove();
}
/* ---------- share ONE file by link (v3.2) ---------- */
/**
 * The backend makes only this file "anyone with the link: viewer". The copy is started inside the tap
 * (ClipboardItem with a promise), so it also works on iPhone; the link is only copied once sharing worked.
 */
async function shareLink(f) {
  const p = S.store.shareFile(f.id).then(r => r.link);
  let copied = false;
  if (window.ClipboardItem && navigator.clipboard?.write) {
    try { await navigator.clipboard.write([new ClipboardItem({ 'text/plain': p.then(l => new Blob([l], { type: 'text/plain' })) })]); copied = true; } catch { }
  }
  const link = await p;   // a failed share throws here (the error is shown); nothing that does not work was copied
  if (!copied) try { await navigator.clipboard.writeText(link); copied = true; } catch { }
  markShared(f.id, true);
  if (copied) toast(t('sh.copied'));
  else linkSheet(link);
}
function linkSheet(link) {
  if (viewerOpen() && !viewerDocked()) closeViewer();   // v5.2: never under the full-screen viewer
  sheet({ title: t('sh.title'), cls: 'small', body: `<p class="sh-text">${t('sh.manual')}</p><div class="form"><label class="fld"><input id="shLink" value="${esc(link)}" readonly dir="ltr"></label></div><p class="muted">${t('sh.note')}</p>`,
    foot: `<span class="sp"></span><button class="btn ghost" data-act="close-sheet">${t('btn.close')}</button><button class="btn primary" data-act="copy-link">${icon('link', 17)}<span>${t('sh.copyBtn')}</span></button>` });
}
async function copyLink() {
  const el = $('#shLink'); if (!el) return;
  try { await navigator.clipboard.writeText(el.value); }
  catch { el.select(); document.execCommand?.('copy'); }
  toast(t('sh.copied'));
}
async function stopShare(f) {
  const x = await S.store.unshareFile(f.id);
  markShared(f.id, !!x?.shared);
  toast(t('sh.stopped'));
}
/** Updates the file window and the tiles without loading everything again */
function markShared(id, on) {
  const f = S.files.find(x => x.id === id); if (f) f.shared = on;
  if (cur?.f.id === id) { const a = $('#shStop'), b = $('#shState'); if (a) a.style.display = on ? '' : 'none'; if (b) b.style.display = on ? '' : 'none'; }
  for (const tb of $$(`.tile[data-id="${CSS.escape(id)}"] .thumb`)) {
    tb.querySelector('.link-flag')?.remove();
    if (on) tb.insertAdjacentHTML('beforeend', linkFlag());
  }
}

async function shareBlob(blob, name) {
  const file = new File([blob], name, { type: blob.type });
  try {
    if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title: name });
    else download(blob, name);
  } catch (e) { if (e.name !== 'AbortError') download(blob, name); }
}

/* ---------- invoices ---------- */
let curInv = null;
function invoiceSheet(id) {
  const inv = S.invoices.find(i => i.id === id); if (!inv) return;
  const c = cust(inv.customerId);
  const local = S.store.kind === 'local';
  curInv = { id, blob: null };
  sheet({ title: `<span dir="ltr">${esc(inv.no)}</span>`, sub: `${esc(c?.name || inv.cust?.name || '')} · ${fmtDay(inv.issue)}`, cls: 'wide',
    body: `<section class="inv-sum">
      <div><small>${t('inv.total')}</small><b class="amt">${baht(inv.t?.total || 0)}</b></div>
      <div class="r">${invPill(inv.status)}${inv.status !== 'paid' ? `<small>${t('inv.bal')} ${baht(inv.t?.bal || 0)}</small>` : ''}</div></section>
      <div class="inv-pv-wrap"><div class="inv-pv">${invoiceHtml(inv, S.company || {}, dfmt())}</div></div>
      ${local ? `<p class="note">${icon('info', 15)}<span>${t('inv.localNote')}</span></p>` : `<p class="muted">${t('inv.savedIn', { x: inv.vehicleId ? `${esc(vehById(inv.vehicleId)?.plate || '')} · ${slotName('4')}` : iso(FOLDER.pay.th) })}</p>`}`,
    foot: `${c ? `<button class="icon-btn" data-act="open-customer" data-id="${esc(c.id)}" title="${t('inv.openCustomer')}">${icon('users', 17)}</button>` : ''}
      ${inv.status !== 'paid' ? `<button class="btn ghost" data-act="inv-paid" data-need="edit" data-id="${esc(id)}">${icon('check', 17)}<span>${t('inv.markPaid')}</span></button>` : ''}
      <span class="sp"></span>
      ${local ? `<button class="btn primary" data-act="inv-print" data-id="${esc(id)}">${icon('download', 18)}<span>${t('inv.print')}</span></button>`
        : `<button class="btn primary" data-act="inv-share" id="invShare" disabled>${icon(navigator.share ? 'share' : 'download', 18)}<span>${t(navigator.share ? 'inv.share' : 'inv.download')}</span></button>`}` });
  if (!local) S.store.getBlob(id).then(b => { if (curInv?.id !== id) return; curInv.blob = b; const sb = $('#invShare'); if (sb) sb.disabled = false; }).catch(handleError);
}
function printInvoice(inv) {
  const root = $('#print-root');
  root.innerHTML = `<style>${INVOICE_CSS}</style>${invoiceHtml(inv, S.company || {}, dfmt())}`;
  document.body.classList.add('printing');
  setTimeout(() => { window.print(); setTimeout(() => { document.body.classList.remove('printing'); root.innerHTML = ''; }, 500); }, 300);
}

/* ---------- company details (admin) ---------- */
let CO = null;
async function companySheet() {
  CO = { logo: null, remove: false };
  const co = S.company || await S.store.getSettings();
  S.company = co;
  const ro = !isAdmin(), dis = ro ? 'disabled' : '';
  const f = (k, label, attrs = '') => `<label class="fld"><span class="fl">${label}</span><input name="${k}" value="${esc(co[k] || '')}" ${attrs} ${dis}></label>`;
  const ta = (k, label) => `<label class="fld"><span class="fl">${label}</span><textarea name="${k}" rows="3" ${dis}>${esc(co[k] || '')}</textarea></label>`;
  sheet({ title: t('co.title'), sub: ro ? t('co.subRo') : t('co.sub'), cls: 'wide',
    body: `<form class="form" data-form="company" id="coform">
      <div class="logo-row"><span class="logo-box" id="logoBox">${co.logo ? `<img src="${esc(co.logo)}" alt="">` : icon('image', 28)}</span>
        ${ro ? '' : `<div><button type="button" class="btn ghost" data-act="co-logo">${icon('gallery', 17)}<span>${t('co.logo')}</span></button>${co.logo ? `<button type="button" class="btn danger-ghost" data-act="co-logo-rm">${t('co.logoRm')}</button>` : ''}</div>`}</div>
      <div class="fgrid">${f('name', t('co.name'), 'maxlength="160"')}${f('nameEn', t('co.nameEn'), 'maxlength="160"')}${f('phone', t('co.phone'), 'inputmode="tel"')}${f('email', t('co.email'), 'type="email"')}${f('taxId', t('co.tax'), 'inputmode="numeric"')}${f('prefix', t('co.prefix'), 'maxlength="8" autocapitalize="characters"')}</div>
      ${ta('address', t('co.address'))}${ta('bank', t('co.bank'))}${ta('footer', t('co.footer'))}
    </form>`,
    foot: ro ? `<span class="sp"></span><button class="btn ghost" data-act="close-sheet">${t('btn.close')}</button>` : `<span class="sp"></span><button type="button" class="btn ghost" data-act="close-sheet">${t('btn.cancel')}</button><button class="btn primary" type="submit" form="coform">${t('btn.save')}</button>` });
}
async function pickLogo() {
  const [file] = await pickFiles({ accept: 'image/png,image/jpeg,image/webp', multiple: false });
  if (!file) return;
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, 600 / Math.max(bmp.width, bmp.height));
  const cv = document.createElement('canvas'); cv.width = Math.round(bmp.width * k); cv.height = Math.round(bmp.height * k);
  cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
  const png = file.type === 'image/png';
  const url = cv.toDataURL(png ? 'image/png' : 'image/jpeg', 0.9);
  CO.logo = { mime: png ? 'image/png' : 'image/jpeg', data: url.split(',')[1] };
  CO.remove = false;
  $('#logoBox').innerHTML = `<img src="${url}" alt="">`;
}

/* ---------- Drive folders for existing customers (admin): check first, then create ---------- */
function migrateSheet() {
  sheet({ title: t('mig.title'), sub: t('mig.sub'), cls: 'wide', body: `<p class="note">${icon('info', 15)}<span>${t('mig.explain')}</span></p>
    <ul class="mig-names">${FOLDERS.map(F => `<li><b>${iso(F.th)}</b><small>${t('fo.' + F.slot)}</small></li>`).join('')}</ul><div id="migOut"></div>`,
    foot: `<span class="sp"></span><button class="btn primary" data-act="mig-run" data-dry="1" id="migGo">${t('mig.dry')}</button>` });
}
async function migRun(dry, btn) {
  btn.disabled = true;
  const out = $('#migOut');
  const rows = [];
  let from = 0, total = 0;
  try {
    do {
      out.innerHTML = `<p class="as-tip"><span class="spin sm"></span>${t('mig.working', { a: from, b: total || '…' })}</p>`;
      const r = await S.store.migrate(dry, from);
      total = r.total; rows.push(...r.rows); from = r.next;
    } while (from !== null && document.contains(out));
  } finally { btn.disabled = false; }
  const need = rows.filter(r => r.create.length || r.adopt.length);
  const nCreate = rows.reduce((a, r) => a + r.create.length, 0), nAdopt = rows.reduce((a, r) => a + r.adopt.length, 0), nLoose = rows.reduce((a, r) => a + r.loose, 0);
  out.innerHTML = `<section class="mig-rep">
    <h3>${dry ? t('mig.repDry') : t('mig.repDone')}</h3>
    <div class="mig-k"><div><b>${num(rows.length)}</b><small>${t('mig.kCust')}</small></div><div><b>${num(nCreate)}</b><small>${dry ? t('mig.kCreate') : t('mig.kCreated')}</small></div><div><b>${num(nAdopt)}</b><small>${t('mig.kAdopt')}</small></div><div><b>${num(nLoose)}</b><small>${t('mig.kLoose')}</small></div></div>
    <p class="muted">${t('mig.safe')}</p>
    ${need.length ? `<details ${need.length < 15 ? 'open' : ''}><summary>${t('mig.list', { n: need.length })}</summary><ul class="mig-list">${need.map(r => `<li><b>${esc(r.name)}</b><small>${r.create.length ? t('mig.willCreate', { n: r.create.length }) : ''}${r.adopt.length ? ' · ' + t('mig.willAdopt', { n: r.adopt.length }) : ''}${r.loose ? ' · ' + t('mig.loose', { n: r.loose }) : ''}</small></li>`).join('')}</ul></details>` : `<p>${t('mig.nothing')}</p>`}
  </section>`;
  if (dry && need.length) { btn.dataset.dry = ''; btn.textContent = t('mig.run'); btn.classList.replace('primary', 'danger-solid'); }
  else { btn.dataset.dry = '1'; btn.textContent = t('mig.dry'); btn.classList.replace('danger-solid', 'primary'); }
  if (!dry) reload().catch(() => { });
}

/* ---------- rename existing files (admin, v3.2): list first, then Apply; Undo puts the old names back ---------- */
let RN = null;
function renamePlan() {
  const key = f => f.customerId + '|' + (f.folder || '') + '|' + (f.vehicleId || '') + '|' + (f.vslot || '');
  const taken = {};
  for (const f of S.files) (taken[key(f)] ||= new Set()).add(f.name);
  const rows = [];
  // oldest first: the first file keeps the plain name, later ones get " (2)", " (3)"…
  for (const f of [...S.files].sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))) {
    if (f.invoice || f.cslot) continue;   // invoices keep their number as name; v5.1 customer-level files keep theirs
    if (followsPattern(f.name)) continue;   // v4: names that already follow the pattern are never changed
    const c = cust(f.customerId); if (!c) continue;
    const want = f.vslot ? vehicleFileName({ vehicle: vehById(f.vehicleId), customer: c, slot: f.vslot, ext: extOf(f.name) }) : buildName({ plate: plateFromName(f.name) || plateOnly(c.plate, c.province), customer: c,
      month: monthOf(c.contractDate, c.policyStart, String(f.at || f.createdAt || '').slice(0, 10)), doc: docNameFromOld(f.name, f.folder, f.type), ext: extOf(f.name) });
    const set = taken[key(f)];
    set.delete(f.name);
    const name = uniqueIn(want, set);   // preview only; the backend checks again
    set.add(name);
    if (name !== f.name) rows.push({ id: f.id, cid: c.id, old: f.name, name, on: true });
  }
  return rows;
}
function renameSheet() {
  RN ||= { rows: renamePlan() };
  const rows = RN.rows, n = rows.filter(r => r.on).length;
  const groups = [];
  for (const [i, r] of rows.entries()) { let g = groups.find(x => x.cid === r.cid); if (!g) groups.push(g = { cid: r.cid, items: [] }); g.items.push(i); }
  sheet({ title: t('rn.title'), sub: t('rn.sub'), cls: 'wide', body: `<p class="note">${icon('info', 15)}<span>${t('rn.explain')}</span></p>
    ${rows.length ? `<div class="rn-bar"><b>${t('rn.count', { n: rows.length })}</b><span class="sp"></span><button type="button" class="link" data-act="rn-all" data-on="1">${t('rn.all')}</button><button type="button" class="link" data-act="rn-all" data-on="">${t('rn.none')}</button></div>
    <div class="rn-list">${groups.map(g => `<details ${groups.length <= 15 ? 'open' : ''}><summary>${esc(cust(g.cid)?.name || '—')} <em class="cnt">${num(g.items.length)}</em></summary>
      ${g.items.map(i => `<div class="rn-row"><input type="checkbox" data-rn-on="${i}" ${rows[i].on ? 'checked' : ''} aria-label="${esc(rows[i].old)}">
        <div class="rn-main"><s>${esc(rows[i].old)}</s><input data-rn-name="${i}" value="${esc(rows[i].name)}" maxlength="200" autocomplete="off" aria-label="${t('u.fileName')}"></div></div>`).join('')}</details>`).join('')}</div>`
    : `<p class="sh-text">${t('rn.nothing')}</p>`}`,
    foot: `<button type="button" class="btn danger-ghost" data-act="rn-undo">${icon('history', 17)}<span>${t('rn.undo')}</span></button><span class="sp"></span>
      <button type="button" class="btn ghost" data-act="close-sheet">${t('btn.cancel')}</button>${rows.length ? `<button type="button" class="btn primary" data-act="rn-apply" id="rnGo">${t('rn.apply', { n })}</button>` : ''}` });
  sheetClose = () => { RN = null; };
}
const rnCount = () => { const b = $('#rnGo'); if (b && RN) b.textContent = t('rn.apply', { n: RN.rows.filter(r => r.on).length }); };
function rnReport(lines) {
  sheet({ title: t('rn.title'), sub: t('rn.report'), cls: 'small', body: lines.filter(Boolean).map(l => `<p class="sh-text">${l}</p>`).join('') + `<p class="muted">${t('rn.safe')}</p>`,
    foot: `<button type="button" class="btn danger-ghost" data-act="rn-undo">${icon('history', 17)}<span>${t('rn.undo')}</span></button><span class="sp"></span><button class="btn primary" data-act="close-sheet">${t('btn.close')}</button>` });
}
async function renameApply() {
  const rows = RN?.rows.filter(r => r.on && r.name.trim() && r.name !== r.old) || [];
  if (!rows.length) return toast(t('rn.pick'), 'err');
  const keep = RN;
  if (!await confirmBox(t('rn.confirm', { n: rows.length }), t('rn.apply', { n: rows.length }), false)) { RN = keep; return renameSheet(); }
  RN = null;
  const batch = 'rn' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const queue = rows.map(r => ({ id: r.id, name: r.name.trim() }));
  let ok = 0, same = 0, bad = 0, sent = 0, tries = 0, failed = null;
  sheet({ title: t('rn.title'), cls: 'small', body: `<p class="as-tip" id="rnProg"><span class="spin sm"></span>${t('rn.working', { a: 0, b: rows.length })}</p>` });
  try {
    while (queue.length && tries++ < rows.length + 20) {
      const chunk = queue.splice(0, 40);
      const r = await S.store.renameFiles(batch, chunk);
      for (const x of r.rows) {
        if (x.status === 'later') { queue.push(chunk.find(c => c.id === x.id)); continue; }
        sent++;
        if (x.status === 'ok') ok++; else if (x.status === 'same') same++; else bad++;
      }
      const pg = $('#rnProg'); if (pg) pg.innerHTML = `<span class="spin sm"></span>${t('rn.working', { a: sent, b: rows.length })}`;
    }
  } catch (e) { failed = e; }
  await reload().catch(() => { });
  rnReport([t('rn.done', { n: ok }), same ? t('rn.same', { n: same }) : '', bad + queue.length ? t('rn.err', { n: bad + queue.length }) : '']);
  if (failed) throw failed;
}
async function renameUndo() {
  if (!await confirmBox(t('rn.undoQ'), t('rn.undo'), false)) return;
  RN = null;
  sheet({ title: t('rn.undo'), cls: 'small', body: `<p class="as-tip"><span class="spin sm"></span>${t('rn.undoing')}</p>` });
  let done = 0, skipped = 0, r, guard = 0;
  try {
    do { r = await S.store.renameUndo(); done += r.done; skipped += r.skipped; } while (r.more && (r.done || r.skipped) && guard++ < 50);
  } finally {
    await reload().catch(() => { });
    sheet({ title: t('rn.undo'), sub: t('rn.report'), cls: 'small', body: `<p class="sh-text">${done || skipped ? t('rn.undone', { n: done }) : t('rn.undoNone')}</p>${skipped ? `<p class="sh-text">${t('rn.undoSkip', { n: skipped })}</p>` : ''}`,
      foot: `<span class="sp"></span><button class="btn primary" data-act="close-sheet">${t('btn.close')}</button>` });
  }
}

/* ---------- move existing files into the new folders (admin, one-time tool, v4) ---------- */
/*
 * Preview first: file -> from -> to plate / month / folder, editable, with tick boxes. "Apply" per customer, in small
 * batches. Only MOVES (never deletes or changes a file). Names that follow the pattern stay; others get a pattern name.
 * A row without a plate is NOT moved until a plate is chosen. "Undo last move" puts the last batch back.
 */
let MV = null;
const fromLabel = r => r.from ? iso(FOLDER[r.from].th) : 'ไม่ระบุ';
function movePlanAll() {
  return S.customers.map(c => ({ cid: c.id, rows: movePlan(c, S.files, S.vehicles, S.invoices) })).filter(g => g.rows.length);
}
function mvRowName(r) { if (!r.nameEdited) r.name = r.plate && r.slot ? moveName(r, cust(r.cid)) : r.old; return r.name; }
function moveSheet() {
  MV ||= { groups: movePlanAll() };
  const total = MV.groups.reduce((a, g) => a + g.rows.length, 0);
  sheet({ title: t('mv.title'), sub: t('mv.sub'), cls: 'xwide', body: `<p class="note">${icon('info', 15)}<span>${t('mv.explain')}</span></p>
    ${total ? `<div class="rn-bar"><b>${t('mv.count', { n: total })}</b></div>
    <div class="rn-list mv-list">${MV.groups.map((g, gi) => {
      const c = cust(g.cid), plates = [...new Set(vehOf(c).map(v => v.plate).filter(Boolean))];
      const ok = g.rows.filter(r => r.on && !r.done && r.plate && r.slot && r.ym).length;
      for (const v of g.det?.vehicles || []) if (!plates.includes(v.plate)) plates.push(v.plate);
      const dv = g.det?.vehicles || [];
      return `<details ${MV.groups.length <= 8 || g.det || g.detecting ? 'open' : ''} data-g="${gi}"><summary>${esc(c?.name || '—')} <em class="cnt">${num(g.rows.length)}</em></summary>
        <datalist id="mvp${gi}">${plates.map(p => `<option value="${esc(p)}">`).join('')}</datalist>
        <div class="mv-det">
          ${g.detecting ? `<p class="as-tip" id="mvDet${gi}"><span class="spin sm"></span>${t('mv.detecting', { a: g.detecting.a, b: g.detecting.b })}</p>`
            : `<button type="button" class="btn ghost sm" data-act="mv-detect" data-g="${gi}">${icon('wand', 15)}<span>${t(g.det ? 'mv.detectAgain' : 'mv.detect')}</span></button>${aiOn() ? '' : `<small class="muted">${t('mv.noAi')}</small>`}`}
          ${g.det ? `<p class="note">${icon('car', 15)}<span>${t('mv.detected', { n: dv.length })} ${t('mv.detNote')}</span></p>
            ${dv.map(v => { const n = g.rows.filter(r => r.det === v.key).length; return `<label class="mv-dv ${v.on ? '' : 'off'}" data-g="${gi}" data-k="${esc(v.key)}">
              <input type="checkbox" data-mvd-on ${v.on ? 'checked' : ''} aria-label="${esc(v.plate)}">
              <b dir="ltr">${esc(v.plate)}</b><input type="month" data-mvd-ym value="${esc(v.ym)}" aria-label="${t('vh.month')}">
              <small>${t('mv.srcFrom')}: ${v.src.map(s => t('mv.src.' + s)).join(', ')}${v.data.vin ? ` · <bdi dir="ltr">${esc(v.data.vin)}</bdi>` : ''}</small><em class="cnt">${t('mv.files', { n })}</em></label>`; }).join('')}` : ''}
        </div>
        ${g.rows.map((r, ri) => `<div class="rn-row mv-row ${r.done ? 'done' : ''} ${!r.plate || !r.slot ? 'need' : ''}" data-g="${gi}" data-r="${ri}">
          <input type="checkbox" data-mv-on ${r.on ? 'checked' : ''} ${r.done ? 'disabled' : ''} aria-label="${esc(r.old)}">
          <div class="rn-main">
            <s>${esc(r.old)}</s><small class="mv-from">${t('mv.from')}: ${fromLabel(r)}${r.src ? ` · ${t('mv.plateBy.' + r.src)}` : ''}</small>
            <div class="mv-to">
              <label>${t('cf.plate')}<input data-mv="plate" list="mvp${gi}" value="${esc(r.plate)}" placeholder="${esc(t('su.choose'))}" maxlength="40"></label>
              <label>${t('vh.month')}<input type="month" data-mv="ym" value="${esc(r.ym)}"></label>
              <label>${t('fo.choose')}<select data-mv="slot">${opt('', t('su.choose'), r.slot)}${FILE_SLOTS.map(s => opt(s, VSLOT[s].th, r.slot)).join('')}</select></label>
            </div>
            <input data-mv="name" value="${esc(mvRowName(r))}" maxlength="200" ${r.keep ? 'readonly' : ''} aria-label="${t('u.fileName')}">
            ${r.done ? `<p class="ai-line ok">${icon('check', 14)}${t('mv.moved')}</p>` : !r.plate || !r.slot ? `<p class="ai-line err">${icon('alert', 14)}${t('mv.choose')}</p>` : r.keep ? `<small class="muted">${t('mv.keepName')}</small>` : ''}
          </div></div>`).join('')}
        <div class="sh-actions"><span class="sp"></span><button type="button" class="btn primary sm" data-act="mv-apply" data-g="${gi}" ${ok ? '' : 'disabled'}>${t('mv.apply', { n: ok })}</button></div>
      </details>`;
    }).join('')}</div>` : `<p class="sh-text">${t('mv.nothing')}</p>`}`,
    foot: `<button type="button" class="btn danger-ghost" data-act="mv-undo">${icon('history', 17)}<span>${t('mv.undo')}</span></button>
      <button type="button" class="btn ghost" data-act="mv-old">${icon('folder', 17)}<span>${t('mv.old')}</span></button><span class="sp"></span>
      <button type="button" class="btn ghost" data-act="close-sheet">${t('btn.close')}</button>` });
  sheetClose = () => { MV = null; };
}
/**
 * v4.1 "Detect vehicles automatically" for one customer: plates and months from pattern file names, the customer's
 * details, existing vehicles and (AI on) the policy PDFs that have no plate in their name. Only a preview: nothing is
 * created or moved before Apply. A file with no plate anywhere stays "please choose".
 */
async function detectFor(gi) {
  const g = MV?.groups[gi]; if (!g || g.detecting) return;
  const c = cust(g.cid);
  const files = S.files.filter(f => g.rows.some(r => r.id === f.id));
  const ai = g.ai ||= {};
  const toRead = aiOn() ? files.filter(f => !ai[f.id] && needsAiRead(f, g.rows.find(r => r.id === f.id)?.slot)) : [];
  g.detecting = { a: 0, b: toRead.length };
  moveSheet();
  for (const f of toRead) {
    if (MV?.groups[gi] !== g) return;   // the sheet was closed
    try {
      const blob = await S.store.getBlob(f.id);
      const file = new File([blob], f.name, { type: blob.type || f.mime || 'application/pdf' });
      const n = normalize(await S.store.aiExtract(await prepare([file])));
      const own = docKind(n, slotFromAi(n) || '1').kind;
      ai[f.id] = { ...n.values, _own: own === 'prb' || own === 'nonmotor' ? composeVehicle([{ n, slot: slotFromAi(n) || '1' }]) : null };
    } catch (e) { ai[f.id] = e.code === 'ai_cancel' ? { skipped: true } : { failed: true }; }   // no reading: stays "please choose"
    g.detecting.a++;
    const p = $(`#mvDet${gi}`); if (p) p.innerHTML = `<span class="spin sm"></span>${t('mv.detecting', { a: g.detecting.a, b: g.detecting.b })}`;
  }
  if (MV?.groups[gi] !== g) return;
  g.detecting = null;
  g.det = detectVehicles(c, files, S.vehicles, ai);
  for (const r of g.rows) {
    if (r.done || r.touched) continue;
    const k = g.det.assign[r.id], v = g.det.vehicles.find(x => x.key === k);
    r.det = k || ''; r.src = !k ? '' : plateFromName(r.old) ? 'name' : 'ai';
    r.plate = v ? v.plate : ''; if (v) r.ym = v.ym;
    r.on = true; r.nameEdited = false;
  }
  moveSheet();
}
/** After a detected vehicle was ticked / its month changed: its rows follow, without drawing the list again */
function mvSyncRows(gi) {
  const g = MV?.groups[gi]; if (!g) return;
  for (const el of $$(`.mv-row[data-g="${gi}"]`)) {
    const r = g.rows[+el.dataset.r];
    el.querySelector('[data-mv-on]').checked = r.on;
    el.querySelector('[data-mv="ym"]').value = r.ym;
    const n = el.querySelector('[data-mv="name"]'); if (n && !r.nameEdited) n.value = mvRowName(r);
  }
  const b = $(`[data-act="mv-apply"][data-g="${gi}"]`), ok = g.rows.filter(x => x.on && !x.done && x.plate && x.slot && x.ym).length;
  if (b) { b.disabled = !ok; b.textContent = t('mv.apply', { n: ok }); }
}
async function moveApply(gi) {
  const g = MV?.groups[gi]; if (!g) return;
  const c = cust(g.cid);
  const rows = g.rows.filter(r => r.on && !r.done && r.plate && r.slot && r.ym);
  if (!rows.length) return toast(t('mv.choose'), 'err');
  const skipped = g.rows.filter(r => r.on && !r.done).length - rows.length;
  if (!await confirmBox(t('mv.confirm', { n: rows.length, x: esc(c.name) }) + (skipped ? ' ' + t('mv.skipped', { n: skipped }) : ''), t('mv.apply', { n: rows.length }), false)) return moveSheet();
  const keep = MV;
  sheet({ title: t('mv.title'), cls: 'small', body: `<p class="as-tip" id="mvProg"><span class="spin sm"></span>${t('mv.working', { a: 0, b: rows.length })}</p>` });
  sheetClose = () => { MV = null; };
  MV = keep;
  let ok = 0, bad = 0, failed = null;
  try {
    // 1) the vehicles (plate + month): an existing one, else made now (the old single plate brings its data along)
    const vid = {};
    for (const r of rows) {
      const k = plateKey(r.plate) + '|' + r.ym;
      if (vid[k]) continue;
      const have = vehOf(c).find(v => !v.legacy && plateKey(v.plate) === plateKey(r.plate) && v.ym === r.ym);
      if (have) { vid[k] = have.id; continue; }
      const L = vehOf(c).find(v => v.legacy && plateKey(v.plate) === plateKey(r.plate));
      const data = { customerId: c.id, ym: r.ym, plate: plateOnly(r.plate) };
      if (L && L.ym === r.ym) for (const f of VFIELDS) if (L[f] && f !== 'plate') data[f] = L[f];
      // v4.1: what "Detect vehicles" read (chassis no., dates, insurer… from the policy PDFs)
      const D = g.det?.vehicles.find(x => x.key === plateKey(r.plate));
      if (D) for (const f of VFIELDS) if (D.data[f] && !data[f] && f !== 'plate') data[f] = D.data[f];
      const v = await S.store.saveVehicle(data);
      S.vehicles.push(v);
      vid[k] = v.id;
    }
    // 2) move, a few files per request (the backend has a 6-minute limit)
    const batch = 'mv' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    const queue = rows.map(r => ({ r, item: { id: r.id, vehicleId: vid[plateKey(r.plate) + '|' + r.ym], slot: r.slot, name: r.keep ? '' : (r.name || '').trim() } }));
    let tries = 0;
    while (queue.length && tries++ < rows.length + 20) {
      const chunk = queue.splice(0, 10);
      const res = await S.store.moveNew(batch, chunk.map(x => x.item));
      for (const x of res.rows) {
        const q = chunk.find(y => y.item.id === x.id);
        if (x.status === 'later') { queue.push(q); continue; }
        if (x.status === 'ok' || x.status === 'same') { ok++; q.r.done = true; } else bad++;
      }
      const pg = $('#mvProg'); if (pg) pg.innerHTML = `<span class="spin sm"></span>${t('mv.working', { a: ok + bad, b: rows.length })}`;
    }
  } catch (e) { failed = e; }
  await reload().catch(() => { });
  MV = { groups: movePlanAll() };
  sheet({ title: t('mv.title'), sub: t('rn.report'), cls: 'small', body: `<p class="sh-text">${t('mv.done', { n: ok })}</p>${bad ? `<p class="sh-text">${t('mv.err', { n: bad })}</p>` : ''}<p class="muted">${t('mv.safe')}</p>`,
    foot: `<button type="button" class="btn danger-ghost" data-act="mv-undo">${icon('history', 17)}<span>${t('mv.undo')}</span></button><span class="sp"></span><button class="btn primary" data-act="move-tool">${t('mv.back')}</button>` });
  if (failed) throw failed;
}
async function moveUndo() {
  if (!await confirmBox(t('mv.undoQ'), t('mv.undo'), false)) return moveSheet();
  MV = null;
  sheet({ title: t('mv.undo'), cls: 'small', body: `<p class="as-tip"><span class="spin sm"></span>${t('mv.undoing')}</p>` });
  let done = 0, skipped = 0, r, guard = 0;
  try {
    do { r = await S.store.moveUndo(); done += r.done; skipped += r.skipped; } while (r.more && (r.done || r.skipped) && guard++ < 50);
  } finally {
    await reload().catch(() => { });
    sheet({ title: t('mv.undo'), sub: t('rn.report'), cls: 'small', body: `<p class="sh-text">${done || skipped ? t('mv.undone', { n: done }) : t('rn.undoNone')}</p>${skipped ? `<p class="sh-text">${t('mv.undoSkip', { n: skipped })}</p>` : ''}`,
      foot: `<span class="sp"></span><button class="btn primary" data-act="move-tool">${t('mv.back')}</button>` });
  }
}
/** The old 01_… 04_ folders: the empty ones can be deleted by the owner in Drive (the app never deletes them) */
async function oldFoldersSheet() {
  sheet({ title: t('mv.old'), cls: 'wide', body: `<p class="as-tip"><span class="spin sm"></span>${t('team.loading')}</p>` });
  const list = await S.store.oldFolders();
  const empty = list.filter(x => !x.items), full = list.length - empty.length;
  const cloud = S.store.kind === 'cloud';
  sheet({ title: t('mv.old'), sub: t('mv.oldSub', { n: empty.length }), cls: 'wide', body: `<p class="note">${icon('info', 15)}<span>${t('mv.oldExplain')}</span></p>
    ${empty.length ? `<div class="team-list">${empty.map((x, i) => `<div class="team-row" style="--i:${Math.min(i, 10)}"><span class="ava dv-ava">${icon('folder', 17)}</span>
      <span class="tmain"><b>${iso(x.name)}</b><small>${esc(x.customer || '')}</small></span>
      ${cloud ? `<a class="icon-btn sm" href="https://drive.google.com/drive/folders/${encodeURIComponent(x.id)}" target="_blank" rel="noopener" title="${t('set.folder')}">${icon('external', 15)}</a>` : ''}</div>`).join('')}</div>` : `<p class="sh-text">${t('mv.oldNone')}</p>`}
    ${full ? `<p class="muted">${t('mv.oldFull', { n: full })}</p>` : ''}`,
    foot: `<span class="sp"></span><button class="btn primary" data-act="move-tool">${t('mv.back')}</button>` });
}

/* ---------- restore original file names (admin, v4.2) ---------- */
/*
 * Preview first: per customer, current name -> old name (the name before the FIRST change by the rename / move tools),
 * editable, tick boxes, "name only" or "name + previous folder". Back = nothing changes. Apply in small batches with a
 * progress bar; a previous folder that no longer exists is never re-created (name only + a message). Undo restore.
 */
/*
 * v5.3 "Check month folders" (admin): read only. Lists the vehicle records whose month folder is not the month of
 * their coverage start (policyStart), computed in the app from the loaded vehicles (monthMismatches). Nothing moves
 * until Move on ONE row (confirmed): vehicleMonthMove moves only that plate folder; Undo puts it back.
 */
let MC = null;
function monthCheckSheet() {
  const rows = monthMismatches(S.customers, S.vehicles);
  MC = { rows, done: {} };
  drawMonthCheck();
}
function drawMonthCheck() {
  if (!MC) return;
  const { rows, done } = MC;
  const pill = (ym, cls = '') => `<em class="${cls}">${esc(ymText(ym))}</em>`;
  sheet({ title: t('mc.title'), sub: t('mc.sub'), cls: 'wide', body: `<p class="note">${icon('info', 15)}<span>${t('mc.explain')}</span></p>
    ${rows.length ? `<div class="rn-bar"><b>${t('mc.count', { n: rows.filter(r => !done[r.vid]).length })}</b></div>
    <div class="mc-list">${rows.map(r => { const d = done[r.vid]; return `<div class="mc-row ${d ? 'done' : ''}">
      <div class="mc-who"><b dir="ltr">${esc(r.plate || '—')}</b><small>${esc(cust(r.cid)?.name || r.cname || '—')}</small></div>
      <div class="mc-ym"><span>${t('mc.now')}</span>${pill(d ? r.want : r.ym)}${d ? '' : `<span class="arr">${icon('chev', 14)}</span><span>${t('mc.want')}</span>${pill(r.want, 'want')}`}</div>
      <div class="mc-act">${d ? `<button type="button" class="btn ghost" data-act="mc-undo" data-vid="${esc(r.vid)}">${icon('history', 16)}<span>${t('mc.undo')}</span></button>`
        : `<button type="button" class="btn primary" data-act="mc-move" data-vid="${esc(r.vid)}">${icon('move', 16)}<span>${t('mc.move')}</span></button>`}</div>
    </div>`; }).join('')}</div>` : `<p class="sh-text">${icon('check', 15)} ${t('mc.none')}</p>`}`,
    foot: `<span class="sp"></span><button type="button" class="btn ghost" data-act="close-sheet">${t('btn.close')}</button>` });
  sheetClose = () => { MC = null; };
}
/** The moved vehicle replaces its old record (same id; new month) */
function mcUpdate(v) { if (!v?.id) return; const i = S.vehicles.findIndex(x => x.id === v.id); if (i >= 0) S.vehicles[i] = { ...S.vehicles[i], ...v }; else S.vehicles.push(v); }
async function monthMove(vid) {
  const keep = MC, r = keep?.rows.find(x => x.vid === vid);
  if (!r || keep.done[vid]) return;
  sheetClose = null;   // the confirm replaces the sheet: keep MC
  const ok = await confirmBox(t('mc.moveQ', { x: `<b dir="ltr">${esc(r.plate)}</b>`, a: `<b>${esc(ymText(r.ym))}</b>`, b: `<b>${esc(ymText(r.want))}</b>` }), t('mc.move'), false);
  MC = keep;
  if (!ok) return drawMonthCheck();
  try {
    const v = await S.store.vehicleMonthMove(vid, r.want);
    mcUpdate(v); keep.done[vid] = { from: r.ym };
    toast(t('mc.moved', { x: ymText(r.want) }), 'ok');
  } catch (e) {
    if (e.code === 'conflict') toast(t('mc.conflict', { x: ymText(r.want) }), 'err'); else handleError(e);
  }
  if (MC === keep) drawMonthCheck();
  refreshAfterMonth();
}
async function monthUndo(vid) {
  const keep = MC, r = keep?.rows.find(x => x.vid === vid), d = keep?.done[vid];
  if (!r || !d) return;
  try {
    const v = await S.store.vehicleMonthUndo(vid);
    mcUpdate(v); delete keep.done[vid];
    toast(t('mc.undone', { x: ymText(d.from) }), 'ok');
  } catch (e) {
    if (e.code === 'undo_unavailable' || e.code === 'conflict') toast(t('mc.undoFail'), 'err'); else handleError(e);
  }
  if (MC === keep) drawMonthCheck();
  refreshAfterMonth();
}
/** The page under the sheet shows the new month (no re-render of the open sheet) */
function refreshAfterMonth() { try { computeStatus(); mount(true); } catch { /* the page redraws on the next change */ } }

let RS = null;
async function restoreSheet() {
  RS = null;
  sheet({ title: t('rs.title'), sub: t('rs.sub'), cls: 'wide', body: `<p class="as-tip"><span class="spin sm"></span>${t('rs.loading')}</p>` });
  const rows = await S.store.restorePlan();
  RS = { rows: rows.map(r => ({ ...r, on: true, back: false, want: r.old })) };
  drawRestore();
}
const rsCount = () => RS ? RS.rows.filter(r => r.on && r.want.trim()).length : 0;
function drawRestore() {
  const rows = RS.rows, groups = [];
  for (const [i, r] of rows.entries()) { let g = groups.find(x => x.cid === r.customerId); if (!g) groups.push(g = { cid: r.customerId, name: cust(r.customerId)?.name || r.customer || '—', items: [] }); g.items.push(i); }
  sheet({ title: t('rs.title'), sub: t('rs.sub'), cls: 'wide', body: `<p class="note">${icon('info', 15)}<span>${t('rs.explain')}</span></p>
    ${rows.length ? `<div class="rn-bar"><b>${t('rs.count', { n: rows.length })}</b><span class="sp"></span><button type="button" class="link" data-act="rs-all" data-on="1">${t('rn.all')}</button><button type="button" class="link" data-act="rs-all" data-on="">${t('rn.none')}</button></div>
    <div class="rn-list">${groups.map(g => `<details ${groups.length <= 15 ? 'open' : ''}><summary>${esc(g.name)} <em class="cnt">${num(g.items.length)}</em></summary>
      ${g.items.map(i => { const r = rows[i]; return `<div class="rn-row rs-row" data-rs="${i}"><input type="checkbox" data-rs-on ${r.on ? 'checked' : ''} aria-label="${esc(r.name)}">
        <div class="rn-main"><s>${esc(r.name)}</s><input data-rs-name value="${esc(r.want)}" maxlength="200" autocomplete="off" aria-label="${t('u.fileName')}">
          <label class="rs-opt">${t('rs.what')}<select data-rs-back>${opt('', t('rs.nameOnly'), r.back ? '1' : '')}${opt('1', t('rs.nameFolder'), r.back ? '1' : '', r.from?.ok ? '' : 'disabled')}</select></label>
          ${r.from ? (r.from.ok ? `<small class="muted">${t('rs.prevFolder', { x: iso(r.from.name) })}</small>` : `<small class="fwarn">${t('rs.folderGone', { x: iso(r.from.name) })}</small>`) : ''}
        </div></div>`; }).join('')}</details>`).join('')}</div>` : `<p class="sh-text">${t('rs.nothing')}</p>`}`,
    foot: `<button type="button" class="btn danger-ghost" data-act="rs-undo">${icon('history', 17)}<span>${t('rs.undo')}</span></button><span class="sp"></span>
      <button type="button" class="btn ghost" data-act="close-sheet">${t('btn.back')}</button>${rows.length ? `<button type="button" class="btn primary" data-act="rs-apply" id="rsGo">${t('rs.apply', { n: rsCount() })}</button>` : ''}` });
  sheetClose = () => { RS = null; };
}
const rsBtn = () => { const b = $('#rsGo'); if (b && RS) { const n = rsCount(); b.textContent = t('rs.apply', { n }); b.disabled = !n; } };
async function restoreApply() {
  const rows = RS?.rows.filter(r => r.on && r.want.trim()) || [];
  if (!rows.length) return toast(t('rn.pick'), 'err');
  const keep = RS;
  if (!await confirmBox(t('rs.confirm', { n: rows.length }), t('rs.apply', { n: rows.length }), false)) { RS = keep; return drawRestore(); }
  RS = null;
  const batch = 'rs' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const queue = rows.map(r => ({ id: r.id, name: r.want.trim(), back: !!r.back }));
  const total = rows.length, byId = Object.fromEntries(rows.map(r => [r.id, r]));
  let ok = 0, moved = 0, same = 0, bad = 0, sent = 0, tries = 0, failed = null;
  const gone = [];
  sheet({ title: t('rs.title'), cls: 'small', body: `<p class="as-tip" id="rsProg"><span class="spin sm"></span>${t('rs.working', { a: 0, b: total })}</p><div class="prog rs-bar"><i id="rsBar" style="width:0%"></i></div>` });
  try {
    while (queue.length && tries++ < total + 20) {
      const chunk = queue.splice(0, 15);
      const r = await S.store.restoreNames(batch, chunk);
      for (const x of r.rows) {
        if (x.status === 'later') { queue.push(chunk.find(c => c.id === x.id)); continue; }
        sent++;
        if (x.status === 'ok') { ok++; if (x.moved) moved++; } else if (x.status === 'same') same++; else bad++;
        if (x.note === 'folder_gone') gone.push(x.name || byId[x.id]?.want);
      }
      const pg = $('#rsProg'); if (pg) pg.innerHTML = `<span class="spin sm"></span>${t('rs.working', { a: sent, b: total })}`;
      const bar = $('#rsBar'); if (bar) bar.style.width = Math.round(sent / total * 100) + '%';
    }
  } catch (e) { failed = e; }
  await reload().catch(() => { });
  sheet({ title: t('rs.title'), sub: t('rn.report'), cls: 'small', body: `<p class="sh-text">${t('rs.done', { n: ok })}</p>
    ${moved ? `<p class="sh-text">${t('rs.moved', { n: moved })}</p>` : ''}${same ? `<p class="sh-text">${t('rn.same', { n: same })}</p>` : ''}
    ${bad + queue.length ? `<p class="sh-text">${t('rn.err', { n: bad + queue.length })}</p>` : ''}
    ${gone.length ? `<p class="note warn">${icon('alert', 15)}<span>${t('rs.goneReport', { n: gone.length })}<br>${gone.map(n => `<bdi>${esc(n)}</bdi>`).join('<br>')}</span></p>` : ''}
    <p class="muted">${t('rs.safe')}</p>`,
    foot: `<button type="button" class="btn danger-ghost" data-act="rs-undo">${icon('history', 17)}<span>${t('rs.undo')}</span></button><span class="sp"></span><button class="btn primary" data-act="close-sheet">${t('btn.close')}</button>` });
  if (failed) throw failed;
}
async function restoreUndo() {
  const keep = RS;
  if (!await confirmBox(t('rs.undoQ'), t('rs.undo'), false)) { RS = keep; return keep ? drawRestore() : undefined; }
  RS = null;
  sheet({ title: t('rs.undo'), cls: 'small', body: `<p class="as-tip"><span class="spin sm"></span>${t('rs.undoing')}</p>` });
  let done = 0, skipped = 0, r, guard = 0;
  try {
    do { r = await S.store.restoreUndo(); done += r.done; skipped += r.skipped; } while (r.more && (r.done || r.skipped) && guard++ < 50);
  } finally {
    await reload().catch(() => { });
    sheet({ title: t('rs.undo'), sub: t('rn.report'), cls: 'small', body: `<p class="sh-text">${done || skipped ? t('rs.undone', { n: done }) : t('rn.undoNone')}</p>${skipped ? `<p class="sh-text">${t('rs.undoSkip', { n: skipped })}</p>` : ''}`,
      foot: `<span class="sp"></span><button class="btn primary" data-act="close-sheet">${t('btn.close')}</button>` });
  }
}

/* ---------- "Edit with AI" (editor, v4.3) ---------- */
/*
 * The AI reads one file (file window) or all files of a customer (case file) again. The app then works out the right
 * folder, vehicle, month and name (always the customer's real name, never the nickname) and, for policies, the
 * vehicle data. PREVIEW: before -> after for every file, everything editable, rows can be unticked; already correct =
 * "OK, no change"; low confidence or AI error = "please choose" (unchanged unless chosen). Back = nothing changes.
 * Only images and PDFs are read, two at a time, with a progress bar and Stop. Save sends small batches; "Undo AI edit"
 * puts back the exact previous state (last 5 batches).
 */
let AE = null;
const aeReadable = f => !f.invoice && !f.cslot && (isImage(f) || isPdf(f));   // v5.1: customer-level files are never moved by AI edit
const aeLoc = f => f.vslot ? `${esc(vehLabel(vehById(f.vehicleId)))} · ${slotName(f.vslot)}` : FOLDER[f.folder] ? iso(FOLDER[f.folder].th) : 'ไม่ระบุ · ' + t('fo.other');
/** the customer's vehicles + the new ones this edit would add */
function aeList() {
  const list = vehOf(AE.cid).map(v => ({ ...v }));
  for (const n of Object.values(AE.newVeh)) list.push({ ...n.data, id: 'N:' + n.key, ym: n.ym, isNew: true });
  return list;
}
const aeVeh = id => aeList().find(v => v.id === id) || null;
function aiEditStart(cid, ids) {
  if (!canEdit()) return toast(t('err.role'), 'err');
  if (!aiOn()) return toast(S.mode === 'local' ? t('ai.localOnly') : t('ai.off'), 'err');
  const files = S.files.filter(f => ids.includes(f.id) && f.customerId === cid);
  if (!files.length) return toast(t('ae.noFiles'), 'err');
  AE = { cid, rows: files.map(f => ({ f, ai: aeReadable(f) ? 'wait' : 'skip', st: f.invoice ? 'invoice' : aeReadable(f) ? 'wait' : 'skip', on: false, pick: { vkey: f.vehicleId || '', slot: f.vslot || '', name: f.name } })), newVeh: {}, vd: {}, stop: false };
  sheet({ title: t('ae.title'), sub: esc(cust(cid)?.name || ''), cls: 'xwide', body: `<div id="aeHead"></div><div id="aeNew"></div><div class="up-list" id="aeList"></div><div id="aeDiff"></div>`,
    foot: `<span class="sp"></span><button type="button" class="btn ghost" data-act="close-sheet">${t('btn.back')}</button><button type="button" class="btn primary" data-act="ae-save" id="aeGo"></button>` });
  sheetClose = () => { if (AE) AE.stop = true; AE = null; };
  drawAiEdit();
  aeQueue();
}
async function aeQueue() {
  const ae = AE;
  const worker = async () => {
    for (;;) {
      if (AE !== ae || ae.stop) return;
      const r = ae.rows.find(x => x.ai === 'wait');
      if (!r) return;
      r.ai = 'busy'; r.since = Date.now(); drawAiEdit();
      try {
        const blob = await S.store.getBlob(r.f.id);
        const file = new File([blob], r.f.name, { type: blob.type || r.f.mime || '' });
        r.n = normalize(await S.store.aiExtract(await prepare([file])));
        r.ai = 'done';
      } catch (e) { r.ai = e.code === 'ai_cancel' ? 'skip' : 'err'; r.err = e.code === 'ai_cancel' ? '' : aiErr(e); }
      if (AE !== ae) return;
      aePlaceAll();
      drawAiEdit();
    }
  };
  await Promise.all([worker(), worker()]);
  if (AE === ae && ae.stop) { for (const r of ae.rows) if (r.ai === 'wait') { r.ai = 'stopped'; r.st = 'skip'; } drawAiEdit(); }
}
/** Every row again, in the fixed order of js/policies.js: the order in which files are read never matters */
function aePlaceAll() {
  const old = AE.newVeh;
  AE.newVeh = {};
  for (const r of AE.rows) if (r.touched && r.pick.vkey.startsWith('N:')) { const k = r.pick.vkey.slice(2); if (old[k]) AE.newVeh[k] ||= { ...old[k], docs: [] }; }
  const done = AE.rows.filter(r => !['wait', 'busy', 'skip', 'stopped'].includes(r.ai) && !r.touched).map(r => ({ r, n: r.n, f: r.f, slot: r.n ? slotFromAi(r.n) : '' })).sort(docRank);
  for (const x of done) aePlace(x.r);
  for (const [k, n] of Object.entries(AE.newVeh)) if (old[k]?.ok) n.ok = true;
}
/** The AI's suggestion for a row (low confidence / error -> "please choose", the row stays as it is) */
function aePlace(r) {
  if (r.ai !== 'done') { r.st = 'choose'; r.on = false; return; }
  const c = cust(AE.cid), s = aiEditSuggest(r.f, c, aeList(), r.n);
  r.sug = s;
  if (s.conf === 'low' || s.conf === 'none') { r.st = 'choose'; r.on = false; return; }
  let vkey = s.vid;
  if (s.add) {
    const key = AE.cid + '|' + plateKey(s.add.plate) + '|' + s.add.ym;
    if (!AE.newVeh[key]) { AE.newVeh[key] = { key, ym: s.add.ym, ok: false, data: {} }; }
    const nv = AE.newVeh[key]; nv.docs = [...(nv.docs || []), { n: r.n, slot: s.slot, nmtype: r.f.nmtype }]; nv.data = { ...composeVehicle(nv.docs), plate: s.add.plate };
    vkey = 'N:' + key;
  }
  r.pick = { vkey, slot: s.slot, name: s.name };
  aeStatus(r);
}
/** 'ok' when the file is already right, else 'change' (ticked) */
function aeStatus(r) {
  const p = r.pick, f = r.f;
  if (!p.vkey || !p.slot) { r.st = 'choose'; r.on = false; return; }
  const same = p.vkey === (f.vehicleId || '') && p.slot === (f.vslot || '') && p.name === f.name;
  r.st = same ? 'ok' : 'change';
  r.on = !same;
}
/** "old -> new" vehicle data from the policies the AI read (existing vehicle records only; the plate never changes) */
function aeDiff() {
  const best = {};
  for (const r of AE.rows) {
    if (!r.n || r.st === 'choose' || r.st === 'skip' || !['1', '2', '3'].includes(r.pick.slot)) continue;
    const v = S.vehicles.find(x => x.id === r.pick.vkey);
    if (!v) continue;
    for (const d of policyDiff(v, r.n, { slot: r.pick.slot, ptype: r.f.ptype, nmtype: r.f.nmtype, motorHere: AE.rows.some(x => x.n && x.pick.vkey === v.id && docKind(x.n, x.pick.slot, x.f).kind === 'motor') })) {
      const k = v.id + '|' + d.key;
      bestDiff(best, k, { ...d, k, label: vehLabel(v) });
    }
  }
  return Object.values(best).map(d => ({ ...d, on: AE.vd[d.k] ?? d.on }));
}
const aeChip = st => `<em class="conf ${{ ok: 'c-hi', change: 'c-mid', choose: 'c-lo', wait: '', skip: '', invoice: '' }[st] || ''}">${t('ae.st.' + st)}</em>`;
function drawAiEdit() {
  if (!AE || !$('#aeList')) return;
  const rows = AE.rows, read = rows.filter(r => !['wait', 'busy'].includes(r.ai)).length, total = rows.length;
  const busy = rows.some(r => r.ai === 'wait' || r.ai === 'busy');
  $('#aeHead').innerHTML = `<p class="note">${icon('wand', 15)}<span>${t('ae.explain')}</span></p>
    ${busy ? `<div class="ae-prog"><p class="as-tip"><span class="spin sm"></span>${t('ae.reading', { a: read, b: total })} <span class="slow-hint">${t('ai.slowHint')}</span></p>
      <div class="prog"><i style="width:${Math.round(read / total * 100)}%"></i></div><button type="button" class="btn ghost sm" data-act="ae-stop" ${AE.stop ? 'disabled' : ''}>${icon('x', 15)}<span>${t('ae.stop')}</span></button></div>` : ''}`;
  // new vehicles (renewal month / new plate): only made when ticked
  const used = new Set(rows.filter(r => r.on).map(r => r.pick.vkey));
  const nv = Object.values(AE.newVeh).filter(n => used.has('N:' + n.key));
  $('#aeNew').innerHTML = nv.length ? `<section class="su-new">${nv.map(n => `<div class="su-card ${n.ok ? 'ok' : ''}" data-aenv="${esc(n.key)}">
    <label class="su-ok"><input type="checkbox" data-aenv-ok ${n.ok ? 'checked' : ''}><b>${icon('car', 15)} ${t(vehOf(AE.cid).some(v => plateKey(v.plate) === plateKey(n.data.plate)) ? 'su.renew' : 'su.newVeh')}</b></label>
    <div class="su-f"><label>${t('cf.plate')}<input value="${esc(n.data.plate || '')}" readonly></label><label>${t('vh.monthFolder')}<input value="${esc(ymText(n.ym))}" readonly></label></div></div>`).join('')}</section>` : '';
  const list = aeList();
  $('#aeList').innerHTML = rows.map((r, i) => {
    const f = r.f, p = r.pick, v = aeVeh(p.vkey);
    const editable = r.st !== 'invoice' && r.st !== 'skip' && r.ai !== 'wait' && r.ai !== 'busy';
    const chgName = p.name !== f.name, chgLoc = p.vkey !== (f.vehicleId || '') || p.slot !== (f.vslot || '');
    return `<div class="up-row ae-row ${r.st}" data-aei="${i}" style="--i:${Math.min(i, 8)}">
      <label class="ae-on"><input type="checkbox" data-ae-on ${r.on ? 'checked' : ''} ${editable ? '' : 'disabled'} aria-label="${esc(f.name)}"></label>
      <div class="up-main">
        <div class="up-top"><small class="su-file">${ftBadge(f, 14, 'sm')} ${esc(f.name)}</small>${r.ai === 'wait' || r.ai === 'busy' ? '' : aeChip(r.st)}</div>
        ${r.ai === 'busy' ? `<p class="ai-line busy"><span class="spin sm"></span>${t('ai.reading')} <span class="elapsed" data-since="${r.since}"></span></p>` : ''}
        ${r.ai === 'err' ? `<p class="ai-line err">${icon('alert', 14)}${esc(r.err)} · ${t('ae.unchanged')}</p>` : ''}
        ${r.ai === 'skip' ? `<p class="hint">${t(f.invoice ? 'ae.invoice' : 'ae.notReadable')}</p>` : ''}${r.ai === 'stopped' ? `<p class="hint">${t('ae.stopped')}</p>` : ''}
        ${r.st === 'choose' && r.ai === 'done' ? `<p class="ai-line err">${icon('alert', 14)}${t('ae.lowConf')}</p>` : ''}
        ${editable ? `<div class="ae-ba">
          <div class="ae-b"><small>${t('ae.before')}</small><b>${esc(f.name)}</b><span>${aeLoc(f)}</span></div>
          <div class="ae-a"><small>${t('ae.after')}</small>
            <input data-ae="name" class="${chgName ? 'chg' : ''}" value="${esc(p.name)}" maxlength="200" aria-label="${t('u.fileName')}">
            <div class="su-grid ae-grid">
              <label>${t('vh.vehicle')}<select data-ae="vkey" class="${chgLoc && p.vkey !== (f.vehicleId || '') ? 'chg' : ''}">${opt('', t('su.choose'), p.vkey)}${list.map(x => opt(x.id, (x.isNew ? t('su.newVeh') + ': ' : '') + vehLabel(x), p.vkey)).join('')}</select></label>
              <label>${t('vh.month')}<input value="${v ? esc(ymText(v.ym)) : '—'}" readonly tabindex="-1"></label>
              <label>${t('fo.choose')}<select data-ae="slot" class="${p.slot !== (f.vslot || '') ? 'chg' : ''}">${opt('', t('su.choose'), p.slot)}${FILE_SLOTS.map(s => opt(s, VSLOT[s].th, p.slot)).join('')}</select></label>
            </div></div></div>` : ''}
      </div></div>`;
  }).join('');
  const d = aeDiff();
  $('#aeDiff').innerHTML = d.length ? `<section class="diff"><h3>${icon('car', 16)}${t('ae.vehData')}</h3><p class="muted">${t('su.diffSub')}</p>${diffRows(d, 'data-aevd')}</section>` : '';
  const go = $('#aeGo');
  if (go) { const n = rows.filter(r => r.on).length + d.filter(x => x.on).length; go.textContent = t('ae.save', { n }); go.disabled = !n || AE.busy; }
}
/** a choice in a row changed */
function aePick(r, k, val) {
  r.touched = true;
  r.pick[k] = val;
  if (k === 'name') { r.nameEdited = true; return; }
  if (!r.nameEdited) { const v = aeVeh(r.pick.vkey); r.pick.name = v && r.pick.slot ? vehicleFileName({ vehicle: v, customer: cust(AE.cid), slot: r.pick.slot, ext: extOf(r.f.name) }) : r.f.name; }
  aeStatus(r);
  drawAiEdit();
}
async function aiEditSave(btn) {
  if (!AE || AE.busy) return;
  const ae = AE, c = cust(ae.cid);
  const rows = ae.rows.filter(r => r.on && r.pick.vkey && r.pick.slot);
  const vd = aeDiff().filter(x => x.on);
  if (!rows.length && !vd.length) return toast(t('ae.nothing'), 'err');
  const nv = [...new Set(rows.map(r => r.pick.vkey).filter(k => k.startsWith('N:')))].map(k => ae.newVeh[k.slice(2)]);
  if (nv.some(n => !n.ok)) { toast(t('su.confirmNew'), 'err'); $('#aeNew')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
  ae.busy = true; ae.stop = true; drawAiEdit();
  const total = rows.length + (vd.length ? 1 : 0);
  sheet({ title: t('ae.title'), cls: 'small', body: `<p class="as-tip" id="aeProg"><span class="spin sm"></span>${t('ae.saving', { a: 0, b: total })}</p><div class="prog rs-bar"><i id="aeBar" style="width:0%"></i></div>` });
  sheetClose = null;
  const batch = 'ai' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  let ok = 0, same = 0, bad = 0, sent = 0, failed = null;
  const prog = () => { const p = $('#aeProg'); if (p) p.innerHTML = `<span class="spin sm"></span>${t('ae.saving', { a: sent, b: total })}`; const b = $('#aeBar'); if (b) b.style.width = Math.round(sent / Math.max(1, total) * 100) + '%'; };
  try {
    // 1) the vehicles this edit needs: a new month / new plate (ticked) or the old single plate becomes a record
    const real = {};
    for (const k of new Set(rows.map(r => r.pick.vkey))) {
      if (k.startsWith('N:')) { const n = ae.newVeh[k.slice(2)]; real[k] = (await S.store.saveVehicle({ customerId: c.id, ym: n.ym, ...n.data })).id; }
      else if (k.startsWith('L:')) real[k] = (await realVehicle(vehById(k), c.id)).id;
      else real[k] = k;
    }
    // 2) files (10 per request) and vehicle data (with the first request)
    const items = rows.map(r => {
      const moved = r.pick.vkey !== (r.f.vehicleId || '') || r.pick.slot !== (r.f.vslot || '');
      return { id: r.f.id, name: r.pick.name !== r.f.name ? r.pick.name.trim() : '', vehicleId: moved ? real[r.pick.vkey] : '', slot: moved ? r.pick.slot : '' };
    });
    const byV = {};
    for (const x of vd) (byV[x.k.split('|')[0]] ||= []).push(x);
    let vehicles = Object.entries(byV).map(([id, list]) => ({ id, fields: fieldsToSave(vehById(id), list) }));
    const queue = items.slice();
    let tries = 0;
    do {
      const chunk = queue.splice(0, 10);
      const res = await S.store.aiEditApply(batch, c.id, chunk, vehicles);
      if (vehicles.length) { sent++; if (res.vehicles.some(x => x.status === 'ok')) ok++; }
      vehicles = [];
      for (const x of res.rows) {
        if (x.status === 'later') { queue.push(chunk.find(y => y.id === x.id)); continue; }
        sent++;
        if (x.status === 'ok') ok++; else if (x.status === 'same') same++; else bad++;
      }
      prog();
    } while (queue.length && tries++ < items.length + 20);
  } catch (e) { failed = e; }
  AE = null;
  await reload().catch(() => { });
  sheet({ title: t('ae.title'), sub: t('rn.report'), cls: 'small', body: `<p class="sh-text">${t('ae.done', { n: ok })}</p>${same ? `<p class="sh-text">${t('rn.same', { n: same })}</p>` : ''}${bad ? `<p class="sh-text">${t('rn.err', { n: bad })}</p>` : ''}<p class="muted">${t('ae.safe')}</p>`,
    foot: `<button type="button" class="btn danger-ghost" data-act="ae-undo" data-b="${esc(batch)}">${icon('history', 17)}<span>${t('ae.undo')}</span></button><span class="sp"></span><button class="btn primary" data-act="close-sheet">${t('btn.close')}</button>` });
  if (failed) throw failed;
}
/** Undo an AI-edit batch (id = only that file) */
async function aiEditUndo(batch, id = '') {
  if (!batch) return;
  if (!await confirmBox(t(id ? 'ae.undoFileQ' : 'ae.undoQ'), t('ae.undo'), false)) return;
  sheet({ title: t('ae.undo'), cls: 'small', body: `<p class="as-tip"><span class="spin sm"></span>${t('rn.undoing')}</p>` });
  let done = 0, skipped = 0, r, guard = 0;
  try {
    do { r = await S.store.aiEditUndo(batch, id); done += r.done; skipped += r.skipped; } while (r.more && (r.done || r.skipped) && guard++ < 50);
  } finally {
    await reload().catch(() => { });
    sheet({ title: t('ae.undo'), sub: t('rn.report'), cls: 'small', body: `<p class="sh-text">${done || skipped ? t('ae.undone', { n: done }) : t('rn.undoNone')}</p>${skipped ? `<p class="sh-text">${t('ae.undoSkip', { n: skipped })}</p>` : ''}`,
      foot: `<span class="sp"></span><button class="btn primary" data-act="close-sheet">${t('btn.close')}</button>` });
  }
}
/** Settings (admin): the last 5 AI edits, each can be undone */
async function aiEditsSheet() {
  sheet({ title: t('ae.list'), cls: 'wide', body: `<p class="as-tip"><span class="spin sm"></span>${t('team.loading')}</p>` });
  const list = (await S.store.aiEditList()).slice().reverse();
  sheet({ title: t('ae.list'), sub: t('ae.listSub'), cls: 'wide', body: list.length ? `<div class="team-list">${list.map((x, i) => `<div class="team-row" style="--i:${i}"><span class="ava dv-ava">${icon('wand', 17)}</span>
    <span class="tmain"><b>${esc(x.cn || cust(x.c)?.name || '—')}</b><small>${when(x.at)} · ${t('ae.nFiles', { n: x.n })} · <bdi dir="ltr">${esc(x.by)}</bdi>${x.u ? ' · ' + t('ae.wasUndone') : ''}</small></span>
    ${x.u ? '' : `<button class="btn ghost sm" data-act="ae-undo" data-b="${esc(x.b)}">${icon('history', 15)}<span>${t('ae.undo')}</span></button>`}</div>`).join('')}</div>` : `<p class="sh-text">${t('ae.none')}</p>` });
}
/** The newest AI-edit batch of a customer's files (for "Undo AI edit" on the customer screen) */
const lastAib = cid => S.files.filter(f => f.customerId === cid && f.aib).map(f => f.aib).sort().pop() || '';

/* ---------- assistant ---------- */
function assistantSheet() {
  const first = S.customers[0]?.name;
  const chips = [t('a.c1'), t('a.c2'), t('a.c3'), first ? t('a.c4', { x: first }) : '', t('a.c5'), canEdit() ? t('a.c6') : ''].filter(Boolean);
  sheet({ cls: 'wide assistant', top: `<div class="as-box">${icon('sparkle', 22)}<input id="asq" type="search" placeholder="${esc(t('a.ph'))}" autocomplete="off"><button class="icon-btn" data-act="close-sheet" aria-label="${t('btn.close')}">${icon('x', 18)}</button></div>`,
    body: `<div class="chips">${chips.map(c => `<button data-act="as-chip">${esc(c)}</button>`).join('')}</div>
    <div class="as-res" id="asRes"><p class="as-tip">${t('a.tip')}</p></div>` });
  setTimeout(() => $('#asq')?.focus(), 350);
}
function drawAsk(q) {
  const el = $('#asRes'); if (!el) return;
  if (!q.trim()) { el.innerHTML = `<p class="as-tip">${t('a.tip')}</p>`; return; }
  const r = ask(q, S);
  el.innerHTML = `<p class="as-ans">${icon('sparkle', 16)}<span>${esc(r.answer)}</span></p>
    ${r.action && canEdit() ? `<button class="btn primary" data-act="as-new" data-name="${esc(r.action.name)}">${icon('userplus', 18)}<span>${t('a.create', { x: esc(r.action.name) })}</span></button>` : ''}
    ${(r.vehicles || []).map(({ c, v }) => `<button class="as-row" data-act="open-customer" data-id="${esc(c.id)}" data-veh="${esc(v.id)}">${avaHtml(c)}<span><b><bdi dir="ltr">${esc(v.plate || '—')}</bdi> · ${esc(c.name)}</b><small>${esc([ymText(v.ym), [v.brand, v.model].filter(Boolean).join(' ')].filter(Boolean).join(' · '))}</small></span>${icon('chev', 16)}</button>`).join('')}
    ${r.customers.map(c => `<button class="as-row" data-act="open-customer" data-id="${esc(c.id)}">${avaHtml(c)}<span><b>${esc(c.name)}</b><small>${t('a.open')}${c.plate ? ' · ' + esc(c.plate) : ''}</small></span>${icon('chev', 16)}</button>`).join('')}
    ${r.files.map(f => { const c = cust(f.customerId) || { name: '—' }; return `<button class="as-row" data-act="open-file" data-id="${esc(f.id)}">${ftBadge(f, 18, 'sm')}<span><b>${esc(f.name)}</b><small>${esc(c.name)} · ${typeLabel(f.type)} · ${f.expiry ? t('e.expiry') + ' ' + fmtDay(f.expiry) : fmtDay(f.createdAt)}</small></span>${icon('chev', 16)}</button>`; }).join('')}`;
}

/* ---------- settings ---------- */
function settingsSheet() {
  const keep = $('#sheet-root .sheet')?.scrollTop || 0, wasSet = !!$('.sheet [data-act="look"]');
  const cloud = S.mode === 'cloud', signedIn = cloud && S.me && !S.gate;
  const dfs = [['ce', t('df.ce')], ['be', t('df.be')], ...(lang === 'fa' ? [['fa', t('df.fa')]] : [])];
  const card = (ic, title, sub, actions) => `<div class="set-card"><div class="set-h">${icon(ic, 22)}<div><b>${title}</b><small>${sub}</small></div></div>${actions ? `<div class="sh-actions">${actions}</div>` : ''}</div>`;
  sheet({ title: t('settings'), sub: t('set.sub'), cls: 'wide', body: `
    <div class="set">
      <div class="seg" role="group" aria-label="${t('set.lang')}">${Object.entries(LANGS).map(([k, l]) => `<button class="${k === lang ? 'on' : ''}" data-act="lang" data-l="${k}">${l}</button>`).join('')}</div>
      <h3 class="set-sec">${t('look.title')}</h3>
      ${lookControls()}
      <h3 class="set-sec">${t('set.general')}</h3>
      ${S.store ? card('folder', t('set.allFiles'), `${t('set.allFilesSub')}<br>${storageLine()}`, `<span class="sp"></span>${S.me?.root ? `<button class="btn ghost" data-act="open-root">${icon('external', 17)}<span>${t('s4.openRoot')}</span></button>` : ''}<button class="btn ghost" data-act="all-files">${icon('folder', 17)}<span>${t('rn.open')}</span></button>`) : ''}
      <div class="set-card"><span class="lbl">${t('set.datefmt')}</span>
        <div class="seg" role="group">${dfs.map(([k, l]) => `<button class="${k === dateFmt() ? 'on' : ''}" data-act="datefmt" data-v="${k}">${l}</button>`).join('')}</div>
        <span class="set-note">${t('set.dateNote', { x: fmtDay(todayIso()) })}</span></div>
      ${cloudReady() ? `<div class="set-card ${cloud ? 'on' : ''}">
        <div class="set-h">${icon('cloud', 22)}<div><b>${t('set.cloud')}</b><small>${signedIn ? `${t('set.cloud.on', { x: `<bdi>${esc(S.me.email)}</bdi>` })} · <em class="role-chip r-${S.role}">${t('role.' + S.role)}</em>` : t('set.cloud.off')}</small></div></div>
        <div class="sh-actions">${signedIn
          ? `${isAdmin() ? `<button class="btn primary" data-act="team">${icon('team', 18)}<span>${t('set.team')}</span></button>` : ''}${S.me.root ? `<button class="btn ghost" data-act="open-root">${icon('external', 17)}<span>${t('set.folder')}</span></button>` : ''}<span class="sp"></span><button class="btn danger-ghost" data-act="sign-out">${icon('logout', 17)}<span>${t('set.signout')}</span></button>`
          : `<span class="sp"></span><button class="btn primary" data-act="mode-cloud">${icon('cloud', 18)}<span>${t('set.signin')}</span></button>`}</div>
      </div>` : ''}
      ${signedIn ? card('lock', t('dv.title'), device.unlocked() ? t('dv.subOn') : t('dv.subOff'), `<span class="sp"></span>${!device.has() ? `<button class="btn primary" data-act="dv-set">${icon('lock', 17)}<span>${t('dv.setBtn')}</span></button>` : `<button class="btn ghost" data-act="dv-lock">${icon('lock', 17)}<span>${t('dv.lock')}</span></button>`}<button class="btn ghost" data-act="devices">${icon('phone', 17)}<span>${t('dv.open')}</span></button>`) : ''}
      ${signedIn && device.has() ? `<div class="set-card"><span class="lbl">${t('dv.stay')}</span>
        <div class="seg dv-seg" role="group" aria-label="${esc(t('dv.stay'))}">${device.STAY_CHOICES.map(n => `<button class="${n === device.stayDays() ? 'on' : ''}" data-act="dv-stay" data-v="${n}" aria-pressed="${n === device.stayDays()}">${t('dv.stay' + n)}</button>`).join('')}</div>
        <span class="set-note">${t('dv.stayNote')}</span>
        <span class="lbl">${t('dv.idle')}</span>
        <div class="seg dv-seg" role="group" aria-label="${esc(t('dv.idle'))}">${[0, 1].map(n => `<button class="${+device.idleLock() === n ? 'on' : ''}" data-act="dv-idle" data-v="${n}" aria-pressed="${+device.idleLock() === n}">${t(n ? 'dv.on' : 'dv.off')}</button>`).join('')}</div></div>` : ''}
      ${S.store ? card('invoice', t('co.title'), isAdmin() ? t('co.sub') : t('co.subRo'), `<span class="sp"></span><button class="btn ghost" data-act="company">${icon('edit', 17)}<span>${t('co.title')}</span></button>`) : ''}
      ${S.store && canEdit() ? card('receipt', t('bs.title'), isAdmin() ? t('bs.sub') : t('bs.subRo'), `<span class="sp"></span><button class="btn ghost" data-act="bill-settings">${icon('edit', 17)}<span>${t('bs.open')}</span></button>`) : ''}
      ${S.store && isOwner() && (signedIn || !cloud) ? card('history', t('hs.title'), t('hs.card'), `<span class="sp"></span><button class="btn primary" data-act="hs-open">${icon('history', 17)}<span>${t('rn.open')}</span></button>`) : ''}
      ${S.store?.backupStatus && isOwner() && cloud && signedIn && S.me?.staff ? card('download', t('bk.title'), t('bk.card'), `<span class="sp"></span><button class="btn ghost" data-act="bk-open">${icon('history', 17)}<span>${t('rn.open')}</span></button>`) : ''}
      ${S.store && isAdmin() && (signedIn || !cloud) ? card('car', t('dp.title'), t('dp.card'), `<span class="sp"></span><button class="btn ghost" data-act="dup-open">${icon('search', 17)}<span>${t('rn.open')}</span></button>`) : ''}
      ${S.store && isAdmin() && (signedIn || !cloud) ? card('move', t('mv.title'), t('mv.sub'), `<span class="sp"></span><button class="btn ghost" data-act="move-tool">${icon('move', 17)}<span>${t('mv.open')}</span></button>`) : ''}
      ${S.store && isAdmin() && (signedIn || !cloud) ? card('wand', t('ae.list'), t('ae.listSub'), `<span class="sp"></span><button class="btn ghost" data-act="ae-list">${icon('history', 17)}<span>${t('rn.open')}</span></button>`) : ''}
      ${S.store && isAdmin() && (signedIn || !cloud) ? card('calendar', t('mc.title'), t('mc.sub'), `<span class="sp"></span><button class="btn ghost" data-act="month-check">${icon('calendar', 17)}<span>${t('mc.open')}</span></button>`) : ''}
      ${S.store && isAdmin() && (signedIn || !cloud) ? card('history', t('rs.title'), t('rs.sub'), `<span class="sp"></span><button class="btn ghost" data-act="restore">${icon('history', 17)}<span>${t('rn.open')}</span></button>`) : ''}
      ${S.store && isAdmin() && (signedIn || !cloud) ? card('edit', t('rn.title'), t('rn.sub'), `<span class="sp"></span><button class="btn ghost" data-act="rename">${icon('edit', 17)}<span>${t('rn.open')}</span></button>`) : ''}
      ${cloud ? `<div class="set-card"><div class="set-h">${icon('wand', 22)}<div><b>${t('ai.status')}</b><small>${S.store?.aiReady ? t('ai.on') : t('ai.off')}</small></div><span class="sp"></span><em class="st-badge ${S.store?.aiReady ? 'ok' : 'off'}">${S.store?.aiReady ? t('ai.ready') : t('ai.notSet')}</em></div></div>` : ''}
      <div class="set-card ${!cloud ? 'on' : ''}">
        <div class="set-h">${icon('folder', 22)}<div><b>${t('set.demo')}</b><small>${t('set.local.text')}</small></div></div>
        <div class="sh-actions">${!cloud ? `<button class="btn ghost" data-act="seed">${t('set.seed')}</button><button class="btn danger-ghost" data-act="wipe">${t('set.wipe')}</button>` : `<span class="sp"></span><button class="btn ghost" data-act="mode-local">${t('set.use')}</button>`}</div>
      </div>
      <p class="ver">${t('set.ver', { v: digits(APP_VERSION) })}</p>
    </div>` });
  drawWallPreviews(); glass.mountPreview($('#gpStage'));   // v5.1.3 live glass preview
  if (wasSet) { const sh = $('#sheet-root .sheet'); if (sh) sh.scrollTop = keep; }
  // v5.1.3: the preview is pinned while the glass sliders scroll under it (opaque strip only while pinned)
  const sh = $('#sheet-root .sheet'), gp = $('.gp');
  if (sh && gp) {
    const pin = () => gp.classList.toggle('stuck', gp.getBoundingClientRect().top - sh.getBoundingClientRect().top < 2 && gp.parentElement.getBoundingClientRect().top < gp.getBoundingClientRect().top - 1);
    sh.addEventListener('scroll', pin, { passive: true }); pin();
  }
}

/* ---------- my devices (v3.3) ---------- */
const pad2 = n => String(n).padStart(2, '0');
const when = iso => { const d = new Date(iso); return isNaN(d) ? '' : `${fmtDay(`${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`)} ${digits(`${pad2(d.getHours())}:${pad2(d.getMinutes())}`)}`; };
function devicesSheet() {
  sheet({ title: t('dv.title'), sub: t('dv.sub'), cls: 'wide', body: `
    <div class="team-list" id="devMine"><p class="as-tip"><span class="spin sm"></span>${t('team.loading')}</p></div>
    ${isAdmin() ? `<h3 class="dv-h">${t('dv.all')}</h3><div class="team-list" id="devAll"><p class="as-tip"><span class="spin sm"></span>${t('team.loading')}</p></div>` : ''}` });
  run(async () => drawDevices('#devMine', await S.store.listMySessions(), false));
  if (isAdmin()) run(async () => drawDevices('#devAll', await S.store.listAllSessions(), true));
}
function drawDevices(sel, list, all) {
  const el = $(sel); if (!el) return;
  el.innerHTML = list.length ? list.map((d, i) => `
    <div class="team-row" style="--i:${Math.min(i, 10)}">
      <span class="ava dv-ava">${icon('phone', 17)}</span>
      <span class="tmain"><b>${esc(d.name)}</b><small>${all ? `<bdi dir="ltr">${esc(d.email)}</bdi> · ` : ''}${t('dv.last', { x: when(d.lastUsed) })} · ${t('dv.exp', { x: fmtDay(d.expires) })}</small></span>
      ${d.current ? `<em class="role-chip">${t('dv.this')}</em>` : ''}
      <button class="icon-btn sm danger" data-act="dv-revoke" data-sid="${esc(d.sid)}" data-name="${esc(d.name)}" ${all ? 'data-all="1"' : ''} title="${t('dv.signout')}" aria-label="${t('dv.signout')}">${icon('logout', 15)}</button>
    </div>`).join('') : `<p class="as-tip">${t('dv.none')}</p>`;
}

/* ---------- team & access (admin) ---------- */
/** v6.0: Staff exists only with backend Version 32+ (`me.staff`) or on this device */
const staffOk = () => !!S.store?.staffHideGet && (S.mode !== 'cloud' || !!S.me?.staff);
const ROLE_LIST = () => staffOk() ? ['admin', 'editor', 'staff', 'viewer'] : ['admin', 'editor', 'viewer'];
const HIDE_KEYS = ['phone', 'email', 'lineId', 'contact2', 'idNo', 'address', 'note'];
const roleOpts = sel => ROLE_LIST().map(r => `<option value="${r}" ${r === sel ? 'selected' : ''}>${t('role.' + r)}</option>`).join('');
function teamSheet() {
  sheet({ title: t('team.title'), sub: t('team.sub'), cls: 'wide', body: `
    <form class="team-add" data-form="team-add">
      <input name="email" type="email" required dir="ltr" placeholder="name@gmail.com" aria-label="${t('team.email')}" autocomplete="off">
      <select name="role" aria-label="${t('fl.type')}">${roleOpts('editor')}</select>
      <button class="btn primary">${icon('userplus', 18)}<span>${t('team.add')}</span></button>
    </form>
    <div class="roles">${ROLE_LIST().map(r => `<span><em class="role-chip r-${r}">${t('role.' + r)}</em>${t('role.' + r + '.d')}</span>`).join('')}</div>
    <div class="team-list" id="teamList"><p class="as-tip"><span class="spin sm"></span>${t('team.loading')}</p></div>
    ${staffOk() ? `<section class="st-hide" id="stHide" aria-busy="true"><h3 class="dv-h">${t('st.hideT')}</h3><p class="as-tip">${t('st.hideSub')}</p><div class="st-keys" id="stKeys"><span class="spin sm"></span></div></section>` : ''}` });
  run(async () => drawTeam(await S.store.aclList()));
  if (staffOk()) run(async () => drawStaffHide(await S.store.staffHideGet()));
}
/** v6.0: what Staff never receives from the server (ticked = hidden); saved at once, Code.gs whitelists the keys */
function drawStaffHide(r) {
  const el = $('#stKeys'); if (!el) return;
  const hide = new Set(r?.hide || []);
  el.innerHTML = HIDE_KEYS.map(k => `<label class="st-key"><input type="checkbox" data-st-hide="${k}" ${hide.has(k) ? 'checked' : ''}><span>${t('cf.' + k)}</span>${icon(hide.has(k) ? 'lock' : 'eye', 14)}</label>`).join('');
  $('#stHide')?.removeAttribute('aria-busy');
}
function drawTeam(list) {
  const el = $('#teamList'); if (!el) return;
  const me = S.me?.email;
  el.innerHTML = list.map((p, i) => `
    <div class="team-row" style="--i:${Math.min(i, 10)}">
      <span class="ava" style="--h:${hue(p.email)}">${esc(p.email[0].toUpperCase())}</span>
      <span class="tmain"><b dir="ltr">${esc(p.email)}</b><small>${p.owner ? t('role.owner') : t('role.' + p.role + '.d')}${p.email === me ? ` · ${t('team.you')}` : ''}</small></span>
      ${p.owner ? `<em class="role-chip r-admin">${t('role.owner')}</em>` : `<select data-team-role="${esc(p.email)}" aria-label="${esc(p.email)}">${roleOpts(p.role)}</select>
      <button class="icon-btn sm danger" data-act="team-remove" data-email="${esc(p.email)}" title="${t('team.remove')}">${icon('trash', 15)}</button>`}
    </div>`).join('');
}

function changeLang(l) {
  setLang(l); applyStatic(); sortCustomers(); closeSheet(); mount();
}

/** Upload target: the open case file on the dashboard, else the customer filter; otherwise ask */
// v5.0: only a case file that is really on screen counts (phone list view, or no customer matches = ask)
const caseOnScreen = () => hasPanel() && !!S.sel && !!$('#detail .dcard') && !(narrow() && !S.mobileDetail);
const uploadTarget = () => caseOnScreen() ? S.sel : !hasPanel() ? S.filters.customer || '' : '';
/** Upload into the open vehicle / folder of the case file, if one is open */
const uploadSpot = cid => {
  const v = hasPanel() && S.sel === cid ? vehById(S.openVeh) : null;
  return { cid, vid: v ? v.id : '', slot: v && FILE_SLOTS.includes(S.openSlot) ? S.openSlot : '' };
};

/* ================= compulsory motor insurance ================= */
let P = null, PR = null;
function resetPrb() {
  P = { store: null, data: null, loading: false, error: false, insured: '', q: '', status: '' };
  PR = null;
}
resetPrb();
async function loadPrb() {
  const state = P, store = S.store;
  if (!store) return;
  if (state.loading) return state.pending;
  state.loading = true; state.error = false;
  state.pending = (async () => {
    try {
      const data = await store.prbList();
      if (state !== P || store !== S.store) return;
      state.data = data; state.store = store;
      S.prbDashRequest++; // A completed PRB edit supersedes any older dashboard request.
      S.prbDash = data; S.prbDashStore = store;
      if (S.lapses?.length) computeStatus();   // v6.2
      if (!data.insured.some(i => i.id === state.insured)) state.insured = data.insured[0]?.id || '';
    } catch (e) { if (state === P) { state.error = true; handleError(e); } }
    finally { state.loading = false; if (state === P && S.view === 'prb' && !S.gate) drawPrb(); }
  })();
  return state.pending;
}
const prbButton = (act, label, id = '', cls = 'ghost') => `<button type="button" class="btn ${cls}" data-act="${act}" data-id="${esc(id)}">${esc(t(label))}</button>`;
function prbRows() {
  return sortRows((P.data?.rows || []).filter(r => r.insuredId === P.insured && (!P.status || prbStatus(r) === P.status) &&
    (!P.q || norm([r.name, ...PRB_FIELDS.map(k => r[k])].join(' ')).includes(norm(P.q)) || plateHas(plateOnly(r.plate, r.province), plateQuery(P.q)))));
}
function prbTable(rows) {
  const totals = prbTotals(rows), cols = ['prbNo', 'plate', 'model', 'vin', 'start', 'end', 'netPremium', 'stamps', 'vat', 'total'];
  return `<div class="prb-wrap prb-cards" tabindex="0" role="region" aria-label="${esc(t('prb.records'))}"><table class="prb-table"><thead><tr>${cols.map(k => `<th scope="col">${esc(t('prb.' + k))}</th>`).join('')}<th scope="col">${t('prb.status')}</th></tr></thead><tbody>${rows.map((r, i) => `<tr><td class="c-no" data-l="${esc(t('prb.prbNo'))}">${r.id ? `<button class="link prb-open" data-act="prb-open" data-id="${esc(r.id)}">${esc(r.prbNo || '—')}</button>` : esc(r.prbNo || '—')}</td><td data-l="${esc(t('prb.plate'))}">${esc(r.plate || '—')}</td><td data-l="${esc(t('prb.model'))}">${esc(r.model || r.brand || '—')}</td><td data-l="${esc(t('prb.vin'))}"><bdi dir="ltr">${esc(r.vin || '—')}</bdi></td><td data-l="${esc(t('prb.start'))}">${esc(fmtDay(r.start))}</td><td data-l="${esc(t('prb.end'))}">${esc(fmtDay(r.end))}</td>${['net', 'stamps', 'vat', 'total'].map((k, j) => `<td class="r c-${k}" data-l="${esc(t('prb.' + ['netPremium', 'stamps', 'vat', 'total'][j]))}">${baht(totals.lines[i][k])}</td>`).join('')}<td class="c-st">${stPill(prbStatus(r))}</td></tr>`).join('')}</tbody><tfoot><tr><td class="c-sum" colspan="6">${t('prb.total')} (${num(rows.length)})</td>${['net', 'stamps', 'vat', 'total'].map((k, j) => `<td class="r c-${k}" data-l="${esc(t('prb.' + ['netPremium', 'stamps', 'vat', 'total'][j]))}">${baht(totals[k])}</td>`).join('')}<td class="c-st"></td></tr></tfoot></table></div>`;
}
/** v5.2: the พ.ร.บ. page is a section page (drawSection); the records table, invoices and tools of the chosen insured
 *  stay below its policy cards ("Records & invoices"), with the same actions as before. */
function drawPrb() {
  if (P.store && P.store !== S.store) resetPrb();
  if (SEC_VIEWS.has(S.view)) drawSection(false);
}
function prbToolsHtml() {
  const d = P.data; if (!d) return '';
  const ins = d.insured.find(i => i.id === P.insured), rows = prbRows();
  const insRows = d.rows.filter(r => r.insuredId === P.insured), invoices = d.invoices.filter(i => i.insuredId === P.insured);
  const trashIns = ins && isAdmin() && !insRows.length && !invoices.length ? prbButton('prb-trash-insured', 'prb.trashInsured', ins.id, 'danger-ghost sm') : '';
  const rstSeq = isAdmin() && !d.invoices.length ? prbButton('prb-seq-reset', 'prb.seqReset') : '';
  return `<div class="prb-detail"><div class="prb-toolbar"><p class="muted">${esc([ins?.taxId, ins?.address].filter(Boolean).join(' · '))}</p><span class="sp"></span>${trashIns}${prbButton('prb-refresh', 'prb.refresh', '', 'ghost sm')}</div><div class="prb-toolbar"><label class="f grow"><span class="sr-only">${t('prb.search')}</span><input type="search" id="prbSearch" value="${esc(P.q)}" placeholder="${esc(t('prb.search'))}"></label><label class="f"><span class="sr-only">${t('prb.status')}</span><select id="prbStatus"><option value="">${t('f.allStatus')}</option>${['active', 'soon', 'expired', 'none'].map(st => `<option value="${st}" ${P.status === st ? 'selected' : ''}>${t('st.' + st)}</option>`).join('')}</select></label></div><div id="prbRows">${prbTable(rows)}</div>${!rows.length ? `<p class="set-card">${t(d.rows.length ? 'prb.noMatch' : 'prb.empty')}</p>` : ''}<h3>${t('nav.invoices')}</h3><div class="prb-invoices">${invoices.map(i => `<button class="btn ghost" data-act="prb-invoice-open" data-id="${esc(i.id)}">${esc(i.no)} · ${baht(i.t?.total || 0)}</button>`).join('') || `<p>${t('prb.noInvoices')}</p>`}${rstSeq}</div></div>`;
}
async function prbPick(camera) {
  if (!canEdit() || !S.store) return;
  const files = await pickFiles({ capture: camera, accept: DOC_ACCEPT, multiple: !camera });
  if (files.length) await prbStart(files.map(file => ({ file })));
}
async function prbStart(items) {
  if (!canEdit() || !S.store || !items.length) return;
  if (!P.data) await loadPrb();
  if (!P.data) return;
  PR = { items, index: 0, store: S.store, busy: false, batch: items.length > 1 && !items.some(x => x.existing) };
  if (!PR.batch) return prbReview();
  // v4.5.1: one table for many files. Every file is read by the AI on its own (prepare([file]) per file).
  for (const it of items) {
    it.insured ||= { name: '', taxId: '', address: '' }; it.row ||= {};
    it.ai = it.n || Object.values(it.row).some(Boolean) ? 'done' : aiOn() ? 'wait' : 'skip';
    it.state = ''; it.err = ''; it.skip = false;
  }
  prbAutoFix(PR);
  prbBatch();
  prbAiQueue(PR);
}
/** v4.5.2: code corrections after the AI (e.g. กซ -> กธ on Viriyah); the old value is kept to show "auto-corrected" */
function prbAutoFix(session) {
  const res = prbPost(session.items.map(x => x.state === 'saved' ? { row: {}, insured: {} } : x));
  session.items.forEach((it, i) => { if (res[i].auto.policyNo && !it.auto?.policyNo) it.auto = { ...it.auto, policyNo: res[i].auto.policyNo }; });
}
function prbCurrent() { return PR?.items[PR.index]; }
const PRB_DATES = new Set(['contractDate', 'issueDate', 'start', 'end']);
const PRB_MONEY = new Set(['netPremium', 'discount', 'stamps', 'vat', 'total']);
function prbReview() {
  const it = prbCurrent(); if (!it) { PR = null; closeSheet(); drawPrb(); return; }
  it.insured ||= { name: '', taxId: '', address: '' };
  it.row ||= {};
  const source = it.file || it.source;
  sheet({ title: t('prb.review'), sub: `${PR.index + 1} / ${PR.items.length} · ${esc(source?.name || it.existing?.name || '')}`, cls: 'xwide',
    body: `<form id="prbForm" class="form" data-form="prb"><div class="prb-toolbar">${!it.existing && aiOn() ? prbButton('prb-ai', 'prb.readAi') : ''}${!it.existing ? `<p>${t('prb.reviewHint')}</p>` : ''}${source || it.existing ? prbButton('prb-source', 'prb.preview') : ''}</div><p id="prbMessage" role="status">${esc(it.message || '')}</p><div class="prb-form">${['name', 'taxId', 'address'].map(k => `<label class="field"><span>${t('prb.ins.' + k)}</span><input name="ins_${k}" value="${esc(it.insured[k] || '')}" ${k === 'name' ? 'required' : ''} ${it.existing ? 'readonly' : ''}></label>`).join('')}${PRB_FIELDS.map(k => `<label class="field"><span>${t('prb.' + k)}</span><input name="${k}" value="${esc(it.row[k] ?? '')}" ${PRB_DATES.has(k) ? `placeholder="${esc(t('prb.dateHint'))}"` : ''} ${PRB_MONEY.has(k) ? 'inputmode="decimal"' : ['prbNo', 'barcode'].includes(k) ? 'inputmode="numeric"' : ''}></label>`).join('')}</div><div id="prbSuggest"></div><p id="prbWarning" class="prb-warn" hidden></p><p id="prbFilename" class="prb-filename"></p><div id="prbPreview"></div></form>`,
    foot: PR.batch ? `${prbButton('prb-prev', 'prb.prev')}${prbButton('prb-next', 'prb.next')}<span class="sp"></span>${prbButton('prb-table', 'prb.backTable', '', 'primary')}`
      : `${prbButton('prb-skip', PR.items.length > 1 ? 'prb.skip' : 'btn.cancel')}<span class="sp"></span><button class="btn primary" type="submit" form="prbForm">${t('btn.save')}</button>` });
  sheetClose = () => { PR = null; };
  prbReviewHint();
}
/** Errors (block saving) and warnings (red, do not block) of one review item; the other items of the batch count for duplicates */
function prbChecks(it, i = PR?.items.indexOf(it)) {
  const batch = PR?.batch ? PR.items.map(x => x.skip || x.state === 'saved' ? {} : x) : [];
  return prbSanity(it.row, { insuredName: it.insured.name, rows: P.data?.rows || [], batch, selfIndex: i, exceptId: it.existing?.id });
}
const prbChkText = c => t(c.key, c.key === 'prb.chk.vat' ? { v: baht(c.x?.v || 0), t: baht(c.x?.t || 0) } : { x: c.x && typeof c.x === 'object' ? '' : String(c.x ?? '') });
/** "use existing: ..." buttons for an insured name (fuzzy: spaces, company words, brackets and "/" ignored) */
function prbSuggestHtml(it, i) {
  const s = suggestInsured(it.insured.name, P.data?.insured || []).filter(x => x.name !== it.insured.name).slice(0, 3);
  return s.map(x => `<button type="button" class="link prb-sug" data-act="prb-use-name" data-i="${i}" data-name="${esc(x.name)}">${esc(t('prb.useExisting', { x: x.name }))}</button>`).join('');
}
function prbReadForm() {
  const it = prbCurrent(), form = $('#prbForm'); if (!it || !form) return;
  const fields = new FormData(form);
  for (const k of ['name', 'taxId', 'address']) it.insured[k] = String(fields.get('ins_' + k) || '').trim();
  for (const k of PRB_FIELDS) it.row[k] = String(fields.get(k) || '').trim();
  return it;
}
function prbReviewHint() {
  const it = prbReadForm(); if (!it) return;
  const warning = $('#prbWarning'), chk = prbChecks(it), all = [...chk.errors, ...chk.warns];
  warning.hidden = !all.length;
  warning.textContent = all.map(prbChkText).join(' · ');
  const sug = $('#prbSuggest'), idx = PR.items.indexOf(it);
  if (sug && !it.existing) {
    const sp = suggestPolicyNo(it.row, PR.items.filter(x => x !== it).map(x => x.row), { branchCode: it.n?.prb?.branchCode });
    const mn = consensusName(PR.items.map(x => x.insured?.name || ''), idx, (P.data?.insured || []).map(x => x.name));
    sug.innerHTML = prbSuggestHtml(it, idx)
      + (sp ? `<button type="button" class="link prb-sug" data-act="prb-accept" data-i="${idx}" data-k="policyNo" data-v="${esc(sp.value)}">${esc(t('prb.sugPolicy', { x: sp.value }))}</button>` : '')
      + (mn ? `<button type="button" class="link prb-sug" data-act="prb-use-name" data-i="${idx}" data-name="${esc(mn)}">${esc(t('prb.sugName', { x: mn }))}</button>` : '');
  }
  $('#prbFilename').textContent = it.existing?.name || prbFileName(it.row, it.insured.name, extOf((it.file || it.source)?.name || 'document.pdf'));
}
function prbBusy(on) {
  if (PR) PR.busy = on;
  for (const el of $$('#sheet-root button, #prbForm input')) el.disabled = on;
}
async function prbReadAi() {
  const session = PR, it = prbReadForm(); if (!it || session.busy || !aiOn()) return;
  prbBusy(true); $('#prbMessage').textContent = t('team.loading');
  try {
    const blob = it.file || await session.store.getBlob(it.source.id);
    const file = it.file || new File([blob], it.source.name, { type: it.source.mime || blob.type });
    const n = normalize(await session.store.aiExtract(await prepare([file])));
    if (PR !== session || S.store !== session.store) return;
    const mapped = rowFromAi(n);
    for (const [k, v] of Object.entries(mapped.insured)) if (v) it.insured[k] = v;
    for (const [k, v] of Object.entries(mapped.row)) if (v) it.row[k] = v;
    it.n = n;
    const fx = prbPost([it])[0]; if (fx.auto.policyNo) it.auto = { ...it.auto, policyNo: fx.auto.policyNo };
    it.message = t(isPrbDoc(n) ? 'prb.aiReview' : 'prb.notPrb');
  } catch (e) {
    if (PR === session) it.message = e.code === 'ai_cancel' ? t('ai.cancelled') : t('prb.aiFailed');
    if (e.code !== 'ai_cancel') handleError(e);
  }
  finally { if (PR === session) { session.busy = false; prbReview(); } }
}
function prbValidate(it) {
  if (!it.insured.name.trim()) throw new Error(t('prb.needName'));
  for (const k of PRB_DATES) if (it.row[k]) {
    const value = parseDate(it.row[k]); if (!value) throw new Error(t('prb.badField', { x: t('prb.' + k) }));
    it.row[k] = value;
  }
  if (it.row.start && it.row.end && it.row.end <= it.row.start) throw new Error(t('prb.badPeriod'));
  for (const k of PRB_MONEY) if (it.row[k]) {
    const value = money(it.row[k]);
    if (value == null || !Number.isFinite(value) || value < 0) throw new Error(t('prb.badField', { x: t('prb.' + k) }));
    it.row[k] = String(value);
  }
  for (const k of ['prbNo', 'barcode']) if (it.row[k]) {
    const value = latinDigits(it.row[k]).replace(/\s/g, '');
    if (!/^\d+$/.test(value)) throw new Error(t('prb.badField', { x: t('prb.' + k) }));
    it.row[k] = value;
  }
  const dup = findDup(it.row, P.data.rows, it.existing?.id);
  if (dup) throw new Error(t('prb.duplicate', { x: dup.name }));
}
async function prbSave() {
  const session = PR, it = prbReadForm();
  if (!it || session.busy || !canEdit() || session.store !== S.store) return;
  if (session.batch) return;   // in a batch the table's "Save all" saves
  const c = prbChecks(it); if (c.errors.length) throw new Error(prbChkText(c.errors[0]));
  prbBusy(true);
  try {
    const result = await prbSaveOne(it, session);
    if (session.store !== S.store) return;
    // Advance before refreshing: a failed refresh must never upload the same file twice.
    session.index++; P.insured = result.row.insuredId;
    await loadPrb();
    toast(t('t.saved')); if (PR === session) prbReview();
  } finally { if (PR === session) prbBusy(false); }
}
/* ---------- v4.5.1: many files in one review table ---------- */
const PRB_COLS = ['prbNo', 'policyNo', 'receiptNo', 'barcode', 'plate', 'province', 'model', 'body', 'vin', 'engineNo', 'cc', 'seats', 'weight', 'start', 'end', 'netPremium', 'stamps', 'vat', 'total'];
function prbBatch() {
  const ok = PR.items.filter(x => x.state === 'saved').length, bad = PR.items.filter(x => x.state === 'failed').length;
  sheet({ title: t('prb.review'), sub: `${num(PR.items.length)} · ${esc(t('prb.batchHint'))}`, cls: 'xwide',
    body: `<datalist id="prbInsList">${(P.data?.insured || []).map(x => `<option value="${esc(x.name)}">`).join('')}</datalist>
      <div id="prbGroups"></div>
      <div class="prb-wrap prb-batch"><table class="prb-table"><thead><tr><th>#</th><th>${t('prb.skipRow')}</th><th>${t('prb.file')}</th><th>${t('prb.ins.name')}</th>${PRB_COLS.map(k => `<th>${esc(t('prb.' + k))}</th>`).join('')}<th>${t('prb.status')}</th><th></th></tr></thead>
      <tbody>${PR.items.map((it, i) => prbBatchRow(it, i)).join('')}</tbody></table></div>
      <p id="prbBatchSum" class="sh-text">${ok || bad ? esc(t('prb.saveSummary', { ok, bad })) : ''}</p>`,
    foot: `<button class="btn ghost" data-act="close-sheet">${t('btn.close')}</button><span class="sp"></span><button class="btn primary" data-act="prb-save-all" ${PR.busy ? 'disabled' : ''}>${t('prb.saveAll')}</button>` });
  sheetClose = () => { PR = null; };
  prbBatchChecks();
}
function prbBatchRow(it, i) {
  const ro = it.state === 'saved' || it.ai === 'busy' || it.ai === 'wait' ? 'readonly' : '';
  const cell = k => `<td><input class="prb-cell${it.auto?.[k] && it.auto[k] !== it.row[k] ? ' prb-auto' : ''}" ${it.auto?.[k] && it.auto[k] !== it.row[k] ? `title="${esc(t('prb.autoFixed', { x: it.auto[k] }))}"` : ''} data-pi="${i}" data-pk="${k}" value="${esc(it.row[k] ?? '')}" ${PRB_DATES.has(k) ? 'type="date"' : PRB_MONEY.has(k) ? 'inputmode="decimal"' : ['prbNo', 'barcode', 'receiptNo'].includes(k) ? 'inputmode="numeric"' : ''} ${['plate', 'vin', 'engineNo', 'prbNo', 'barcode', 'policyNo', 'receiptNo'].includes(k) ? 'dir="ltr"' : ''} ${ro} aria-label="${esc(t('prb.' + k))}"></td>`;
  const aiTxt = it.ai === 'busy' || it.ai === 'wait' ? `<span class="spin sm"></span> ${t('prb.reading')}` : it.ai === 'err' ? esc(t('prb.aiFailed')) : '';
  return `<tr data-row="${i}" class="${it.state ? 'st-' + it.state : ''} ${it.skip ? 'skip' : ''}">
    <td>${i + 1}</td><td><input type="checkbox" data-pskip="${i}" ${it.skip ? 'checked' : ''} ${it.state === 'saved' ? 'disabled' : ''} aria-label="${esc(t('prb.skipRow'))}"></td>
    <td class="prb-fname"><small>${esc((it.file || it.source)?.name || '')}</small><small class="prb-ai">${aiTxt}</small></td>
    <td><input class="prb-cell wide" list="prbInsList" data-pi="${i}" data-pk="ins_name" value="${esc(it.insured.name || '')}" ${ro} aria-label="${esc(t('prb.ins.name'))}"><span class="prb-sugs" data-sug="${i}"></span></td>
    ${PRB_COLS.map(cell).join('')}
    <td class="prb-chk" data-chk="${i}"></td>
    <td><button type="button" class="btn ghost sm" data-act="prb-more" data-i="${i}">${t('prb.more')}</button></td></tr>`;
}
/** Re-checks every row (duplicates and plate/chassis depend on the other rows) without redrawing the inputs, so focus stays */
function prbBatchChecks() {
  if (!PR?.batch) return;
  PR.items.forEach((it, i) => {
    const el = $(`[data-chk="${i}"]`), sg = $(`[data-sug="${i}"]`); if (!el) return;
    if (it.state === 'saved') { el.innerHTML = `<span class="prb-st ok">✓ ${esc(t('prb.savedRow'))}</span>`; if (sg) sg.innerHTML = ''; return; }
    const c = it.skip ? { errors: [], warns: [] } : prbChecks(it, i);
    el.innerHTML = (it.state === 'failed' ? `<div class="prb-bad">${esc(t('prb.failedRow', { x: it.err }))}</div>` : '')
      + c.errors.map(x => `<div class="prb-bad">✕ ${esc(prbChkText(x))}</div>`).join('')
      + c.warns.map(x => `<div class="prb-bad warn">! ${esc(prbChkText(x))}</div>`).join('')
      + (!c.errors.length && !c.warns.length && it.state !== 'failed' && it.ai !== 'busy' && it.ai !== 'wait' ? '<span class="prb-st ok">OK</span>' : '');
    // v4.5.2: one-click suggestions: full policy number from the batch consensus, majority spelling of the insured
    const others = PR.items.filter((x, j) => j !== i && !x.skip).map(x => x.row);
    const sp = suggestPolicyNo(it.row, others, { branchCode: it.n?.prb?.branchCode }), mn = consensusName(PR.items.map(x => x.skip ? '' : x.insured.name), i, (P.data?.insured || []).map(x => x.name));
    el.innerHTML += (it.auto?.policyNo && it.auto.policyNo !== it.row.policyNo ? `<div class="prb-autonote">${esc(t('prb.autoFixed', { x: it.auto.policyNo }))}</div>` : '')
      + (sp ? `<button type="button" class="link prb-sug" data-act="prb-accept" data-i="${i}" data-k="policyNo" data-v="${esc(sp.value)}">${esc(t('prb.sugPolicy', { x: sp.value }))}</button>` : '')
      + (mn ? `<button type="button" class="link prb-sug" data-act="prb-use-name" data-i="${i}" data-name="${esc(mn)}">${esc(t('prb.sugName', { x: mn }))}</button>` : '');
    $(`[data-pi="${i}"][data-pk="ins_name"]`)?.classList.toggle('prb-diff', !!mn);
    if (sg) sg.innerHTML = prbSuggestHtml(it, i);
  });
  // rows of this batch that look like the same insured but are spelled differently: pick one spelling for all of them
  const live = PR.items.map((x, i) => ({ x, i })).filter(o => !o.x.skip && o.x.state !== 'saved' && o.x.insured.name);
  const groups = groupInsured(live.map(o => o.x.insured.name)).map(g => g.map(j => live[j].i));
  const gEl = $('#prbGroups');
  if (gEl) gEl.innerHTML = groups.map(g => {
    const names = spellingChoices(g.map(i => PR.items[i].insured.name), suggestInsured(PR.items[g[0]].insured.name, P.data?.insured || []).map(x => x.name));
    return `<div class="prb-warn prb-group"><b>${esc(t('prb.sameInsured', { x: g.map(i => '#' + (i + 1)).join(', ') }))}</b> ${esc(t('prb.pickSpelling'))}
      ${names.map(n => `<button type="button" class="btn ghost sm" data-act="prb-spell" data-g="${g.join(',')}" data-name="${esc(n)}">${esc(n)}</button>`).join('')}</div>`;
  }).join('');
}
function prbBatchRedrawRow(i) {
  const tr = $(`tr[data-row="${i}"]`); if (!tr || !PR) return;
  tr.outerHTML = prbBatchRow(PR.items[i], i);
  prbBatchChecks();
}
/** The AI reads the files two at a time, each file on its own; a failed read leaves the row editable */
async function prbAiQueue(session) {
  const worker = async () => {
    for (;;) {
      if (PR !== session) return;
      const it = session.items.find(x => x.ai === 'wait'); if (!it) return;
      it.ai = 'busy'; const i = session.items.indexOf(it);
      if (!session.cardOpen) prbBatchRedrawRow(i);
      try {
        const blob = it.file || await session.store.getBlob(it.source.id);
        const file = it.file || new File([blob], it.source.name, { type: it.source.mime || blob.type });
        const n = normalize(await session.store.aiExtract(await prepare([file])));
        if (PR !== session) return;
        const m = rowFromAi(n);   // a new object for this file only; values typed meanwhile are kept
        for (const [k, v] of Object.entries(m.insured)) if (v && !it.insured[k]) it.insured[k] = v;
        for (const [k, v] of Object.entries(m.row)) if (v && !it.row[k]) it.row[k] = v;
        it.n = n; it.ai = 'done';
        prbAutoFix(session);
      } catch (e) { it.ai = e.code === 'ai_cancel' ? 'skip' : 'err'; }
      if (PR === session && !session.cardOpen) prbBatchRedrawRow(i);
    }
  };
  await Promise.all([worker(), worker()]);
}
/** Saves one item (upload, import copy or update of an existing row). Throws with the reason. */
async function prbSaveOne(it, session) {
  prbValidate(it);
  const source = it.file || it.source;
  if (it.file && it.file.size > MAX_UPLOAD_MB * 1048576) throw new Error(t('err.tooBig'));
  const name = source && prbFileName(it.row, it.insured.name, extOf(source.name));
  let result;
  if (it.existing) result = { row: await session.store.prbUpdate(it.existing.id, it.row) };
  else if (it.source) {
    if (!isAdmin()) throw new Error(t('err.role'));
    const imported = await session.store.prbImport([{ id: it.source.id, insured: it.insured, row: it.row, name }]);
    if (!imported.done.length) throw new Error(t('prb.importSkipped', { x: imported.skipped[0]?.why || '' }));
    result = imported.done[0];
  } else {
    // photos compressed like normal uploads; a PDF without a browser type is still sent as a PDF
    const blob = compressible(it.file) ? await compressImage(it.file) : it.file;
    const mime = blob.type || (/\.pdf$/i.test(it.file.name) ? 'application/pdf' : '');
    result = await session.store.prbUpload(blob, it.insured, it.row, { name: saveName(name, it.file, blob), orig: it.file.name, mime });
  }
  const previous = P.data.rows.findIndex(r => r.id === result.row.id);
  if (previous >= 0) P.data.rows[previous] = result.row; else P.data.rows.push(result.row);
  if (!P.data.insured.some(i => i.id === result.row.insuredId)) P.data.insured.push(result.insured || { ...it.insured, id: result.row.insuredId });
  return result;
}
/** "Save all": only rows without errors, one by one; one failure never stops the others; saved rows are never sent again */
async function prbSaveAll() {
  const session = PR; if (!session?.batch || session.busy || !canEdit()) return;
  if (session.items.some(x => x.ai === 'busy' || x.ai === 'wait')) return toast(t('ai.reading'));
  session.busy = true; $('[data-act="prb-save-all"]')?.setAttribute('disabled', '');
  let ok = 0, bad = 0, last = '';
  for (const [i, it] of session.items.entries()) {
    if (PR !== session) return;
    if (it.skip || it.state === 'saved') continue;
    const c = prbChecks(it, i);
    if (c.errors.length) { it.state = 'failed'; it.err = prbChkText(c.errors[0]); bad++; prbBatchRedrawRow(i); continue; }
    try { const r = await prbSaveOne(it, session); it.state = 'saved'; it.err = ''; ok++; last = r.row.insuredId; }
    catch (e) { it.state = 'failed'; it.err = e?.message || String(e); bad++; }
    if (PR === session) prbBatchRedrawRow(i);
  }
  session.busy = false;
  if (last) { P.insured = last; }
  await loadPrb();
  if (PR !== session) return;
  toast(t('prb.saveSummary', { ok, bad }), bad ? 'err' : '');
  if (!bad && session.items.every(x => x.skip || x.state === 'saved')) { PR = null; closeSheet(); drawPrb(); return; }
  prbBatch();
}
async function prbPreviewSource() {
  const session = PR, it = prbReadForm(); if (!it) return;
  const blob = it.file || (it.source ? await session.store.getBlob(it.source.id) : await session.store.prbGetBlob(it.existing.id));
  if (PR !== session || !$('#prbPreview')) return;
  prbPreviewHtml(blob, $('#prbPreview'));
}
function prbPreviewHtml(blob, el) {
  if (!blob) { el.textContent = t('fl.noContent'); return; }
  const url = objUrl(blob);
  el.innerHTML = blob.type === 'application/pdf' ? `<iframe class="prb-preview" title="${esc(t('prb.preview'))}" src="${url}"></iframe>` : /^image\/(png|jpeg|webp|gif|avif|bmp)$/.test(blob.type) ? `<img class="prb-preview" alt="${esc(t('prb.preview'))}" src="${url}">` : `<p>${t('fl.noPreview')}</p>`;
}
async function prbOpen(id) {
  const row = P.data.rows.find(r => r.id === id); if (!row) return;
  const ins = P.data.insured.find(i => i.id === row.insuredId);
  sheet({ title: esc(row.name), sub: esc(ins?.name || ''), cls: 'xwide', body: `${prbTable([row])}<dl class="prb-facts">${PRB_FIELDS.filter(k => row[k]).map(k => `<div><dt>${t('prb.' + k)}</dt><dd>${esc(PRB_DATES.has(k) ? fmtDay(row[k]) : row[k])}</dd></div>`).join('')}</dl><div id="prbFilePreview"><span class="spin sm"></span></div>`, foot: `${prbButton('prb-download', 'fl.download', id)}${convOk({ id, name: row.fileName || row.name, mime: row.mime }) ? prbButton('prb-conv', 'cv.title', id) : ''}${prbButton('prb-send', 'fl.share', id)}${canEdit() ? `${prbButton('prb-edit', 'prb.edit', id)}${S.mode === 'cloud' && (row.shared || !isStaff()) ? prbButton(row.shared ? 'prb-unshare' : 'prb-share', row.shared ? 'prb.unshare' : 'prb.share', id) : ''}${isAdmin() ? prbButton('prb-delete', 'btn.delete', id, 'danger') : ''}` : ''}` });
  const target = $('#prbFilePreview'), store = S.store;
  const blob = await store.prbGetBlob(id);
  if (target.isConnected && store === S.store) prbPreviewHtml(blob, target);
}
async function prbImportSheet() {
  if (!isAdmin()) return toast(t('err.role'), 'err');
  const store = S.store;
  sheet({ title: t('prb.import'), body: `<p id="prbImportLoading">${t('team.loading')}</p>` });
  const marker = $('#prbImportLoading'), list = await store.prbImportPlan();
  if (!marker.isConnected || store !== S.store) return;
  sheet({ title: t('prb.import'), sub: t('prb.importHint'), cls: 'wide', body: `<div class="prb-import-list">${list.map((r, i) => `<label class="prb-import-row"><input type="checkbox" data-prb-import="${i}" ${r.imported ? 'disabled' : ''}><span><b>${esc(r.name)}</b><small>${esc(r.customer)} · ${esc(r.plate)} ${r.imported ? '· ' + t('prb.imported') : ''}</small></span></label>`).join('') || `<p>${t('prb.noImport')}</p>`}</div>`, foot: prbButton('prb-import-review', 'prb.review') });
  P.importPlan = list;
}
/** Invoice lines only: PRB no., plate, model, net premium, stamps, VAT, total + grand total (saved invoice values) */
function prbInvTable(inv) {
  const m = ['net', 'stamps', 'vat', 'total'], hd = ['prbNo', 'plate', 'model', 'netPremium', 'stamps', 'vat', 'total'];
  return `<div class="prb-wrap"><table class="prb-table"><thead><tr>${hd.map((k, i) => `<th scope="col" ${i > 2 ? 'class="r"' : ''}>${esc(t('prb.' + k))}</th>`).join('')}</tr></thead><tbody>${(inv.lines || []).map(l => `<tr><td>${esc(l.prbNo || '—')}</td><td><bdi dir="ltr">${esc(l.plate || '—')}</bdi></td><td>${esc(l.model || '—')}</td>${m.map(k => `<td class="r">${baht(l[k] || 0)}</td>`).join('')}</tr>`).join('')}</tbody><tfoot><tr><td colspan="3">${t('prb.total')} (${num((inv.lines || []).length)})</td>${m.map(k => `<td class="r">${baht(inv.t?.[k] || 0)}</td>`).join('')}</tr></tfoot></table></div>`;
}
function prbInvoiceOpen(id) {
  const inv = P.data.invoices.find(i => i.id === id); if (!inv) return;
  const body = `<div id="prbInvoicePrint"><h2>${esc(S.company?.name || 'RICH INSURANS')}</h2><h3>${esc(inv.no)}</h3><p>${esc(inv.cust.name)}<br>${esc(inv.cust.taxId || '')}<br>${esc(inv.cust.address || '')}</p><p>${t('prb.issueDate')}: ${esc(fmtDay(inv.issue))}${inv.due ? ' · ' + t('prb.due') + ': ' + esc(fmtDay(inv.due)) : ''}</p>${prbInvTable(inv)}<p>${esc(inv.notes || '')}</p></div>`;
  const act = S.mode === 'cloud' ? `${prbButton('prb-download', 'fl.download', id)}${prbButton('prb-send', 'fl.share', id)}` : prbButton('prb-print', 'prb.print');
  sheet({ title: esc(inv.no), cls: 'xwide', body, foot: `${act}${isAdmin() ? prbButton('prb-delete', 'btn.delete', id, 'danger') : ''}` });
}
async function prbDownload(id, share = false) {
  const row = P.data.rows.find(r => r.id === id) || P.data.invoices.find(r => r.id === id); if (!row) return;
  const blob = await S.store.prbGetBlob(id);
  if (!blob) throw new Error(t('fl.noContent'));
  if (share) await shareBlob(blob, row.fileName || row.name); else download(blob, row.fileName || row.name);
}

const fieldLabel = k => { const s = t('cf.' + k); return s === 'cf.' + k ? k : s; };
/* ================= actions ================= */
const EDIT_ACTS = new Set(['ae-file', 'ae-cust', 'ae-save', 'ae-undo', 'smart', 'veh-add', 'veh-edit', 'del-vehicle', 'mv-slot', 'share-link', 'share-stop', 'upload', 'camera', 'add-file', 'do-upload', 'up-more', 'new-customer', 'edit-customer', 'del-file', 'del-customer', 'as-new', 'ai-new', 'up-ai-retry', 'new-invoice', 'inv-paid', 'dup-update', 'dup-apply', 'dup-create', 'pick-customer', 'add']);
/** v6.0: buttons a Staff user never gets (public links, Edit with AI); Code.gs refuses them too (STAFF_DENY) */
const STAFF_NO = new Set(['ae-file', 'ae-cust', 'ae-save', 'ae-undo', 'share-link', 'prb-share']);
const ACT = {
  'prb-save-all': () => prbSaveAll(),
  'prb-accept'(el) {
    if (!PR) return;
    const it = PR.items[+el.dataset.i]; if (!it || it.state === 'saved') return;
    it.row[el.dataset.k] = el.dataset.v;
    const inp = $(`[data-pi="${el.dataset.i}"][data-pk="${el.dataset.k}"]`) || $(`#prbForm [name="${el.dataset.k}"]`); if (inp) inp.value = el.dataset.v;
    if (PR.batch && !PR.cardOpen) prbBatchChecks(); else prbReviewHint();
  },
  'prb-more'(el) { if (!PR) return; PR.index = +el.dataset.i; PR.cardOpen = true; prbReview(); },
  'prb-prev'() { if (!PR) return; prbReadForm(); PR.index = (PR.index - 1 + PR.items.length) % PR.items.length; prbReview(); },
  'prb-next'() { if (!PR) return; prbReadForm(); PR.index = (PR.index + 1) % PR.items.length; prbReview(); },
  'prb-table'() { if (!PR) return; prbReadForm(); PR.cardOpen = false; prbBatch(); },
  'prb-use-name'(el) {
    if (!PR) return;
    const it = PR.items[+el.dataset.i]; if (!it) return;
    it.insured.name = el.dataset.name;
    if (PR.batch && !PR.cardOpen) { const inp = $(`[data-pi="${el.dataset.i}"][data-pk="ins_name"]`); if (inp) inp.value = it.insured.name; prbBatchChecks(); }
    else { const inp = $('#prbForm [name="ins_name"]'); if (inp) inp.value = it.insured.name; prbReviewHint(); }
  },
  'prb-spell'(el) {
    if (!PR) return;
    for (const i of el.dataset.g.split(',').map(Number)) {
      const it = PR.items[i]; if (!it || it.state === 'saved') continue;
      it.insured.name = el.dataset.name;
      const inp = $(`[data-pi="${i}"][data-pk="ins_name"]`); if (inp) inp.value = el.dataset.name;
    }
    prbBatchChecks();
  },
  'prb-refresh': async () => { await loadPrb(); },
  'prb-insured'(el) { P.insured = el.dataset.id; drawPrb(); },
  'prb-upload': () => prbPick(false),
  'prb-camera': () => prbPick(true),
  'prb-ai': prbReadAi,
  'prb-source': prbPreviewSource,
  'prb-skip'() { if (PR && !PR.busy) { PR.index++; prbReview(); } },
  'prb-open': el => prbOpen(el.dataset.id),
  'prb-download': el => prbDownload(el.dataset.id),
  'prb-send': el => prbDownload(el.dataset.id, true),
  'prb-edit'(el) {
    if (!canEdit()) return;
    const row = P.data.rows.find(r => r.id === el.dataset.id); if (!row) return;
    return prbStart([{ existing: row, row: { ...row }, insured: { ...P.data.insured.find(i => i.id === row.insuredId) } }]);
  },
  async 'prb-delete'(el) {
    if (!isAdmin()) return toast(t('err.role'), 'err');
    const state = P, store = S.store, row = state.data.rows.find(r => r.id === el.dataset.id), inv = !row && state.data.invoices.find(i => i.id === el.dataset.id);
    const item = row || inv; if (!item) return;
    const q = row ? t('del.file', { x: row.name }) : t('prb.trashInvoiceQ', { x: inv.no || inv.fileName });
    if (!await confirmBox(esc(q) + delTip())) return;
    if (store !== S.store || !isAdmin()) return;
    await store.prbDelete(item.id); if (state !== P) return;
    await loadPrb();
  },
  async 'prb-trash-insured'(el) {
    if (!isAdmin()) return toast(t('err.role'), 'err');
    const state = P, store = S.store, ins = state.data?.insured.find(i => i.id === (el.dataset.id || state.insured)); if (!ins) return;
    if (state.data.rows.some(r => r.insuredId === ins.id) || state.data.invoices.some(i => i.insuredId === ins.id)) return toast(t('prb.notEmpty'), 'err');
    if (!await confirmBox(esc(t('prb.trashInsuredQ', { x: ins.name })) + delTip())) return;
    if (store !== S.store || !isAdmin()) return;
    await store.prbDeleteInsured(ins.id); if (state !== P) return;
    state.insured = ''; await loadPrb();
  },
  async 'prb-seq-reset'() {
    if (!isAdmin()) return toast(t('err.role'), 'err');
    const state = P, store = S.store;
    if (state.data?.invoices?.length) return toast(t('prb.invExist'), 'err');
    if (!await confirmBox(esc(t('prb.seqResetQ')), t('prb.seqReset'), false)) return;
    if (store !== S.store || !isAdmin()) return;
    await store.prbSeqReset();
    toast(t('prb.seqResetDone'));
  },
  async 'prb-share'(el) {
    if (!canEdit() || S.mode !== 'cloud') return;
    const store = S.store, id = el.dataset.id;
    if (!await confirmBox(esc(t('prb.shareHint')), t('prb.share'), false)) return;
    if (store !== S.store || !canEdit()) return;
    const result = await store.prbShare(id); await loadPrb();
    sheet({ title: t('prb.share'), body: `<div class="form"><label><span>${t('prb.shareHint')}</span><input id="prbShareLink" readonly value="${esc(result.link)}" dir="ltr"></label></div>`, foot: prbButton('prb-copy-link', 'prb.copy') });
  },
  async 'prb-copy-link'() {
    const input = $('#prbShareLink'); if (!input) return;
    input.select(); input.setSelectionRange(0, input.value.length);
    try { await navigator.clipboard.writeText(input.value); toast(t('prb.copied')); }
    catch { toast(t('prb.copyManual')); }
  },
  async 'prb-unshare'(el) { if (!canEdit()) return; await S.store.prbUnshare(el.dataset.id); await loadPrb(); await prbOpen(el.dataset.id); },
  'prb-import': prbImportSheet,
  'prb-import-review'() {
    if (!isAdmin()) return;
    const items = $$('[data-prb-import]:checked').map(el => ({ source: P.importPlan[+el.dataset.prbImport] }));
    if (items.length) return prbStart(items);
    toast(t('prb.pickImport'));
  },
  'prb-invoice-open': el => prbInvoiceOpen(el.dataset.id),
  'prb-print'() {
    const source = $('#prbInvoicePrint'); if (!source) return;
    const root = $('#print-root'); root.innerHTML = source.outerHTML;
    document.body.classList.add('printing');
    window.print(); document.body.classList.remove('printing'); root.innerHTML = '';
  },
  'dues-list'(el) { duesList(+el.dataset.group); },
  'dues-scale'(el) { S.payScale = el.dataset.scale === 'days' ? 'days' : 'weeks'; drawDues(); },
  'dues-paid': duesPaid,
  'dash-prb-card'(el) {
    if (!S.prbDash || S.prbDashStore !== S.store) { S.view = 'prb'; routeSet(); return mount(); }
    if (P.store !== S.store) resetPrb();
    P.data = S.prbDash; P.store = S.store; P.q = ''; P.status = el.dataset.st || '';
    S.view = 'prb'; closeSheet(); mount(); routeSet(); scrollTo({ top: 0, behavior: 'smooth' });
  },
  'dues-prb'(el) {
    if (!S.prbDash || S.prbDashStore !== S.store) return;
    if (P.store !== S.store) resetPrb();
    P.data = S.prbDash; P.store = S.store; P.insured = el.dataset.id;
    P.q = ''; P.status = '';
    S.sec.prb.sel = 'i:' + el.dataset.id; S.sec.prb.q = ''; S.secDetail = true;
    S.view = 'prb'; closeSheet(); mount(); routeSet();
  },
  go(el) { goView(el.dataset.view); },
  'sv-retry'(el) { const j = SV.get(el.dataset.id); if (j) SV.go(j); },
  'sv-form'(el) { openJobForm(SV.get(el.dataset.id)); },
  'sv-drop'(el) { return dropJob(SV.get(el.dataset.id)); },
  'sv-ask'(el) { return askJob(SV.get(el.dataset.id)); },
  'sv-pick': pickConflict,
  'up-again'(el) { const u = UPS.find(x => x.id === el.dataset.id); if (u) return upRun(u, el.dataset.i === undefined ? null : +el.dataset.i); },
  'up-drop'(el) { return upDrop(UPS.find(x => x.id === el.dataset.id)); },
  'up-more-info'(el) { const u = UPS.find(x => x.id === el.dataset.id); if (u) { u.open = !u.open; drawTray(); } },
  'close-sheet': closeSheet,
  'close-overlay'(el, e) { if (e.target === el) closeSheet(); },
  'confirm-yes'() { const r = confirmRes; confirmRes = null; closeSheet(); r?.(true); },
  settings: settingsSheet,
  alerts: alertsSheet,
  'all-files'() { goView('files'); },
  assistant: assistantSheet,
  team: teamSheet,
  company: companySheet,
  migrate: migrateSheet,
  'move-tool'() { if (!isAdmin()) return toast(t('err.role'), 'err'); MV = null; moveSheet(); },
  'mv-apply'(el) { if (!isAdmin()) return toast(t('err.role'), 'err'); return moveApply(+el.dataset.g); },
  'mv-undo'() { if (!isAdmin()) return toast(t('err.role'), 'err'); return moveUndo(); },
  'mv-old'() { if (!isAdmin()) return toast(t('err.role'), 'err'); return oldFoldersSheet(); },
  'mv-slot'(el) { return moveCur(el.dataset.slot); },
  restore() { if (!isAdmin()) return toast(t('err.role'), 'err'); return restoreSheet(); },
  /* v5.3: Check month folders (admin) */
  'month-check'() { if (!isAdmin()) return toast(t('err.role'), 'err'); return monthCheckSheet(); },
  'mc-move'(el) { if (!isAdmin()) return toast(t('err.role'), 'err'); return monthMove(el.dataset.vid); },
  'cn-change'(el) { if (!isAdmin()) return toast(t('err.role'), 'err'); cnoSheet(el.dataset.id); },
  'cn-save'() { if (!isAdmin()) return toast(t('err.role'), 'err'); return cnoSave(); },
  'cn-undo'() { if (!isAdmin()) return toast(t('err.role'), 'err'); return cnoUndo(); },
  'mc-undo'(el) { if (!isAdmin()) return toast(t('err.role'), 'err'); return monthUndo(el.dataset.vid); },
  /* v4.3: Edit with AI */
  'ae-file'(el) { const f = S.files.find(x => x.id === el.dataset.id); if (f) aiEditStart(f.customerId, [f.id]); },
  'ae-cust'(el) { const cid = el.dataset.id || S.sel; aiEditStart(cid, S.files.filter(f => f.customerId === cid && aeReadable(f)).map(f => f.id)); },
  'ae-stop'() { if (AE) { AE.stop = true; drawAiEdit(); } },
  'ae-save'(el) { return aiEditSave(el); },
  'ae-undo'(el) { return aiEditUndo(el.dataset.b, el.dataset.id || ''); },
  'ae-list'() { if (!isAdmin()) return toast(t('err.role'), 'err'); return aiEditsSheet(); },
  'rs-all'(el) { if (!RS) return; for (const r of RS.rows) r.on = !!el.dataset.on; for (const c of $$('[data-rs-on]')) c.checked = !!el.dataset.on; rsBtn(); },
  'rs-apply'() { if (!isAdmin()) return toast(t('err.role'), 'err'); return restoreApply(); },
  'rs-undo'() { if (!isAdmin()) return toast(t('err.role'), 'err'); return restoreUndo(); },
  'mv-detect'(el) { if (!isAdmin()) return toast(t('err.role'), 'err'); return detectFor(+el.dataset.g); },
  /* v4: vehicles */
  // v5.1.3: a tap on a closed card opens it, a tap on the open card's header closes it (only one open at a time)
  'veh-open'(el) {
    const id = el.dataset.id, prev = S.openVeh;
    S.openVeh = prev === id ? '' : id; S.openSlot = '';
    if (!toggleVehCards(prev, S.openVeh)) drawPanel(false);
    loadThumbs();
  },
  /* v5.1: customer-level folders, status chips of the customers panel, "…" menu of the case file */
  cslot(el) { const s = el.dataset.slot; S.openCslot = S.openCslot === s ? '' : s; drawPanel(false); loadThumbs(); },
  /* v5.2 section pages */
  'sec-pick'(el) {
    const kind = $('#sec')?.dataset.kind; if (!kind) return;
    if (S.sec[kind].sel !== el.dataset.key && viewerOpen()) { closeViewer(true); markViewing(''); }   // the viewer shows only the chosen person's files
    S.sec[kind].sel = el.dataset.key; S.secDetail = true;
    if (kind === 'prb' && el.dataset.key.startsWith('i:')) { P.insured = el.dataset.key.slice(2); P.q = ''; P.status = ''; }
    drawSection(true);
    if (narrow()) scrollTo({ top: 0 }); else $('#secMain')?.scrollIntoView({ block: 'nearest' });
  },
  'sec-back'() { S.secDetail = false; drawSection(false); if (narrow()) scrollTo({ top: 0 }); },
  'sec-nm'(el) { S.sec.nonmotor.nm = NMTYPES.includes(el.dataset.v) ? el.dataset.v : ''; if (viewerOpen()) { closeViewer(true); markViewing(''); } drawSection(true); },
  'sec-view'(el) { secView(el.dataset.id); },
  'file-view'() {
    const f = cur?.f, blob = cur?.blob; if (!f || !blob) return;
    const store = S.store;
    openViewer({ items: [fileItem(f)], index: 0, load: () => Promise.resolve(blob), convert: it => downloadAs(it, blob), canConvert: convOk,
      share: store.kind === 'cloud' && canEdit() ? it => run(() => shareLink(S.files.find(x => x.id === it.id) || f)) : null });
  },
  'invlist-tab'(el) { S.invTab = INV_TABS.includes(el.dataset.v) ? el.dataset.v : 'motor'; drawInv(); },
  async 'inv-prb-open'(el) { if (!P.data) await loadPrb(); if (P.data) prbInvoiceOpen(el.dataset.id); },
  'cust-status'(el) { S.filters.status = ['soon', 'expired'].includes(el.dataset.v) ? el.dataset.v : ''; drawPanel(true); },
  'cf-more': caseMoreSheet,
  'veh-slot'(el) {
    const s = el.dataset.slot, open = S.openSlot;
    S.openVeh = el.dataset.veh;
    S.openSlot = open === s ? (VSLOT[s]?.in || '') : s;   // a second tap closes it (5.x goes back to 5)
    drawPanel(false); loadThumbs();
  },
  'veh-add'(el) { vehicleSheet(el.dataset.id || S.sel); },
  'veh-edit'(el) { const v = vehById(el.dataset.id); if (v) vehicleSheet(v.customerId, v); },
  'del-vehicle'(el) { if (!isAdmin()) return toast(t('err.role'), 'err'); const id = el.dataset.id; sheetClose = null; VF = null; return deleteVehicleSheet(id); },
  /* v4: Smart upload: no customer chosen, the AI finds customer, vehicle, month and folder */
  smart(el) {
    const go = files => files.length && run(() => startUpload(files, { smart: true }));
    if (el?.dataset.src) return pickFiles({ capture: el.dataset.src === 'cam', accept: el.dataset.src === 'cam' ? 'image/*' : '', multiple: el.dataset.src !== 'cam' }).then(go);
    return pickFiles().then(go);
  },
  rename() { if (!isAdmin()) return toast(t('err.role'), 'err'); RN = null; renameSheet(); },
  'rn-all'(el) { if (!RN) return; for (const r of RN.rows) r.on = !!el.dataset.on; for (const c of $$('[data-rn-on]')) c.checked = !!el.dataset.on; rnCount(); },
  'rn-apply'() { if (!isAdmin()) return toast(t('err.role'), 'err'); return renameApply(); },
  'rn-undo'() { if (!isAdmin()) return toast(t('err.role'), 'err'); return renameUndo(); },
  'share-link'() { if (cur?.f && S.store.kind === 'cloud') return shareLink(cur.f); },
  'share-stop'() { if (cur?.f && S.store.kind === 'cloud') return stopShare(cur.f); },
  'copy-link': copyLink,
  async 'mig-run'(el) {
    if (el.dataset.dry) return migRun(true, el);
    if (!await confirmBox(t('mig.confirm'), t('mig.run'), false)) return migrateSheet();
    migrateSheet();
    return migRun(false, $('#migGo'));
  },
  lang(el) { changeLang(el.dataset.l); },
  datefmt(el) { setDateFmt(el.dataset.v); settingsSheet(); drawAll(false); },
  // v4.10 appearance (per person): preset, accent, cards, text size, spacing; applied at once, saved with the account
  look(el) { setLook({ ...S.look, [el.dataset.k]: el.dataset.v }); },
  'look-reset'() { setLook({ ...look.DEFAULTS }); },
  'look-theme'(el) { const th = look.THEMES[el.dataset.v] ? el.dataset.v : 'lime'; setLook({ ...S.look, theme: th, scheme: look.THEMES[th].scheme, accent: '', wall: S.look.wall === 'photo' ? 'photo' : '' }); },
  'look-glass-reset'() { setLook({ ...S.look, ...look.GLASS_DEFAULTS, gtint: 'white' }); },
  'look-glass-preset'(el) { const g = look.GLASS_PRESETS[el.dataset.v]; if (g) setLook({ ...S.look, ...g }); },   // v5.1.3
  'bg-remove': () => bgRemove(),
  'av-remove'(el) { return avatarRemove(el.dataset.id); },
  // v4.9 appearance: Light / Dark / Auto (follows the phone); applied by the small script in index.html

  reload() { location.reload(); },
  add: addSheet,
  upload() {
    const cid = uploadTarget();
    if (!cust(cid)) return pickCustomerSheet('file');
    pickFiles().then(files => files.length && run(() => startUpload(files, uploadSpot(cid))));
  },
  camera() {
    const cid = uploadTarget();
    if (!cust(cid)) return pickCustomerSheet('file');
    pickFiles({ capture: true, accept: 'image/*', multiple: false }).then(files => files.length && run(() => startUpload(files, uploadSpot(cid))));
  },
  'add-file'(el) {
    const cid = S.sel;
    if (!cust(cid)) return pickCustomerSheet('file');
    const vid = el.dataset.veh || '', slot = FILE_SLOTS.includes(el.dataset.slot) || isC(el.dataset.slot) ? el.dataset.slot : '';
    sourceSheet(files => startUpload(files, { cid, vid: isC(slot) ? '' : vid, slot }));
  },
  'new-customer'() { customerSheet(); },
  'edit-customer'() { customerSheet(cust(S.sel)); },
  'pick-customer'(el) { pickCustomerSheet(el.dataset.next || 'file'); },
  picked(el) {
    const id = el.dataset.id;
    if (el.dataset.next === 'invoice') return openBill(cust(id));
    if (el.dataset.next === 'income') return incomeAdd(id);
    if (el.dataset.next === 'quote') return quoteFor(id);
    S.sel = id;
    sourceSheet(files => startUpload(files, { cid: id }));
  },
  async src(el) {
    const cb = srcCb; if (!cb) return;
    const cam = el.dataset.src === 'cam';
    const files = await pickFiles({ capture: cam, accept: cam ? 'image/*' : cb.accept, multiple: !cam });
    if (files.length) { srcCb = null; cb.onPick(files); }
  },
  select(el) {
    if (S.sel !== el.dataset.id || el.dataset.veh) { S.openVeh = el.dataset.veh || ''; S.openSlot = ''; S.folderTab = ''; S.openCslot = ''; }
    S.sel = el.dataset.id; S.mobileDetail = true; drawPanel(true); loadThumbs(); if (narrow()) scrollTo({ top: 0 }); },
  back() { S.mobileDetail = false; drawPanel(false); if (narrow()) $('#panel')?.scrollIntoView({ block: 'start' }); },
  // v6.1.1 the home card "Policies expiring" (and its arrow, types, "expired"): the page with that filter
  'exp-open'(el) { S.expKind = el.dataset.k || ''; S.expWin = el.dataset.w || ''; S.filters = noFilters(); goView('exp'); },
  'exp-kind'(el) { S.expKind = el.dataset.k; drawExp(); },
  'exp-win'(el) { S.expWin = el.dataset.k; drawExp(); },
  'veh-all'() { S.allVeh = S.sel; drawPanel(false); loadThumbs(); },
  tab(el) { S.folderTab = el.dataset.folder; drawPanel(true); loadThumbs(); },
  'clear-filters'() { S.filters = noFilters(); drawFilters(true); drawResults(true); },
  'open-customer'(el) { openCustomer(el.dataset.id, el.dataset.veh || ''); },
  'open-file'(el) { return openFile(el.dataset.id); },
  'open-link'(el) { window.open(el.dataset.url, '_blank', 'noopener'); },
  'open-root'() { if (S.me?.root) window.open('https://drive.google.com/drive/folders/' + encodeURIComponent(S.me.root), '_blank', 'noopener'); },
  async 'up-more'() {
    const files = sizeFilter(await pickFiles());
    if (!U) return;
    for (const file of files) {
      const it = newRow(file, { cid: U.fixedCid });
      const list = U.fixedCid ? vehOf(U.fixedCid) : [];
      if (list.length === 1) { it.vkey = list[0].id; it.vconf = 'high'; }
      it.conf = rowConf(it); autoName(it);
      U.items.push(it);
    }
    drawUpload(); aiQueue();
  },
  'up-ask'(el) { const it = U?.items[+el.closest('.up-row').dataset.i]; if (it) rowPick(it, 'vkey', el.dataset.v); },
  'up-remove'(el) { if (!U || U.busy) return; U.items.splice(+el.closest('.up-row').dataset.i, 1); planUpload(); U.items.length ? drawUpload() : closeSheet(); },
  'do-upload': doUpload,
  'ai-new'(el) { return ACT.smart(el); },   // v3 "Add customer with AI" is now Smart upload
  'up-ai-retry'(el) { const it = U?.items[+el.closest('.up-row').dataset.i]; if (!it) return; it.ai = 'wait'; it.err = ''; drawUpload(); aiQueue(); },
  'dl-file'() { if (cur?.blob) download(cur.blob, cur.f.name); },
  'conv-file'(el) {
    const f = S.files.find(x => x.id === el.dataset.id) || (cur?.f.id === el.dataset.id ? cur.f : null); if (!f) return;
    downloadAs(fileItem(f), cur?.f.id === f.id ? cur.blob : null);
  },
  'prb-conv'(el) {
    const row = P.data?.rows.find(r => r.id === el.dataset.id); if (!row) return;
    downloadAs({ id: row.id, name: row.fileName || row.name, mime: row.mime, src: 'prb' });
  },
  'share-file'() { if (cur?.blob) return shareBlob(cur.blob, cur.f.name); },
  async 'del-file'(el) {
    if (!isAdmin()) return toast(t('err.role'), 'err');
    const f = S.files.find(x => x.id === el.dataset.id);
    if (!await confirmBox(t('del.file', { x: esc(f.name) }) + delTip())) return;
    toast(t('sv.deleting')); await S.store.deleteFile(f.id);
    applyNews(S, { gone: [f.id] }); softDraw(); toast(t('t.fileDeleted'));
  },
  async 'del-customer'(el) {
    if (!isAdmin()) return toast(t('err.role'), 'err');
    const c = cust(el.dataset.id), n = S.files.filter(f => f.customerId === c.id).length;
    if (!await confirmBox((n ? t('del.customerN', { x: esc(c.name), n }) : t('del.customer', { x: esc(c.name) })) + delTip())) return;
    toast(t('sv.deleting')); await S.store.deleteCustomer(c.id); S.mobileDetail = false;
    applyNews(S, { gone: [c.id] }); sortCustomers(); softDraw(); toast(t('t.customerDeleted'));
  },
  'open-bill'(el) { return openSavedBill(el.dataset.id); },
  'new-invoice'(el) { const id = el.dataset.id || (caseOnScreen() ? S.sel : hasPanel() ? '' : S.filters.customer); if (!cust(id)) return pickCustomerSheet('invoice'); openBill(cust(id), el.dataset.veh || ''); },
  'open-invoice'(el) { invoiceSheet(el.dataset.id); },
  async 'inv-paid'(el) {
    const inv = S.invoices.find(i => i.id === el.dataset.id);
    if (!await confirmBox(t('inv.paidQ', { x: esc(inv.no), y: baht(inv.t?.total || 0) }), t('inv.markPaid'), false)) return;
    toast(t('inv.making'));
    const x = await thenNews(() => S.store.updateInvoice(inv.id, { paid: inv.t.total }, dfmt()));
    toast(t('inv.paidDone')); invoiceSheet(x.id);
  },
  'inv-share'() { if (curInv?.blob) return shareBlob(curInv.blob, (S.invoices.find(i => i.id === curInv.id)?.no || 'invoice') + '.pdf'); },
  'inv-print'(el) { const inv = S.invoices.find(i => i.id === el.dataset.id); if (inv) printInvoice(inv); },
  'co-logo'() { return pickLogo(); },
  'co-logo-rm'() { CO.remove = true; CO.logo = null; $('#logoBox').innerHTML = icon('image', 28); },
  'as-chip'(el) { const i = $('#asq'), more = el.textContent.includes('…'); i.value = el.textContent.replace('…', '').trim() + (more ? ' ' : ''); i.focus(); drawAsk(more ? '' : i.value); },
  'as-new'(el) { customerSheet({ name: el.dataset.name }); },
  async seed() { if (S.store?.kind !== 'local') return; closeSheet(); await seedDemo(S.store, lang); await reload(true); toast(t('t.seeded')); },
  async wipe() {
    if (S.store?.kind !== 'local') return;
    if (!await confirmBox(t('wipe.q'), t('wipe.ok'))) return;
    for (const c of S.customers) await S.store.deleteCustomer(c.id);
    try { for (const k of ['by_income', 'by_prospects', 'by_quotes', 'by_lapses']) localStorage.removeItem(k); } catch { }   // demo data of this device only
    resetIncome(); resetQuotes();
    await reload(true); toast(t('t.wiped'));
  },
  async 'mode-local'() { setMode('local'); closeSheet(); S.company = null; await connect(); },
  async 'mode-cloud'() { setMode('cloud'); closeSheet(); S.company = null; await connect(); },
  async 'sign-out'() {
    // device password: end this device's session on the server too, then remove the blob
    const c = device.current();
    if (c && S.store) await S.store.revokeSession(c.sid).catch(() => { });
    device.forget();
    auth.signOut(); S.me = null; S.store = null; S.customers = []; S.files = []; S.invoices = []; S.lapses = []; S.lap = []; lapOwn.clear(); S.company = null; dropBg(); applyRole(); closeSheet(); resetIncome(); resetQuotes(); clearDrafts(); googleGate('signin');
  },
  async retry() {
    auth.drop();
    try { await auth.init(lang); } catch { return showGate('gis'); }
    const tok = await auth.getToken(); if (tok) enterCloud(); else showGate('signin');
  },
  async 'switch-account'() { device.forget(); auth.signOut(); dropBg(); googleGate('signin'); clearDrafts(); },
  devices: devicesSheet,
  'dv-set'() { closeSheet(); showGate('setpin'); },
  // v4.8: "Lock" (top bar and Settings): the password is needed on the next start; stay-unlocked time; optional auto-lock
  'dv-lock'() { if (!device.has()) return; closeSheet(); lockNow(); toast(t('dv.locked')); },   // lockNow → device.lock(): tag removed at once
  'dv-stay'(el) { device.setStayDays(+el.dataset.v); settingsSheet(); },
  'dv-idle'(el) { device.setIdleLock(el.dataset.v === '1'); settingsSheet(); },
  async 'dv-skip'() { device.skip(); if (S.store) await reload(true); else googleGate('signin'); },
  async 'dv-forgot'() {
    if (!await confirmBox(t('dv.forgotQ'), t('dv.forgotOk'), false)) return;
    device.forgetForReset(); S.pinLeft = null; S.pinMsg = '';
    auth.signOut();   // a real Google sign-in is needed, not a silent one
    googleGate('signin'); clearDrafts();
  },
  async 'dv-revoke'(el) {
    const sid = el.dataset.sid, all = !!el.dataset.all;
    if (device.current()?.sid === sid) {
      if (!await confirmBox(t('dv.revokeSelfQ'), t('dv.signout'))) return;
      return ACT['sign-out']();
    }
    if (!await confirmBox(t('dv.revokeQ', { x: `<b>${esc(el.dataset.name)}</b>` }), t('dv.signout'))) return;
    await (all ? S.store.revokeAny(sid) : S.store.revokeSession(sid));
    devicesSheet(); toast(t('dv.revoked'));
  },
  async 'team-remove'(el) {
    const email = el.dataset.email;
    if (!await confirmBox(t('team.removeQ', { x: `<b dir="ltr">${esc(email)}</b>` }), t('team.remove'))) return;
    const list = await S.store.aclRemove(email);
    teamSheet(); drawTeam(list); toast(t('team.removed', { x: email }));
  },
};
// v5.5 bills (invoice v2): Motor creation is handled by js/billui.js.
Object.assign(ACT, initBill({ t, esc, icon, sheet, toast, vehLabel, store: () => S.store, vehicles: cid => latestOf(vehOf(cust(cid))), onClose: f => { sheetClose = f; },
  files: () => S.files, confirm: confirmBox, ymText,
  // v5.7 saved-file picker: every vehicle of the customer (all months + vehicle #1), thumbnails, full-screen preview
  allVehicles: cid => vehOf(cid), thumbs: ids => S.store?.kind === 'cloud' && S.store.thumbs ? S.store.thumbs(ids).then(r => { for (const [id, url] of Object.entries(r || {})) { const f = url && S.files.find(z => z.id === id); if (f) f.thumb = url; } return r; }) : Promise.resolve({}),
  preview: (list, i) => { const store = S.store; openViewer({ items: list.map(fileItem), index: i, load: it => store.getBlob(it.id), convert: it => downloadAs(it), canConvert: convOk }); },
  // v6.2 source files of a bill: docked next to it (host) or full screen with Back; files of this device come from memory
  openFile: (items, i, o = {}) => { const store = S.store; openViewer({ host: o.host, back: o.back, index: i, onShow: o.onShow, onClose: o.onClose,
    items: items.map(z => z.f ? fileItem(z.f) : fileItem({ id: z.id, name: z.name, mime: z.file.type, blob: z.file })),
    load: async it => { if (it.f.blob) return it.f.blob; try { return await store.getBlob(it.id); } catch (e) { if (S.store === store && (e?.code === 'not_found' || e?.code === 'deleted')) o.onGone?.(it); throw e; } } }); },
  closeFile: () => closeViewer(), who: () => S.mode === 'local' ? 'local' : S.me?.email || '',
  customer: cid => cust(cid), download, changed: () => { S.bills = null; loadBills(true); if (S.view === 'inv') drawInv(); }, canEdit, admin: isAdmin, fmtDay, aiErr, canDelete: billDelOk, delTip,
  realVid: async (vid, cid) => {
    if (!String(vid).startsWith('L:')) return vid;
    const r = await realVehicle(vehById(vid), cid), c = cust(cid);
    if (c && !c.legacyHidden) c.legacyHidden = r.id;   // v5.7: vehicle #1 is now this record (the backend set the same marker)
    if (r?.id && !S.vehicles.some(v => v.id === r.id)) S.vehicles.push(r);
    return r.id;
  },
  }), initQuotes({ t, esc, icon, sheet, toast, num, close: closeSheet, confirm: confirmBox, onClose: f => { sheetClose = f; }, handleError, canEdit, admin: isAdmin, hidden: staffHidden, delTip, download, fmtDay,
    store: () => S.store, me: () => S.me, today: isoToday, customer: cid => cid ? cust(cid) : undefined, latest: cid => latestOf(vehOf(cust(cid))), reload: () => reload(), openCustomer: (id, vid) => openCustomer(id, vid), thenNews, softDraw,
    lapses: () => S.lap || [], lapseOn, lapsePut, expRow: k => expNow().rows.find(r => rowKey(r) === k), insured: id => insuredOf(id), openInsured: id => ACT['dues-prb']({ dataset: { id } }), vehicle: id => id ? vehById(id) : undefined, kindOfRow,
    redraw: () => { if (S.view === 'quotes') quotePage(); if (S.view === 'dash') drawCharts(); if (hasPanel() && S.sel) drawPanel(false); } }), initIncome({ t, esc, icon, sheet, toast, num, close: closeSheet, confirm: confirmBox, onClose: f => { sheetClose = f; }, handleError, admin: isAdmin, store: () => S.store, me: () => S.me,
    customer: cid => cust(cid), vehiclesOf: cid => vehOf(cust(cid)), pickCustomer: () => pickCustomerSheet('income'), today: isoToday, fmtDay, ymText, be: () => dateFmt() === 'be',
    monthText: i => new Intl.DateTimeFormat(lang === 'th' ? 'th-TH-u-ca-gregory' : lang === 'fa' ? 'fa-IR-u-ca-gregory' : 'en-GB', { month: 'long' }).format(new Date(2026, i, 15)),
    vehicleGone: r => !!r.vid && !cust(r.cid) || !!r.vid && !vehOf(cust(r.cid)).some(v => v.id === r.vid || v.plate === r.plate),
    redraw: () => { if (S.view === 'payment') incomePage(); else if (hasPanel() && S.sel) drawPanel(false); } }), initTrash({ t, esc, icon, sheet, toast, confirm: confirmBox, close: closeSheet, onClose: f => { sheetClose = f; }, store: () => S.store, prbStale: () => { P.data = null; S.prbDash = null; },
    owner: isOwner, admin: isAdmin, staffOn: staffOk, staffSeen, fmtDay, ymText, handleError, reload: () => { lapOwn.clear(); return reload(); }, files: () => S.files, customers: () => S.customers,
    customer: cid => cust(cid), records: () => S.vehicles, vehiclesOf: cid => vehOf(cid), vehById,
    slotName: id => VSLOT[id]?.th || id || t('hs.noSlot'), fieldLabel }), initBackups({ t, esc, icon, sheet, toast, confirm: confirmBox, onClose: f => { sheetClose = f; },
    store: () => S.store, owner: isOwner, fmtDay, handleError, reload: () => reload(), fieldLabel }), initBillSettings({ t, esc, icon, sheet, toast, close: closeSheet, confirm: confirmBox, admin: isAdmin, store: () => S.store, onClose: f => { sheetClose = f; } }));

/* ================= events ================= */
document.addEventListener('click', e => {
  const el = e.target.closest('[data-act], a[href^="tel:"]'); if (!el?.dataset.act) return;   // a phone link inside a clickable row only calls
  if (el.tagName === 'A') e.preventDefault();
  const act = el.dataset.act, fn = ACT[act];
  if (!fn) return;
  if (EDIT_ACTS.has(act) && !canEdit()) return toast(t('err.role'), 'err');
  if (STAFF_NO.has(act) && isStaff()) return toast(t('err.role'), 'err');
  run(() => fn(el, e));
});

document.addEventListener('submit', e => {
  const form = e.target.closest('[data-form]'); if (!form) return;
  e.preventDefault();
  const kind = form.dataset.form;
  const btn = $(`[form="${form.id}"]`) || form.querySelector('.btn.primary');
  run(async () => {
    if (kind === 'prb') return prbSave();
    if (kind === 'cn') return isAdmin() ? cnoSave() : undefined;
    if (kind === 'unlock') {
      const pin = form.pin.value;
      if (!pin) return;
      const b = $('#ulbtn'); b.disabled = true; b.querySelector('span').textContent = t('dv.checking');
      try { await device.open(pin); } catch { b.disabled = false; return; }
      return enterCloud();
    }
    if (kind === 'setpin') {
      const pin = form.pin.value, msg = $('#spMsg');
      if (!device.okPin(pin)) { msg.textContent = t('dv.short'); return form.pin.focus(); }
      if (pin !== form.pin2.value) { msg.textContent = t('dv.mismatch'); return form.pin2.focus(); }
      const b = $('#spbtn'); b.disabled = true;
      try {
        const name = form.name.value.trim() || device.guessName();
        const sess = await S.store.createDeviceSession(name, device.oldSid());
        await device.seal(sess, pin, { email: S.me.email, name });
        await device.remember();   // v4.8: stays unlocked on this device for the chosen time
        auth.drop();   // from now on this device uses its own session; the Google token is not kept
        toast(t('dv.saved'));
        await reload(true);
      } finally { if (b.isConnected) b.disabled = false; }
      return;
    }
    if (kind === 'team-add') {
      const d = Object.fromEntries(new FormData(form));
      const email = d.email.trim().toLowerCase();
      const b = form.querySelector('button'); b.disabled = true;
      try { drawTeam(await S.store.aclSet(email, d.role)); form.reset(); toast(t('team.added', { x: email })); }
      finally { b.disabled = false; }
      return;
    }
    if (kind === 'company') {
      if (!isAdmin()) return toast(t('err.role'), 'err');
      const s = Object.fromEntries(new FormData(form));
      if (CO.logo) s.logo = CO.logo;
      if (CO.remove) s.removeLogo = true;
      if (btn) btn.disabled = true;
      try { S.company = await S.store.saveSettings(s); closeSheet(); toast(t('co.saved')); }
      finally { if (btn?.isConnected) btn.disabled = false; }
      return;
    }
    if (kind === 'invoice') return;
    if (!canEdit()) return toast(t('err.role'), 'err');
    if (btn) btn.disabled = true;
    try {
      if (kind === 'customer') await saveCustomerForm(form);
      else if (kind === 'vehicle') await saveVehicleForm(form);
      else if (kind === 'file') {
        const d = Object.fromEntries(new FormData(form));
        const f = S.files.find(x => x.id === form.dataset.id);
        const next = { name: d.name.trim() || f.name, type: d.type, expiry: d.expiry || '', note: (d.note ?? f.note ?? '').trim(), ptype: d.ptype || '', nmtype: d.nmtype || '' };
        const patch = Object.fromEntries(Object.entries(next).filter(([k, x]) => x !== (f[k] || '')));
        closeSheet();
        if (!Object.keys(patch).length) return toast(t('sv.same'));
        saveEdit('file', f.id, patch, f, { label: next.name,
          form: () => run(async () => { await openFile(f.id); const g = $('#fform'); if (g) for (const [k, x] of Object.entries(patch)) if (g.elements[k]) g.elements[k].value = x; }),
          // a backend before Version 21 saves the rest but not the insurance type: say so instead of "Saved"
          done: r => { const lost = (patch.ptype || patch.nmtype) && r && typeof r === 'object' && !('ptype' in r); toast(t(lost ? 'fl.tagsOld' : 't.saved'), lost ? 'err' : ''); } });
      }
    } finally { if (btn?.isConnected) btn.disabled = false; }
  });
});

let qT;
document.addEventListener('input', e => {
  const el = e.target;
  if (el.dataset.gk) {   // glass sliders: live (v5.1.3: one redraw per animation frame + the preview), saved on release
    const k = el.dataset.gk; S.look = look.markV5({ ...S.look, [k]: el.value });
    const o = $('#go-' + k); if (o) o.textContent = glassVal(k, S.look[k]);
    if (!lookRaf) lookRaf = requestAnimationFrame(() => {
      lookRaf = 0; applyLook();
      const cur = look.glassPresetOf(S.look);
      for (const b of $$('.gl-presets .gp-chip')) { b.classList.toggle('on', b.dataset.v === cur); b.setAttribute('aria-pressed', b.dataset.v === cur); }
    });
    return;
  }
  if (el.closest('#prbForm')) { prbReviewHint(); return; }
  if (el.id === 'cnTo') { cnoHint(); return; }
  if (el.dataset.pi !== undefined && PR?.batch) {
    const it = PR.items[+el.dataset.pi]; if (!it || it.state === 'saved') return;
    if (el.dataset.pk === 'ins_name') it.insured.name = el.value.trim(); else it.row[el.dataset.pk] = el.value.trim();
    if (it.state === 'failed') it.state = '';
    prbBatchChecks(); return;
  }
  if (el.id === 'prbSearch') {
    P.q = el.value; $('#prbRows').innerHTML = prbTable(prbRows()); return;
  }
  if (el.id === 'prbStatus') { P.status = el.value; drawPrb(); return; }
  if (el.id === 'secQ') {   // v5.2: only the list and the chosen person change; the box keeps focus
    const kind = $('#sec')?.dataset.kind; if (!kind) return;
    S.sec[kind].q = el.value; clearTimeout(qT); qT = setTimeout(() => drawSection(false), 120); return;
  }
  if (el.id === 'langSel') changeLang(el.value);
  else if (el.dataset.stHide) {
    const hide = [...document.querySelectorAll('[data-st-hide]')].filter(x => x.checked).map(x => x.dataset.stHide);
    run(async () => { drawStaffHide(await S.store.staffHideSave(hide)); toast(t('st.saved')); });
  }
  else if (el.dataset.teamRole) run(async () => { drawTeam(await S.store.aclSet(el.dataset.teamRole, el.value)); toast(t('team.changed')); });
  else if (el.dataset.f) {
    S.filters[el.dataset.f] = el.value;
    if (el.dataset.f === 'q') S.allVeh = '';
    if (el.dataset.f === 'customer' && el.value && hasPanel()) { if (S.sel !== el.value) { S.openVeh = ''; S.openSlot = ''; S.folderTab = ''; } S.sel = el.value; S.mobileDetail = true; }
    if (el.dataset.f === 'q') { clearTimeout(qT); qT = setTimeout(() => { drawFilters(); drawResults(false); }, 120); }
    else { drawFilters(true); drawResults(true); }
  }
  else if (el.dataset.u && U) {
    const it = U.items[+el.closest('.up-row').dataset.i];
    if (el.dataset.u === 'name') { it.name = el.value; it.nameEdited = true; }
    else rowPick(it, el.dataset.u, el.value);
  }
  else if ((el.dataset.ncF || el.dataset.nvF) && U) {
    const card = el.closest('[data-nc],[data-nv]');
    if (el.dataset.ncF) { const n = U.newCust[card.dataset.nc]; n.data[el.dataset.ncF] = (n.edit ||= {})[el.dataset.ncF] = el.value; }
    else { const n = U.newVeh[card.dataset.nv], k = el.dataset.nvF; n.edit ||= {}; if (k === 'ym') n.ym = n.edit.ym = el.value; else if (k === 'model') { n.data.model = n.edit.model = el.value; delete n.data.brand; n.edit.brand = ''; } else n.data[k] = n.edit[k] = el.value; }
    for (const x of U.items) autoName(x);
    for (const x of $$('.up-row')) { const it = U.items[+x.dataset.i], inp = x.querySelector('[data-u="name"]'); if (it && inp && document.activeElement !== inp) inp.value = it.name; }
  }
  else if (el.dataset.mv && MV) {
    const row = el.closest('.mv-row'), r = MV.groups[+row.dataset.g].rows[+row.dataset.r], k = el.dataset.mv;
    if (k === 'name') { r.name = el.value; r.nameEdited = true; }
    else { r[k] = k === 'plate' ? el.value.trim() : el.value; if (k !== 'slot') r.touched = true; const n = row.querySelector('[data-mv="name"]'); if (n && !r.nameEdited) n.value = mvRowName(r); }
    row.classList.toggle('need', !r.plate || !r.slot);
    const g = MV.groups[+row.dataset.g], b = $(`[data-act="mv-apply"][data-g="${row.dataset.g}"]`), ok = g.rows.filter(x => x.on && !x.done && x.plate && x.slot && x.ym).length;
    if (b) { b.disabled = !ok; b.textContent = t('mv.apply', { n: ok }); }
  }
  else if (el.dataset.ae && AE) { const r = AE.rows[+el.closest('.ae-row').dataset.aei]; if (el.dataset.ae === 'name') aePick(r, 'name', el.value); else aePick(r, el.dataset.ae, el.value); }
  else if (el.dataset.rsName !== undefined && RS) { RS.rows[+el.closest('.rs-row').dataset.rs].want = el.value; rsBtn(); }
  else if (el.dataset.rsBack !== undefined && RS) RS.rows[+el.closest('.rs-row').dataset.rs].back = el.value === '1';
  else if (el.dataset.mvdYm !== undefined && MV) {   // a detected vehicle's month: its rows follow (unless changed by hand)
    const box = el.closest('.mv-dv'), gi = +box.dataset.g, g = MV.groups[gi], v = g.det.vehicles.find(x => x.key === box.dataset.k);
    v.ym = el.value;
    for (const r of g.rows) if (r.det === v.key && !r.touched && !r.done) r.ym = el.value;
    mvSyncRows(gi);
  }
  else if (el.dataset.rnName && RN) { RN.rows[+el.dataset.rnName].name = el.value; }
  else if (el.dataset.diff && U) { U.toggles[el.dataset.diff] = el.checked; drawUpload(); }
  else if (el.id === 'asq') drawAsk(el.value);
});
// checkboxes fire "change" (not always "input") in older Safari
document.addEventListener('change', e => {
  if (backupChange(e.target)) return;   // v6.0 backup preview ticks
  if (e.target.dataset?.gk) { saveLookSoon(); return; }   // v5.1.3: a glass slider is saved when it is released
  if (e.target.matches?.('input[data-bg-file]')) { const f = e.target.files?.[0]; e.target.value = ''; if (f) run(() => bgUpload(f)); return; }
  if (e.target.matches?.('input[data-av-file]')) { const f = e.target.files?.[0]; e.target.value = ''; if (f) run(() => avatarUpload(e.target.dataset.id, f)); return; }
  if (e.target.matches?.('input[name=vcolor]')) { e.target.closest('.vc-pick')?.querySelectorAll('label').forEach(l => l.classList.toggle('on', l.contains(e.target))); }
  if (e.target.hasAttribute('data-pskip') && PR?.batch) {
    const it = PR.items[+e.target.dataset.pskip];
    if (it && it.state !== 'saved') { it.skip = e.target.checked; e.target.closest('tr')?.classList.toggle('skip', it.skip); prbBatchChecks(); }
    return;
  }
  if (e.target.hasAttribute('data-prb-route') && U && !U.busy) {
    const it = U.items[+e.target.dataset.prbRoute];
    it.prbRoute = e.target.checked; it.routePicked = true;
    planUpload(); drawUpload(); return;
  }
  const el = e.target;
  if (el.dataset.nvF && U) { drawUpload(); return; }   // a new vehicle's plate or month: month column and names
  if (el.type !== 'checkbox') return;
  if (el.dataset.diff && U) { U.toggles[el.dataset.diff] = el.checked; drawUpload(); }
  if (el.dataset.rnOn && RN) { RN.rows[+el.dataset.rnOn].on = el.checked; rnCount(); }
  if (el.dataset.aeOn !== undefined && AE) { AE.rows[+el.closest('.ae-row').dataset.aei].on = el.checked; drawAiEdit(); }
  if (el.dataset.aenvOk !== undefined && AE) { AE.newVeh[el.closest('[data-aenv]').dataset.aenv].ok = el.checked; drawAiEdit(); }
  if (el.dataset.aevd && AE) { AE.vd[el.dataset.aevd] = el.checked; drawAiEdit(); }
  if (el.dataset.rsOn !== undefined && RS) { RS.rows[+el.closest('.rs-row').dataset.rs].on = el.checked; rsBtn(); }
  if (el.dataset.mvdOn !== undefined && MV) {   // untick a detected vehicle: its files are not moved
    const box = el.closest('.mv-dv'), gi = +box.dataset.g, g = MV.groups[gi], v = g.det.vehicles.find(x => x.key === box.dataset.k);
    v.on = el.checked; box.classList.toggle('off', !el.checked);
    for (const r of g.rows) if (r.det === v.key && !r.done) r.on = el.checked;
    mvSyncRows(gi);
  }
  if (el.dataset.mvOn !== undefined && MV) {
    const row = el.closest('.mv-row'), g = MV.groups[+row.dataset.g]; g.rows[+row.dataset.r].on = el.checked;
    const b = $(`[data-act="mv-apply"][data-g="${row.dataset.g}"]`), ok = g.rows.filter(x => x.on && !x.done && x.plate && x.slot && x.ym).length;
    if (b) { b.disabled = !ok; b.textContent = t('mv.apply', { n: ok }); }
  }
  if ((el.dataset.ncOk !== undefined || el.dataset.nvOk !== undefined) && U) {
    const card = el.closest('[data-nc],[data-nv]');
    (card.dataset.nc ? U.newCust[card.dataset.nc] : U.newVeh[card.dataset.nv]).ok = el.checked;
    card.classList.toggle('ok', el.checked);
  }
});

// drag & drop, and paste from the clipboard (editors only): files go to the open case file
let dragN = 0;
const hasFiles = e => [...(e.dataTransfer?.types || [])].includes('Files') && canEdit() && !S.gate;
addEventListener('dragenter', e => { if (hasFiles(e)) { dragN++; $('#drop').classList.add('on'); } });
addEventListener('dragleave', e => { if (hasFiles(e) && --dragN <= 0) { dragN = 0; $('#drop').classList.remove('on'); } });
addEventListener('dragover', e => { if (hasFiles(e)) e.preventDefault(); });
addEventListener('drop', e => {
  if (!hasFiles(e)) return;
  e.preventDefault(); dragN = 0; $('#drop').classList.remove('on');
  if (U || $('#sheet-root .overlay')) return;
  if (S.view === 'prb') return run(() => prbStart([...e.dataTransfer.files].map(file => ({ file }))));
  const dc = e.target.closest?.('[data-customer]');
  // dropped on a case file: that customer (and the vehicle / folder it was dropped on); anywhere else: Smart upload
  if (!dc) return run(() => startUpload(e.dataTransfer.files, { smart: true }));
  S.sel = dc.dataset.customer;
  const vc = e.target.closest?.('[data-veh]'), sl = e.target.closest?.('[data-slot]');
  const ds = FILE_SLOTS.includes(sl?.dataset.slot) || isC(sl?.dataset.slot) ? sl.dataset.slot : '';   // v5.1: also a customer-level folder
  run(() => startUpload(e.dataTransfer.files, { cid: S.sel, vid: isC(ds) ? '' : vc?.dataset.veh || '', slot: ds }));
});
addEventListener('paste', e => {
  const f = e.clipboardData?.files;
  if (!f?.length || !canEdit() || S.gate || e.target.closest('input,textarea') || $('#sheet-root .overlay')) return;
  if (S.view === 'prb') { e.preventDefault(); return run(() => prbStart([...f].map(file => ({ file })))); }
  const cid = uploadTarget();
  e.preventDefault(); run(() => startUpload(f, cust(cid) ? uploadSpot(cid) : { smart: true }));
});

addEventListener('keydown', e => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k' && !S.gate) { e.preventDefault(); assistantSheet(); }
  if (e.key === 'Escape' && !e.defaultPrevented) closeSheet();   // v5.2: Esc in the viewer closes only the viewer
});
addEventListener('resize', syncChrome);
document.addEventListener('error', e => { const img = e.target; if (img.matches?.('img.th')) img.outerHTML = `<span class="ft">${icon(img.dataset.ic || 'file', 26)}</span>`; }, true);

// Swipe a sheet down by its handle to close it (phone)
let drag = null;
document.addEventListener('pointerdown', e => {
  const g = e.target.closest('.grab, .sh-head'); if (!g || e.pointerType === 'mouse' || e.target.closest('button,input,select')) return;
  const sh = g.closest('.sheet'); if (!sh) return;
  drag = { sh, y: e.clientY, dy: 0 };
  sh.style.transition = 'none';
});
document.addEventListener('pointermove', e => { if (!drag) return; drag.dy = Math.max(0, e.clientY - drag.y); drag.sh.style.transform = `translateY(${drag.dy}px)`; });
const endDrag = () => { if (!drag) return; const { sh, dy } = drag; drag = null; sh.style.transition = ''; sh.style.transform = ''; if (dy > 110) closeSheet(); };
document.addEventListener('pointerup', endDrag); document.addEventListener('pointercancel', endDrag);

addEventListener('offline', () => toast(t('err.offline'), 'err'));

// "Reading… 1:25": time since the AI request started (Google can take minutes when busy)
setInterval(() => {
  for (const el of $$('[data-since]')) {
    const s0 = +el.dataset.since; if (!s0) continue;
    const sec = Math.floor((Date.now() - s0) / 1000);
    el.textContent = sec < 5 ? '' : `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
    el.closest('.scan, .ai-line')?.classList.toggle('slow', sec >= 20);
  }
}, 1000);

/* ================= start ================= */
// v5.3: when Claude fails, every AI request asks the user (Try Claude again / Use Gemini this time / Cancel)
setAiAsk(() => askClaudeFailed());
{ const st = document.createElement('style'); st.textContent = INVOICE_CSS; document.head.append(st); }
for (const el of $$('[data-ico]')) el.outerHTML = icon(el.dataset.ico, el.closest('.tabbar') ? 24 : 18);
// v5.0 liquid glass behind the app + sliding selection on the three tab bars
glass.initGlass({ canvas: $('#glass'), wall: $('#wall') });
applyLook();
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => { if (S.look.scheme === 'auto') applyLook(); });
for (const id of ['#nav', '#pills', '#tabbar']) attachSlider($(id), '[data-view]');
// v4.9: short language names in the narrow phone top bar ("English" did not fit); full names elsewhere
const LANG_SHORT = { en: 'EN', th: 'ไทย', fa: 'فا' }, phoneMq = matchMedia('(max-width: 820px)');
function fillLangSel() {
  const sel = $('#langSel');
  sel.innerHTML = Object.entries(LANGS).map(([k, l]) => `<option value="${k}">${LANG_SHORT[k] || l}</option>`).join('');
  sel.value = lang;
}
fillLangSel();
phoneMq.addEventListener?.('change', fillLangSel);
applyStatic();
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  // When a new version takes over right after the app opened, reload once so the new files are used.
  // Not later in the session, so nothing the user is typing is lost.
  const hadController = !!navigator.serviceWorker.controller, openedAt = Date.now();
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController && !reloaded && Date.now() - openedAt < 20000 && !unsaved()) { reloaded = true; location.reload(); }
  });
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => { });
}
// v5.0: start on the page of the address (#motor …); old v3 links like #/customers are cleaned
{ const v = viewOfHash(); if (v) S.view = v; else if (location.hash) history.replaceState(null, '', location.pathname + location.search); }
document.fonts?.ready.then(syncChrome);
run(connect);
