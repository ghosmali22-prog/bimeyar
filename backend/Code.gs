/**
 * Bimeyar backend: a Google Apps Script web app owned by the Drive owner.
 *
 * Deploy as:  Execute as = Me,  Who has access = Anyone.
 * Every request is a POST with Content-Type text/plain and a JSON body:
 *   { "token": "<Google ID token>", "action": "<name>", ...params }
 *   or (v3.3, device password) { "dev": { "sid": "<session id>", "key": "<session secret>" }, "action": ..., ... }
 * The ID token is verified on the server (tokeninfo endpoint): audience, verified email, expiry.
 * A device session is checked on every request (not cached): it must exist, not be expired, and the secret's
 * SHA-256 must match. 5 wrong secrets in a row (= 5 wrong device passwords) delete the session.
 * With either one, the role is read from the ACL on every request.
 * The caller's email comes only from the verified token or the stored session, never from the request body.
 *
 * All files live in the "Bimeyar" folder in the owner's My Drive and are owned by the owner.
 * Access list (Script Properties, key ACL): { "email": "admin" | "editor" | "viewer" }.
 * The script owner is always admin and cannot be removed.
 *
 * Script Properties used:
 *   ACL             access list (see above)
 *   ROOT_ID         id of the "Bimeyar" folder (set automatically)
 *   CLAUDE_API_KEY  Anthropic (Claude) API key for document reading, v4.4 (set by the owner, never in the repo).
 *                   Claude is tried first; without it (or when Claude fails) Gemini is used.
 *   GEMINI_API_KEY  Google AI Studio key for document reading, the automatic fallback (set by the owner, never in the repo)
 *   COMPANY         company info for invoices (set from the app, admin only)
 *   INV_SEQ         last invoice number per year (set automatically, under a lock)
 *   PRB_ROOT_ID     separate compulsory-insurance folder (created on first upload/import)
 *   PRB_SEQ         PRB invoice numbers per CE year, independent of INV_SEQ (under a lock)
 *   BL_SEQ          v5.5 bill numbers BL-{BE year}-NNNN per BE year (under a lock; numbers in the trash are never reused)
 *   BL_TEST_CID     optional, set by hand: id of the ONE test customer; its bills get TEST-BL-… numbers (BL_TEST_SEQ)
 *   AI_LOG          last 200 AI calls: time, ms, size, tokens, result. No customer data.
 *   RENAME_LAST     id of the last batch of the "Rename files" tool, for "Undo last rename" (admin)
 *   MOVE_LAST       id of the last batch of the "Move to new folders" tool (v4), for "Undo last move" (admin)
 *   RESTORE_LAST    id of the last batch of "Restore original file names" (v4.2), for "Undo restore" (admin)
 *   AIEDIT_LOG      the last 5 "Edit with AI" batches (v4.3): [{ b, at, by, c: customer id, cn: name, n: files }]
 *
 * v4 folders (per vehicle), all found by their tags (appProperties), never by name:
 *   customer folder
 *   └── month   { bimeyar: 'month', year: '2026', month: '07' }            "07 July 2026" (month of the contract date)
 *       └── plate { bimeyar: 'vehicle', plate, year, month }               "99-0016"; the vehicle's data is JSON in its description
 *           ├── 1 … 4, 5   { bimeyar: 'slot', slot: '1' … '5' }            see VSLOTS
 *           └── 5 ─ 5.1 … 5.5 { bimeyar: 'slot', slot: '5.1' … '5.5' }    files go only into 1–4 and 5.1–5.5, never into 5
 * The v3 sub-folders (01_… 04_) and v2 files directly in the customer folder keep working as before.
 *   DEVICE_SESSIONS device sign-ins (v3.3): { sid: { h: SHA-256 of the secret, e: email, n: device name,
 *                   c: created, u: last used, x: expires (ms), f: wrong attempts } }. The secret itself is never stored.
 *                   v4.8: x slides to 30 days after the last use, never past c + 180 days (DS_MAX_DAYS).
 */

// Web OAuth Client ID used by the frontend's "Sign in with Google" (public, not a secret).
const CLIENT_ID = '519755009610-vqs6e182v4rv7p0gu25thalqefrps3lt.apps.googleusercontent.com';
const ROOT_NAME = 'Bimeyar';
const FOLDER = 'application/vnd.google-apps.folder';
const FIELDS = 'id,name,mimeType,size,createdTime,parents,appProperties,description';
const MAX_BYTES = 25 * 1024 * 1024;
const ROLES = ['admin', 'editor', 'staff', 'viewer'];
const RANK = { viewer: 1, staff: 2, editor: 2, admin: 3 };
const STAFF_DENY = new Set(['shareFile', 'prbShare', 'aiEditApply', 'aiEditUndo']);
const HIDE_KEYS = ['phone', 'email', 'lineId', 'contact2', 'idNo', 'address', 'note'];
const STAFF_HIDE_DEFAULT = ['phone', 'email', 'lineId', 'contact2', 'idNo'];
/** Device sessions (v3.3): 30 days, 5 devices per person, 5 wrong passwords, "last used" written at most every 10 min.
 *  v4.8: sliding renewal: every use moves the expiry to 30 days after that use, at most 180 days after creation. */
const DS_KEY = 'DEVICE_SESSIONS';
const DS_DAYS = 30;
const DS_MAX_DAYS = 180;
const DS_PER_USER = 5;
const DS_MAX_FAILS = 5;
const DS_TOUCH_MS = 10 * 60 * 1000;
const DS_MAX_BYTES = 8600;   // one Script Property holds at most 9 kB

/**
 * The 4 sub-folders inside every customer folder. Folders are found by their `slot`
 * (stored in appProperties), not by name, so a name can be changed here later.
 * Renaming here only affects NEW folders; existing folders keep their name in Drive.
 */
const SUBFOLDERS = [
  { slot: 'policy', name: '01_กรมธรรม์' },             // insurance policy
  { slot: 'docs', name: '02_เอกสาร' },                 // vehicle book, ID card, ...
  { slot: 'prev', name: '03_กรมธรรม์เดิม' },           // previous policy
  { slot: 'pay', name: '04_หลักฐานการชำระเงิน' },      // payment receipts + invoices
];
const SLOTS = SUBFOLDERS.map(s => s.slot);
const CSLOTS = { id: 'สำเนาบัตรประชาชน', cert: 'หนังสือรับรองบริษัท', nm: 'Non-Motor ของลูกค้า' };
const CDOCS_NAME = '00 เอกสารลูกค้า';

/**
 * v4: the folders inside every plate folder. Found by `slot`, never by name; must match VSLOTS in js/vehicles.js.
 * `in` = the folder it sits in (5.1–5.5 are inside 5). Created in this order, so 5 exists before 5.1.
 */
const VSLOTS = [
  { slot: '1', name: '1. กรมธรรม์รถยนต์' },
  { slot: '2', name: '2. กรมธรรม์ขนส่งสินค้า' },
  { slot: '3', name: '3. พรบ.' },
  { slot: '4', name: '4. ใบวางบิล/ใบเสนอราคา' },
  { slot: '5', name: '5. เอกสารตัวรถยนต์' },
  { slot: '5.1', name: '5.1 สำเนาทะเบียนรถ', in: '5' },
  { slot: '5.2', name: '5.2 สำเนากรมธรรม์เดิม', in: '5' },
  { slot: '5.3', name: '5.3 รูปรถ', in: '5' },
  { slot: '5.4', name: '5.4 หลักฐานการโอนเงิน', in: '5' },
  { slot: '5.5', name: '5.5 หนังสือแต่งตั้ง/หนังสือรับรองบริษัท', in: '5' },
];
/** Folders that can hold files (never "5" itself) */
const VFILE_SLOTS = ['1', '2', '3', '4', '5.1', '5.2', '5.3', '5.4', '5.5'];
const MONTHS_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** Vehicle fields (v4), stored as JSON in the description of the plate folder. All optional except the plate. */
const VFIELDS = {
  payDays: 4, paid: 1, paidDate: 'date',
  plate: 40, province: 60, brand: 40, model: 60, year: 4, color: 30, body: 60, vin: 40, engineNo: 40, carValue: 20,   // carValue: v4.4.1
  insurer: 80, policyNo: 60, policyType: 60, coverage: 20, premium: 20,
  contractDate: 'date', policyStart: 'date', policyExpiry: 'date', note: 500,
  vtype: 12, vcolor: 2,   // v4.10 card icon (car / pickup / van / suv / moto / truck) and card colour (palette index); optional
};
/**
 * v6.1: own number, insurer, start, end and premium of the พ.ร.บ. (prb…) and of each kind of Non-Motor policy (nm<Kind>…)
 * of a vehicle; all optional, sent back only when filled. Same names as POLICY_FIELDS in js/vehicles.js.
 * basicFrom = "prb:plate,vin,brand": basic data that came from a พ.ร.บ. / Non-Motor policy (no Motor policy yet).
 */
const POLICY_PAIRS = ['prb', 'nmCarrier', 'nmCargo', 'nmFire', 'nmPa', 'nmLiability', 'nmOther'];
const POLICY_KEYS = [];
POLICY_PAIRS.forEach(p => {
  const f = { No: 60, Insurer: 80, Start: 'date', End: 'date', Premium: 20 };
  Object.keys(f).forEach(k => { VFIELDS[p + k] = f[k]; POLICY_KEYS.push(p + k); });
});
VFIELDS.basicFrom = 60; POLICY_KEYS.push('basicFrom');

/**
 * v4.4: Claude reads the documents first (every AI feature goes through aiExtract). Change the model here only.
 * PDFs are sent as "document" blocks and photos as "image" blocks (base64), so Claude reads the files directly.
 * When CLAUDE_API_KEY is missing, or Claude fails (busy, bad key, no credit, refusal, ...), the Gemini models
 * below are used automatically, with the same retries, time budget and cache.
 */
const CLAUDE_MODEL = 'claude-haiku-5-5';
const CLAUDE_URL = 'https://api.anthropic.com/v1/messages';
const CLAUDE_API_VERSION = '2023-06-01';
const CLAUDE_EFFORT = 'low';          // low thinking = faster extraction (the default for this model is medium)
const CLAUDE_MAX_TOKENS = 8000;       // the JSON answer is small; room for the model's thinking
/** File types Claude can read; anything else (e.g. a HEIC photo that could not be converted) goes to Gemini. */
const CLAUDE_MIMES = /^(image\/(jpeg|png|gif|webp)|application\/pdf)$/;

/**
 * Gemini models for reading documents (fallback after Claude), tried in this order (change here only).
 * think = generationConfig.thinkingConfig.thinkingLevel: the lowest level each model accepts
 * (gemini-3.8-flash has no 'minimal'; the Flash-Lite models do). Low thinking = faster extraction.
 */
const AI_MODELS = [
  { id: 'gemini-3.1-flash-lite', think: 'minimal' },   // first: fast and available when the bigger models are busy
  { id: 'gemini-3.8-flash', think: 'low' },
  { id: 'gemini-3.6-flash', think: 'minimal' },
];
const GEMINI_MODEL = AI_MODELS[0].id;   // kept for older code and the setup log
/** Retries per model on 429/500/503/504/timeout, and the wait before each retry (plus random jitter). */
const AI_TRIES_PER_MODEL = 3;
const AI_BACKOFF_MS = [2000, 5000, 10000];
/**
 * Time limits for one aiExtract call. The app waits 240 s; Apps Script allows 6 min.
 * UrlFetchApp has no per-request timeout and one busy request already took 175 s, so a new attempt only starts
 * while at least AI_MIN_LEFT_MS of AI_BUDGET_MS is left, i.e. in the first 45 s: even a 180 s request then ends
 * by ~225 s. A result that still arrives after the app gave up is kept in the cache (AI_CACHE_S), so "Try again"
 * returns it at once. An attempt that failed slowly (AI_SLOW_MS) switches to the next model.
 */
const AI_BUDGET_MS = 200000;
const AI_MIN_LEFT_MS = 155000;
const AI_SLOW_MS = 20000;
/** Successful results are kept 10 minutes in CacheService, keyed by a SHA-256 of the files (never logged). */
const AI_CACHE_S = 600;
/** While a request for the same files is still running, a second request waits for it (polls) up to this long. */
const AI_JOIN_MS = 200000;
const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/models/';
const AI_MAX_BYTES = 18 * 1024 * 1024;

/** Optional customer fields, stored as JSON in the customer folder's description. All are optional. */
const CFIELDS = {
  phone: 40, plate: 40, car: 80,                                        // v2 fields
  nameEn: 120, idNo: 20, address: 300, dob: 'date',
  brand: 40, model: 60, year: 4, color: 30, province: 60, vin: 40, engineNo: 40,
  insurer: 80, policyNo: 60, policyType: 60, coverage: 20, premium: 20,
  policyStart: 'date', policyExpiry: 'date', note: 500,
  email: 120, lineId: 60, contact2: 120,
  nick: 40, contractDate: 'date',                                       // v3.2: nickname for file names, contract date (วันทำสัญญาประกันภัย)
};

/* ============================ entry points ============================ */

function doGet() {
  return json({ ok: true, app: 'bimeyar', hint: 'POST only' });
}

/* v6.0 records-only daily backup. File bytes, credentials and per-user preferences never enter this snapshot. */
function backupDir(create) {
  const root = rootId(), app = appChild(root, 'app', '_app', create);
  return app ? appChild(app, 'backups', 'backups', create) : '';
}
function backupItems() {
  liveReset();
  const root = rootId();
  const folders = liveIndex();
  const cidMemo = {};
  function customerOf(folderId) {
    if (!folderId) return '';
    if (Object.prototype.hasOwnProperty.call(cidMemo, folderId)) return cidMemo[folderId];
    const seen = new Set();
    const path = [];
    let id = folderId;
    let cid = '';
    while (id && !seen.has(id)) {
      if (Object.prototype.hasOwnProperty.call(cidMemo, id)) {
        cid = cidMemo[id];
        break;
      }
      seen.add(id);
      path.push(id);
      const folder = folders[id];
      if (!folder) break;
      if (tagOf(folder, 'bimeyar') === 'item' && (folder.parents || []).includes(root)) {
        cid = folder.id;
        break;
      }
      const pid = (folder.parents || [])[0] || '';
      if (pid === root) break;
      id = pid;
    }
    path.forEach(p => { cidMemo[p] = cid; });
    return cid;
  }

  const items = [];
  const all = listAll(tagQuery('item'), true);
  const customers = all.filter(f => f.mimeType === FOLDER && (f.parents || []).includes(root));
  customers.forEach(f => items.push({
    type: 'customer', id: f.id, cid: f.id, name: f.name, json: parseObj(f.description), del: tagOf(f, 'del') || '',
  }));

  const vehicles = listAll(tagQuery('vehicle'), true);
  vehicles.forEach(f => {
    if (f.mimeType !== FOLDER) return;
    const cid = customerOf((f.parents || [])[0]);
    if (!cid) return;
    items.push({
      type: 'vehicle', id: f.id, cid, json: parseObj(f.description), del: tagOf(f, 'del') || '',
    });
  });

  all.filter(f => f.mimeType !== FOLDER && (f.parents || []).length).forEach(f => {
    const cid = customerOf(f.parents[0]);
    if (!cid) return;
    items.push({
      type: 'file',
      id: f.id,
      cid,
      name: f.name,
      props: Object.fromEntries(['type', 'expiry', 'ptype', 'nmtype', 'kind', 'status', 'invNo', 'del'].filter(k => tagOf(f, k)).map(k => [k, tagOf(f, k)])),
      description: f.description || '',
      del: tagOf(f, 'del') || '',
    });
  });

  const dir = billSetDir(false, root);
  if (dir) listAll("'" + dir + "' in parents and " + tagQuery('bill'), true).forEach(f => {
    try {
      items.push({
        type: 'bill',
        id: f.id,
        cid: tagOf(f, 'cid'),
        json: JSON.parse(DriveApp.getFileById(f.id).getBlob().getDataAsString('UTF-8')),
        del: tagOf(f, 'del') || '',
      });
    } catch (e) { }
  });

  const pr = prbRoot(false);
  if (pr) {
    listAll("'" + pr + "' in parents and " + tagQuery('prbins'), true).forEach(f => items.push({
      type: 'prbins', id: f.id, name: f.name, json: parseObj(f.description), del: tagOf(f, 'del') || '',
    }));
    listAll(tagQuery('prb'), true).filter(f => f.mimeType !== FOLDER).forEach(f => items.push({
      type: 'prb', id: f.id, cid: (f.parents || [])[0], json: parseObj(f.description), del: tagOf(f, 'del') || '',
    }));
  }

  moneyBackupItems(items, root);
  const setFile = billSetFile(dir);
  if (setFile) items.push({ type: 'billsettings', id: setFile.id, json: billSetRead(setFile) });
  items.push({ type: 'acl', id: 'ACL', json: aclGet() });
  const p = PropertiesService.getScriptProperties(), seq = {};
  ['CNO_SEQ', 'INV_SEQ', 'BL_SEQ', 'PRB_SEQ', 'QT_SEQ'].forEach(k => { if (p.getProperty(k) != null) seq[k] = p.getProperty(k); });
  items.push({ type: 'counters', id: 'sequences', json: seq });
  return items;
}
function backupFileList(dir) {
  return dir
    ? listAll("'" + dir + "' in parents and " + tagQuery('backup'), true)
      .filter(f => f.mimeType !== FOLDER)
      .sort((a, b) => String(b.appProperties.day).localeCompare(String(a.appProperties.day)))
    : [];
}
function backupMeta(f) {
  return {
    id: f.id,
    day: tagOf(f, 'day'),
    at: tagOf(f, 'at') || f.createdTime || '',
    size: +f.size || 0,
  };
}
function backupTrash(id, dir) {
  let f; try { f=Drive.Files.get(id,{fields:'id,mimeType,parents,appProperties'}); } catch(e) { return false; }
  if (!dir || tagOf(f,'bimeyar')!=='backup' || f.mimeType===FOLDER || (f.parents||[]).length!==1 || f.parents[0]!==dir) return false;
  try { Drive.Files.update({ trashed: true }, id); } catch (e) { return false; } return true;
}
function backupRun() {
  return withLock(() => {
    const dir = backupDir(true);
    const day = Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd');
    const files = backupFileList(dir);
    const old = files.find(f => tagOf(f, 'day') === day);
    const at = new Date().toISOString();
    const content = { v: 1, at, items: backupItems() };
    const blob = Utilities.newBlob(JSON.stringify(content), 'application/json', 'backup-' + day + '.json');
    const appProperties = { bimeyar: 'backup', day, at };
    const f = old
      ? Drive.Files.update({ name: 'backup-' + day + '.json', appProperties }, old.id, blob, { fields: FIELDS })
      : Drive.Files.create({ name: 'backup-' + day + '.json', mimeType: 'application/json', parents: [dir], appProperties }, blob, { fields: FIELDS });
    const newest = backupFileList(dir);
    newest.slice(30).forEach(x => backupTrash(x.id, dir));
    return backupMeta(f);
  });
}
function dailyBackup() { return backupRun(); }
function backupStatus() {
  const dir = backupDir(false);
  const list = backupFileList(dir).map(backupMeta);
  const triggers = typeof ScriptApp !== 'undefined' ? ScriptApp.getProjectTriggers() : [];
  return { on: triggers.some(t => t.getHandlerFunction() === 'dailyBackup'), last: list[0] || null, list };
}
function backupSet(on) {
  if (typeof ScriptApp==='undefined') throw err('server','Triggers unavailable');
  ScriptApp.getProjectTriggers().filter(t=>t.getHandlerFunction()==='dailyBackup').forEach(t=>ScriptApp.deleteTrigger(t));
  if (on) ScriptApp.newTrigger('dailyBackup').timeBased().everyDays(1).atHour(3).inTimezone('Asia/Bangkok').create();
  return backupStatus();
}
function backupRead(id) {
  const dir=backupDir(false), f=Drive.Files.get(String(id||''),{fields:FIELDS+',trashed'});
  if (!dir || f.trashed || tagOf(f,'bimeyar')!=='backup' || (f.parents||[]).length!==1 || f.parents[0]!==dir) throw err('not_found','Backup not found');
  const o=JSON.parse(DriveApp.getFileById(f.id).getBlob().getDataAsString('UTF-8'));
  if (!o || o.v!==1 || !Array.isArray(o.items)) throw err('bad_data','Backup is unreadable'); return o;
}
function backupFields(item) {
  if (item.type==='customer') return ['name',...Object.keys(CFIELDS),'del'];
  if (item.type==='vehicle') return [...Object.keys(VFIELDS),'del'];
  if (item.type==='file') return ['name','type','expiry','note','ptype','nmtype','del'];
  if (item.type==='prbins' || item.type==='prb' || item.type==='income' || item.type==='prospect' || item.type==='quote' || item.type==='lapse') return [...Object.keys(item.json||{}),'del'];
  return [];
}
function backupValue(item, field) {
  if (field==='del') return item.del||'';
  if (field==='name') return item.name||'';
  if (item.type==='file') return field==='note' ? descSplit(item.description).note : (item.props||{})[field]||'';
  return (item.json||{})[field] == null ? '' : (item.json||{})[field];
}
function backupNowItems() { return backupItems(); }
function backupPreview(id,cursor) {
  const then=backupRead(id).items, now=backupNowItems(), idx=new Map(now.map(x=>[x.type+':'+x.id,x])), rows=[];
  then.forEach(old=>{ const cur=idx.get(old.type+':'+old.id); if(!cur){rows.push({key:old.type+':'+old.id+':missing',type:old.type,id:old.id,cid:old.cid||'',label:old.name||old.json?.name||old.id,field:'missing',now:'',then:true});return;}
    backupFields(old).forEach(field=>{const a=backupValue(cur,field),b=backupValue(old,field); if(JSON.stringify(a)!==JSON.stringify(b)) rows.push({key:old.type+':'+old.id+':'+field,type:old.type,id:old.id,cid:old.cid||cur.cid||'',label:old.name||cur.name||old.json?.name||old.id,field,now:a,then:b,...(field==='plate'?{flag:'plate_change'}:{})});});
  });
  const off=Math.max(0,+cursor||0), page=rows.slice(off,off+200); return {items:page,missing:page.filter(x=>x.field==='missing'),more:off+200<rows.length?String(off+200):false};
}
function backupRestore(req,user) {
  return withLock(()=>{
    const data=backupRead(req.id), selected=new Set(Array.isArray(req.keys)?req.keys:[]), current=backupNowItems(), currentMap=new Map(current.map(x=>[x.type+':'+x.id,x])), backupMap=new Map(data.items.map(x=>[x.type+':'+x.id,x])), conflicts=[], ops=[];
    selected.forEach(key=>{const parts=key.split(':'),type=parts.shift(),id=parts.shift(),field=parts.join(':'),old=backupMap.get(type+':'+id),cur=currentMap.get(type+':'+id); if(!old||!cur||!backupFields(old).includes(field))return;
      const now=backupValue(cur,field), expected=req.now&&Object.prototype.hasOwnProperty.call(req.now,key)?req.now[key]:undefined;
      if(expected===undefined||JSON.stringify(now)!==JSON.stringify(expected)){conflicts.push({key,now,then:backupValue(old,field)});return;}
      const value=backupValue(old,field); if(JSON.stringify(now)===JSON.stringify(value))return;
      let change;
      if(field==='del') change={k:'del',old:now,new:value};
      else if(type==='file') change={k:field,old:now,new:value};
      else change={k:field,old:now,new:value};
      const opType=type==='prbins'?'prbins':type==='bill'?'bill':type;
      ops.push({type:opType,id,cid:old.cid||cur.cid||'',changes:[change]});
    });
    if(conflicts.length)return {conflicts};
    if(!ops.length)return {restored:0,conflicts:[]};
    newsOff(ops);   // v6.2
    const h=histEntry('restore','backup',{id:req.id,cid:'',label:'Backup '+tagOf(Drive.Files.get(req.id),'day')},[],{ops},user);
    histAppend(h,true); ops.forEach(op=>histApply(op,op.changes,h.id));
    return {id:h.id,restored:ops.length,conflicts:[]};
  });
}

let historyUser = null;
function doPost(e) {
  let req;
  try { req = JSON.parse((e && e.postData && e.postData.contents) || '{}'); }
  catch (err) { return fail('bad_request', 'Invalid JSON'); }
  if (req.action === 'sync') { const quick = syncQuick(req); if (quick) return quick; }   // v6.1: "nothing changed" (no data in it)

  liveReset(); LIVE_ROOT = null; ROOT_OK = ''; NEWS_OFF = false;
  let user;
  try { user = req.dev ? sessionAuth(req.dev) : verify(req.token); }
  catch (err) { return fail(err.code || (req.dev ? 'server' : 'auth'), String(err.message || err), err.extra); }   // e.g. a lock timeout is not a sign-out

  const role = roleOf(user.email);
  if (!role) {
    if (user.sid) dsEdit(a => { delete a[user.sid]; });   // removed from the access list: this device session ends now
    return fail('forbidden', 'No access', { email: user.email });
  }

  if (!RANK[role]) return fail('forbidden', 'No access', { email: user.email });   // v6.0: an unknown role never passes a rank check
  const fn = ACTIONS[req.action];
  if (!fn) return fail('bad_request', 'Unknown action');
  if (fn.need === 'owner' ? user.email !== ownerEmail() : RANK[role] < RANK[fn.need]) return fail('role', 'Not allowed for role ' + role);
  if (role === 'staff' && STAFF_DENY.has(req.action)) return fail('role', 'Not allowed for role ' + role);

  try {
    user.role = role;
    historyUser = user;
    let data = fn.run(req, user, role);
    const rev = markChange(req, data);   // v6.1: other open apps see this change within seconds
    const me = role === 'staff' && req.action === 'boot' ? data.me : null;   // the person's own sign-in answer, like 'me'
    if (role === 'staff' && !['me', 'billSettingsGet', 'getSettings', 'listMySessions', 'prefsGet'].includes(req.action)) data = staffRedact(req.action, data, staffHide());
    if (me) data.me = me;
    return json(rev ? { ok: true, data, rev } : { ok: true, data });
  } catch (err) {
    console.error(req.action, err && err.stack || err);
    onceFree();
    if (CHANGES[req.action] && CHANGES[req.action] !== NO_NEWS && !NEWS_OFF && (!err || !err.code || err.code === 'server')) changed('all');   // stopped half-way: everybody loads again
    return fail(err.code || 'server', String(err.message || err), err.extra);
  }
}

/* ============================ actions ============================ */

const ACTIONS = {
  staffHideGet: { need: 'admin', run: () => ({ hide: staffHide(), keys: HIDE_KEYS }) },
  staffHideSave: { need: 'admin', run: req => ({ hide: staffHideSave(req.hide), keys: HIDE_KEYS }) },
  backupStatus: { need: 'owner', run: () => backupStatus() },
  backupSet: { need: 'owner', run: req => backupSet(req.on) },
  backupNow: { need: 'owner', run: () => backupRun() },
  backupPreview: { need: 'owner', run: req => backupPreview(req.id, req.cursor) },
  backupRestore: { need: 'owner', run: (req, user) => backupRestore(req, user) },
  histList: { need: 'owner', run: req => histList(req) },
  histRestore: { need: 'owner', run: (req, user) => histRestore(req, user) },
  vehMerge: { need: 'admin', run: (req, user) => vehMerge(req, user) },
  /* ---------- separate compulsory insurance (v4.5) ---------- */
  prbList: { need: 'viewer', run: () => prbList() },
  prbUpload: { need: 'editor', run: (req, user) => prbUpload(req, user) },
  prbUpdate: { need: 'editor', run: (req, user) => withLock(() => {
    const f = prbAssertFile(req.id, 'prb');
    const patch = Object.assign({}, req.row || {});
    if (roleOf(user.email) === 'staff') staffHide().forEach(k => delete patch[k]);
    const row = Object.assign({}, parseObj(f.description), prbFields(patch));
    prbDuplicate(row, f.id);
    const out = prbToRow(Drive.Files.update({ description: JSON.stringify(row), appProperties: prbRowProps(row) }, f.id, null, { fields: FIELDS }));
    histEdit('prb', f.id, '', f.name, parseObj(f.description), row, Object.keys(PRB_FIELDS), user);
    return out;
  }) },
  prbGetFile: { need: 'viewer', run: req => {
    prbAssertFile(req.id);
    const blob = DriveApp.getFileById(req.id).getBlob();
    return { mime: blob.getContentType(), data: Utilities.base64Encode(blob.getBytes()) };
  } },
  prbShare: { need: 'editor', run: req => prbSharing(req.id, true) },
  prbUnshare: { need: 'editor', run: req => prbSharing(req.id, false) },
  prbDelete: { need: 'admin', run: (req, user) => withLock(() => {
    prbAssertFile(req.id); return softDelete(req.id, 'prb', user);
  }) },
  prbDeleteInsured: { need: 'admin', run: (req, user) => withLock(() => {
    prbAssertInsured(req.id);
    if (listAll("'" + req.id + "' in parents and trashed=false").length) throw err('bad_request', 'Insured folder is not empty');
    return softDelete(req.id, 'prbins', user);
  }) },
  prbSeqReset: { need: 'admin', run: () => withLock(() => {
    if (listAll(tagQuery('prb') + " and appProperties has { key='kind' and value='prbinv' }").some(f => f.mimeType !== FOLDER)) {
      throw err('bad_request', 'PRB invoices exist');
    }
    const p = PropertiesService.getScriptProperties();
    if (p.deleteProperty) p.deleteProperty('PRB_SEQ'); else p.setProperty('PRB_SEQ', '');
    return { ok: true };
  }) },
  prbImportPlan: { need: 'admin', run: () => prbImportPlan() },
  prbImport: { need: 'admin', run: (req, user) => prbImport(req, user) },
  prbInvoice: { need: 'editor', run: (req, user) => prbInvoice(req, user) },

  me: { need: 'viewer', run: (req, user, role) => ({ email: user.email, name: user.name, role, owner: ownerEmail() === user.email, root: role === 'admin' ? rootId() : '', ai: !!(claudeKey() || aiKey()), v: 4, conv: 1, bdel: 1, staff: 1, sync: 1, ...moneyFlags(role), ...(role === 'staff' ? { hide: staffHide() } : {}), ...(ownerEmail() === user.email ? { staffLast: PropertiesService.getScriptProperties().getProperty('STAFF_LAST') || '' } : {}), dev: !!user.sid, devExp: user.sid && user.x ? new Date(user.x).toISOString() : '' }) },

  /* ---------- device sign-in (v3.3) ---------- */
  // Only with a Google ID token. Returns the secret once; only its SHA-256 is stored.
  // `replace` = this device's old session ("Forgot password"): removed if it belongs to the same person.
  createDeviceSession: {
    need: 'viewer',
    run: (req, user) => {
      if (user.sid) throw err('role', 'Sign in with Google to add a device');
      const name = clean(req.name, 40) || 'Device';
      const sid = dsRandom(16), key = dsRandom(32), now = Date.now(), x = now + DS_DAYS * 86400000;
      dsEdit(a => {
        const old = String(req.replace || '');
        if (old && a[old] && a[old].e === user.email) delete a[old];
        const mine = Object.keys(a).filter(k => a[k].e === user.email).sort((p, q) => (a[p].u || a[p].c) - (a[q].u || a[q].c));
        while (mine.length >= DS_PER_USER) delete a[mine.shift()];   // the device not used for the longest time
        a[sid] = { h: dsHash(key), e: user.email, n: name, c: now, u: now, x: x, f: 0 };
        if (Utilities.newBlob(JSON.stringify(a)).getBytes().length > DS_MAX_BYTES) throw err('sessions_full', 'Too many devices');
      });
      return { sid: sid, key: key, expires: new Date(x).toISOString() };
    },
  },
  listMySessions: { need: 'viewer', run: (req, user) => dsList(user, false) },
  revokeSession: {
    need: 'viewer',
    run: (req, user) => {
      const sid = String(req.sid || '');
      let found = false;
      dsEdit(a => { if (a[sid] && a[sid].e === user.email) { delete a[sid]; found = true; } });
      if (!found) throw err('not_found', 'Device not found');
      return dsList(user, false);
    },
  },
  listAllSessions: { need: 'admin', run: (req, user) => dsList(user, true) },
  revokeAny: {
    need: 'admin',
    run: (req, user) => {
      const sid = String(req.sid || '');
      let found = false;
      dsEdit(a => { if (a[sid]) { delete a[sid]; found = true; } });
      if (!found) throw err('not_found', 'Device not found');
      return dsList(user, true);
    },
  },

  /* ---------- v6.1 speed: first load in one request, light "did anything change?" check ---------- */
  boot: { need: 'viewer', run: (req, user, role) => ({ me: ACTIONS.me.run(req, user, role), list: ACTIONS.list.run(req, user, role) }) },
  sync: { need: 'viewer', run: (req, user, role) => syncRun(req, user, role) },
  // makes the folders 1–5.5 of a new vehicle right after it was saved (saveVehicle with `lite` does not wait for them)
  vehicleFolders: { need: 'editor', run: req => { vehicleSlots(assertVehicle(req.id).id, true); return true; } },

  list: {
    need: 'viewer',
    run: (req, user, role) => {
      const chg = chgRead();   // read BEFORE the listing: a change made meanwhile is found by the next check
      const root = rootId();
      treeLoad();   // v6.1: one Drive query instead of one per tag
      const all = listTag('item');
      const subs = listTag('sub');
      const customers = all.filter(f => f.mimeType === FOLDER && (f.parents || []).indexOf(root) >= 0).map(toCustomer);
      const ids = {};
      customers.forEach(c => { ids[c.id] = c; c.folders = {}; });
      const subOf = {};   // sub-folder id -> { customer, slot }
      subs.forEach(s => {
        const cid = (s.parents || [])[0], slot = (s.appProperties || {}).slot;
        if (ids[cid] && SLOTS.indexOf(slot) >= 0) { subOf[s.id] = { customer: cid, slot }; ids[cid].folders[slot] = s.id; }
      });
      const tree = vehicleTree(ids);   // v4: customer -> month -> plate -> 5 folders
      const cdocs = {}, cslotOf = {};
      listTag('cdocs').forEach(d => {
        const cid = (d.parents || [])[0];
        if (d.mimeType === FOLDER && ids[cid]) cdocs[d.id] = cid;
      });
      listTag('cslot').forEach(s => {
        const cid = cdocs[(s.parents || [])[0]], slot = tagOf(s, 'slot');
        if (s.mimeType === FOLDER && cid && Object.prototype.hasOwnProperty.call(CSLOTS, slot)) cslotOf[s.id] = { customer: cid, slot };
      });
      const files = [], invoices = [];
      all.forEach(f => {
        if (f.mimeType === FOLDER) return;
        const p = (f.parents || [])[0];
        let x = null;
        if (ids[p]) x = toFile(f, p, '');
        else if (subOf[p]) x = toFile(f, subOf[p].customer, subOf[p].slot);
        else if (cslotOf[p]) x = toFile(f, cslotOf[p].customer, '', '', '', cslotOf[p].slot);
        else if (tree.slotOf[p] && tree.slotOf[p].slot !== '5') x = toFile(f, tree.slotOf[p].v.customerId, '', tree.slotOf[p].v.id, tree.slotOf[p].slot);
        if (!x) return;
        files.push(x);
        if (x.invoice) invoices.push(toInvoice(f, x.customerId));
      });
      const out = { customers, files, invoices, vehicles: tree.vehicles, v: 4, rev: chg.n };
      const young = chg.a.filter(x => Date.now() - x[1] < 60000)[0];
      if (young) out.soon = young[0] - 1;   // Drive's search can be some seconds late: the app checks these again one by one
      // v5.4 customer numbers: numbering done? + the last number change (admin: for "Undo")
      try { out.lapses = lapsesOf(listTag('lapse'), ids); } catch (e) { console.error('lapses', e && e.message); }   // v6.2 never stops the list
      out.cno = { ready: cnoSeq() !== null };
      if (role === 'admin') { const l = cnoLast(); out.cno.last = l ? { b: l.b, at: l.at, a: l.a } : null; }
      if (role === 'admin') {
        try {
          const cache = CacheService.getScriptCache(), kept = cache.get('quota');   // v6.1: asked at most every 10 minutes
          if (kept) out.quota = JSON.parse(kept);
          else {
            const q = Drive.About.get({ fields: 'storageQuota' }).storageQuota; out.quota = { used: +q.usage || 0, limit: +q.limit || 0 };
            cache.put('quota', JSON.stringify(out.quota), 600);
          }
        } catch (err) { }
      }
      return out;
    },
  },

  saveCustomer: {
    need: 'editor',
    run: (req, user) => {
      const c = Object.assign({}, req.customer || {});
      if (roleOf(user.email) === 'staff' && c.id) staffHide().forEach(k => delete c[k]);
      let name = clean(c.name, 120);
      if (!name && !(c.id && c.name === undefined)) throw err('bad_request', 'Name is required');   // v6.1: an edit may leave the name out
      // Merge: fields not sent by the client keep their old value; unknown old keys (incl. the v5.4 number `no`) are kept.
      const merged = old => {
        const d = Object.assign({}, old);
        Object.keys(CFIELDS).forEach(k => {
          if (!Object.prototype.hasOwnProperty.call(c, k)) return;
          const v = CFIELDS[k] === 'date' ? date(c[k]) : clean(c[k], CFIELDS[k]);
          if (v) d[k] = v; else delete d[k];
        });
        if (d.policyStart && d.policyExpiry && d.policyExpiry <= d.policyStart) throw err('bad_request', 'Expiry must be after start');
        d.by = old.by || user.email;
        return d;
      };
      if (c.id) {
        assertCustomer(c.id);
        // v5.4: read + write under the lock, so a number change (cnoSwap) running at the same time is never overwritten
        return withLock(() => {
          const cur = assertCustomer(c.id), old = parseObj(cur.description);
          if (!name) name = cur.name;
          const d = merged(old);
          checkBase(req.base, c, Object.assign({}, old, { name: cur.name }), Object.assign({}, d, { name }));   // v6.1
          d.updBy = user.email;
          const out = toCustomer(Drive.Files.update({ name, description: JSON.stringify(d) }, c.id, null, { fields: FIELDS }));
          histEdit('customer', c.id, c.id, name, Object.assign({}, old, { name: cur.name }), Object.assign({}, d, { name }), ['name'].concat(Object.keys(CFIELDS)), user);
          return out;
        });
      }
      const uid = onceUid(req.uid), had = uid && onceStart(uid, req.retry);
      if (had) return Object.assign(toCustomer(assertCustomer(had)), { folders: {} });   // v6.1: the answer was lost, the customer is already there
      const root = rootId();
      const first = merged({});
      const make = () => onceDone(uid, Drive.Files.create({
        name, description: JSON.stringify(first), mimeType: FOLDER, parents: [root],
        appProperties: Object.assign({ bimeyar: 'item', kind: 'customer', by: user.email.slice(0, 100) }, uid ? { uid } : {}),
      }, null, { fields: FIELDS }));
      // v5.4: after the one-time numbering (CNO_SEQ set) a new customer gets the next number, never one used before
      const f = cnoSeq() === null ? make() : withLock(() => {
        const n = cnoTop(cnoLive()) + 1;
        first.no = n;
        const x = make();
        PropertiesService.getScriptProperties().setProperty('CNO_SEQ', String(n));
        return x;
      });
      const out = toCustomer(f);
      out.folders = {};   // v4: folders are made per vehicle (saveVehicle), not the 4 old v3 folders
      histRecord('create', 'customer', { id: out.id, cid: out.id, label: out.name }, [], { ops: [{ type: 'customer', id: out.id, cid: out.id, changes: [{ k: 'del', old: '1', new: '' }] }] }, user);
      return out;
    },
  },

  /* ---------- vehicles (v4) ---------- */
  /**
   * Adds or changes a vehicle. Its data is JSON in the description of its plate folder and is MERGED:
   * fields not sent keep their old value. A new vehicle gets its month folder (policy start, else contract date,
   * else today; or `ym` when the user chose the month) and plate folder with the 5 folders + 5.1–5.5.
   * The same plate in the same month is the same vehicle: its data is merged, nothing is made twice.
   */
  saveVehicle: {
    need: 'editor',
    run: (req, user) => withLock(() => {
      const v = req.vehicle || {};
      const input = Object.assign({}, v);
      if (user && roleOf(user.email) === 'staff' && staffHide().includes('note')) delete input.note;
      const fields = vehicleFields(input);
      if (v.id) {
        const own = assertVehicle(v.id), cur = own.file;
        const d = vehicleMerge(parseObj(cur.description), fields, user, true);
        checkBase(req.base, fields, parseObj(cur.description), d);   // v6.1
        const oldPlate = parseObj(cur.description).plate || tagOf(cur, 'plate') || cur.name;
        if (d.plate !== oldPlate && req.confirmPlate !== true) {
          const e = err('plate_confirm', 'Confirm the plate change'); e.extra = { old: oldPlate, new: d.plate }; throw e;
        }
        const res = { description: JSON.stringify(d) };
        // the plate was corrected: the plate folder follows (only this folder's name and tag change)
        if (fileName(d.plate) !== cur.name) { res.name = fileName(d.plate); res.appProperties = { plate: tagVal(d.plate) }; }
        const f = Drive.Files.update(res, v.id, null, { fields: FIELDS });
        histEdit('vehicle', v.id, own.customer, d.plate, parseObj(cur.description), d, Object.keys(VFIELDS), user);
        const out = toVehicle(f, own.customer, own.ym, req.lite === true ? {} : vehicleSlots(v.id, true));
        const want = ymOf(Object.assign({ createdAt: cur.createdTime }, d));
        if (want !== own.ym) out.monthMove = { from: own.ym, to: want };
        return out;
      }
      const c0 = assertCustomer(v.customerId);
      // v5.6.2: a form still open on "vehicle #1" after it was deleted / already converted elsewhere changes nothing
      if (req.fromLegacy === true && parseObj(c0.description).legacyHidden) throw err('deleted', 'Vehicle #1 was deleted or already saved; reload');
      const first = vehicleMerge({}, fields, user, false);   // checks the plate and the dates
      const ym = ymOk(v.ym) || ymOf(first);
      const hit = withLock(() => {
        const mid = monthFolder(v.customerId, ym, true);
        const same = childFolders(mid).filter(k => tagOf(k, 'bimeyar') === 'vehicle' && plateKey(tagOf(k, 'plate') || k.name) === plateKey(first.plate))[0];
        if (same) return { id: same.id, merge: true };
        return { id: Drive.Files.create({
          name: fileName(first.plate), mimeType: FOLDER, parents: [mid], description: JSON.stringify(first),
          appProperties: { bimeyar: 'vehicle', plate: tagVal(first.plate), year: ym.slice(0, 4), month: ym.slice(5, 7) },
        }, null, { fields: 'id' }).id };
      });
      if (hit.merge) {
        const cur = Drive.Files.get(hit.id, { fields: 'description' });
        const d = vehicleMerge(parseObj(cur.description), fields, user, true);
        Drive.Files.update({ description: JSON.stringify(d) }, hit.id);
        histEdit('vehicle', hit.id, v.customerId, d.plate, parseObj(cur.description), d, Object.keys(VFIELDS), user);
      }
      // fromLegacy counts only when the customer really has a visible "vehicle #1" (data in the customer JSON)
      const cj = req.fromLegacy === true ? parseObj(assertCustomer(v.customerId).description) : {};
      const legacyOk = !cj.legacyHidden && ['plate', 'policyNo', 'insurer', 'policyStart', 'policyExpiry', 'car', 'brand', 'model'].some(k => cj[k]);
      if (legacyOk && legacyMark(v.customerId, hit.id, true)) {
        // v5.6: editing "vehicle #1" (customer details) made this record. One history line; its Restore hides the NEW
        // record again (only when it was created here) and shows the old vehicle #1 (the customer JSON was never changed).
        const ops = [{ type: 'legacy', id: 'L:' + v.customerId, cid: v.customerId, changes: [{ k: 'legacyHidden', old: '', new: hit.id }] }];
        if (!hit.merge) ops.unshift({ type: 'vehicle', id: hit.id, cid: v.customerId, changes: [{ k: 'del', old: '1', new: '' }] });
        histRecord('edit', 'vehicle', { id: hit.id, cid: v.customerId, label: first.plate },
          histDiff(parseObj(assertCustomer(v.customerId).description), first, Object.keys(VFIELDS)), { ops, legacy: true }, user);
      }
      const slots = req.lite === true ? {} : vehicleSlots(hit.id, true);   // v6.1 lite: the app asks for the folders right after (vehicleFolders)
      return toVehicle(Drive.Files.get(hit.id, { fields: FIELDS }), v.customerId, ym, slots);
    }),
  },
  /** Hide a vehicle without moving or deleting its folder or files. */
  deleteVehicle: {
    need: 'admin',
    run: (req, user) => withLock(() => {
      if (String(req.id).startsWith('L:')) return legacyDelete(req.id, user);
      assertVehicle(req.id); return softDelete(req.id, 'vehicle', user);
    }),
  },

  /* ---------- v5.4 customer numbers (admin) ---------- */
  cnoInit: { need: 'admin', run: req => cnoInit(req) },
  cnoSwap: { need: 'admin', run: (req, user) => cnoSwap(req, user) },
  cnoUndo: { need: 'admin', run: () => cnoUndo() },

  deleteCustomer: {
    need: 'admin',
    run: (req, user) => withLock(() => {
      assertCustomer(req.id);
      return softDelete(req.id, 'customer', user);
    }),
  },

  upload: {
    need: 'editor',
    run: (req, user) => {
      const m = req.meta || {};
      assertCustomer(m.customerId);
      const customerSlot = cslotRequest(m);
      if (!req.data) throw err('bad_request', 'No file data');
      // v6.1: `uid` = this file of this upload. Sent again after a lost answer, it returns the saved file, never a second one.
      const uid = onceUid(m.uid), had = uid && onceStart(uid, m.retry);
      if (had) { const f = assertFile(had); return toFileOf(f, ownerOf(f)); }
      const bytes = Utilities.base64Decode(req.data);
      if (bytes.length > MAX_BYTES) throw err('too_big', 'File is larger than 25 MB');
      const orig = clean(m.orig, 200);   // v3.2: the original file name, kept in the description
      let name = fileName(m.name) || fileName(orig) || 'file';
      if (!extOf(name) && extOf(orig)) name = fileName(name + extOf(orig));
      const mime = clean(m.mime, 120) || 'application/octet-stream';
      // v4: a vehicle + one of its folders (1–4, 5.1–5.5). v3: a sub-folder slot.
      // Without either (old clients) the file goes into the customer folder, as before.
      let parent = m.customerId, own = { customer: m.customerId, slot: m.folder || '' };
      if (customerSlot) {
        parent = withLock(() => cslotDirVerified(m.customerId, customerSlot, true));
        own = { customer: m.customerId, slot: '', cslot: customerSlot };
      } else if (m.vehicleId) {
        const v = assertVehicle(m.vehicleId);
        if (v.customer !== m.customerId) throw err('bad_request', 'This vehicle belongs to another customer');
        if (VFILE_SLOTS.indexOf(m.slot) < 0) throw err('bad_request', 'Unknown folder');
        parent = vehicleSlots(v.id, true)[m.slot];
        own = { customer: m.customerId, slot: '', vehicle: v.id, vslot: m.slot };
      } else if (m.folder) {
        if (SLOTS.indexOf(m.folder) < 0) throw err('bad_request', 'Unknown folder');
        parent = ensureSubs(m.customerId, false).folders[m.folder];
      }
      name = uniqueName(name, siblingNames(parent));   // never the same name twice in a folder: " (2)", " (3)"…
      const blob = Utilities.newBlob(bytes, mime, name);
      const props = {
        bimeyar: 'item', kind: 'file', type: type(m.type), expiry: date(m.expiry),
        by: user.email.slice(0, 100), at: new Date().toISOString(),
      };
      if (ptypeOf(m.ptype)) props.ptype = ptypeOf(m.ptype);      // v5.2, optional
      if (nmtypeOf(m.nmtype)) props.nmtype = nmtypeOf(m.nmtype);
      if (uid) props.uid = uid;
      const f0 = onceDone(uid, Drive.Files.create({
        name, mimeType: mime, parents: [parent], description: descJoin(clean(roleOf(user.email) === 'staff' && staffHide().includes('note') ? '' : m.note, 2000), orig ? [ORIG + orig] : []),
        appProperties: props,
      }, blob, { fields: FIELDS }));
      const saved = settleName(f0, parent);
      histRecord('create', 'file', { id: saved.id, cid: m.customerId, label: saved.name }, [], { ops: [{ type: 'file', id: saved.id, cid: m.customerId, changes: [{ k: 'del', old: '1', new: '' }] }] }, user);
      return toFileOf(saved, own);
    },
  },

  updateFile: {
    need: 'editor',
    run: (req, user) => withLock(() => {
      const f = Object.assign({}, req.file || {});
      if (user && roleOf(user.email) === 'staff' && staffHide().includes('note')) delete f.note;
      const m = assertFile(f.id);
      const own = ownerOf(m);
      if (req.base) {   // v6.1
        const now = toFileOf(m, own);
        Object.keys(req.base).forEach(k => { if (k in f && String(f[k] || '') === String(req.base[k] || '') && k in now) f[k] = now[k] || ''; });   // not touched in the form: keep what is saved now
        checkBase(req.base, f, now, f);
      }
      const res = { name: clean(f.name, 200) || undefined, appProperties: { type: type(f.type), expiry: date(f.expiry) } };
      const isInv = isInvKind(m.appProperties);
      if (tagOf(m, 'kind') === 'bill') delete res.name;   // a bill PDF keeps its name (old RI invoices unchanged)
      // v5.2: the insurance type tags change only when the app sends them ('' removes the tag = type from the folder
      // again); older apps never send them, so their saves keep the tags. Never on an invoice.
      if (!isInv && f.ptype !== undefined) res.appProperties.ptype = ptypeOf(f.ptype) || null;
      if (!isInv && f.nmtype !== undefined) res.appProperties.nmtype = nmtypeOf(f.nmtype) || null;
      // An invoice keeps its data in the description; never overwrite it with a note.
      // The original-name / rename lines of the description are kept (the app shows only the note).
      if (!isInv) {
        const cur = descSplit(Drive.Files.get(f.id, { fields: 'description' }).description);
        res.description = descJoin(f.note === undefined ? cur.note : clean(f.note, 2000), cur.meta);   // v6.0: no note sent (hidden from Staff) = keep it
      }
      const out = toFileOf(Drive.Files.update(res, f.id, null, { fields: FIELDS }), own);
      histEdit('file', f.id, own.customer, out.name, toFileOf(m, own), out, ['name', 'type', 'expiry', 'note', 'ptype', 'nmtype'], user);
      return out;
    }),
  },

  /**
   * Moves ONE file (the user confirmed it) into a folder of ITS OWN customer: a vehicle folder (v4: vehicleId + slot)
   * a customer document folder (cslot), or one of the 4 v3 sub-folders (folder).
   */
  moveFile: {
    need: 'editor',
    run: (req, user) => withLock(() => {
      const m = assertFile(req.id);
      const own = ownerOf(m);
      let target, to;
      const customerSlot = cslotRequest(req);
      if (customerSlot) {
        if (isInvKind(m.appProperties)) throw err('bad_request', 'Invoices cannot use customer document folders');
        target = withLock(() => cslotDirVerified(own.customer, customerSlot, true));
        to = { customer: own.customer, slot: '', cslot: customerSlot };
      } else if (req.vehicleId) {
        const v = assertVehicle(req.vehicleId);
        if (v.customer !== own.customer) throw err('bad_request', 'This vehicle belongs to another customer');
        if (VFILE_SLOTS.indexOf(req.slot) < 0) throw err('bad_request', 'Unknown folder');
        target = vehicleSlots(v.id, true)[req.slot];
        to = { customer: own.customer, slot: '', vehicle: v.id, vslot: req.slot };
      } else {
        if (SLOTS.indexOf(req.folder) < 0) throw err('bad_request', 'Unknown folder');
        target = ensureSubs(own.customer, false).folders[req.folder];
        to = { customer: own.customer, slot: req.folder };
      }
      const from = (m.parents || [])[0];
      if (from === target) return toFileOf(Drive.Files.get(req.id, { fields: FIELDS }), to);
      const f = Drive.Files.update({}, req.id, null, { addParents: target, removeParents: from, fields: FIELDS });
      histRecord('move', 'file', { id: f.id, cid: own.customer, label: f.name }, [{ k: 'parent', old: from, new: target }], {}, user);
      return toFileOf(f, to);
    }),
  },

  deleteFile: {
    need: 'admin',
    run: (req, user) => withLock(() => { assertFile(req.id); return softDelete(req.id, 'file', user); }),
  },

  /* ---------- share ONE file by link (v3.2) ---------- */
  /**
   * Makes only this file "Anyone with the link: Viewer" and returns its link. assertFile refuses folders
   * (customer folders, sub-folders, the Bimeyar folder) and anything outside Bimeyar, so nothing else is ever shared.
   */
  shareFile: {
    need: 'editor',
    run: req => withLock(() => {   // v5.6.2: same lock as delete, so a file deleted meanwhile is never made public
      const m = assertFile(req.id), own = ownerOf(m);
      const perms = Drive.Permissions.list(req.id, { fields: 'permissions(id,type,role)' }).permissions || [];
      const anyone = perms.filter(p => p.type === 'anyone');
      if (!anyone.length) Drive.Permissions.create({ type: 'anyone', role: 'reader', allowFileDiscovery: false }, req.id);
      anyone.forEach(p => { if (p.role !== 'reader') Drive.Permissions.update({ role: 'reader' }, req.id, p.id); });   // viewer only
      const f = Drive.Files.update({ appProperties: { link: '1' } }, req.id, null, { fields: FIELDS + ',webViewLink' });
      return { file: toFileOf(f, own), link: f.webViewLink || ('https://drive.google.com/file/d/' + req.id + '/view?usp=sharing') };
    }),
  },
  /** Makes the file private again: removes only the "anyone with the link" permission. */
  unshareFile: {
    need: 'editor',
    run: (req, user) => {
      const m = assertFile(req.id), own = ownerOf(m);
      const anyone = [];
      let page;
      do {
        const r = Drive.Permissions.list(req.id, { fields: 'nextPageToken,permissions(id,type)', pageSize: 100, pageToken: page }) || {};
        (r.permissions || []).forEach(p => { if (p.type === 'anyone') anyone.push(p); });
        page = r.nextPageToken;
      } while (page);
      // v6.0: a removed public link is one line in Trash & History (who, when, which file). Not restorable from
      // there: making a file public again is done on purpose with "Share link" (never by Staff).
      if (anyone.length || tagOf(m, 'link')) histRecord('unshare', 'file', { id: req.id, cid: own.customer || '', label: m.name }, [], { norestore: 1 }, user);
      anyone.forEach(p => Drive.Permissions.remove(req.id, p.id));
      const f = Drive.Files.update({ appProperties: { link: null } }, req.id, null, { fields: FIELDS });
      return toFileOf(f, own);
    },
  },

  /* ---------- rename existing files (admin, v3.2) ---------- */
  /**
   * Renames the given files ONLY: no move, no delete, no content change. Invoices are never renamed.
   * The old name is written in the description ("Renamed: old ⇒ new") and the file is tagged with the batch id,
   * so "Undo last rename" can put the old names back. A name already used in the folder gets " (2)", " (3)"…
   */
  renameFiles: {
    need: 'admin',
    run: req => {
      const batch = String(req.batch || '');
      if (!/^[\w-]{6,40}$/.test(batch)) throw err('bad_request', 'Bad batch id');
      const t0 = Date.now();
      const rows = (Array.isArray(req.items) ? req.items : []).slice(0, 50).map(it => {
        const id = String((it && it.id) || '');
        if (Date.now() - t0 > 240000) return { id, status: 'later' };
        try { return renameOne(id, it.name, batch); } catch (e) { return { id, status: 'error', msg: String(e.message || e) }; }
      });
      // remembered for "Undo last rename" only when something was renamed, so an empty run never hides the previous undo
      if (rows.some(r => r.status === 'ok')) PropertiesService.getScriptProperties().setProperty('RENAME_LAST', batch);
      return { rows };
    },
  },
  /** Puts back the old names of the last rename batch. A file renamed again since then is left as it is. */
  renameUndo: {
    need: 'admin',
    run: () => {
      const batch = PropertiesService.getScriptProperties().getProperty('RENAME_LAST') || '';
      const out = { done: 0, skipped: 0, more: false };
      if (!/^[\w-]{6,40}$/.test(batch)) return out;
      const list = listAll("appProperties has { key='rnb' and value='" + batch + "' } and trashed=false", true).slice(0, 200);
      const t0 = Date.now();
      for (const x of list) {
        if (Date.now() - t0 > 240000) { out.more = true; break; }
        try { assertFile(x.id); } catch (e) { continue; }
        const f = Drive.Files.get(x.id, { fields: 'id,name,description,parents' });
        const d = descSplit(f.description);
        let i = d.meta.length - 1;
        while (i >= 0 && d.meta[i].indexOf(RENAMED) !== 0) i--;
        const s = i >= 0 ? d.meta[i].slice(RENAMED.length) : '', k = s.lastIndexOf(ARROW);
        const oldName = k > 0 ? s.slice(0, k) : '', newName = k > 0 ? s.slice(k + ARROW.length) : '';
        if (!oldName || newName !== f.name) {   // renamed again since: leave it as it is, only drop the batch tag
          Drive.Files.update({ appProperties: { rnb: null } }, x.id);
          out.skipped++;
          continue;
        }
        withLock(() => {
          d.meta.splice(i, 1);
          const name = uniqueName(oldName, siblingNames((f.parents || [])[0], x.id));
          Drive.Files.update({ name, description: descJoin(d.note, d.meta), appProperties: { rnb: null } }, x.id);
        });
        out.done++;
      }
      if (list.length >= 200) out.more = true;
      return out;
    },
  },

  /* ---------- move existing files into the v4 folders (admin, one-time tool, v4) ---------- */
  /**
   * The ONLY place where many files are moved (CLAUDE.md rule 7). Each file is MOVED into a folder of a vehicle of
   * ITS OWN customer: never deleted, never copied, its content never changed. A new name is given only when the
   * app sends one (files that do not follow the name pattern yet); invoices keep their name.
   * The old folder is written in the description ("Moved from: …") and kept in appProperties (mvf / mvt / mvb),
   * so "Undo last move" can put every file back. Small batches: at most 25 files and ~200 s per request.
   */
  vehicleMonthMove: { need: 'admin', run: (req, user) => vehicleMonthMove(req, user) },
  vehicleMonthUndo: { need: 'admin', run: (req, user) => vehicleMonthUndo(req, user) },
  moveNew: {
    need: 'admin',
    run: req => {
      const batch = String(req.batch || '');
      if (!/^[\w-]{6,40}$/.test(batch)) throw err('bad_request', 'Bad batch id');
      const t0 = Date.now();
      const rows = (Array.isArray(req.items) ? req.items : []).slice(0, 25).map(it => {
        const id = String((it && it.id) || '');
        if (Date.now() - t0 > 200000) return { id, status: 'later' };
        try { return moveOne(id, it, batch); } catch (e) { return { id, status: 'error', msg: String(e.message || e) }; }
      });
      if (rows.some(r => r.status === 'ok')) PropertiesService.getScriptProperties().setProperty('MOVE_LAST', batch);
      return { rows };
    },
  },
  /** Puts the files of the last move batch back into their old folder (and their old name). */
  moveUndo: {
    need: 'admin',
    run: () => {
      const batch = PropertiesService.getScriptProperties().getProperty('MOVE_LAST') || '';
      const out = { done: 0, skipped: 0, more: false };
      if (!/^[\w-]{6,40}$/.test(batch)) return out;
      const list = listAll("appProperties has { key='mvb' and value='" + batch + "' } and trashed=false", true).slice(0, 200);
      const t0 = Date.now();
      for (const x of list) {
        if (Date.now() - t0 > 200000) { out.more = true; break; }
        try { if (undoMoveOne(x.id)) out.done++; else out.skipped++; } catch (e) { out.skipped++; }
      }
      if (list.length >= 200) out.more = true;
      return out;
    },
  },
  /* ---------- "Edit with AI" (editor, v4.3) ---------- */
  /**
   * Applies what the user ticked in the "Edit with AI" preview: per file a new name and/or another folder of a vehicle
   * of ITS OWN customer; per vehicle the ticked data (MERGED). Never deletes, never changes a file's content, never an
   * invoice. The previous state is kept (file: "AI edit <batch>: old ⇒ new [from>to|type]" line + tag aib; vehicle:
   * `_ai` list in its JSON + tag aib), so aiEditUndo can put it back exactly. One batch = one customer; the last 5 are kept.
   * Small requests: at most 10 files and 20 vehicles, ~200 s.
   */
  aiEditApply: {
    need: 'editor',
    run: (req, user) => {
      const batch = String(req.batch || '');
      if (!/^ai[\w-]{6,38}$/.test(batch)) throw err('bad_request', 'Bad batch id');
      const cid = String(req.customerId || '');
      const c = assertCustomer(cid);
      const t0 = Date.now();
      const vrows = (Array.isArray(req.vehicles) ? req.vehicles : []).slice(0, 20).map(x => {
        const id = String((x && x.id) || '');
        try { return aiEditVehicle(id, (x && x.fields) || {}, batch, user, cid); } catch (e) { return { id, status: 'error', msg: String(e.message || e) }; }
      });
      const rows = (Array.isArray(req.items) ? req.items : []).slice(0, 10).map(it => {
        const id = String((it && it.id) || '');
        if (Date.now() - t0 > 200000) return { id, status: 'later' };
        try { return aiEditOne(id, it, batch, cid); } catch (e) { return { id, status: 'error', msg: String(e.message || e) }; }
      });
      const n = rows.filter(r => r.status === 'ok').length + vrows.filter(r => r.status === 'ok').length;
      if (n) aiLogBatch(batch, user, cid, Drive.Files.get(c.id, { fields: 'name' }).name, rows.filter(r => r.status === 'ok').length);
      return { rows, vehicles: vrows };
    },
  },
  /**
   * Puts an AI-edit batch back: names, folders, file types and vehicle data. id = only that one file.
   * A file or a vehicle field changed again since then is left as it is.
   */
  aiEditUndo: {
    need: 'editor',
    run: req => {
      const batch = String(req.batch || '');
      if (!/^ai[\w-]{6,38}$/.test(batch) || !aiLogGet().some(x => x.b === batch)) throw err('bad_request', 'Only the last 5 AI edits can be undone');
      const out = { done: 0, skipped: 0, more: false };
      const t0 = Date.now();
      const one = req.id ? [{ id: String(req.id) }] : listAll("appProperties has { key='aib' and value='" + batch + "' } and trashed=false", true).slice(0, 200);
      for (const x of one) {
        if (Date.now() - t0 > 200000) { out.more = true; break; }
        try {
          const ok = x.mimeType === FOLDER ? undoAiVehicle(x.id, batch) : undoAiFile(x.id, batch);
          if (ok) out.done++; else out.skipped++;
        } catch (e) { out.skipped++; }
      }
      if (one.length >= 200) out.more = true;
      if (!req.id && !out.more) aiLogEdit(a => { const e = a.filter(x => x.b === batch)[0]; if (e) e.u = 1; });
      return out;
    },
  },
  /** The last 5 AI-edit batches (Settings, admin) */
  aiEditList: { need: 'admin', run: () => aiLogGet() },

  /* ---------- restore original file names (admin, v4.2) ---------- */
  /**
   * Read only: every file inside the root whose name was changed by the rename / move tools ("Renamed: old ⇒ new"
   * lines), with its oldest name (before the FIRST change) and, when the move tool moved it, its previous folder and
   * whether that folder still exists for the same customer. Names given at upload are not listed. Invoices never.
   */
  restorePlan: {
    need: 'admin',
    run: () => {
      const root = rootId();
      const all = listAll(tagQuery('item'));
      const ids = {};
      all.forEach(f => { if (f.mimeType === FOLDER && (f.parents || []).indexOf(root) >= 0) ids[f.id] = f.name; });
      const own = {};   // folder id -> customer id (customer folders, v3 sub-folders, v4 file folders)
      Object.keys(ids).forEach(id => { own[id] = id; });
      listAll(tagQuery('sub')).forEach(x => { const c = (x.parents || [])[0]; if (ids[c] && SLOTS.indexOf(tagOf(x, 'slot')) >= 0) own[x.id] = c; });
      const tree = vehicleTree(ids);
      Object.keys(tree.slotOf).forEach(id => { if (tree.slotOf[id].slot !== '5') own[id] = tree.slotOf[id].v.customerId; });
      const rows = [];
      all.forEach(f => {
        if (f.mimeType === FOLDER || isInvKind(f.appProperties)) return;
        const p = (f.parents || [])[0], cid = own[p];
        if (!cid) return;
        const h = nameHistory(descSplit(f.description).meta);
        if (!h.oldest || h.oldest === f.name) return;
        const from = h.fromId && h.fromId !== p ? { id: h.fromId, name: h.fromName, ok: own[h.fromId] === cid } : null;
        rows.push({ id: f.id, customerId: cid, customer: ids[cid], name: f.name, old: h.oldest, from });
      });
      return rows.sort((a, b) => a.customer.localeCompare(b.customer) || a.name.localeCompare(b.name));
    },
  },
  /**
   * Gives the files back their old name (and, with back: true, puts them back into their previous folder when it
   * still exists for the same customer; otherwise only the name, note 'folder_gone'). Never deletes, never changes
   * the content. The history lines stay; a line "Restored: new ⇒ old" is added. Small batches (20 files, ~200 s).
   */
  restoreNames: {
    need: 'admin',
    run: req => {
      const batch = String(req.batch || '');
      if (!/^[\w-]{6,40}$/.test(batch)) throw err('bad_request', 'Bad batch id');
      const t0 = Date.now();
      const rows = (Array.isArray(req.items) ? req.items : []).slice(0, 20).map(it => {
        const id = String((it && it.id) || '');
        if (Date.now() - t0 > 200000) return { id, status: 'later' };
        try { return restoreOne(id, it, batch); } catch (e) { return { id, status: 'error', msg: String(e.message || e) }; }
      });
      if (rows.some(r => r.status === 'ok')) PropertiesService.getScriptProperties().setProperty('RESTORE_LAST', batch);
      return { rows };
    },
  },
  /** Puts the last restore batch back (name and folder). A file changed again since then is left as it is. */
  restoreUndo: {
    need: 'admin',
    run: () => {
      const batch = PropertiesService.getScriptProperties().getProperty('RESTORE_LAST') || '';
      const out = { done: 0, skipped: 0, more: false };
      if (!/^[\w-]{6,40}$/.test(batch)) return out;
      const list = listAll("appProperties has { key='rsb' and value='" + batch + "' } and trashed=false", true).slice(0, 200);
      const t0 = Date.now();
      for (const x of list) {
        if (Date.now() - t0 > 200000) { out.more = true; break; }
        try { if (undoRestoreOne(x.id)) out.done++; else out.skipped++; } catch (e) { out.skipped++; }
      }
      if (list.length >= 200) out.more = true;
      return out;
    },
  },

  /**
   * The v3 folders (01_… 04_) with the number of items still inside, so the owner can delete the empty ones
   * by hand in Drive. This action only reads: it never deletes anything.
   */
  oldFolders: {
    need: 'admin',
    run: () => {
      const root = rootId();
      const names = {};
      listAll("'" + root + "' in parents and mimeType='" + FOLDER + "' and trashed=false").forEach(c => { names[c.id] = c.name; });
      const subs = listAll(tagQuery('sub')).filter(s => names[(s.parents || [])[0]]);
      const used = {};
      for (let i = 0; i < subs.length; i += 40) {
        const q = '(' + subs.slice(i, i + 40).map(s => "'" + s.id + "' in parents").join(' or ') + ') and trashed=false';
        let page;
        do {
          const r = Drive.Files.list({ q, fields: 'nextPageToken,files(id,parents,appProperties)', pageSize: 1000, pageToken: page, spaces: 'drive' });
          (r.files || []).forEach(f => (f.parents || []).forEach(p => { used[p] = (used[p] || 0) + 1; }));   // v5.6: hidden (del) files count too: such a folder is NOT empty
          page = r.nextPageToken;
        } while (page);
      }
      return subs.map(s => ({ id: s.id, name: s.name, customerId: s.parents[0], customer: names[s.parents[0]], items: used[s.id] || 0 }))
        .sort((a, b) => String(a.customer).localeCompare(String(b.customer)) || a.name.localeCompare(b.name));
    },
  },

  // File content as base64 (files are private, so the browser can't load them from Drive directly)
  getFile: {
    need: 'viewer',
    run: req => {
      assertFileRead(req.id);
      const blob = DriveApp.getFileById(req.id).getBlob();
      return { mime: blob.getContentType(), data: Utilities.base64Encode(blob.getBytes()) };
    },
  },

  // v5.8 "Download as…": Word -> PDF and PDF -> editable Word (Thai OCR) through a TEMPORARY copy in root/_app/tmp.
  // The original file is never changed; the copy is moved to the Drive trash right after (convTrash, tag 'tmp' only).
  convertFile: { need: 'viewer', run: (req, user) => convertFile(req, user) },

  // Small thumbnails as data: URLs, cached for 6 hours
  thumbs: {
    need: 'viewer',
    run: req => {
      const cache = CacheService.getScriptCache();
      const ids = (req.ids || []).slice(0, 24).filter(id => /^[\w-]{10,}$/.test(id));
      const hit = cache.getAll(ids.map(id => 'th:' + id)) || {};
      const out = {};
      ids.forEach(id => {
        try { assertFileRead(id); } catch (e1) { return; }
        const k = 'th:' + id;
        if (hit[k] !== undefined) { if (hit[k]) out[id] = hit[k]; return; }
        let url = '';
        try {
          const tb = DriveApp.getFileById(id).getThumbnail();
          if (tb) url = 'data:' + (tb.getContentType() || 'image/png') + ';base64,' + Utilities.base64Encode(tb.getBytes());
        } catch (e2) { }
        if (url.length < 95000) { try { cache.put(k, url, url ? 21600 : 600); } catch (e3) { } }
        if (url) out[id] = url;
      });
      return out;
    },
  },

  /* ---------- sub-folder migration (admin only) ---------- */
  /**
   * Creates the missing sub-folders for existing customers. It only CREATES folders:
   * it never moves, renames or deletes any file or folder. An existing untagged folder with exactly
   * the right name is adopted (a tag is added to it, nothing else changes).
   * dryRun: true -> only reports. Works in batches (`from`, `limit`) to stay inside the 6 minute limit.
   */
  migrateFolders: {
    need: 'admin',
    run: req => {
      const root = rootId();
      const customers = listAll("'" + root + "' in parents and mimeType='" + FOLDER + "' and trashed=false and appProperties has { key='bimeyar' and value='item' }")
        .sort((a, b) => a.id < b.id ? -1 : 1);
      const from = Math.max(0, +req.from || 0), limit = Math.min(80, Math.max(1, +req.limit || 40));
      const rows = [];
      const t0 = Date.now();
      let i = from;
      for (; i < customers.length && i < from + limit && Date.now() - t0 < 240000; i++) {
        const c = customers[i];
        const r = ensureSubs(c.id, !!req.dryRun);
        const loose = listAll("'" + c.id + "' in parents and trashed=false and mimeType!='" + FOLDER + "'");
        rows.push({ id: c.id, name: c.name, create: r.create, adopt: r.adopt, have: r.have, loose: loose.length });
      }
      return { dryRun: !!req.dryRun, total: customers.length, from, next: i < customers.length ? i : null, rows };
    },
  },

  /* ---------- company settings (read: everyone, write: admin) ---------- */
  getSettings: { need: 'viewer', run: () => settingsView(true) },
  saveSettings: {
    need: 'admin',
    run: req => {
      const s = req.settings || {};
      return withLock(() => {
        const cur = companyGet();
        ['name', 'nameEn', 'address', 'phone', 'email', 'taxId', 'bank', 'footer'].forEach(k => {
          if (Object.prototype.hasOwnProperty.call(s, k)) cur[k] = clean(s[k], k === 'address' || k === 'bank' || k === 'footer' ? 600 : 160);
        });
        if (Object.prototype.hasOwnProperty.call(s, 'prefix')) cur.prefix = (clean(s.prefix, 8).toUpperCase().replace(/[^A-Z0-9]/g, '')) || 'RI';
        if (s.logo && s.logo.data) {
          const bytes = Utilities.base64Decode(s.logo.data);
          if (bytes.length > 2 * 1024 * 1024) throw err('too_big', 'Logo must be under 2 MB');
          const mime = /^image\/(png|jpeg|webp)$/.test(s.logo.mime) ? s.logo.mime : 'image/png';
          const f = Drive.Files.create({ name: 'company-logo', mimeType: mime, parents: [rootId()], appProperties: { bimeyar: 'logo' } },
            Utilities.newBlob(bytes, mime, 'company-logo'), { fields: 'id' });
          cur.logoId = f.id;   // the old logo file stays in Drive; nothing is deleted
        }
        if (s.removeLogo) cur.logoId = '';
        companyPut(cur);
        return settingsView(true);
      });
    },
  },

  /* ---------- invoices ---------- */
  createInvoice: {
    need: 'editor',
    run: (req, user) => {
      if (req.cslot || (req.invoice || {}).cslot) throw err('bad_request', 'Invoices cannot use customer document folders');
      const inv = invoiceClean(req.invoice || {});
      assertCustomer(inv.customerId);
      // Number is taken under a lock, so two people can never get the same number.
      inv.no = withLock(() => nextInvoiceNo(inv.issue));
      inv.createdBy = user.email; inv.createdAt = new Date().toISOString();
      // v4: into "4. ใบวางบิล/ใบเสนอราคา" of the vehicle; without a vehicle (old clients) into the v3 payment folder
      let folder;
      if (inv.vehicleId) {
        const v = assertVehicle(inv.vehicleId);
        if (v.customer !== inv.customerId) throw err('bad_request', 'This vehicle belongs to another customer');
        folder = vehicleSlots(v.id, true)['4'];
      }
      const pdf = invoicePdf(inv, req.dateFmt);
      if (!folder) folder = ensureSubs(inv.customerId, false).folders.pay;
      const f = Drive.Files.create({
        name: inv.no + '.pdf', mimeType: 'application/pdf', parents: [folder], description: JSON.stringify(inv),
        appProperties: invoiceProps(inv, user),
      }, pdf, { fields: FIELDS });
      return toInvoice(f, inv.customerId);
    },
  },
  /** Changes an invoice (e.g. mark as paid) and re-generates its PDF. The number never changes.
   *  The PDF content is replaced as a new revision of the same Drive file, so Drive keeps the old version. */
  updateInvoice: {
    need: 'editor',
    run: (req, user) => {
      const m = assertFile(req.id);
      if (!(m.appProperties && m.appProperties.kind === 'invoice')) throw err('not_found', 'Invoice not found');
      let old = {};
      try { old = JSON.parse(Drive.Files.get(req.id, { fields: 'description' }).description || '{}'); } catch (e) { }
      const patch = Object.assign({}, req.invoice || {});
      if (roleOf(user.email) === 'staff') {   // v6.0: a staff save never clears or changes a hidden customer value
        const oc = old.cust || {}, cust = Object.assign({}, oc, patch.cust || {});
        staffHide().forEach(k => { if (k in oc) cust[k] = oc[k]; else delete cust[k]; });
        patch.cust = cust;
        staffHide().forEach(k => { if (k in old) patch[k] = old[k]; else delete patch[k]; });
      }
      const inv = invoiceClean(Object.assign({}, old, patch, { customerId: old.customerId || ownerOf(m).customer }));
      inv.no = old.no; inv.createdBy = old.createdBy; inv.createdAt = old.createdAt; inv.updatedAt = new Date().toISOString(); inv.updatedBy = user.email;
      const pdf = invoicePdf(inv, req.dateFmt);
      const f = Drive.Files.update({ description: JSON.stringify(inv), appProperties: invoiceProps(inv, user) }, req.id, pdf, { fields: FIELDS });
      return toInvoice(f, ownerOf(m).customer);
    },
  },

  /* ---------- AI document reading (Gemini) ---------- */
  billAiRead: { need: 'editor', run: req => billAiRead(req) },
  aiExtract: {
    need: 'editor',
    run: req => aiExtract(req),
  },
  aiUsage: {
    need: 'admin',
    run: () => { try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('AI_LOG') || '[]'); } catch (e) { return []; } },
  },

  /* ---------- team / access (admin only) ---------- */
  aclList: { need: 'admin', run: () => aclView() },
  aclSet: {
    need: 'admin',
    run: req => {
      const email = String(req.email || '').trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw err('bad_request', 'Invalid email');
      if (ROLES.indexOf(req.role) < 0) throw err('bad_request', 'Invalid role');
      if (email === ownerEmail()) throw err('bad_request', 'The owner is always admin');
      withLock(() => { const acl = aclGet(); acl[email] = req.role; aclPut(acl); });
      return aclView();
    },
  },
  aclRemove: {
    need: 'admin',
    run: req => {
      const email = String(req.email || '').trim().toLowerCase();
      if (email === ownerEmail()) throw err('bad_request', 'The owner cannot be removed');
      withLock(() => { const acl = aclGet(); delete acl[email]; aclPut(acl); });
      PropertiesService.getScriptProperties().deleteProperty(prefsKey(email));   // v4.10 their display settings
      try { bgTrash(email); } catch (e) { /* background cleanup must never prevent removing access */ }
      try { billLayTrash(email); } catch (e) { /* layout cleanup must never prevent removing access */ }
      return aclView();
    },
  },

  /* ---------- v4.10 appearance: customer profile photos + per-user display settings (purely visual) ---------- */
  // Photos live ONLY in root -> "_app" (bimeyar='app') -> "avatars" (bimeyar='avatars'), one file per customer
  // (bimeyar='avatar', cid). Never inside a customer folder; a replaced or removed photo is soft deleted.
  avatarList: { need: 'viewer', run: () => avatarIndex() },
  avatarGet: {
    need: 'viewer',
    run: req => {
      const idx = avatarIndex(), out = {};
      let budget = AV_BATCH_BYTES;
      (Array.isArray(req.cids) ? req.cids : []).slice(0, 40).forEach(cid => {
        cid = String(cid);
        if (!AV_ID.test(cid) || !Object.prototype.hasOwnProperty.call(idx, cid) || budget <= 0) return;
        try {
          const blob = DriveApp.getFileById(idx[cid].id).getBlob(), bytes = blob.getBytes();
          if (bytes.length > AV_MAX) return;
          budget -= bytes.length;
          out[cid] = { v: idx[cid].v, data: 'data:' + (avatarMime(bytes) || 'image/jpeg') + ';base64,' + Utilities.base64Encode(bytes) };
        } catch (e) { /* trashed or unreadable meanwhile: skip this one */ }
      });
      return out;
    },
  },
  avatarSet: {
    need: 'editor',
    run: (req, user) => {
      const c = assertCustomer(req.customerId);
      const data = String(req.data || '');
      if (!data) throw err('bad_request', 'Missing photo');
      if (data.length > Math.ceil(AV_MAX / 3) * 4 + 4) throw err('too_big', 'Photo too big');   // before decoding
      const bytes = Utilities.base64Decode(data);
      if (!bytes.length) throw err('bad_request', 'Missing photo');
      if (bytes.length > AV_MAX) throw err('too_big', 'Photo too big');
      const mime = avatarMime(bytes);   // the bytes decide, not the label sent by the app
      if (!mime) throw err('bad_request', 'Only JPEG, PNG or WebP photos');
      const root = rootId();   // resolved before the lock (rootId may take the lock itself)
      return withLock(() => {
        const dir = avatarsDir(true, root);
        const ext = mime === 'image/png' ? '.png' : mime === 'image/webp' ? '.webp' : '.jpg';
        // new photo first, then soft delete the older ones: a failed upload never loses the current photo
        const f = Drive.Files.create({ name: c.id + ext, mimeType: mime, parents: [dir], appProperties: { bimeyar: 'avatar', cid: c.id, by: user.email.slice(0, 100) } },
          Utilities.newBlob(bytes, mime, c.id + ext), { fields: FIELDS });
        avatarFiles(dir).filter(x => tagOf(x, 'cid') === c.id && x.id !== f.id).forEach(x => softTag(x.id));
        return { cid: c.id, v: f.createdTime || String(Date.now()) };
      });
    },
  },
  avatarRemove: {
    need: 'editor',
    run: req => {
      const cid = String(req.customerId || '');
      if (!AV_ID.test(cid)) throw err('bad_request', 'Missing id');
      meta(cid);   // a soft-deleted customer cannot have its retained avatar changed
      avatarTrash(cid);
      return { cid: cid };
    },
  },
  // Personal backgrounds live ONLY in root/_app/backgrounds, tagged bg + a hash of the caller's email.
  // Reads never create folders; replacing/removing a photo only soft deletes older files.
  bgGet: {
    need: 'viewer',
    run: (req, user) => {
      const dir = backgroundsDir(false);
      if (!dir) return {};
      const f = bgFiles(dir, bgHash(user.email)).sort((a, b) => String(b.createdTime).localeCompare(String(a.createdTime)) || String(b.id).localeCompare(String(a.id)))[0];
      if (!f) return {};
      try {
        const bytes = DriveApp.getFileById(f.id).getBlob().getBytes();
        if (bytes.length > BG_MAX) return {};
        const mime = avatarMime(bytes);
        if (!mime) return {};
        return { v: f.createdTime, data: 'data:' + mime + ';base64,' + Utilities.base64Encode(bytes) };
      } catch (e) { return {}; }   // unreadable or trashed meanwhile
    },
  },
  bgSet: {
    need: 'editor',
    run: (req, user) => {
      const data = String(req.data || '');
      if (data.length > Math.ceil(BG_MAX / 3) * 4 + 4) throw err('too_big', 'Photo too big');
      const bytes = Utilities.base64Decode(data);
      if (!bytes.length) throw err('bad_request', 'Missing photo');
      if (bytes.length > BG_MAX) throw err('too_big', 'Photo too big');
      const mime = avatarMime(bytes);
      if (!mime) throw err('bad_request', 'Only JPEG, PNG or WebP photos');
      const uh = bgHash(user.email), root = rootId();   // rootId may take the lock itself
      return withLock(() => {
        const cache = CacheService.getScriptCache(), ck = 'bw_' + uh, n = +(cache.get(ck) || 0);
        if (n >= 10) throw err('busy', 'Too many changes, try again later');
        cache.put(ck, String(n + 1), 3600);
        const dir = backgroundsDir(true, root);
        const ext = mime === 'image/png' ? '.png' : mime === 'image/webp' ? '.webp' : '.jpg';
        const name = 'bg-' + uh + ext;
        // Save first: a failed upload must leave the current background intact.
        const f = Drive.Files.create({ name: name, mimeType: mime, parents: [dir], appProperties: { bimeyar: 'bg', uh: uh } },
          Utilities.newBlob(bytes, mime, name), { fields: FIELDS });
        bgFiles(dir, uh).filter(x => x.id !== f.id).forEach(x => softTag(x.id));
        return { v: f.createdTime };
      });
    },
  },
  bgRemove: { need: 'viewer', run: (req, user) => { bgTrash(user.email); return {}; } },
  // Display settings per signed-in person (never customer data): Script property PREFS_<hash of the email>
  billSettingsGet: { need: 'editor', run: () => ({ settings: billSetRead(billSetFile(billSetDir(false))) }) },
  billSettingsSave: { need: 'admin', run: req => {
    const root = rootId(); // Resolve before taking the write lock (rootId can lock).
    return withLock(() => {
      const existingDir = billSetDir(false, root), file = billSetFile(existingDir);
      const old = billSetRead(file), rev = old ? old.rev : 0;
      if (rev !== req.rev) throw err('changed', 'Bill settings changed; reload before saving');
      if (rev >= Number.MAX_SAFE_INTEGER) throw err('server', 'Bill settings revision exhausted');
      const settings = billSetClean(req.settings);
      settings.rev = rev + 1;
      const blob = Utilities.newBlob(JSON.stringify(settings), 'application/json', 'settings.json');
      if (file) Drive.Files.update({}, file.id, blob);
      else Drive.Files.create({ name: 'settings.json', mimeType: 'application/json',
        parents: [existingDir || billSetDir(true, root)], appProperties: { bimeyar: 'billset' } }, blob, { fields: 'id' });
      return { settings };
    });
  } },
  billSave: { need: 'editor', run: (req, user) => billSave(req, user) },
  billList: { need: 'viewer', run: req => ({ bills: billRecords(billSetDir(false))
    .filter(f => !req.cid || tagOf(f, 'cid') === req.cid)
    .sort((a, b) => String(b.createdTime).localeCompare(String(a.createdTime)) || b.id.localeCompare(a.id))
    .slice(0, 500).map(f => ({ ...parseObj(f.description), id: f.id })) }) },
  billGet: { need: 'viewer', run: req => ({ id: req.id, bill: billRead(req.id) }) },
  billStatus: { need: 'editor', run: (req, user) => billStatus(req, user) },
  billDelete: { need: 'admin', run: (req, user) => billDelete(req, user) },   // v5.8.1 soft delete (Version 31)
  blSeqReset: { need: 'admin', run: () => withLock(() => {
    // Refused while ANY real BL bill exists, also one in the Drive trash (it could be restored). TEST-BL bills never block it.
    if (billRecordsAll().some(f => /^BL-/.test(tagOf(f, 'blNo')))) throw err('bad_request', 'Bills exist');
    PropertiesService.getScriptProperties().deleteProperty('BL_SEQ');
    return { ok: true };
  }) },
  billLayoutGet: { need: 'editor', run: (req, user) => ({ layouts: billLayRead(billLayFiles(billSetDir(false), bgHash(user.email))[0]) }) },
  billLayoutSave: { need: 'editor', run: (req, user) => {
    if (!BILL_LAY_TYPES.includes(req.type)) throw err('bad_request', 'Invalid layout type');
    const uh = bgHash(user.email), root = rootId();
    return withLock(() => {
      const dir = billSetDir(false, root), file = billLayFiles(dir, uh)[0], layouts = billLayRead(file);
      const layout = billLayClean(req.layout);
      if (JSON.stringify(layouts[req.type]) === JSON.stringify(layout)) return { layouts };
      const cache = CacheService.getScriptCache(), ck = 'blw_' + uh, n = +(cache.get(ck) || 0);
      if (n >= 120) throw err('busy', 'Too many changes, try again later');
      layouts[req.type] = layout;
      const name = 'layout_' + uh + '.json', blob = Utilities.newBlob(JSON.stringify(layouts), 'application/json', name);
      if (file) Drive.Files.update({}, file.id, blob);
      else Drive.Files.create({ name, mimeType: 'application/json', parents: [dir || billSetDir(true, root)],
        appProperties: { bimeyar: 'billlay', uh } }, blob, { fields: 'id' });
      cache.put(ck, String(n + 1), 3600);
      return { layouts };
    });
  } },
  prefsGet: { need: 'viewer', run: (req, user) => prefsRead(user.email) },
  prefsSave: {
    need: 'viewer',
    run: (req, user) => {
      const p = prefsClean(req.prefs || {}), key = prefsKey(user.email), json = JSON.stringify(p);
      const props = PropertiesService.getScriptProperties();
      if (props.getProperty(key) === json) return p;
      const cache = CacheService.getScriptCache(), ck = 'pw_' + key, n = +(cache.get(ck) || 0);
      if (n >= 30) throw err('busy', 'Too many changes, try again later');
      cache.put(ck, String(n + 1), 3600);
      props.setProperty(key, json);
      return p;
    },
  },
};

/* ---------- v4.10 appearance helpers ---------- */
const AV_MAX = 64 * 1024;              // the app sends 320 px JPEGs (about 20-40 KB)
const AV_BATCH_BYTES = 2 * 1024 * 1024; // per avatarGet answer
const AV_ID = /^[\w-]{10,80}$/;
const BG_MAX = 1572864;               // personal backgrounds: 1.5 MB
/** image type from the first bytes (JPEG / PNG / WebP), or '' */
function avatarMime(b) {
  const u = i => (b[i] + 256) % 256;
  if (b.length > 3 && u(0) === 0xFF && u(1) === 0xD8 && u(2) === 0xFF) return 'image/jpeg';
  if (b.length > 8 && u(0) === 0x89 && u(1) === 0x50 && u(2) === 0x4E && u(3) === 0x47) return 'image/png';
  if (b.length > 12 && u(0) === 0x52 && u(1) === 0x49 && u(2) === 0x46 && u(3) === 0x46 && u(8) === 0x57 && u(9) === 0x45 && u(10) === 0x42 && u(11) === 0x50) return 'image/webp';
  return '';
}
/** Soft deletes every photo of one customer id without touching its bytes. */
function avatarTrash(cid) {
  withLock(() => {
    const dir = avatarsDir(false);
    if (dir) avatarFiles(dir).filter(f => tagOf(f, 'cid') === cid).forEach(f => softTag(f.id));
  });
}
/** Same lists as PREF_LISTS in js/appearance.js; first value = default. */
const PREF_LISTS = {
  preset: ['violet', 'rich', 'ocean', 'emerald', 'rose'],
  accent: ['', 'violet', 'blue', 'teal', 'green', 'gold', 'orange', 'rose', 'lime'],
  card: ['glass', 'tint', 'solid'],
  fs: ['m', 's', 'l', 'xl'],
  density: ['comfortable', 'compact'],
  theme: ['lime', 'blue', 'gold', 'graphite'],
  scheme: ['dark', 'light', 'auto'],
  wall: ['', 'neon', 'aurora', 'ocean', 'gold', 'white', 'graphite', 'photo', 'sky', 'meadow', 'moss-layers', 'moss-tiles', 'glow-forest'],
  gq: ['liquid', 'simple'],
  gtint: ['white', 'smoked', 'lime'],
};
const PREF_NUMS = { refr: [0, 100, 60], bezel: [6, 60, 32], ca: [0, 100, 30], blur: [0, 40, 5], tintA: [0, 50, 5], spec: [0, 100, 80], shadow: [0, 100, 55], thick: [0, 100, 85], corner: [12, 60, 36] }; // [min, max, default]
function prefsClean(p) {
  const out = {};
  Object.keys(PREF_LISTS).forEach(k => { const v = String(p[k] == null ? '' : p[k]); out[k] = PREF_LISTS[k].indexOf(v) >= 0 ? v : PREF_LISTS[k][0]; });
  Object.keys(PREF_NUMS).forEach(k => {
    const [min, max, def] = PREF_NUMS[k], raw = p[k];
    const n = (typeof raw === 'number' || typeof raw === 'string') && String(raw).trim() !== '' ? Number(raw) : NaN;
    out[k] = Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : def;
  });
  return out;
}
function prefsKey(email) { return 'PREFS_' + dsHash('prefs:' + String(email || '').toLowerCase()).slice(0, 32); }
function prefsRead(email) {
  try { const v = PropertiesService.getScriptProperties().getProperty(prefsKey(email)); return v ? prefsClean(JSON.parse(v)) : prefsClean({}); }
  catch (e) { return prefsClean({}); }
}
/** A child folder of `parent` with tag `kind`; created (named `name`) only when create=true. Never adopts another folder. */
function appChild(parent, kind, name, create) {
  const found = listAll("'" + parent + "' in parents and " + tagQuery(kind)).filter(f => f.mimeType === FOLDER)
    .sort((a, b) => String(a.createdTime).localeCompare(String(b.createdTime)) || String(a.id).localeCompare(String(b.id)));
  if (found.length) return found[0].id;   // duplicates (e.g. restored from the trash): always the oldest one
  if (!create) return '';
  return Drive.Files.create({ name: name, mimeType: FOLDER, parents: [parent], appProperties: { bimeyar: kind } }, null, { fields: 'id' }).id;
}
/** root -> "_app" -> "avatars". Read paths (create=false) never create anything. */
function avatarsDir(create, rootGiven) {
  const root = rootGiven || prbAppRoot();
  if (!root) return '';
  const app = appChild(root, 'app', '_app', create);
  return app ? appChild(app, 'avatars', 'avatars', create) : '';
}
function avatarFiles(dir) { return listAll("'" + dir + "' in parents and " + tagQuery('avatar')).filter(f => f.mimeType !== FOLDER); }
/** root -> "_app" -> "backgrounds"; read/remove paths never create folders. */
function backgroundsDir(create, rootGiven) {
  const root = rootGiven || prbAppRoot();
  if (!root) return '';
  const app = appChild(root, 'app', '_app', create);
  return app ? appChild(app, 'backgrounds', 'backgrounds', create) : '';
}
/* ============================ v5.8 file conversion (download only) ============================ */
// "Download as…": most conversions run in the browser. Only Word -> PDF and PDF -> editable Word (Thai OCR) need
// Google: a TEMPORARY Google Doc copy in root -> "_app" -> "tmp" (never inside a customer folder), exported, then moved
// to the Drive trash at once (convTrash: only files tagged bimeyar='tmp' + conv='1' directly in that folder). The
// original file is never changed (no name, description or tag write).
const CONV_MAX = 20 * 1048576;       // owner's limit for Drive conversions (20 MB)
const CONV_OUT_MAX = 30 * 1048576;
const CONV_PER_HOUR = 30;
const GDOC = 'application/vnd.google-apps.document';
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const CONV_WORD = { 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 1, 'application/msword': 1,
  'application/vnd.oasis.opendocument.text': 1, 'application/rtf': 1, 'text/rtf': 1 };
/** root -> "_app" -> "tmp" (bimeyar='tmp'); made by the first conversion only. */
function convDir(create, rootGiven) {
  const root = rootGiven || prbAppRoot();
  if (!root) return '';
  const app = appChild(root, 'app', '_app', create);
  return app ? appChild(app, 'tmp', 'tmp', create) : '';
}
/** Moves ONE temporary copy to the Drive trash, only if it is tagged tmp/conv and sits directly in the tmp folder. */
function convTrash(id, dir) {
  let f;
  try { f = Drive.Files.get(id, { fields: 'id,mimeType,parents,appProperties' }); } catch (e) { return false; }
  if (!dir || tagOf(f, 'bimeyar') !== 'tmp' || tagOf(f, 'conv') !== '1' || f.mimeType === FOLDER ||
      (f.parents || []).length !== 1 || f.parents[0] !== dir) return false;
  try { Drive.Files.update({ trashed: true }, id); } catch (e) { return false; }
  return true;
}
/** Leftover copies (a conversion that timed out) older than 1 hour; at most 20 per call. */
function convSweep(dir) {
  const old = new Date(Date.now() - 3600000).toISOString();
  listAll("'" + dir + "' in parents and " + tagQuery('tmp'), true)
    .filter(f => f.mimeType !== FOLDER && String(f.createdTime || '') < old).slice(0, 20).forEach(f => convTrash(f.id, dir));
}
function convExport(id, mime) {
  const r = UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(id) + '/export?mimeType=' + encodeURIComponent(mime),
    { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) throw err('convert_failed', 'Drive could not convert this file');
  return r.getBlob().getBytes();
}
function convertFile(req, user) {
  const to = req.to;
  if (to !== 'pdf' && to !== 'docx') throw err('bad_request', 'Unknown format');
  const f = req.src === 'prb' ? prbAssertFile(req.id) : assertFile(req.id);
  const mime = String(f.mimeType || '');
  if (to === 'pdf' ? !CONV_WORD[mime] : mime !== 'application/pdf') throw err('bad_request', 'This file cannot be converted to this format');
  if (+f.size > CONV_MAX) throw err('too_big', 'File too big to convert');
  const cache = CacheService.getScriptCache(), ck = 'cv_' + bgHash(user.email), n = +(cache.get(ck) || 0);
  if (n >= CONV_PER_HOUR) throw err('busy', 'Too many conversions, try again later');
  cache.put(ck, String(n + 1), 3600);
  const root = rootId();
  const dir = withLock(() => convDir(true, root));
  try { convSweep(dir); } catch (e) { }
  let id = '';
  try {
    const opt = { fields: 'id' };
    if (to === 'docx') opt.ocrLanguage = 'th';
    id = Drive.Files.copy({ name: 'tmp-convert-' + Date.now(), mimeType: GDOC, parents: [dir], appProperties: { bimeyar: 'tmp', conv: '1' } }, f.id, opt).id;
    const outMime = to === 'pdf' ? 'application/pdf' : DOCX;
    const bytes = convExport(id, outMime);
    if (!bytes.length) throw err('convert_failed', 'Drive could not convert this file');
    if (bytes.length > CONV_OUT_MAX) throw err('too_big', 'Converted file too big');
    console.log('convert ' + JSON.stringify({ to: to, size: +f.size || 0 }));   // no names, no customer data
    return { mime: outMime, data: Utilities.base64Encode(bytes) };
  } catch (e) {
    if (e.code) throw e;
    throw err('convert_failed', 'Drive could not convert this file');
  } finally {
    if (id) convTrash(id, dir);
  }
}

function bgHash(email) { return dsHash('bg:' + String(email || '').toLowerCase()).slice(0, 32); }
function bgFiles(dir, uh) { return listAll("'" + dir + "' in parents and " + tagQuery('bg')).filter(f => f.mimeType !== FOLDER && tagOf(f, 'uh') === uh); }
function bgTrash(email) {
  const root = prbAppRoot();   // resolve the existing root before taking the lock
  if (!root) return;
  withLock(() => {
    const dir = backgroundsDir(false, root);
    if (dir) bgFiles(dir, bgHash(email)).forEach(f => softTag(f.id));
  });
}
/** { customerId: { id, v } } of the current photos (newest file wins). */
function avatarIndex() {
  const dir = avatarsDir(false), out = {};
  if (!dir) return out;
  const root = prbAppRoot(), live = {};
  listAll("'" + root + "' in parents and mimeType='" + FOLDER + "' and " + tagQuery('item')).forEach(c => { live[c.id] = 1; });
  avatarFiles(dir).forEach(f => {
    const cid = tagOf(f, 'cid'), v = f.createdTime || '';
    if (cid && live[cid] === 1 && Object.prototype.hasOwnProperty.call(live, cid) && (!out[cid] || v > out[cid].v)) out[cid] = { id: f.id, v: v };
  });
  return out;
}

/* ============================ auth ============================ */

function verify(token) {
  if (!token || typeof token !== 'string' || token.length > 4096) throw new Error('missing token');
  const cache = CacheService.getScriptCache();
  const key = 'tok:' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, token));
  const now = Math.floor(Date.now() / 1000);
  const cached = cache.get(key);
  if (cached) {
    const u = JSON.parse(cached);
    if (u.exp > now) return u;
  }
  const r = UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(token), { muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) throw new Error('invalid token');
  const t = JSON.parse(r.getContentText());
  if (t.aud !== CLIENT_ID) throw new Error('wrong audience');
  if (t.iss !== 'accounts.google.com' && t.iss !== 'https://accounts.google.com') throw new Error('wrong issuer');
  if (String(t.email_verified) !== 'true') throw new Error('email not verified');
  const exp = parseInt(t.exp, 10);
  if (!(exp > now)) throw new Error('token expired');
  const u = { email: String(t.email).toLowerCase(), name: t.name || '', picture: t.picture || '', exp };
  const ttl = Math.min(exp - now, 3600);
  if (ttl > 30) cache.put(key, JSON.stringify(u), ttl);
  return u;
}

/* ---------- device sessions (v3.3) ---------- */

/** Checks { sid, key } against DEVICE_SESSIONS. Wrong key: counts the attempt; the 5th deletes the session. */
function sessionAuth(dev) {
  const sid = String((dev && dev.sid) || ''), key = String((dev && dev.key) || '');
  if (!/^[\w-]{16,64}$/.test(sid) || !/^[\w-]{32,128}$/.test(key)) throw sessionGone();
  const now = Date.now(), s = dsGet()[sid];
  if (!s) throw sessionGone();
  if (!(s.x > now)) { dsEdit(a => { delete a[sid]; }); throw sessionGone(); }
  if (dsHash(key) !== s.h) {
    let left = 0;
    dsEdit(a => {
      const t = a[sid]; if (!t) return;
      t.f = (t.f || 0) + 1;
      if (t.f >= DS_MAX_FAILS) delete a[sid]; else left = DS_MAX_FAILS - t.f;
    });
    if (!left) throw sessionGone();
    const e = new Error('Wrong password'); e.code = 'bad_pin'; e.extra = { left: left }; throw e;
  }
  // v4.8 sliding renewal (written together with "last used", at most every 10 min); never shortens, never past c + 180 days
  const x = Math.max(s.x, Math.min((s.c || s.x - DS_DAYS * 86400000) + DS_MAX_DAYS * 86400000, now + DS_DAYS * 86400000));
  if (s.f || now - (s.u || 0) > DS_TOUCH_MS) dsEdit(a => { const t = a[sid]; if (t) { t.u = now; t.f = 0; t.x = Math.max(t.x, x); } });
  return { email: s.e, name: '', picture: '', sid: sid, x: x };
}
function sessionGone() { const e = new Error('Device session ended'); e.code = 'auth'; e.extra = { session: 'gone' }; return e; }
function dsGet() { try { return JSON.parse(PropertiesService.getScriptProperties().getProperty(DS_KEY) || '{}') || {}; } catch (e) { return {}; } }
/** Changes DEVICE_SESSIONS under the script lock. Also removes expired sessions and sessions of people no longer in the ACL. */
function dsEdit(fn) {
  return withLock(() => {
    const a = dsGet();
    fn(a);
    const now = Date.now(), acl = aclGet(), owner = ownerEmail();
    Object.keys(a).forEach(k => { const t = a[k]; if (!t || !(t.x > now) || (t.e !== owner && !acl[t.e])) delete a[k]; });
    PropertiesService.getScriptProperties().setProperty(DS_KEY, JSON.stringify(a));
  });
}
function dsHash(key) { return Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, 'bimeyar-device:' + key)).replace(/=+$/, ''); }
/** n random bytes (n <= 32), base64url: SHA-256 of 4 random UUIDs (4 x 122 random bits). */
function dsRandom(n) {
  let s = '';
  for (let i = 0; i < 4; i++) s += Utilities.getUuid();
  return Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s).slice(0, n)).replace(/=+$/, '');
}
/** Sessions as the app shows them (never the hash). all = every person's (admin). */
function dsList(user, all) {
  const a = dsGet(), now = Date.now(), iso = ms => new Date(ms).toISOString();
  return Object.keys(a).filter(k => a[k] && a[k].x > now && (all || a[k].e === user.email))
    .map(k => ({ sid: k, email: a[k].e, name: a[k].n || '', created: iso(a[k].c), lastUsed: iso(a[k].u || a[k].c), expires: iso(a[k].x), current: k === user.sid }))
    .sort((p, q) => p.email.localeCompare(q.email) || q.lastUsed.localeCompare(p.lastUsed));
}

function ownerEmail() {
  return String(Session.getEffectiveUser().getEmail() || '').toLowerCase();
}

function roleOf(email) {
  if (!email) return null;
  if (email === ownerEmail()) return 'admin';
  return aclGet()[email] || null;
}

function staffHide() {
  const raw = PropertiesService.getScriptProperties().getProperty('STAFF_HIDE');
  if (raw == null) return STAFF_HIDE_DEFAULT.slice();
  try { return staffHideClean(JSON.parse(raw)); } catch (e) { return STAFF_HIDE_DEFAULT.slice(); }
}
function staffHideClean(value) {
  const a = Array.isArray(value) ? value : [];
  return [...new Set(a.filter(k => HIDE_KEYS.includes(k)))];
}
function staffHideSave(value) {
  const hide = staffHideClean(value);
  PropertiesService.getScriptProperties().setProperty('STAFF_HIDE', JSON.stringify(hide));
  return hide;
}
/** v6.0: the insurer / issuer / company objects inside bills and settings hold the COMPANY's own address, tax ID and
 *  phone (printed on every bill): never redacted. Everything else is a customer or an insured person. */
const STAFF_COMPANY_KEYS = new Set(['insurer', 'insurers', 'issuer', 'company', 'co']);
function staffRedact(action, data, hide) {
  const keys = new Set(hide || STAFF_HIDE_DEFAULT);
  if (keys.has('idNo')) keys.add('taxId');   // a พ.ร.บ. insured's / customer's tax ID is their ID number
  const walk = value => {
    if (Array.isArray(value)) return value.map(walk);
    if (value && typeof value === 'object') {
      const out = {};
      Object.keys(value).forEach(k => { if (STAFF_COMPANY_KEYS.has(k)) out[k] = value[k]; else if (!keys.has(k)) out[k] = walk(value[k]); });
      return out;
    }
    if (typeof value === 'string') {
      const s = value.trim();
      if ((s[0] === '{' || s[0] === '[') && s.length < 500000) {
        try { return JSON.stringify(walk(JSON.parse(s))); } catch (e) { }
      }
    }
    return value;
  };
  return walk(data);
}

function aclGet() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('ACL') || '{}'); } catch (e) { return {}; }
}
// The access list is always read fresh, never cached. v6.1: markChange() also tells every open app to check its access again.
function aclPut(acl) { PropertiesService.getScriptProperties().setProperty('ACL', JSON.stringify(acl)); }
function aclView() {
  const acl = aclGet();
  const list = Object.keys(acl).sort().map(email => ({ email, role: acl[email] }));
  return [{ email: ownerEmail(), role: 'admin', owner: true }].concat(list);
}

/* ============================ v6.1 one shared change marker + light check + safe saving ============================ */
/**
 * changed(kind, ids) is the ONE place that says "something was saved". Every open app asks `sync` every ~12 s, sees the
 * new number and fetches ONLY the listed records. Normally nobody calls it by hand: doPost calls it for every action in
 * CHANGES below, so a NEW WRITE ACTION needs one line there (tests/sync.test.mjs fails when an action is not classified).
 * Call it directly only from code that saves data without doPost (a trigger).
 *   kinds with ids:  customer, vehicle, file (the app fetches these records again)
 *   kinds without:   prb, bill, avatar, settings, access (the app loads that part again when it needs it); a new part
 *                    (e.g. 'quote', 'income') may use its own word: the app hands unknown kinds to its listeners
 *   'all':           too much changed: every app loads the list again
 * changed([[kind, ids], …]) marks several kinds as one change. Stored: the number in the Script Property CHG_N (never
 * goes back), the last CHG_KEEP changes (ids only, no customer data) in CacheService. Cache lost = apps load the list again.
 */
const CHG_KEEP = 80, CHG_TTL = 21600, CHG_IDS = 40;
function changed(kind, ids) {
  const items = (Array.isArray(kind) ? kind : [[kind, ids]]).map(x => [String(x[0]), [].concat(x[1] || []).filter(Boolean).map(String)]);
  const what = items.some(x => x[0] === 'all' || x[1].length > CHG_IDS) ? [['all', []]] : items;
  const put = c => {
    PropertiesService.getScriptProperties().setProperty('CHG_N', String(c.n));
    CacheService.getScriptCache().put('chg', JSON.stringify(c), CHG_TTL);
    return c.n;
  };
  try {
    return withLock(() => {
      const c = chgRead(true);
      return put({ n: c.n + 1, a: c.a.concat([[c.n + 1, Date.now(), what]]).slice(-CHG_KEEP) });
    });
  } catch (e) {   // no lock in time: a jump in the number makes every app load the list again (never a missed change)
    try { return put({ n: chgRead(true).n + 1000, a: [] }); } catch (e2) { console.error('change marker failed', e2 && e2.message); return 0; }
  }
}
/** { n, a: [[number, time, [[kind, ids]]]] }. strict (inside changed): the number always comes from the property. */
function chgRead(strict) {
  const cache = CacheService.getScriptCache();
  let c = null;
  try { c = JSON.parse(cache.get('chg') || 'null'); } catch (e) { }
  if (c && !strict) return c;
  const num = () => +(PropertiesService.getScriptProperties().getProperty('CHG_N') || 0) || 0;
  if (strict) { const n = num(); return c && c.n === n ? c : { n, a: [] }; }
  try {   // filled under the lock, so an old number never replaces a newer one
    return withLock(() => { const x = { n: num(), a: [] }; cache.put('chg', JSON.stringify(x), CHG_TTL); return x; });
  } catch (e) { return { n: num(), a: [] }; }
}
/**
 * v6.2 net income is for admins only: nobody else may learn that anything was recorded, not even as "something changed".
 * NO_NEWS = this action never makes a change number (also not after an error); NEWS_OFF = the same for ONE request:
 * histRestore / backupRestore set it when they touch income records only.
 */
const NO_NEWS = () => [];
let NEWS_OFF = false;
function newsOff(ops) { NEWS_OFF = ops.length > 0 && ops.every(o => o.type === 'income'); }
/** Every action that changes data others can see -> what changed. (r = request, d = answer) */
const CHANGES = {
  saveCustomer: (r, d) => [['customer', d.id]],
  saveVehicle: (r, d) => [['vehicle', d.id]].concat(r.fromLegacy ? [['customer', d.customerId]] : []),
  deleteVehicle: r => String(r.id).indexOf('L:') === 0 ? [['customer', String(r.id).slice(2)]] : [['vehicle', r.id]],
  deleteCustomer: r => [['customer', r.id]],
  vehicleMonthMove: r => [['vehicle', r.vehicleId]], vehicleMonthUndo: r => [['vehicle', r.vehicleId]],
  upload: (r, d) => [['file', d.id]], updateFile: (r, d) => [['file', d.id]], moveFile: (r, d) => [['file', d.id]], deleteFile: r => [['file', r.id]],
  shareFile: r => [['file', r.id]], unshareFile: r => [['file', r.id]],
  createInvoice: (r, d) => [['file', d.id]], updateInvoice: (r, d) => [['file', d.id]],
  billSave: (r, d) => [['bill'], ['file', billPdfIds(d)]], billStatus: (r, d) => [['bill'], ['file', billPdfIds(d)]], billDelete: () => [['bill'], ['all']],
  prbUpload: () => [['prb']], prbUpdate: () => [['prb']], prbShare: () => [['prb']], prbUnshare: () => [['prb']], prbDelete: () => [['prb']],
  prbDeleteInsured: () => [['prb']], prbInvoice: () => [['prb']], prbImport: () => [['all']],
  avatarSet: () => [['avatar']], avatarRemove: () => [['avatar']],
  saveSettings: () => [['settings']], billSettingsSave: () => [['settings']],
  staffHideSave: () => [['access']], aclSet: () => [['access']], aclRemove: () => [['access']],
  vehMerge: () => [['all']], histRestore: () => [['all']], backupRestore: () => [['all']], cnoInit: () => [['all']], cnoSwap: () => [['all']], cnoUndo: () => [['all']],
  renameFiles: () => [['all']], renameUndo: () => [['all']], moveNew: () => [['all']], moveUndo: () => [['all']], restoreNames: () => [['all']], restoreUndo: () => [['all']],
  aiEditApply: () => [['all']], aiEditUndo: () => [['all']], migrateFolders: () => [['all']],
  // v6.2 prospects + quotations: one kind, the app loads that part again. A converted prospect also brings its customer + vehicle.
  prospectSave: () => [['quote']], prospectDelete: () => [['quote']], quoteSave: () => [['quote']], quoteStatus: () => [['quote']], quoteDelete: () => [['quote']],
  prospectConvert: (r, d) => !d.customer ? [] : d.vehicleId === null ? [['quote'], ['all']] : [['quote'], ['customer', d.customer.id], ['vehicle', d.vehicleId]],
  lapseSave: () => [['lapse']], lapseUndo: () => [['lapse']],   // v6.2 "not renewed"
  incomeSave: NO_NEWS, incomeDelete: NO_NEWS, incomeUndo: NO_NEWS,
};
function billPdfIds(d) { const p = (d && (d.pdf || (d.summary && d.summary.pdf))) || {}; return Object.keys(p).map(k => p[k]); }
/** Called by doPost after a successful action. Returns the new number (0 = this action changes nothing). Never throws. */
function markChange(req, data) {
  const f = CHANGES[req.action];
  if (!f || NEWS_OFF) return 0;
  let items;
  try { items = f(req, data || {}); } catch (e) { items = [['all']]; }
  if (!items.length) return 0;   // v6.2: nothing was written, or nobody may know
  return changed(items);
}

/**
 * The light check. Most checks are answered here from CacheService only: no Drive, no Script Property, no Google call.
 * The answer holds no data ("still number n"), only for a sign-in that was fully checked in the last 5 minutes.
 * As soon as anything changed (also the access list) the normal way runs: full sign-in and role check, then the data.
 */
function syncKey(req) {
  const id = req.dev ? 'd|' + String(req.dev.sid || '') + '|' + String(req.dev.key || '') : 't|' + String(req.token || '');
  return 'sy:' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, id));
}
function syncQuick(req) {
  try {
    const key = syncKey(req), got = CacheService.getScriptCache().getAll([key, 'chg']) || {};
    if (!got[key] || !got.chg) return null;
    const n = JSON.parse(got.chg).n;
    return +req.rev === n ? json({ ok: true, data: { rev: n } }) : null;
  } catch (e) { return null; }
}
function syncRun(req, user, role) {
  const c = chgRead(), from = Number.isFinite(+req.rev) ? +req.rev : -1, out = { rev: c.n, role };
  try { CacheService.getScriptCache().put(syncKey(req), '1', 300); } catch (e) { }
  if (from === c.n) return out;
  const news = c.a.filter(x => x[0] > from), ids = { customer: [], vehicle: [], file: [] }, kinds = {};
  if (from > c.n || news.length !== c.n - from) { out.full = 1; return out; }
  news.forEach(x => x[2].forEach(y => { if (ids[y[0]]) ids[y[0]] = ids[y[0]].concat(y[1] || []); else kinds[y[0]] = 1; }));
  if (req.recheck) delete kinds.all;   // after a full load: only the newest single records are read again
  out.kinds = Object.keys(kinds);
  const uniq = a => a.filter((x, i) => a.indexOf(x) === i);
  Object.keys(ids).forEach(k => { ids[k] = uniq(ids[k]); });
  if (kinds.all || ids.customer.length + ids.vehicle.length + ids.file.length > 30) { out.full = 1; return out; }
  const gone = [];
  // One record, read directly (Drive's search can be late, a direct read is not). A Drive error is never shown as "deleted".
  const one = (id, make) => {
    let f;
    try { f = Drive.Files.get(id, { fields: FIELDS + ',trashed' }); } catch (e) { out.full = 1; return null; }
    if (f.trashed || isDel(f)) { gone.push(id); return null; }
    try { return make(f); } catch (e) { if (e.code === 'deleted') gone.push(id); else out.full = 1; return null; }
  };
  out.customers = ids.customer.map(id => one(id, () => toCustomer(assertCustomer(id)))).filter(Boolean);
  out.vehicles = ids.vehicle.map(id => one(id, () => { const v = assertVehicle(id); return toVehicle(v.file, v.customer, v.ym, {}); })).filter(Boolean);
  out.invoices = [];
  out.files = ids.file.map(id => one(id, f => {
    const own = ownerOf(f), x = toFileOf(f, own);
    if (x.invoice) out.invoices.push(toInvoice(f, own.customer));
    return x;
  })).filter(Boolean);
  out.gone = gone;
  return out;
}

/**
 * Two people edit the same record: `base` = the values the form showed for the fields it sends. A field that somebody
 * else changed meanwhile (now != shown, now != sent) stops the whole save; the app shows both values. Without `base`
 * (apps before v6.1) nothing is checked. Only fields that were really sent are compared (hidden Staff fields never are).
 */
function checkBase(base, sent, now, next) {
  if (!base || typeof base !== 'object') return;
  const s = v => v == null ? '' : String(v);
  const list = Object.keys(base).filter(k => Object.prototype.hasOwnProperty.call(sent, k))
    .map(k => ({ k, was: s(base[k]), now: s(now[k]), mine: s(next[k]) })).filter(x => x.now !== x.was && x.now !== x.mine);
  if (!list.length) return;
  const e = err('edit_conflict', 'Changed by somebody else'); e.extra = { fields: list, by: s(now.updBy || now.by) }; throw e;
}

/* Sent twice = saved once. The app gives every new file / customer its own `uid`; the uid is a tag of the saved item. */
function onceUid(uid) { return /^[\w-]{8,60}$/.test(String(uid || '')) ? String(uid) : ''; }
/** '' = go on and save (onceDone afterwards); an id = already saved. 'busy' = the first request is still working on it. */
function onceStart(uid, retry) {
  return withLock(() => {
    const cache = CacheService.getScriptCache(), k = 'up:' + uid, v = cache.get(k);
    if (v === 'busy' && !retry) throw err('busy', 'Still saving');
    if (v && v !== 'busy') return v;
    if (retry) {
      const hit = (Drive.Files.list({ q: "appProperties has { key='uid' and value='" + uid + "' } and trashed=false", fields: 'files(id,appProperties)', spaces: 'drive' }).files || [])[0];
      if (hit) { cache.put(k, hit.id, CHG_TTL); return hit.id; }
      if (v === 'busy') throw err('busy', 'Still saving');
    }
    ONCE = k;
    cache.put(k, 'busy', 370);   // longer than one request can run (6 minutes)
    return '';
  });
}
let ONCE = '';
function onceDone(uid, f) { if (uid) { ONCE = ''; try { CacheService.getScriptCache().put('up:' + uid, f.id, CHG_TTL); } catch (e) { } } return f; }
/** The save failed before anything was made: the same uid may be sent again at once */
function onceFree() { if (ONCE) { try { CacheService.getScriptCache().remove(ONCE); } catch (e) { } ONCE = ''; } }

/* One Drive query for all tags of the app's own items: the list made ~35 calls before, now 1–3. */
let TREE = null;
function tagAny(tags) { return '(' + tags.map(t => "appProperties has { key='bimeyar' and value='" + t + "' }").join(' or ') + ')'; }
function treeLoad() {
  try {
    const got = {}, idx = {};
    let page, n = 0;
    do {
      const r = Drive.Files.list({ q: tagAny(LIVE_TAGS) + ' and trashed=false', fields: 'nextPageToken,files(' + FIELDS + ',trashed)', pageSize: 1000, pageToken: page, spaces: 'drive' });
      (r.files || []).forEach(f => { const t = tagOf(f, 'bimeyar'); (got[t] = got[t] || []).push(f); if (f.mimeType === FOLDER) idx[f.id] = f; n++; });
      page = r.nextPageToken;
    } while (page);
    if (!n) return;   // nothing at all: let the old way (one query per tag) decide
    LIVE_IDX = idx;
    const tree = {};
    LIVE_TAGS.forEach(t => { tree[t] = (got[t] || []).filter(liveOf); });
    TREE = tree;
  } catch (e) { TREE = null; LIVE_IDX = null; console.error('combined list query failed', e && e.message); }
}
function listTag(tag) { return TREE ? TREE[tag] || [] : listAll(tagQuery(tag)); }

/**
 * assertFile for READING (view, download, thumbnails): the folder chain above a file is remembered for up to 10 minutes,
 * only until the next saved change (its number is in the key). The file itself is always read fresh.
 */
function assertFileRead(id) {
  if (!id) throw err('bad_request', 'Missing id');
  const f = meta(id);
  if (f.trashed || f.mimeType === FOLDER || tagOf(f, 'bimeyar') !== 'item') throw err('not_found', 'File not found');
  const cache = CacheService.getScriptCache(), k = 'own:' + (f.parents || [])[0] + ':' + chgRead().n;
  if (cache.get(k)) return f;
  ownerOf(f);
  cache.put(k, '1', 600);
  return f;
}
function histKnow(ym, id) { try { CacheService.getScriptCache().put('hf:' + ym, id, CHG_TTL); } catch (e) { } }
function histKnown(ym) {
  try {
    const id = CacheService.getScriptCache().get('hf:' + ym);
    if (!id) return null;
    const f = Drive.Files.get(id, { fields: FIELDS + ',trashed' });
    return !f.trashed && !isDel(f) && tagOf(f, 'bimeyar') === 'hist' && tagOf(f, 'ym') === ym ? f : null;
  } catch (e) { return null; }
}

/* ============================ drive helpers ============================ */

function isDel(f) { return tagOf(f, 'del') === '1'; }
function softTag(id, histId) {
  let h;
  if (!histId) {
    const f = histRaw(id);
    h = histEntry('delete', 'file', { id, cid: tagOf(f, 'cid'), label: f.name }, [{ k: 'del', old: '', new: '1' }], { internal: true }, historyUser);
    histId = h.id;
  }
  if (h) histAppend(h);
  Drive.Files.update({ appProperties: { del: '1', delAt: new Date().toISOString(), delH: histId || '' } }, id);
  liveReset();
}
function legacyMark(cid, value, onlyEmpty) {
  const f = assertCustomer(cid), raw = f.description || '';
  let d;
  try { d = JSON.parse(raw || '{}'); } catch (e) { return false; }
  if (!d || typeof d !== 'object' || Array.isArray(d)) return false;
  if (onlyEmpty && d.legacyHidden) return false;
  d.legacyHidden = value;
  Drive.Files.update({ description: JSON.stringify(d) }, cid);
  return true;
}
function legacyDelete(id, user) {
  const cid = id.slice(2), c = assertCustomer(cid), old = parseObj(c.description).legacyHidden || '';
  if (old) throw err('deleted', 'Legacy vehicle is hidden');
  let cj; try { cj = JSON.parse(c.description || '{}'); } catch (e) { cj = null; }
  if (!cj || typeof cj !== 'object' || Array.isArray(cj)) throw err('bad_data', 'Customer data is not readable');
  histAppend(histEntry('delete', 'legacy', { id, cid, label: cj.plate || c.name }, [{ k: 'legacyHidden', old, new: '1' }], {}, user), true);   // history first
  if (!legacyMark(cid, '1', false)) throw err('bad_data', 'Customer data is not readable');
  return true;
}
function softDelete(id, type, user) {
  const f = meta(id);
  const cid = type === 'customer' ? id : type === 'vehicle' ? assertVehicle(id).customer : type === 'file' ? ownerOf(f).customer : '';
  const h = histEntry('delete', type, { id, cid, label: f.name }, [{ k: 'del', old: '', new: '1' }], {}, user);
  histAppend(h, true);   // v5.6: the history line is written FIRST; if it cannot be written nothing is hidden
  softTag(id, h.id);
  unshareUnder(id, type);   // a hidden item must not stay public: links are switched off (share again after a restore)
  return true;
}

/** Removes "anyone with the link" from a deleted file, or from every shared file inside a deleted folder. Never throws. */
function unshareUnder(id, type) {
  const off = fid => {
    try {
      const anyone = [];   // v5.6.2: every page of permissions (an "anyone" grant may be on page 2)
      let page;
      do {
        const r = Drive.Permissions.list(fid, { fields: 'nextPageToken,permissions(id,type)', pageSize: 100, pageToken: page }) || {};
        (r.permissions || []).forEach(p => { if (p.type === 'anyone') anyone.push(p); });
        page = r.nextPageToken;
      } while (page);
      anyone.forEach(p => Drive.Permissions.remove(fid, p.id));
      Drive.Files.update({ appProperties: { link: null } }, fid);
    } catch (e) { console.error('unshare failed', fid); }
  };
  try {
    if (type === 'file' || type === 'prb') return off(id);
    if (LIVE_ROOT === null) LIVE_ROOT = PropertiesService.getScriptProperties().getProperty('ROOT_ID') || '';
    const up = {}, shared = listAll("appProperties has { key='link' and value='1' } and trashed=false", true);   // incl. the ones just hidden
    shared.forEach(f => {
      let pid = (f.parents || [])[0];
      for (let i = 0; pid && i < 8 && pid !== LIVE_ROOT; i++) {
        if (pid === id) return off(f.id);
        if (!up[pid]) { try { up[pid] = (Drive.Files.get(pid, { fields: 'parents' }).parents || [])[0] || ''; } catch (e) { return; } }
        pid = up[pid];
      }
    });
  } catch (e) { console.error('unshare scan failed', e && e.message); }
}

/* History is private Drive data. Read paths never create folders or month files. */
function histDir(create) {
  const root = create ? rootId() : prbAppRoot();
  if (!root) return '';
  const app = appChild(root, 'app', '_app', create);
  return app ? appChild(app, 'history', 'history', create) : '';
}
function histFiles() {
  const dir = histDir(false);
  return dir ? listAll("'" + dir + "' in parents and " + tagQuery('hist')).filter(f => f.mimeType === 'application/json')
    .sort((a, b) => tagOf(b, 'ym').localeCompare(tagOf(a, 'ym')) || b.id.localeCompare(a.id)) : [];
}
function histRead(f) {
  const a = JSON.parse(DriveApp.getFileById(f.id).getBlob().getDataAsString('UTF-8'));
  if (!Array.isArray(a)) throw err('bad_data', 'History is not readable');
  return a;
}
function histWrite(f, a) {
  Drive.Files.update({}, f.id, Utilities.newBlob(JSON.stringify(a), 'application/json', f.name));
}
function histEntry(kind, type, target, changes, extra, user) {
  const at = new Date().toISOString();
  return { id: at.slice(0, 7) + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12), at,
    by: user && user.email || '', byName: user && user.name || '', role: user && (user.role || (user.email ? roleOf(user.email) : '')) || '', kind, type,
    target: { id: target.id, cid: target.cid || '', label: String(target.label || '').slice(0, 200) },
    changes, extra: extra || {}, undoOf: '', undone: '' };
}
function histAppend(entry, strict) {
  if (entry.role === 'staff') PropertiesService.getScriptProperties().setProperty('STAFF_LAST', entry.at);
  try {
    withLock(() => {
      const ym = entry.at.slice(0, 7);
      let f = histKnown(ym), dir = '';   // v6.1: the month file is remembered (checked with one call) instead of searched
      if (!f) {
        dir = histDir(true);
        f = listAll("'" + dir + "' in parents and " + tagQuery('hist')).find(x => tagOf(x, 'ym') === ym);
        if (f) histKnow(ym, f.id);
      }
      if (f) { const a = histRead(f); a.push(entry); histWrite(f, a); }
      else {
        const name = 'history-' + ym + '.json';
        const made = Drive.Files.create({ name, mimeType: 'application/json', parents: [dir], appProperties: { bimeyar: 'hist', ym } },
          Utilities.newBlob(JSON.stringify([entry]), 'application/json', name), { fields: 'id' });
        histKnow(ym, made.id);
      }
    });
  } catch (e) { console.error('history append failed', e && e.message); if (strict) throw err('server', 'History could not be written: nothing was changed'); }
  return entry;
}
/** Month files that can be read; a damaged file is skipped (logged), never blocks the others */
function histEach(fn) {
  for (const f of histFiles()) {
    let a;
    try { a = histRead(f); } catch (e) { console.error('history file unreadable', f.id); continue; }
    if (fn(f, a) === true) return;
  }
}
function histRecord(kind, type, target, changes, extra, user) { return histAppend(histEntry(kind, type, target, changes, extra, user)); }
function histDiff(old, next, keys) {
  return [...new Set(keys)].filter(k => (old[k] == null ? '' : old[k]) !== (next[k] == null ? '' : next[k]))
    .map(k => ({ k, old: old[k] == null ? '' : old[k], new: next[k] == null ? '' : next[k] }));
}
function histEdit(type, id, cid, label, old, next, keys, user) {
  const changes = histDiff(old, next, keys);
  if (changes.length) histRecord('edit', type, { id, cid, label }, changes, {}, user);
}
function histList(req) {
  const q = String(req.q || '').toLowerCase(), before = String(req.before || '');
  const items = [];
  let cursor = before;
  // Accept an entry id as well as the timestamp|id cursor returned in `more`.
  if (/^\d{4}-\d{2}-[^T]+$/.test(before)) {
    for (const f of histFiles().filter(f => tagOf(f, 'ym') === before.slice(0, 7))) {
      try { const h = histRead(f).find(h => h.id === before); if (h) { cursor = h.at + '|' + h.id; break; } } catch (e) { console.error('history file unreadable', f.id); }
    }
  }
  histEach((f, a) => {
    a.sort((a, b) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id));
    for (const h of a) {
      if (cursor && (h.at + '|' + h.id) >= cursor) continue;
      if (h.extra && h.extra.internal) continue;   // replaced photos / backgrounds / layouts: kept in the file, not shown
      if (req.role && h.role !== req.role) continue;
      if (q && !JSON.stringify([h.target.label, h.by, h.byName, h.changes]).toLowerCase().includes(q)) continue;
      items.push(h);
    }
    return items.length > 150;
  });
  items.sort((a, b) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id));
  const more = items.length > 150;
  return { items: items.slice(0, 150), more: more ? items[149].at + '|' + items[149].id : false };
}
function histRaw(id) {
  try { return Drive.Files.get(id, { fields: FIELDS + ',trashed' }); } catch (e) { throw err('not_found', 'History target not found'); }
}
function histParent(f, allowed) {
  const seen = new Set();
  const root = rootId();
  let customer = f.mimeType === FOLDER && tagOf(f, 'bimeyar') === 'item' && (f.parents || [])[0] === root ? f.id : '';
  let id = (f.parents || [])[0];
  while (id && !seen.has(id)) {
    seen.add(id);
    const p = histRaw(id);
    if (p.mimeType === FOLDER && tagOf(p, 'bimeyar') === 'item' && (p.parents || [])[0] === root) customer = p.id;
    if ((isDel(p) && !(allowed && allowed.has(p.id))) || p.trashed) {
      const kind = tagOf(p, 'bimeyar');
      const e = err('parent_deleted', 'Restore the parent first');
      e.extra = { parent: { type: kind === 'item' ? 'customer' : kind, id: p.id, label: p.name || '', histId: tagOf(p, 'delH') } }; throw e;
    }
    if (id === root) return customer;
    id = (p.parents || [])[0];
  }
  throw err('not_found', 'History target is outside the app');
}
function histState(type, f) {
  const d = parseObj(f.description);
  let out = Object.assign({}, d);
  if (type === 'file') out = { name: f.name, type: tagOf(f, 'type') || 'other', expiry: tagOf(f, 'expiry'), note: descSplit(f.description).note, ptype: tagOf(f, 'ptype'), nmtype: tagOf(f, 'nmtype') };
  if (type === 'customer') out.name = f.name;
  out.del = tagOf(f, 'del'); out.parent = (f.parents || [])[0] || '';
  return out;
}
function histApply(op, changes, histId) {
  const id = op.type === 'legacy' ? op.id.slice(2) : op.id, f = histRaw(id);
  const d = parseObj(f.description), res = {}, ap = {}, opt = {};
  let jsonChanged = false;
  for (const c of changes) {
    const v = c.new;
    if (c.k === 'del') { ap.del = v || null; ap.delAt = v ? new Date().toISOString() : null; ap.delH = v ? histId : null; }
    else if (c.k === 'parent') {
      opt.addParents = v; opt.removeParents = (f.parents || [])[0];
      if (op.type === 'vehicle') { const mo = histRaw(v); ap.year = tagOf(mo, 'year'); ap.month = tagOf(mo, 'month'); }
    } else if (op.type === 'file') {
      if (c.k === 'name') res.name = v;
      else if (c.k === 'note') res.description = descJoin(v, descSplit(f.description).meta);
      else ap[c.k] = v || null;
    } else {
      if (op.type === 'customer' && c.k === 'name') res.name = v;
      if (v === '' && c.k !== 'legacyHidden') delete d[c.k]; else d[c.k] = v;
      jsonChanged = true;
      if (op.type === 'vehicle' && c.k === 'plate') { res.name = fileName(v); ap.plate = tagVal(v); }
    }
  }
  if (jsonChanged) {
    let original;
    try { original = JSON.parse(f.description || '{}'); } catch (e) { throw err('bad_data', 'Target data is not readable'); }
    if (!original || typeof original !== 'object' || Array.isArray(original)) throw err('bad_data', 'Target data is not readable');
    res.description = JSON.stringify(d);
  }
  if (op.type === 'prb' && tagOf(f, 'kind') === 'prb' && jsonChanged) Object.assign(ap, prbRowProps(d));
  if (Object.keys(ap).length) res.appProperties = ap;
  Drive.Files.update(res, id, null, opt);
  if (ap.del === '1' && op.type !== 'legacy') unshareUnder(id, op.type);   // v5.6.2: hidden again by a restore -> never public
}
function histRestore(req, user) {
  return withLock(() => {
    let entry;
    histEach((f, a) => { entry = a.find(h => h.id === req.id); return !!entry; });
    if (!entry) throw err('not_found', 'History entry not found');
    if (entry.undone) throw err('undo_unavailable', 'Entry already restored');
    if (entry.extra && entry.extra.norestore) throw err('not_restorable', 'This edit cannot be restored');
    if (entry.type === 'bill' && entry.extra && entry.extra.billStatus) {
      const b = entry.extra.billStatus, rec = billRead(entry.target.id), current = billSummary(rec).status;
      if (current !== b.newStatus) return { conflict: [{ k: 'status', old: b.oldStatus, new: b.newStatus, current }] };
      const h = histEntry('restore', 'bill', entry.target, [{ k: 'status', old: current, new: b.oldStatus }],
        { billStatus: { oldStatus: current, newStatus: b.oldStatus, oldPaid: b.newPaid, newPaid: b.oldPaid } }, user);
      h.undoOf = entry.id; histAppend(h, true); billSetPaid(entry.target.id, b.oldPaid, user, false, true);
      histEach((f, a) => { const x = a.find(z => z.id === entry.id); if (x) { x.undone = h.id; histWrite(f, a); return true; } });
      return { id: h.id, entry: h };
    }
    const ops = entry.extra.ops || [{ type: entry.type, id: entry.target.id, cid: entry.target.cid, changes: entry.changes }];
    newsOff(ops);   // v6.2
    const conflict = [], plans = [];
    for (const op of ops) {
      const f = histRaw(op.type === 'legacy' ? op.id.slice(2) : op.id), state = histState(op.type, f), changes = [];
      for (const c of op.changes) {
        const current = state[c.k] == null ? '' : state[c.k], k = ops.length === 1 ? c.k : op.id + ':' + c.k;
        const choice = req.pick && Object.prototype.hasOwnProperty.call(req.pick, k) ? req.pick[k] : '';
        if (choice && choice !== 'old' && choice !== 'current') throw err('bad_request', 'Invalid restore choice');
        if (current === c.old || choice === 'current') continue;   // already the old value: nothing to restore, no conflict
        if (current !== c.new && !choice) conflict.push({ k, old: c.old, new: c.new, current });
        // Moves can only be undone from the recorded destination, even with an explicit field choice.
        if (c.k === 'parent' && current !== c.new) {
          if (choice === 'old') conflict.push({ k, old: c.old, new: c.new, current });
          continue;
        }
        changes.push({ k: c.k, old: current, new: c.old });
      }
      plans.push({ op, f, changes });
    }
    if (conflict.length) return { conflict };
    const undeleting = new Set(plans.filter(p => p.changes.some(c => c.k === 'del' && !c.new)).map(p => p.op.id));
    for (const p of plans) {
      if (!p.changes.length) continue;
      if (p.f.trashed) throw err('not_found', 'History target is in the Drive trash');
      histParent(p.f, undeleting);
      if (p.op.type !== 'file' && p.changes.some(c => c.k !== 'del' && c.k !== 'parent')) {
        let d;
        try { d = JSON.parse(p.f.description || '{}'); } catch (e) { throw err('bad_data', 'Target data is not readable'); }
        if (!d || typeof d !== 'object' || Array.isArray(d)) throw err('bad_data', 'Target data is not readable');
      }
      if (isDel(p.f) && !undeleting.has(p.f.id)) throw err('deleted', 'Restore the deleted item first');
      for (const c of p.changes.filter(c => c.k === 'parent')) {
        const dest = histRaw(c.new);
        if (isDel(dest) && !undeleting.has(dest.id)) { histParent({ parents: [dest.id] }, undeleting); }
        const cid = histParent(dest, undeleting);
        if (dest.trashed || dest.mimeType !== FOLDER) throw err('not_found', 'Previous folder is gone');
        if (p.op.type === 'file' && cid !== p.op.cid) throw err('bad_request', 'Previous folder belongs to another customer');
        if (p.op.type === 'vehicle') {
          if (tagOf(dest, 'bimeyar') !== 'month' || (dest.parents || [])[0] !== p.op.cid) throw err('not_found', 'Invalid previous month');
          monthPlateConflict(dest.id, p.f);
        }
      }
    }
    const changed = plans.filter(p => p.changes.length);
    const restored = histEntry('restore', entry.type, entry.target, changed.length === 1 ? changed[0].changes : [],
      { ops: changed.map(p => ({ type: p.op.type, id: p.op.id, cid: p.op.cid, changes: p.changes })) }, user);
    restored.undoOf = entry.id;
    // Undelete parents first, then move children; preflight above made no writes.
    changed.sort((a, b) => Number(undeleting.has(b.op.id)) - Number(undeleting.has(a.op.id)));
    histAppend(restored, true);   // written before anything changes: a failure changes nothing
    changed.forEach(p => histApply(p.op, p.changes, restored.id));
    liveReset();
    try {
      histEach((f, a) => { const h = a.find(h => h.id === entry.id); if (h) { h.undone = restored.id; histWrite(f, a); return true; } });
    } catch (e) { console.error('history mark failed', e && e.message); }
    return { id: restored.id, entry: restored };
  });
}
function vehMerge(req, user) {
  return withLock(() => {
    const to = assertVehicle(req.toId), legacy = String(req.fromId || '').startsWith('L:');
    const from = legacy ? { id: req.fromId, customer: req.fromId.slice(2) } : assertVehicle(req.fromId);
    assertCustomer(from.customer);
    if (from.customer !== to.customer || from.id === to.id) throw err('bad_request', 'Choose two vehicles of the same customer');
    if (!Array.isArray(req.fileIds)) throw err('bad_request', 'File ids are required');
    const ids = [...new Set(req.fileIds)];
    if (legacy && ids.length) throw err('bad_request', 'Legacy vehicles have no record files');
    if (legacy && parseObj(assertCustomer(from.customer).description).legacyHidden) throw err('deleted', 'Legacy vehicle is hidden');
    if (legacy) {   // preflight: legacyMark below must not fail after the history line is written
      let cj; try { cj = JSON.parse(assertCustomer(from.customer).description || '{}'); } catch (e) { cj = null; }
      if (!cj || typeof cj !== 'object' || Array.isArray(cj)) throw err('bad_data', 'Customer data is not readable');
    }
    const files = ids.map(id => {
      const f = assertFile(id), own = ownerOf(f);
      if (own.vehicle !== from.id) throw err('bad_request', 'File belongs to another vehicle');
      return { f, slot: own.vslot };
    });
    const slots = vehicleSlots(to.id, true), batch = 'vm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    const moves = files.map(x => ({ id: x.f.id, fromFolder: x.f.parents[0], toFolder: slots[x.slot] }));
    // never detach a file: every move needs a real source and a real target folder (preflight, nothing moved yet)
    moves.forEach(x => { if (!x.fromFolder || !x.toFolder || x.fromFolder === x.toFolder) throw err('bad_request', 'No target folder for a file'); });
    const ops = moves.map(x => ({ type: 'file', id: x.id, cid: from.customer, changes: [{ k: 'parent', old: x.fromFolder, new: x.toFolder }] }));
    let deleted = false;
    if (req.deleteFrom === true) {
      const moved = new Set(moves.map(x => x.id));
      const live = legacy ? [] : vehicleLiveFiles(from.id).filter(f => !moved.has(f.id));
      if (!live.length) {
        if (legacy) {
          ops.push({ type: 'legacy', id: from.id, cid: from.customer, changes: [{ k: 'legacyHidden', old: '', new: '1' }] });
        } else ops.push({ type: 'vehicle', id: from.id, cid: from.customer, changes: [{ k: 'del', old: '', new: '1' }] });
        deleted = true;
      }
    }
    const h = histEntry('merge', legacy ? 'legacy' : 'vehicle', { id: from.id, cid: from.customer, label: legacy ? parseObj(assertCustomer(from.customer).description).plate : histRaw(from.id).name }, [], { files: moves, deleted, ops, toId: to.id, batch }, user);
    histAppend(h, true);   // the history line first: if it cannot be written nothing moves
    moves.forEach(x => Drive.Files.update({ appProperties: { vmb: batch } }, x.id, null, { addParents: x.toFolder, removeParents: x.fromFolder }));
    if (deleted && legacy && !legacyMark(from.customer, '1', true)) throw err('bad_data', 'Customer data is not readable');
    if (deleted && !legacy) softTag(from.id, h.id);
    liveReset();
    return { id: h.id, files: moves, deleted };
  });
}
function vehicleLiveFiles(id) {
  const slots = vehicleSlots(id, false), folders = [id].concat(Object.keys(slots).map(k => slots[k]));
  return folders.reduce((out, p) => out.concat(listAll("'" + p + "' in parents and trashed=false").filter(f => f.mimeType !== FOLDER)), []);
}

/* v5.6: "live" = not soft-deleted and no soft-deleted folder above it. Cache per request (reset by doPost and after
   every soft delete / restore); the walk stops at the root folder; a Drive error never hides an item. */
let LIVE = {}, LIVE_ROOT = null, LIVE_IDX = null, LIVE_GETS = 0;
function liveReset() { LIVE = {}; LIVE_IDX = null; LIVE_GETS = 0; TREE = null; }
/* v5.6.1 speed: after a few single lookups in one request, the app's folders are loaded ONCE (one listing per folder
   tag, includes hidden ones) and the parent chain is read from that index: the main list no longer makes one Drive call
   per folder. Folders outside the index (untagged) still use a single lookup. */
const LIVE_TAGS = ['item', 'sub', 'month', 'vehicle', 'slot', 'cdocs', 'cslot', 'prbroot', 'prbins', 'app', 'avatars', 'backgrounds', 'history', 'bills', 'lapses', 'lapse'];
function liveIndex() {
  if (LIVE_IDX) return LIVE_IDX;
  const idx = {};
  try {   // v6.1: all folder tags in one query; the old way (one query per tag) stays as the fallback
    let page;
    do {
      const r = Drive.Files.list({ q: "mimeType='" + FOLDER + "' and " + tagAny(LIVE_TAGS) + ' and trashed=false', fields: 'nextPageToken,files(id,parents,appProperties)', pageSize: 1000, pageToken: page, spaces: 'drive' });
      (r.files || []).forEach(f => { idx[f.id] = f; });
      page = r.nextPageToken;
    } while (page);
    if (Object.keys(idx).length) return LIVE_IDX = idx;
  } catch (e) { console.error('combined folder query failed', e && e.message); }
  LIVE_TAGS.forEach(t => {
    let page;
    do {
      const r = Drive.Files.list({ q: "mimeType='" + FOLDER + "' and " + tagQuery(t), fields: 'nextPageToken,files(id,parents,appProperties)', pageSize: 1000, pageToken: page, spaces: 'drive' });
      (r.files || []).forEach(f => { idx[f.id] = f; });
      page = r.nextPageToken;
    } while (page);
  });
  return LIVE_IDX = idx;
}
function liveParent(pid) {
  if (LIVE_IDX || LIVE_GETS >= 12) { try { const hit = liveIndex()[pid]; if (hit) return hit; } catch (e) { LIVE_IDX = null; } }
  LIVE_GETS++;
  return Drive.Files.get(pid, { fields: 'id,parents,appProperties,trashed' });
}
function liveOf(f) { return liveWalk(f) !== false; }   // unknown (Drive error) = shown
/** true / false, or null when a Drive error made it unknown (null is never cached, so siblings check again) */
function liveWalk(f) {
  if (isDel(f)) return false;   // the item's own tag is always read fresh (from the listing); only parent folders are cached
  if (LIVE_ROOT === null) LIVE_ROOT = PropertiesService.getScriptProperties().getProperty('ROOT_ID') || '';
  const pid = (f.parents || [])[0];
  if (!pid || f.id === LIVE_ROOT || pid === LIVE_ROOT) return true;
  if (Object.prototype.hasOwnProperty.call(LIVE, pid)) return LIVE[pid];
  let parent;
  try { parent = liveParent(pid); } catch (e) { return null; }
  const r = parent.trashed ? false : liveWalk(parent);
  if (r !== null) LIVE[pid] = r;
  return r;
}
function listAll(q, includeDeleted) {
  const out = [];
  const live = liveOf;
  let page;
  do {
    const r = Drive.Files.list({ q, fields: 'nextPageToken,files(' + FIELDS + ',trashed)', pageSize: 1000, pageToken: page, spaces: 'drive' });
    (r.files || []).forEach(f => { if (includeDeleted || live(f)) out.push(f); });
    page = r.nextPageToken;
  } while (page);
  return out;
}

let ROOT_OK = '';   // v6.1: checked once per request (doPost resets it)
function rootId() {
  const props = PropertiesService.getScriptProperties();
  let id = props.getProperty('ROOT_ID');
  if (id && id === ROOT_OK) return id;
  if (id && alive(id)) return ROOT_OK = id;
  return withLock(() => {
    id = props.getProperty('ROOT_ID');
    if (id && alive(id)) return id;
    const found = Drive.Files.list({ q: "appProperties has { key='bimeyar' and value='root' } and trashed=false", fields: 'files(id)', spaces: 'drive' }).files || [];
    id = found.length ? found[0].id : Drive.Files.create({ name: ROOT_NAME, mimeType: FOLDER, appProperties: { bimeyar: 'root' } }, null, { fields: 'id' }).id;
    props.setProperty('ROOT_ID', id);
    return id;
  });
}
function alive(id) {
  try { const f = Drive.Files.get(id, { fields: 'trashed,appProperties' }); return !f.trashed && !isDel(f); } catch (e) { return false; }
}
function meta(id) {
  let f;
  try { f = Drive.Files.get(id, { fields: FIELDS + ',trashed' }); } catch (e) { throw err('not_found', 'Not found'); }
  if (isDel(f)) throw err('deleted', 'Item is deleted');
  return f;
}
// Only items inside the Bimeyar folder can be touched; any other Drive id is refused.
function assertCustomer(id) {
  if (!id) throw err('bad_request', 'Missing id');
  const f = meta(id);
  // PRB folders are never customer records, even when directly inside the app root.
  if (/^prb/.test(tagOf(f, 'bimeyar'))) throw err('not_found', 'Customer not found');
  // v4.10: only folders tagged as customers ('item'); "_app", "avatars" and untagged folders in the root are not customers
  if (tagOf(f, 'bimeyar') !== 'item') throw err('not_found', 'Customer not found');
  if (f.trashed || f.mimeType !== FOLDER || (f.parents || []).indexOf(rootId()) < 0) throw err('not_found', 'Customer not found');
  return f;
}
/** A file may sit directly in a customer folder (v2) or in one of its sub-folders (v3). */
function assertFile(id) {
  if (!id) throw err('bad_request', 'Missing id');
  const f = meta(id);
  if (f.trashed || f.mimeType === FOLDER || !(f.appProperties && f.appProperties.bimeyar === 'item')) throw err('not_found', 'File not found');
  const own = ownerFind(f);
  try { Object.defineProperty(f, '_own', { value: own, enumerable: false, configurable: true }); } catch (e) { }
  return f;
}
/**
 * Returns { customer, slot, vehicle?, vslot?, cslot? } for a file's parent, or throws if it is not inside a customer folder.
 * The parent may be: the customer folder (v2), a v3 sub-folder, or (v4) folder 1–4 of a plate folder or 5.1–5.5
 * inside its folder 5. Every step up must have the right tag and must not be in the trash, and the chain must end
 * at a customer folder inside the root folder; anything else is refused.
 */
function ownerOf(f) {
  const own = f._own;   // v6.1: assertFile checked this very object a moment ago: its answer is used once, not asked twice
  if (own) { delete f._own; return own; }
  return ownerFind(f);
}
function ownerFind(f) {
  const p = (f.parents || [])[0];
  const pm = meta(p);
  const kind = tagOf(pm, 'bimeyar');
  if (kind === 'cslot') {
    const cslot = tagOf(pm, 'slot');
    if (pm.trashed || pm.mimeType !== FOLDER || !Object.prototype.hasOwnProperty.call(CSLOTS, cslot)) throw err('not_found', 'File not found');
    const up = meta((pm.parents || [])[0]);
    if (up.trashed || up.mimeType !== FOLDER || tagOf(up, 'bimeyar') !== 'cdocs') throw err('not_found', 'File not found');
    const cid = (up.parents || [])[0];
    assertCustomer(cid);
    return { customer: cid, slot: '', cslot };
  }
  if (kind === 'sub') {
    const cid = (pm.parents || [])[0];
    assertCustomer(cid);
    if (pm.trashed) throw err('not_found', 'File not found');
    return { customer: cid, slot: pm.appProperties.slot || '' };
  }
  if (kind === 'slot') {
    const slot = tagOf(pm, 'slot');
    if (pm.trashed || pm.mimeType !== FOLDER) throw err('not_found', 'File not found');
    let up = meta((pm.parents || [])[0]);
    if (/^5\.[1-5]$/.test(slot)) {
      if (up.trashed || up.mimeType !== FOLDER || tagOf(up, 'bimeyar') !== 'slot' || tagOf(up, 'slot') !== '5') throw err('not_found', 'File not found');
      up = meta((up.parents || [])[0]);
    } else if (!/^[1-4]$/.test(slot)) throw err('not_found', 'File not found');   // never directly in folder 5
    const v = assertVehicle(up.id);
    return { customer: v.customer, slot: '', vehicle: v.id, vslot: slot };
  }
  assertCustomer(p);
  return { customer: p, slot: '' };
}

/* ============================ vehicles and their folders (v4) ============================ */

const tagOf = (f, k) => ((f && f.appProperties) || {})[k] || '';
function tagQuery(v) { return "appProperties has { key='bimeyar' and value='" + v + "' } and trashed=false"; }
/** Optional customer destination; empty strings are sent by older upload forms. */
function cslotRequest(req) {
  if (req.cslot === undefined || req.cslot === '') return '';
  if (typeof req.cslot !== 'string' || !Object.prototype.hasOwnProperty.call(CSLOTS, req.cslot) || req.vehicleId || req.slot || req.folder || isInvKind(req) || req.invoice || req.bill) {
    throw err('bad_request', 'Invalid customer document folder');
  }
  return req.cslot;
}
/** Caller must verify the customer before taking the folder-creation lock. */
function cslotDirVerified(customerId, slot, create) {
  if (typeof slot !== 'string' || !Object.prototype.hasOwnProperty.call(CSLOTS, slot)) throw err('bad_request', 'Unknown customer document folder');
  const parent = appChild(customerId, 'cdocs', CDOCS_NAME, create === true);
  if (!parent) return '';
  const found = listAll("'" + parent + "' in parents and " + tagQuery('cslot') + " and appProperties has { key='slot' and value='" + slot + "' }")
    .filter(f => f.mimeType === FOLDER)
    .sort((a, b) => String(a.createdTime).localeCompare(String(b.createdTime)) || String(a.id).localeCompare(String(b.id)));
  if (found.length) return found[0].id;
  if (create !== true) return '';
  return Drive.Files.create({ name: CSLOTS[slot], mimeType: FOLDER, parents: [parent], appProperties: { bimeyar: 'cslot', slot } }, null, { fields: 'id' }).id;
}
function parseObj(s) { try { const o = JSON.parse(s || '{}'); return o && typeof o === 'object' && !Array.isArray(o) ? o : {}; } catch (e) { return {}; } }

/** A plate folder inside a month folder inside a customer folder (all not trashed). Returns { id, month, customer, ym }. */
function assertVehicle(id) {
  if (!id || !/^[\w-]{10,}$/.test(String(id))) throw err('bad_request', 'Missing vehicle');
  const v = meta(id);
  if (v.trashed || v.mimeType !== FOLDER || tagOf(v, 'bimeyar') !== 'vehicle') throw err('not_found', 'Vehicle not found');
  const mo = meta((v.parents || [])[0]);
  if (mo.trashed || mo.mimeType !== FOLDER || tagOf(mo, 'bimeyar') !== 'month') throw err('not_found', 'Vehicle not found');
  const cid = (mo.parents || [])[0];
  assertCustomer(cid);
  LIVE[v.id] = LIVE[mo.id] = LIVE[cid] = true;   // v6.1: just checked (not deleted, not in the trash): the listings below need no second look
  return { id: v.id, month: mo.id, customer: cid, ym: tagOf(mo, 'year') + '-' + tagOf(mo, 'month'), file: v };
}

/** "2026-07" when it is a real month, else '' */
function ymOk(ym) {
  const m = String(ym || '').match(/^(\d{4})-(\d{2})$/);
  return m && +m[1] >= 1990 && +m[1] <= 2200 && +m[2] >= 1 && +m[2] <= 12 ? m[0] : '';
}
/** Month of a vehicle's folder: coverage start, contract date, added date, then this month (Bangkok). */
function ymOf(d) {
  for (const x of [d.policyStart, d.contractDate, d.createdAt]) {
    const ym = ymOk(ceDate(String(x || '')).slice(0, 7));
    if (ym) return ym;
  }
  return Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM');
}
/** "07 July 2026": the number is only for sorting in Drive */
function monthLabel(ym) { return ym.slice(5, 7) + ' ' + MONTHS_EN[+ym.slice(5, 7) - 1] + ' ' + ym.slice(0, 4); }
/** A Buddhist-year date (2400+) as CE, the same rule as beToCe in js/validate.js */
function ceDate(d) { if (!d) return ''; const y = +d.slice(0, 4); return y >= 2400 ? date((y - 543) + d.slice(4)) : d; }
/** Plates compared without province, spaces, dots, dashes and case; Thai digits as 0-9 */
function plateKey(p) {
  return String(p || '').replace(/[๐-๙]/g, ch => String(ch.charCodeAt(0) - 0x0E50))
    .replace(/([0-9])[\s.,]*[฀-๿][฀-๿.\s]*$/, '$1')   // a province after the number ("99-0016 นศ")
    .replace(/[\s.\-]/g, '').toLowerCase();
}
/** appProperties allow at most 124 bytes for key + value: keep the value under 100 bytes (UTF-8) */
function tagVal(s) {
  s = String(s || '');
  const bytes = x => encodeURIComponent(x).replace(/%[0-9A-F]{2}/gi, 'x').length;
  while (s && bytes(s) > 100) s = s.slice(0, -1);
  return s;
}
function childFolders(pid) {
  return listAll("'" + pid + "' in parents and mimeType='" + FOLDER + "' and trashed=false");
}

/** Only the vehicle fields present in the request, cleaned ('' = clear that field). */
function vehicleFields(v) {
  const out = {};
  Object.keys(VFIELDS).forEach(k => {
    if (!Object.prototype.hasOwnProperty.call(v, k)) return;
    out[k] = VFIELDS[k] === 'date' ? ceDate(date(v[k])) : k === 'plate' ? fileName(clean(v[k], 40)) : clean(v[k], VFIELDS[k]);
  });
  // v4.10 card icon / colour: only known values (else empty = automatic)
  if ('vtype' in out && ['car', 'pickup', 'suv', 'van', 'truck', 'moto'].indexOf(out.vtype) < 0) out.vtype = '';
  if ('vcolor' in out && !/^[0-7]$/.test(out.vcolor)) out.vcolor = '';
  return out;
}
/** MERGE: old keys stay (also unknown ones), sent fields replace them, an empty sent field is removed. */
function vehicleMerge(old, fields, user, update) {
  const d = Object.assign({}, old);
  Object.keys(fields).forEach(k => { if (fields[k]) d[k] = fields[k]; else delete d[k]; });
  if (!d.plate) throw err('bad_request', 'Plate is required');
  if (d.policyStart && d.policyExpiry && d.policyExpiry <= d.policyStart) throw err('bad_request', 'Expiry must be after start');
  POLICY_PAIRS.forEach(p => { if ((fields[p + 'Start'] || fields[p + 'End']) && d[p + 'Start'] && d[p + 'End'] && d[p + 'End'] <= d[p + 'Start']) throw err('bad_request', 'Expiry must be after start'); });
  d.by = old.by || user.email;
  if (update) d.updBy = user.email;
  return d;
}

/** The month folder of a customer (by its tags). create: make it when missing (call inside the lock). */
function monthFolder(customerId, ym, create) {
  const y = ym.slice(0, 4), m = ym.slice(5, 7);
  const hit = (Drive.Files.list({
    q: "'" + customerId + "' in parents and mimeType='" + FOLDER + "' and trashed=false and appProperties has { key='bimeyar' and value='month' } and appProperties has { key='year' and value='" + y + "' } and appProperties has { key='month' and value='" + m + "' }",
    fields: 'files(id,appProperties)', spaces: 'drive',
  }).files || []).filter(f => !isDel(f))[0];
  if (hit || !create) return hit ? hit.id : '';
  return Drive.Files.create({ name: monthLabel(ym), mimeType: FOLDER, parents: [customerId], appProperties: { bimeyar: 'month', year: y, month: m } }, null, { fields: 'id' }).id;
}

/**
 * { '1': id, …, '5': id, '5.1': id, … } of a plate folder. create: the missing ones are made (inside the lock,
 * checked again there, so two uploads at once never make a folder twice). Only creates, never moves or deletes.
 */
function vehicleSlots(vid, create) {
  const read = () => {
    const out = {};
    childFolders(vid).forEach(k => { const s = tagOf(k, 'slot'); if (tagOf(k, 'bimeyar') === 'slot' && /^[1-5]$/.test(s) && !out[s]) out[s] = k.id; });
    if (out['5']) childFolders(out['5']).forEach(k => { const s = tagOf(k, 'slot'); if (tagOf(k, 'bimeyar') === 'slot' && /^5\.[1-5]$/.test(s) && !out[s]) out[s] = k.id; });
    return out;
  };
  let out = read();
  if (!create || VSLOTS.every(s => out[s.slot])) return out;
  return withLock(() => {
    out = read();
    VSLOTS.forEach(s => {
      if (out[s.slot]) return;
      out[s.slot] = Drive.Files.create({ name: s.name, mimeType: FOLDER, parents: [s.in ? out[s.in] : vid], appProperties: { bimeyar: 'slot', slot: s.slot } }, null, { fields: 'id' }).id;
    });
    return out;
  });
}

/** All vehicles of the given customers ({ id: customer }), and which folder belongs to which vehicle. */
function vehicleTree(ids) {
  const monthOf = {}, vehOf = {}, slotOf = {}, vehicles = [];
  listTag('month').forEach(m => {
    const cid = (m.parents || [])[0];
    if (ids[cid] && m.mimeType === FOLDER) monthOf[m.id] = { customer: cid, ym: tagOf(m, 'year') + '-' + tagOf(m, 'month') };
  });
  listTag('vehicle').forEach(f => {
    const mo = monthOf[(f.parents || [])[0]];
    if (!mo || f.mimeType !== FOLDER) return;
    const v = toVehicle(f, mo.customer, mo.ym, {});
    vehOf[f.id] = v; vehicles.push(v);
  });
  const slots = listTag('slot').filter(s => s.mimeType === FOLDER);
  slots.forEach(s => {
    const k = tagOf(s, 'slot'), v = vehOf[(s.parents || [])[0]];
    if (v && /^[1-5]$/.test(k) && !v.folders[k]) { v.folders[k] = s.id; slotOf[s.id] = { v, slot: k }; }
  });
  slots.forEach(s => {
    const k = tagOf(s, 'slot'), up = slotOf[(s.parents || [])[0]];
    if (up && up.slot === '5' && /^5\.[1-5]$/.test(k) && !up.v.folders[k]) { up.v.folders[k] = s.id; slotOf[s.id] = { v: up.v, slot: k }; }
  });
  return { vehicles, slotOf };
}

/** Explicit admin actions only: change the plate folder's parent, never any child or file. */
function vehicleMonthMove(req, user) {
  assertVehicle(req.vehicleId);   // resolve the root before the mutation lock
  return withLock(() => {
    const own = assertVehicle(req.vehicleId);
    const f = Drive.Files.get(own.id, { fields: FIELDS });
    const d = parseObj(f.description), ym = ymOk(req.ym);
    const want = ymOf(Object.assign({ createdAt: f.createdTime }, d));
    if (!ym || !want || ym !== want || ym === own.ym) throw err('bad_request', 'Month must match coverage start and differ from the current month');
    const target = monthFolder(own.customer, ym, true);
    monthPlateConflict(target, f);
    const batch = 'mm' + Date.now();
    const moved = Drive.Files.update({ appProperties: { year: ym.slice(0, 4), month: ym.slice(5), mmf: own.month, mmo: own.ym, mmb: batch } }, own.id, null,
      { addParents: target, removeParents: own.month, fields: FIELDS });
    Logger.log('vehicleMonthMove ' + JSON.stringify({ id: own.id, from: own.month, to: target, batch }));
    histRecord('month', 'vehicle', { id: own.id, cid: own.customer, label: f.name }, [{ k: 'parent', old: own.month, new: target }], {}, user);
    return toVehicle(moved, own.customer, ym, vehicleSlots(own.id, false));
  });
}
function vehicleMonthUndo(req, user) {
  assertVehicle(req.vehicleId);
  return withLock(() => {
    const own = assertVehicle(req.vehicleId);
    const f = Drive.Files.get(own.id, { fields: FIELDS });
    const target = tagOf(f, 'mmf');
    if (!target) throw err('undo_unavailable', 'No previous month folder');
    let old;
    try { old = meta(target); } catch (e) { throw err('undo_unavailable', 'Previous month folder no longer exists'); }
    const ym = ymOk(tagOf(old, 'year') + '-' + tagOf(old, 'month'));
    if (old.trashed || old.mimeType !== FOLDER || tagOf(old, 'bimeyar') !== 'month' || (old.parents || [])[0] !== own.customer || !ym || target === own.month) {
      throw err('undo_unavailable', 'Previous month folder is not available for this customer');
    }
    monthPlateConflict(target, f);
    const moved = Drive.Files.update({ appProperties: { year: tagOf(old, 'year'), month: tagOf(old, 'month'), mmf: null, mmo: null, mmb: null } }, own.id, null,
      { addParents: target, removeParents: own.month, fields: FIELDS });
    Logger.log('vehicleMonthUndo ' + JSON.stringify({ id: own.id, from: own.month, to: target }));
    histRecord('month', 'vehicle', { id: own.id, cid: own.customer, label: f.name }, [{ k: 'parent', old: own.month, new: target }], {}, user);
    return toVehicle(moved, own.customer, ym, vehicleSlots(own.id, false));
  });
}
function monthPlateConflict(target, f) {
  const key = plateKey(parseObj(f.description).plate || tagOf(f, 'plate') || f.name);
  const siblings = listAll("'" + target + "' in parents and " + tagQuery('vehicle'));
  if (siblings.some(v => v.id !== f.id && v.mimeType === FOLDER && plateKey(parseObj(v.description).plate || tagOf(v, 'plate') || v.name) === key)) {
    throw err('conflict', 'Plate already exists in target month');
  }
}

function toVehicle(f, customerId, ym, folders) {
  const d = parseObj(f.description);
  const v = { id: f.id, customerId, ym, folderName: f.name, createdAt: f.createdTime || '', by: d.by || '', folders: folders || {} };
  Object.keys(VFIELDS).forEach(k => { if (d[k] || POLICY_KEYS.indexOf(k) < 0) v[k] = d[k] || ''; });
  if (!v.plate) v.plate = tagOf(f, 'plate') || f.name;
  return v;
}

/** Is this folder one of the customer's own folders (the customer folder, a v3 sub-folder or a v4 file folder)? */
function folderOfCustomer(id, customer) {
  try {
    const f = meta(id);
    if (f.trashed || f.mimeType !== FOLDER) return false;
    if (id === customer) { assertCustomer(customer); return true; }
    const kind = tagOf(f, 'bimeyar');
    if (kind === 'sub') { assertCustomer(customer); return (f.parents || [])[0] === customer; }
    if (kind === 'slot') return ownerOf({ parents: [id] }).customer === customer;
    return false;
  } catch (e) { return false; }
}

const MOVED = 'Moved from: ', RESTORED = 'Restored: ', AIED = 'AI edit ';
/** v4.3: the v2/v3 file type that matches a v4 folder (kept for old screens and filters) */
const SLOT_TYPE = { '1': 'policy', '2': 'policy', '3': 'policy', '5.2': 'policy', '4': 'payment', '5.4': 'payment', '5.1': 'car', '5.3': 'car', '5.5': 'id' };
const AIEDIT_KEEP = 5;
function aiLogGet() { try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('AIEDIT_LOG') || '[]') || []; } catch (e) { return []; } }
function aiLogEdit(fn) {
  withLock(() => {
    const a = aiLogGet();
    fn(a);
    PropertiesService.getScriptProperties().setProperty('AIEDIT_LOG', JSON.stringify(a.slice(-AIEDIT_KEEP)));
  });
}
/** Adds (or counts up) a batch in the log; only the last 5 batches are kept and can be undone */
function aiLogBatch(batch, user, cid, cname, n) {
  aiLogEdit(a => {
    let e = a.filter(x => x.b === batch)[0];
    if (!e) { e = { b: batch, at: new Date().toISOString(), by: user.email.slice(0, 100), c: cid, cn: clean(cname, 60), n: 0 }; a.push(e); }
    e.n += n;
  });
}
/** "AI edit <b>: old ⇒ new [from>to|type]" -> { b, old, name, from, to, type } */
function aiLine(l) {
  if (l.indexOf(AIED) !== 0) return null;
  const s = l.slice(AIED.length), c = s.indexOf(': '), k = s.lastIndexOf(' ['), a = s.lastIndexOf(ARROW, k);
  if (c < 0 || k < 0 || a < c) return null;
  const m = s.slice(k + 2).match(/^([\w-]*)>([\w-]*)\|(\w*)\]$/);
  if (!m) return null;
  return { b: s.slice(0, c), old: s.slice(c + 2, a), name: s.slice(a + ARROW.length, k), from: m[1], to: m[2], type: m[3] };
}
/** One file of aiEditApply */
function aiEditOne(id, it, batch, cid) {
  if (Object.prototype.hasOwnProperty.call(it, 'cslot')) throw err('bad_request', 'AI edit cannot use customer document folders');
  const m = assertFile(id);
  if (isInvKind(m.appProperties)) return { id, status: 'invoice' };
  const own = ownerOf(m);
  if (own.customer !== cid) throw err('bad_request', 'This file belongs to another customer');
  if (own.cslot && (it.vehicleId || it.slot || it.folder)) return { id, status: 'cslot' };
  const cur = Drive.Files.get(id, { fields: 'id,name,description,parents' });
  const from = (cur.parents || [])[0];
  let target = from, type = tagOf(m, 'type') || 'other';
  if (it.vehicleId) {
    const v = assertVehicle(String(it.vehicleId));
    if (v.customer !== own.customer) throw err('bad_request', 'This vehicle belongs to another customer');
    if (VFILE_SLOTS.indexOf(String(it.slot)) < 0) throw err('bad_request', 'Unknown folder');
    target = vehicleSlots(v.id, true)[String(it.slot)];
    type = SLOT_TYPE[String(it.slot)] || type;
  }
  let want = cur.name;
  if (it.name) {
    want = fileName(it.name);
    const e = extOf(cur.name);
    if (e && want.toLowerCase().slice(-e.length) !== e.toLowerCase()) want = fileName(want + e);   // the extension never changes
    if (!want || want === e) return { id, status: 'empty' };
  }
  return withLock(() => {
    const name = want === cur.name && target === from ? want : uniqueName(want, siblingNames(target, id));
    if (name === cur.name && target === from) return { id, status: 'same' };
    const d = descSplit(cur.description);
    const ai = d.meta.filter(l => l.indexOf(AIED) === 0);
    const meta = d.meta.filter(l => l.indexOf(AIED) !== 0).concat(ai.slice(-(AIEDIT_KEEP - 1)))
      .concat([AIED + batch + ': ' + cur.name + ARROW + name + ' [' + from + '>' + target + '|' + (tagOf(m, 'type') || '') + ']']);
    const res = { name, description: descJoin(d.note, meta), appProperties: { aib: batch, type: type } };
    if (target !== from) Drive.Files.update(res, id, null, { addParents: target, removeParents: from });
    else Drive.Files.update(res, id);
    return { id, status: 'ok', name, moved: target !== from };
  });
}
/** Undo of one file: only when the file is still exactly as this batch left it */
function undoAiFile(id, batch) {
  const m = assertFile(id), own = ownerOf(m);
  const f = Drive.Files.get(id, { fields: 'id,name,description,parents,appProperties' });
  const now = (f.parents || [])[0], d = descSplit(f.description);
  let i = d.meta.length - 1;
  while (i >= 0 && d.meta[i].indexOf(AIED) !== 0) i--;
  const L = i >= 0 ? aiLine(d.meta[i]) : null;
  if (!L || L.b !== batch || (f.appProperties || {}).aib !== batch || f.name !== L.name || now !== L.to) return false;
  withLock(() => {
    d.meta.splice(i, 1);
    const prev = d.meta.map(aiLine).filter(Boolean).pop();
    const target = L.from && L.from !== now && folderOfCustomer(L.from, own.customer) ? L.from : now;
    const res = { name: uniqueName(L.old, siblingNames(target, id)), description: descJoin(d.note, d.meta), appProperties: { aib: prev ? prev.b : null, type: L.type || null } };
    if (target !== now) Drive.Files.update(res, id, null, { addParents: target, removeParents: now });
    else Drive.Files.update(res, id);
  });
  return true;
}
/** The ticked vehicle data of an AI edit, MERGED; the old values are kept in `_ai` (last 5) for the undo */
function aiEditVehicle(id, fields, batch, user, cid) {
  const own = assertVehicle(id);
  if (own.customer !== cid) throw err('bad_request', 'This vehicle belongs to another customer');
  const f = vehicleFields(fields);
  delete f.plate;   // the plate (= folder name) is never changed by an AI edit
  const cur = Drive.Files.get(id, { fields: 'id,name,description' });
  const old = parseObj(cur.description);
  const o = {}, n = {};
  Object.keys(f).forEach(k => { if ((old[k] || '') !== (f[k] || '')) { o[k] = old[k] || ''; n[k] = f[k] || ''; } });
  if (!Object.keys(n).length) return { id, status: 'same' };
  const d = vehicleMerge(old, n, user, true);
  d._ai = (Array.isArray(old._ai) ? old._ai : []).slice(-(AIEDIT_KEEP - 1)).concat([{ b: batch, o: o, n: n, u: old.updBy || '' }]);
  Drive.Files.update({ description: JSON.stringify(d), appProperties: { aib: batch } }, id);
  return { id, status: 'ok', fields: Object.keys(n) };
}
/** Undo of a vehicle's data: each field only when it still has the value this batch gave it */
function undoAiVehicle(id, batch) {
  assertVehicle(id);
  const cur = Drive.Files.get(id, { fields: 'id,description' });
  const d = parseObj(cur.description);
  const list = Array.isArray(d._ai) ? d._ai : [];
  const e = list.filter(x => x && x.b === batch)[0];
  if (!e) return false;
  Object.keys(e.n || {}).forEach(k => { if ((d[k] || '') === (e.n[k] || '')) { if (e.o[k]) d[k] = e.o[k]; else delete d[k]; } });
  d._ai = list.filter(x => x !== e);
  if (e.u) d.updBy = e.u; else delete d.updBy;   // exactly as before: also who changed it last
  const prev = d._ai[d._ai.length - 1];
  if (!d._ai.length) delete d._ai;
  Drive.Files.update({ description: JSON.stringify(d), appProperties: { aib: prev ? prev.b : null } }, id);
  return true;
}
/**
 * From a file's description lines: its oldest name (the "old" of the FIRST "Renamed:" line, i.e. before the first
 * change by the app) and the folder it had before the first move by the move tool ("Moved from: name [id]").
 */
function nameHistory(meta) {
  const ren = meta.filter(l => l.indexOf(RENAMED) === 0)[0];
  const mv = meta.filter(l => l.indexOf(MOVED) === 0)[0];
  let oldest = '', fromId = '', fromName = '';
  if (ren) { const s = ren.slice(RENAMED.length), k = s.lastIndexOf(ARROW); if (k > 0) oldest = s.slice(0, k); }
  if (mv) { const m = mv.slice(MOVED.length).match(/^(.*) \[([\w-]{10,})\]$/); if (m) { fromName = m[1]; fromId = m[2]; } }
  return { oldest, fromId, fromName };
}
/** One file of restoreNames */
function restoreOne(id, it, batch) {
  const m = assertFile(id);
  if (isInvKind(m.appProperties)) return { id, status: 'invoice' };   // an invoice keeps its number as name
  const own = ownerOf(m);
  const cur = Drive.Files.get(id, { fields: 'id,name,description,parents' });
  const d = descSplit(cur.description), h = nameHistory(d.meta);
  if (!h.oldest) return { id, status: 'nohistory' };
  let want = fileName((it && it.name) || h.oldest);
  const e = extOf(h.oldest) || extOf(cur.name);
  if (e && want.toLowerCase().slice(-e.length) !== e.toLowerCase()) want = fileName(want + e);   // never without its extension
  if (!want || want === e) return { id, status: 'empty' };
  const from = (cur.parents || [])[0];
  let target = from, note = '';
  if (!own.cslot && it && it.back && h.fromId && h.fromId !== from) {
    if (folderOfCustomer(h.fromId, own.customer)) target = h.fromId; else note = 'folder_gone';   // never re-created
  }
  return withLock(() => {
    const name = uniqueName(want, siblingNames(target, id));
    if (name === cur.name && target === from) return { id, status: 'same', note };
    const res = { name, description: descJoin(d.note, d.meta.concat([RESTORED + cur.name + ARROW + name])), appProperties: { rsb: batch, rsf: from, rst: target } };
    if (target !== from) Drive.Files.update(res, id, null, { addParents: target, removeParents: from });
    else Drive.Files.update(res, id);
    return { id, status: 'ok', name, moved: target !== from, note };
  });
}
/** Undo of one restored file. false = left as it is (changed again since, or the folder it came from is gone). */
function undoRestoreOne(id) {
  const m = assertFile(id), own = ownerOf(m);
  const f = Drive.Files.get(id, { fields: 'id,name,description,parents,appProperties' });
  const a = f.appProperties || {}, now = (f.parents || [])[0];
  const clear = { rsb: null, rsf: null, rst: null };
  const d = descSplit(f.description);
  let i = d.meta.length - 1;
  while (i >= 0 && d.meta[i].indexOf(RESTORED) !== 0) i--;
  const s = i >= 0 ? d.meta[i].slice(RESTORED.length) : '', k = s.lastIndexOf(ARROW);
  const before = k > 0 ? s.slice(0, k) : '', after = k > 0 ? s.slice(k + ARROW.length) : '';
  if (!before || after !== f.name || now !== a.rst) { Drive.Files.update({ appProperties: clear }, id); return false; }
  withLock(() => {
    d.meta.splice(i, 1);
    const target = a.rsf && a.rsf !== now && folderOfCustomer(a.rsf, own.customer) ? a.rsf : now;
    const res = { name: uniqueName(before, siblingNames(target, id)), description: descJoin(d.note, d.meta), appProperties: clear };
    if (target !== now) Drive.Files.update(res, id, null, { addParents: target, removeParents: now });
    else Drive.Files.update(res, id);
  });
  return true;
}
/** One file of the move tool (see moveNew). */
function moveOne(id, it, batch) {
  const m = assertFile(id), own = ownerOf(m);
  if (own.cslot) return { id, status: 'cslot' };
  const v = assertVehicle(String((it && it.vehicleId) || ''));
  if (v.customer !== own.customer) throw err('bad_request', 'This vehicle belongs to another customer');
  const slot = String((it && it.slot) || '');
  if (VFILE_SLOTS.indexOf(slot) < 0) throw err('bad_request', 'Unknown folder');
  const inv = isInvKind(m.appProperties);
  const target = vehicleSlots(v.id, true)[slot];
  const from = (m.parents || [])[0];
  if (from === target) return { id, status: 'same' };
  const cur = Drive.Files.get(id, { fields: 'id,name,description' });
  const fromName = Drive.Files.get(from, { fields: 'name' }).name;
  return withLock(() => {
    let name = cur.name;
    if (!inv && it.name) {
      let n = fileName(it.name);
      const e = extOf(cur.name);
      if (e && n.toLowerCase().slice(-e.length) !== e.toLowerCase()) n = fileName(n + e);   // the extension never changes
      if (n && n !== e) name = n;
    }
    if (!inv) name = uniqueName(name, siblingNames(target, id));   // never the same name twice in a folder
    const res = { appProperties: { mvb: batch, mvf: from, mvt: target, mvo: name !== cur.name ? '1' : null } };
    if (name !== cur.name) res.name = name;
    if (!inv) {   // an invoice's description is its JSON data: never add lines to it
      const d = descSplit(cur.description);
      const lines = d.meta.concat([MOVED + fromName + ' [' + from + ']']);
      if (name !== cur.name) lines.push(RENAMED + cur.name + ARROW + name);
      res.description = descJoin(d.note, lines);
    }
    Drive.Files.update(res, id, null, { addParents: target, removeParents: from });
    return { id, status: 'ok', old: cur.name, name };
  });
}
/** Undo of one moved file. false = left as it is (moved again by hand, or its old folder is gone). */
function undoMoveOne(id) {
  const m = assertFile(id), own = ownerOf(m);
  const f = Drive.Files.get(id, { fields: 'id,name,description,parents,appProperties' });
  const a = f.appProperties || {}, now = (f.parents || [])[0];
  const clear = { mvb: null, mvf: null, mvt: null, mvo: null };
  if (!a.mvf || now !== a.mvt || !folderOfCustomer(a.mvf, own.customer)) { Drive.Files.update({ appProperties: clear }, id); return false; }
  withLock(() => {
    const res = { appProperties: clear };
    if (!isInvKind(a)) {
      const d = descSplit(f.description);
      let i = d.meta.length - 1;
      while (i >= 0 && d.meta[i].indexOf(MOVED) !== 0) i--;
      let name = f.name;
      if (i >= 0) {
        const ren = a.mvo === '1' && d.meta[i + 1] && d.meta[i + 1].indexOf(RENAMED) === 0 ? d.meta[i + 1] : '';
        if (ren) {
          const s = ren.slice(RENAMED.length), k = s.lastIndexOf(ARROW);
          if (k > 0 && s.slice(k + ARROW.length) === f.name) name = s.slice(0, k);   // renamed again since: keep that name
        }
        d.meta.splice(i, ren ? 2 : 1);
      }
      name = uniqueName(name, siblingNames(a.mvf, id));
      if (name !== f.name) res.name = name;
      res.description = descJoin(d.note, d.meta);
    }
    Drive.Files.update(res, id, null, { addParents: a.mvf, removeParents: now });
  });
  return true;
}

/**
 * Makes sure a customer folder has the 4 sub-folders. Only creates (or tags an exact-name match).
 * With dryRun nothing is written. Returns { folders: {slot: id}, create: [names], adopt: [names], have: n }.
 */
function ensureSubs(customerId, dryRun) {
  const kids = childFolders(customerId);
  const out = { folders: {}, create: [], adopt: [], have: 0 };
  SUBFOLDERS.forEach(s => {
    let hit = kids.filter(k => k.appProperties && k.appProperties.bimeyar === 'sub' && k.appProperties.slot === s.slot)[0];
    if (hit) { out.folders[s.slot] = hit.id; out.have++; return; }
    hit = kids.filter(k => k.name === s.name && !(k.appProperties && k.appProperties.bimeyar))[0];
    if (hit) {
      out.adopt.push(s.name);
      if (!dryRun) Drive.Files.update({ appProperties: { bimeyar: 'sub', slot: s.slot } }, hit.id);
      out.folders[s.slot] = hit.id;
      return;
    }
    out.create.push(s.name);
    if (!dryRun) {
      out.folders[s.slot] = withLock(() => {
        // check again inside the lock so two uploads at once never make duplicate folders
        const again = childFolders(customerId).filter(f => tagOf(f, 'slot') === s.slot);
        if (again.length) return again[0].id;
        return Drive.Files.create({ name: s.name, mimeType: FOLDER, parents: [customerId], appProperties: { bimeyar: 'sub', slot: s.slot } }, null, { fields: 'id' }).id;
      });
    }
  });
  return out;
}

function toCustomer(x) {
  const d = parseObj(x.description);
  const c = { id: x.id, name: x.name, createdAt: x.createdTime, by: d.by || '' };
  Object.keys(CFIELDS).forEach(k => { c[k] = d[k] || ''; });
  c.legacyHidden = d.legacyHidden || '';
  c.no = cnoOf(d);   // v5.4 fixed customer number (0 = not numbered yet)
  return c;
}

/* ---------- v5.4 customer numbers: `no` in the customer JSON; never reused (CNO_SEQ), swap + undo (CNO_LAST) ---------- */
const CNO_INIT_MAX = 150;
function cnoOf(d) {
  const v = d && d.no;
  const n = typeof v === 'number' ? v : /^\d{1,6}$/.test(String(v == null ? '' : v)) ? +v : 0;
  return Number.isInteger(n) && n >= 1 && n <= 999999 ? n : 0;
}
function cnoSeq() { return PropertiesService.getScriptProperties().getProperty('CNO_SEQ'); }
/** Live customers (tagged 'item', directly in the root) with their parsed JSON and number */
function cnoLive() {
  const root = rootId();
  return listAll(tagQuery('item')).filter(f => f.mimeType === FOLDER && (f.parents || []).indexOf(root) >= 0).map(f => {
    const d = parseObj(f.description);
    return { id: f.id, name: f.name, createdTime: f.createdTime || '', d: d, no: cnoOf(d) };
  });
}
/** Highest number ever given (CNO_SEQ) or held now */
function cnoTop(live) {
  const kept = listAll("'" + rootId() + "' in parents and appProperties has { key='bimeyar' and value='item' }", true);
  return kept.reduce((m, f) => Math.max(m, cnoOf(parseObj(f.description))), live.reduce((m, x) => Math.max(m, x.no), +(cnoSeq() || 0) || 0));
}
/** Soft-deleted and Drive-trashed customers keep their numbers. */
function cnoTrashedHas(n) {
  const q = "'" + rootId() + "' in parents and appProperties has { key='bimeyar' and value='item' }";
  return listAll(q, true).some(f => (f.trashed || isDel(f)) && f.mimeType === FOLDER && cnoOf(parseObj(f.description)) === n);
}
/** Changes ONLY `no` in the customer's JSON (merged; name, tags and parents untouched) */
function cnoWrite(id, n) {
  const raw = Drive.Files.get(id, { fields: 'description' }).description || '';
  const d = parseObj(raw);
  // never overwrite a description that is not a JSON object (it would lose the customer's data)
  if (raw.trim() && !Object.keys(d).length && raw.trim() !== '{}') throw err('bad_data', 'Customer data is not readable; number not changed');
  d.no = n;
  Drive.Files.update({ description: JSON.stringify(d) }, id);
}
function cnoLast() {
  const o = parseObj(PropertiesService.getScriptProperties().getProperty('CNO_LAST'));
  return o.b && Array.isArray(o.a) ? o : null;
}
function cnoInt(v) {
  const s = String(v == null ? '' : v);
  return /^\d{1,6}$/.test(s) ? +s : NaN;
}
/** One-time numbering in the order the app shows the list (req.order); numbered customers are never changed */
function cnoInit(req) {
  const order = (Array.isArray(req.order) ? req.order : []).filter(x => typeof x === 'string').slice(0, 5000);
  const pos = {};
  order.forEach((id, i) => { if (!(id in pos)) pos[id] = i; });
  return withLock(() => {
    const live = cnoLive();
    const missing = live.filter(x => !x.no).sort((a, b) => {
      const pa = a.id in pos ? pos[a.id] : Infinity, pb = b.id in pos ? pos[b.id] : Infinity;
      if (pa !== pb) return pa < pb ? -1 : 1;
      if (a.createdTime !== b.createdTime) return a.createdTime < b.createdTime ? -1 : 1;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
    let n = cnoTop(live);
    const done = [];
    const skipped = [];
    missing.slice(0, CNO_INIT_MAX).forEach(x => {
      try { cnoWrite(x.id, n + 1); } catch (e) { if (e.code === 'bad_data') { skipped.push(x.id); return; } throw e; }
      n += 1;
      done.push({ id: x.id, no: n });
      PropertiesService.getScriptProperties().setProperty('CNO_SEQ', String(n));   // after each write: never reused
    });
    PropertiesService.getScriptProperties().setProperty('CNO_SEQ', String(n));
    return { done: done, more: missing.length - done.length - skipped.length, seq: n, skipped: skipped };
  });
}
/** Gives customer `id` the number `to`; the live customer holding `to` (if any) gets id's old number */
function cnoSwap(req, user) {
  const id = String(req.id || '');
  assertCustomer(id);
  return withLock(() => {
    const live = cnoLive();
    const me = live.filter(x => x.id === id)[0];
    if (!me) throw err('not_found', 'Customer not found');
    const to = cnoInt(req.to);
    if (!(to >= 1 && to <= cnoTop(live))) throw err('bad_request', 'Number out of range');
    if (!me.no) throw err('bad_request', 'Customer has no number yet');
    if (me.no !== cnoInt(req.from)) throw err('changed', 'Number changed meanwhile');
    if (to === me.no) throw err('bad_request', 'Same number');
    const holders = live.filter(x => x.id !== id && x.no === to);
    if (holders.length > 1) throw err('conflict', 'Number used twice');
    const holder = holders[0] || null;
    if ((holder ? holder.id : '') !== String(req.other || '')) throw err('changed', 'Number changed meanwhile');
    if (!holder && cnoTrashedHas(to)) throw err('taken', 'Number kept by a deleted customer');
    const old = me.no;
    cnoWrite(id, to);
    if (holder) {
      try { cnoWrite(holder.id, old); } catch (e) { cnoWrite(id, old); throw e; }
    }
    const a = [{ id: id, name: me.name, from: old, to: to }];
    if (holder) a.push({ id: holder.id, name: holder.name, from: to, to: old });
    const last = { b: 'cn' + Date.now(), at: new Date().toISOString(), by: user.email, a: a };
    PropertiesService.getScriptProperties().setProperty('CNO_LAST', JSON.stringify(last));
    return { b: last.b, a: a };
  });
}
/** Puts the numbers of the last change back, only if nothing changed since */
function cnoUndo() {
  return withLock(() => {
    const last = cnoLast();
    if (!last) throw err('undo_unavailable', 'Nothing to undo');
    const live = cnoLive(), byId = {};
    live.forEach(x => { byId[x.id] = x; });
    const ids = last.a.map(e => String(e.id));
    last.a.forEach(e => {
      const x = byId[String(e.id)];
      if (!x || x.no !== +e.to) throw err('changed', 'Number changed meanwhile');
      if (live.some(y => ids.indexOf(y.id) < 0 && y.no === +e.from)) throw err('changed', 'Number changed meanwhile');
    });
    const done = [];
    try {
      last.a.forEach(e => { cnoWrite(String(e.id), +e.from); done.push(e); });
    } catch (ex) {
      done.forEach(e => { try { cnoWrite(String(e.id), +e.to); } catch (e2) { } });
      throw ex;
    }
    const p = PropertiesService.getScriptProperties();
    if (p.deleteProperty) p.deleteProperty('CNO_LAST'); else p.setProperty('CNO_LAST', '');
    return { a: last.a.map(e => ({ id: e.id, name: e.name, from: e.to, to: e.from })) };
  });
}
function toFileOf(x, own) { return toFile(x, own.customer, own.slot, own.vehicle, own.vslot, own.cslot); }
/** slot = v3 sub-folder; vehicleId + vslot = v4 folder; cslot = shared customer document folder. */
function toFile(x, customerId, slot, vehicleId, vslot, cslot) {
  const ap = x.appProperties || {};
  const inv = ap.kind === 'invoice';
  const d = isInvKind(ap) ? { note: '', meta: [] } : descSplit(x.description);
  const orig = d.meta.filter(l => l.indexOf(ORIG) === 0)[0];
  return {
    id: x.id, customerId: customerId || (x.parents || [])[0] || '', folder: slot || '', name: x.name, type: ap.type || 'other', expiry: ap.expiry || '',
    note: d.note, mime: x.mimeType, size: +x.size || 0, createdAt: x.createdTime, by: ap.by || '', at: ap.at || x.createdTime,
    invoice: inv ? (ap.invNo || x.name) : '',
    bill: ap.kind === 'bill' ? (ap.invNo || '') : '',
    orig: orig ? orig.slice(ORIG.length) : '', shared: ap.link === '1',   // v3.2
    vehicleId: vehicleId || '', vslot: vslot || '',                       // v4
    cslot: cslot || '',
    aib: ap.aib || '',                                                    // v4.3: last "Edit with AI" batch
    ptype: ptypeOf(ap.ptype), nmtype: nmtypeOf(ap.nmtype),                // v5.2, optional ('' = from the folder)
  };
}

/* ---------- file names and description lines (v3.2) ---------- */

/**
 * Lines the app adds to a file's description: the original file name, the rename history and (v4) the old folder.
 * The app shows the rest of the description as the file's note and never changes these lines.
 */
const ORIG = 'Original file name: ', RENAMED = 'Renamed: ', ARROW = ' ⇒ ';
function descSplit(desc) {
  const note = [], meta = [];
  String(desc || '').split('\n').forEach(l => (l.indexOf(ORIG) === 0 || l.indexOf(RENAMED) === 0 || l.indexOf(MOVED) === 0 || l.indexOf(RESTORED) === 0 || l.indexOf(AIED) === 0 ? meta : note).push(l));
  return { note: note.join('\n').trim(), meta };
}
function descJoin(note, meta) {
  meta = meta.slice();
  // keep the description short: the original name, the FIRST rename (v4.2: the oldest name is never lost) + the last 9
  for (;;) {
    const at = meta.map((l, i) => l.indexOf(RENAMED) === 0 ? i : -1).filter(i => i >= 0);
    if (at.length <= 10) break;
    meta.splice(at[1], 1);
  }
  return (note ? note + (meta.length ? '\n\n' : '') : '') + meta.join('\n');
}
/** File name without / \ : * ? " < > | (and control characters), at most 200 characters, extension kept. */
function fileName(s) {
  let n = String(s == null ? '' : s).replace(/[\/\\:*?"<>|\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim();
  if (n.length > 200) { const e = extOf(n); n = n.slice(0, 200 - e.length).trim() + e; }
  return n;
}
function extOf(name) { const m = String(name || '').match(/\.([A-Za-z0-9]{1,8})$/); return m ? '.' + m[1] : ''; }
/** Names of everything else in a folder, as { name: 1 }. */
function siblingNames(parent, exceptId) {
  const names = {};
  let page;
  do {
    const r = Drive.Files.list({ q: "'" + parent + "' in parents and trashed=false", fields: 'nextPageToken,files(id,name,appProperties)', pageSize: 1000, pageToken: page, spaces: 'drive' });
    (r.files || []).filter(f => !isDel(f)).forEach(f => { if (f.id !== exceptId) names[f.name] = 1; });
    page = r.nextPageToken;
  } while (page);
  return names;
}
/** "name.pdf" -> "name (2).pdf", "name (3).pdf"… until it is free. Same rule as uniqueIn in js/naming.js. */
function uniqueName(name, taken) {
  if (!taken[name]) return name;
  const e = extOf(name), base = e ? name.slice(0, -e.length) : name;
  for (let i = 2; i < 1000; i++) { const n = base + ' (' + i + ')' + e; if (!taken[n]) return n; }
  return base + ' (' + Date.now() + ')' + e;
}
/**
 * Two uploads at the same moment can pick the same free name. After saving, the later one moves on to the next number.
 * Only the name changes. A busy lock never fails an upload that is already saved.
 */
function settleName(f, parent) {
  try {
    return withLock(() => {
      const taken = siblingNames(parent, f.id);
      return taken[f.name] ? Drive.Files.update({ name: uniqueName(f.name, taken) }, f.id, null, { fields: FIELDS }) : f;
    });
  } catch (e) { return f; }
}
/** One file of the rename tool. Only the name (and the description line + batch tag) change. */
function renameOne(id, newName, batch) {
  const m = assertFile(id);
  if (isInvKind(m.appProperties)) return { id, status: 'invoice' };
  const cur = Drive.Files.get(id, { fields: 'id,name,description,parents' });
  let name = fileName(newName);
  const e = extOf(cur.name);
  if (e && name.toLowerCase().slice(-e.length) !== e.toLowerCase()) name = fileName(name + e);   // the extension never changes
  if (!name || name === e) return { id, status: 'empty' };
  if (name === cur.name) return { id, status: 'same', name };
  return withLock(() => {
    name = uniqueName(name, siblingNames((cur.parents || [])[0], id));
    if (name === cur.name) return { id, status: 'same', name };
    const d = descSplit(cur.description);
    Drive.Files.update({ name, description: descJoin(d.note, d.meta.concat([RENAMED + cur.name + ARROW + name])), appProperties: { rnb: batch } }, id);
    return { id, status: 'ok', old: cur.name, name };
  });
}

/* ============================ compulsory insurance (v4.5) ============================ */

const PRB_FIELDS = {
  prbNo: 20, barcode: 30, plate: 40, province: 60, brand: 40, model: 60, body: 60, vin: 40, engineNo: 40,
  vehicleCode: 20, cc: 20, seats: 20, weight: 20, companyCode: 20, insurer: 80, policyNo: 80, receiptNo: 40,
  contractDate: 'date', issueDate: 'date', start: 'date', end: 'date', periodTime: 20,
  netPremium: 'money', discount: 'money', stamps: 'money', vat: 'money', total: 'money',
  brokerName: 120, brokerLicense: 60, note: 500,
};

/** Only supplied fields: an absent total must remain absent so totals can be derived. */
function prbFields(x) {
  const out = {};
  Object.keys(PRB_FIELDS).forEach(k => {
    if (!Object.prototype.hasOwnProperty.call(x, k)) return;
    const v = x[k], t = PRB_FIELDS[k];
    if (t === 'date') out[k] = date(ceDate(String(v || '')));
    else if (t === 'money') out[k] = v == null || String(v).trim() === '' ? '' : prbSatang(v) / 100;
    else if (k === 'prbNo' || k === 'barcode') out[k] = String(v == null ? '' : v).replace(/\D/g, '').slice(0, t);
    else out[k] = clean(v, t);
  });
  return out;
}
function prbSatang(v) {
  const n = satang(v);
  if (!Number.isSafeInteger(n)) throw err('bad_request', 'Amount is too large');
  return n;
}
/** Same integer-satang algorithm as the PRB preview; a supplied zero total is authoritative. */
function prbTotals(rows) {
  const sums = { net: 0, stamps: 0, vat: 0, total: 0 };
  const lines = rows.map(r => {
    const net = prbSatang(r.netPremium), stamps = prbSatang(r.stamps), vat = prbSatang(r.vat);
    const total = r.total != null && String(r.total).trim() !== '' ? prbSatang(r.total) : net + stamps + vat;
    const line = { net, stamps, vat, total };
    Object.keys(sums).forEach(k => {
      sums[k] += line[k];
      if (!Number.isSafeInteger(sums[k])) throw err('bad_request', 'Amount is too large');
      line[k] /= 100;
    });
    return line;
  });
  Object.keys(sums).forEach(k => { sums[k] /= 100; });
  return Object.assign({ lines }, sums);
}

/** Read paths never call rootId(): listing must not create folders or write Script properties. */
function prbAppRoot() {
  const id = PropertiesService.getScriptProperties().getProperty('ROOT_ID');
  if (!id) return '';
  const f = meta(id);
  if (f.trashed || f.mimeType !== FOLDER || tagOf(f, 'bimeyar') !== 'root') throw err('not_found', 'App root not found');
  return id;
}
/** create=true is called only inside the upload/import script lock. Never adopts a differently tagged folder. */
function prbRoot(create) {
  const root = prbAppRoot();
  if (!root) {
    if (create) throw err('not_found', 'App root not configured');
    return '';
  }
  const props = PropertiesService.getScriptProperties(), cached = props.getProperty('PRB_ROOT_ID');
  const valid = f => !f.trashed && f.mimeType === FOLDER && tagOf(f, 'bimeyar') === 'prbroot' && (f.parents || []).length === 1 && f.parents[0] === root;
  if (cached) {
    try { if (valid(meta(cached))) return cached; } catch (e) { if (e.code !== 'not_found') throw e; }
  }
  const folders = listAll("'" + root + "' in parents and mimeType='" + FOLDER + "' and trashed=false");
  let f = folders.find(valid);
  if (!create) return f ? f.id : '';
  if (!f) {
    f = folders.find(x => x.name === 'พ.ร.บ.' && !tagOf(x, 'bimeyar'));
    f = f ? Drive.Files.update({ appProperties: { bimeyar: 'prbroot' } }, f.id, null, { fields: FIELDS }) :
      Drive.Files.create({ name: 'พ.ร.บ.', mimeType: FOLDER, parents: [root], appProperties: { bimeyar: 'prbroot' } }, null, { fields: FIELDS });
  }
  props.setProperty('PRB_ROOT_ID', f.id);
  return f.id;
}
function prbRead(id) {
  if (!id || !/^[\w-]+$/.test(String(id))) throw err('bad_request', 'Missing or invalid id');
  try { return Drive.Files.get(id, { fields: FIELDS + ',trashed' }); }
  catch (e) { throw err('not_found', 'PRB item not found'); }
}
function prbAssertInsured(id) {
  const f = prbRead(id), root = prbRoot(false);
  if (isDel(f)) throw err('deleted', 'Insured is deleted');
  if (!root || f.trashed || f.mimeType !== FOLDER || tagOf(f, 'bimeyar') !== 'prbins' ||
      (f.parents || []).length !== 1 || f.parents[0] !== root) throw err('not_found', 'Insured folder not found');
  return f;
}
function prbAssertFile(id, kind) {
  const f = prbRead(id), k = tagOf(f, 'kind');
  if (isDel(f)) throw err('deleted', 'PRB item is deleted');
  if (f.trashed || f.mimeType === FOLDER || tagOf(f, 'bimeyar') !== 'prb' ||
      (kind ? k !== kind : k !== 'prb' && k !== 'prbinv') || (f.parents || []).length !== 1) throw err('not_found', 'PRB file not found');
  prbAssertInsured(f.parents[0]);
  return f;
}
function prbToInsured(f) {
  const d = parseObj(f.description);
  return { id: f.id, name: d.name || f.name, taxId: d.taxId || '', address: d.address || '', createdAt: f.createdTime || '' };
}
function prbToRow(f) {
  const row = prbFields(parseObj(f.description));
  Object.keys(PRB_FIELDS).forEach(k => { if (!Object.prototype.hasOwnProperty.call(row, k)) row[k] = ''; });
  return Object.assign(row, { id: f.id, insuredId: (f.parents || [])[0], name: f.name, mime: f.mimeType,
    size: +f.size || 0, createdAt: f.createdTime || '', by: tagOf(f, 'by'), shared: tagOf(f, 'link') === '1', src: tagOf(f, 'src') });
}
function prbToInvoice(f) {
  return Object.assign({}, parseObj(f.description), { id: f.id, fileName: f.name, createdTime: f.createdTime || '' });
}
function prbList() {
  const root = prbRoot(false), out = { root, insured: [], rows: [], invoices: [] };
  if (!root) return out;
  const ids = new Set();
  listAll("'" + root + "' in parents and " + tagQuery('prbins')).forEach(f => {
    if (f.mimeType !== FOLDER || (f.parents || []).length !== 1) return;
    ids.add(f.id); out.insured.push(prbToInsured(f));
  });
  listAll(tagQuery('prb')).forEach(f => {
    if (f.mimeType === FOLDER || (f.parents || []).length !== 1 || !ids.has(f.parents[0])) return;
    if (tagOf(f, 'kind') === 'prb') out.rows.push(prbToRow(f));
    else if (tagOf(f, 'kind') === 'prbinv') out.invoices.push(prbToInvoice(f));
  });
  return out;
}
function prbInsuredFields(x) {
  // Unlike fileName, no truncation: the insured's full printed name is the identity.
  const name = String(x.name == null ? '' : x.name).replace(/[\/\\:*?"<>|\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim();
  if (!name) throw err('bad_request', 'Insured name is required');
  const d = { name };
  ['taxId', 'address'].forEach(k => { if (Object.prototype.hasOwnProperty.call(x, k)) d[k] = clean(x[k], k === 'taxId' ? 40 : 500); });
  return d;
}
function prbInsured(d, user) {
  const root = prbRoot(true);
  const ik = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, d.name, Utilities.Charset.UTF_8)
    .map(b => ('0' + ((b + 256) % 256).toString(16)).slice(-2)).join('').slice(0, 32);
  const found = listAll("'" + root + "' in parents and " + tagQuery('prbins') + " and appProperties has { key='ik' and value='" + ik + "' }")
    .find(f => f.mimeType === FOLDER && (f.parents || []).length === 1);
  const merged = Object.assign({ taxId: '', address: '', by: user.email, at: new Date().toISOString() }, found ? parseObj(found.description) : {}, d);
  const res = { description: JSON.stringify(merged) };
  if (found) {
    const out = Drive.Files.update(res, found.id, null, { fields: FIELDS });
    histEdit('prbins', found.id, '', found.name, parseObj(found.description), merged, ['name', 'taxId', 'address'], user);
    return out;
  }
  return Drive.Files.create(Object.assign(res, {
    name: d.name, mimeType: FOLDER, parents: [root], appProperties: { bimeyar: 'prbins', ik },
  }), null, { fields: FIELDS });
}
/** Call under the script lock, including the subsequent create/update/copy. */
function prbDuplicate(row, exceptId) {
  if (!row.prbNo && !row.barcode) return;
  const files = listAll(tagQuery('prb') + " and appProperties has { key='kind' and value='prb' }");
  const dup = files.find(f => {
    if (f.id === exceptId || f.mimeType === FOLDER) return false;
    const d = parseObj(f.description);
    return (row.prbNo && row.prbNo === (d.prbNo || tagOf(f, 'prbNo'))) || (row.barcode && row.barcode === (d.barcode || tagOf(f, 'barcode')));
  });
  if (dup) throw err('duplicate', 'Already used by ' + dup.name);
}
function prbRowProps(row) {
  return { bimeyar: 'prb', kind: 'prb', prbNo: row.prbNo || '', barcode: row.barcode || '', plate: tagVal(row.plate), end: row.end || '' };
}
function prbUpload(req, user) {
  const insuredInput = Object.assign({}, req.insured || {}), rowInput = Object.assign({}, req.row || {});
  if (roleOf(user.email) === 'staff') { const h = staffHide(); if (h.includes('idNo')) h.push('taxId'); h.forEach(k => { delete insuredInput[k]; delete rowInput[k]; }); }
  const insured = prbInsuredFields(insuredInput), row = prbFields(rowInput), m = req.meta || {};
  if (!req.data || typeof req.data !== 'string') throw err('bad_request', 'No file data');
  const bytes = Utilities.base64Decode(req.data);
  if (bytes.length > MAX_BYTES) throw err('too_big', 'File is larger than 25 MB');
  if (!bytes.length) throw err('bad_request', 'No file data');
  const mime = clean(m.mime, 120) || 'application/octet-stream';
  // พ.ร.บ. files are PDFs or photos only (never HTML or other types that a browser could run)
  if (!/^(application\/pdf|image\/(jpeg|png|webp|heic|heif))$/.test(mime)) throw err('bad_request', 'Upload a PDF or a photo');
  let name = fileName(m.name) || fileName(m.orig) || 'file';
  if (!extOf(name) && extOf(m.orig)) name = fileName(name + extOf(m.orig));
  return withLock(() => {
    prbDuplicate(row);
    const folder = prbInsured(insured, user);
    name = uniqueName(name, siblingNames(folder.id));
    const f = Drive.Files.create({ name, mimeType: mime, parents: [folder.id], description: JSON.stringify(row),
      appProperties: Object.assign(prbRowProps(row), { by: tagVal(user.email), at: new Date().toISOString() }),
    }, Utilities.newBlob(bytes, mime, name), { fields: FIELDS });
    return { insured: prbToInsured(folder), row: prbToRow(f) };
  });
}
function prbSharing(id, share) {
  return withLock(() => {
    prbAssertFile(id);
    // collect first (removing while paging would skip permissions)
    const anyone = [];
    let page;
    do {
      const r = Drive.Permissions.list(id, { fields: 'nextPageToken,permissions(id,type,role,allowFileDiscovery)', pageSize: 100, pageToken: page });
      (r.permissions || []).forEach(p => { if (p.type === 'anyone') anyone.push(p); });
      page = r.nextPageToken;
    } while (page);
    // share: one link-only viewer permission. A searchable "anyone" permission is removed and made again link-only
    // (allowFileDiscovery cannot be changed by update); the role is lowered to viewer, as in shareFile.
    let keep = share ? anyone.filter(p => p.allowFileDiscovery !== true)[0] : null;
    anyone.forEach(p => { if (p !== keep) Drive.Permissions.remove(id, p.id); });
    if (keep && keep.role !== 'reader') Drive.Permissions.update({ role: 'reader' }, id, keep.id);
    if (share && !keep) Drive.Permissions.create({ type: 'anyone', role: 'reader', allowFileDiscovery: false }, id);
    const f = Drive.Files.update({ appProperties: { link: share ? '1' : null } }, id, null, { fields: FIELDS + ',webViewLink' });
    const row = tagOf(f, 'kind') === 'prbinv' ? prbToInvoice(f) : prbToRow(f);
    return share ? { row, link: f.webViewLink || ('https://drive.google.com/file/d/' + id + '/view?usp=sharing') } : row;
  });
}
function prbImportSource(id) {
  const f = assertFile(id), own = ownerOf(f);
  if (!own.vehicle || own.vslot !== '3') throw err('bad_request', 'Source must be in vehicle folder 3');
  return { f: Drive.Files.get(id, { fields: FIELDS }), own, vehicle: assertVehicle(own.vehicle) };
}
function prbImportPlan() {
  const root = prbAppRoot();
  if (!root) return [];
  const copies = {};
  prbList().rows.forEach(r => { if (r.src) copies[r.src] = r.id; });
  const out = [], all = listAll(tagQuery('item')), customers = {};
  all.forEach(f => { if (f.mimeType === FOLDER && (f.parents || [])[0] === root) customers[f.id] = f; });
  const tree = vehicleTree(customers);
  all.forEach(f => {
    const slot = tree.slotOf[(f.parents || [])[0]];
    if (f.mimeType === FOLDER || !slot || slot.slot !== '3') return;
    // the vehicle tree already checked the chain (as list does); prbImport checks each chosen file again
    const v = slot.v, c = customers[v.customerId];
    if (!c) return;
    out.push({ id: f.id, name: f.name, mime: f.mimeType, size: +f.size || 0, customerId: c.id,
      customer: c.name, vehicleId: v.id, plate: v.plate || '', ym: v.ym || '', imported: copies[f.id] || '' });
  });
  return out;
}
function prbImport(req, user) {
  if (!Array.isArray(req.items) || req.items.length > 20) throw err('bad_request', 'Import at most 20 files');
  const out = { done: [], skipped: [] };
  req.items.forEach(item => {
    const id = item && item.id;
    try {
      const result = withLock(() => {
        const src = prbImportSource(id), row = prbFields(item.row || {}), insured = prbInsuredFields(item.insured || {});
        const existing = prbList().rows.find(r => r.src === id);
        if (existing) throw err('duplicate', 'Already imported as ' + existing.name);
        prbDuplicate(row);
        const folder = prbInsured(insured, user);
        let name = fileName(item.name) || fileName(src.f.name) || 'file';
        if (!extOf(name) && extOf(src.f.name)) name = fileName(name + extOf(src.f.name));
        name = uniqueName(name, siblingNames(folder.id));
        // Null out source tags: Drive copies appProperties unless explicitly replaced/removed.
        const ap = {};
        Object.keys(src.f.appProperties || {}).forEach(k => { ap[k] = null; });
        Object.assign(ap, prbRowProps(row), { src: id, by: tagVal(user.email), at: new Date().toISOString() });
        const f = Drive.Files.copy({ name, parents: [folder.id], description: JSON.stringify(row), appProperties: ap }, id, { fields: FIELDS });
        return { id, row: prbToRow(f) };
      });
      out.done.push(result);
    } catch (e) { out.skipped.push({ id: id || '', why: (e.code || 'server') + ': ' + String(e.message || e) }); }
  });
  return out;
}
/** Only called under the script lock; never wraps at 9999 and never touches INV_SEQ. */
function nextPrbInvoiceNo(issue) {
  const props = PropertiesService.getScriptProperties(), year = issue.slice(0, 4);
  const seq = parseObj(props.getProperty('PRB_SEQ')), used = new Set();
  listAll("appProperties has { key='bimeyar' and value='prb' } and appProperties has { key='kind' and value='prbinv' }", true)
    .forEach(f => { used.add(tagOf(f, 'invNo')); used.add(parseObj(f.description).no); });
  let n = Number(seq[year]) || 0, no;
  do {
    n++;
    if (!Number.isSafeInteger(n) || n < 1) throw err('bad_request', 'Invalid PRB sequence');
    no = 'PRB-' + year + '-' + String(n).padStart(4, '0');
  } while (used.has(no));
  seq[year] = n;
  props.setProperty('PRB_SEQ', JSON.stringify(seq));
  return no;
}
function prbInvoice(req, user) {
  const inv = withLock(() => {
    const folder = prbAssertInsured(req.insuredId), cust = prbToInsured(folder);
    if (!Array.isArray(req.rowIds) || !req.rowIds.length || new Set(req.rowIds).size !== req.rowIds.length) throw err('bad_request', 'Select distinct PRB rows');
    const rows = req.rowIds.map(id => {
      const f = prbAssertFile(id, 'prb');
      if (f.parents[0] !== folder.id) throw err('bad_request', 'Rows must belong to this insured');
      return prbToRow(f);
    });
    const issue = date(ceDate(String(req.issue || ''))) || Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd');
    const due = date(ceDate(String(req.due || '')));
    if ((req.issue && !date(ceDate(String(req.issue)))) || (req.due && !due)) throw err('bad_request', 'Invalid invoice date');
    if (due && due < issue) throw err('bad_request', 'Due date is before the issue date');
    const t = prbTotals(rows), lines = rows.map((r, i) => Object.assign({ rowId: r.id, prbNo: r.prbNo, plate: r.plate, model: r.model }, t.lines[i]));
    delete t.lines;
    return { v: 1, no: nextPrbInvoiceNo(issue), insuredId: folder.id, issue, due,
      lang: ['th', 'en', 'both'].indexOf(req.lang) >= 0 ? req.lang : 'both', notes: clean(req.notes, 500),
      cust: { name: cust.name, taxId: cust.taxId, address: cust.address }, lines, t, status: 'unpaid', createdBy: user.email, createdAt: new Date().toISOString() };
  });
  const pdf = prbInvoicePdf(inv, req.dateFmt);
  // Rendering is outside the lock; recheck the destination before saving the snapshot.
  prbAssertInsured(inv.insuredId);
  const f = Drive.Files.create({ name: inv.no + '.pdf', mimeType: 'application/pdf', parents: [inv.insuredId], description: JSON.stringify(inv),
    appProperties: { bimeyar: 'prb', kind: 'prbinv', invNo: inv.no, status: inv.status, total: String(inv.t.total), by: tagVal(user.email), at: inv.createdAt },
  }, pdf, { fields: FIELDS });
  return prbToInvoice(f);
}

/** Separate PRB layout: no changes to RI invoice rendering or calculation. */
function prbInvoicePdf(inv, dateFmt) {
  const co = companyGet(), A = DocumentApp.Attribute, H = DocumentApp.HorizontalAlignment;
  const text = (th, en) => inv.lang === 'th' ? th : inv.lang === 'en' ? en : th + ' / ' + en;
  const doc = DocumentApp.create('tmp-' + inv.no), id = doc.getId();
  try {
    const body = doc.getBody();
    body.setPageWidth(595.28).setPageHeight(841.89).setMarginTop(36).setMarginBottom(36).setMarginLeft(32).setMarginRight(32);
    const base = {};
    base[A.FONT_FAMILY] = 'Sarabun'; base[A.FONT_SIZE] = 9; base[A.FOREGROUND_COLOR] = '#1f2430';
    body.setAttributes(base);
    const style = (p, bold, size) => {
      const a = Object.assign({}, base); a[A.BOLD] = !!bold; a[A.FONT_SIZE] = size || 9; a[A.SPACING_AFTER] = 3;
      p.setAttributes(a); return p;
    };
    const para = (s, bold, size) => style(body.appendParagraph(String(s || '')), bold, size);
    if (co.logoId) {
      try {
        const img = para('').appendInlineImage(DriveApp.getFileById(co.logoId).getBlob());
        const k = Math.min(1, 150 / img.getWidth(), 55 / img.getHeight());
        img.setWidth(Math.round(img.getWidth() * k)).setHeight(Math.round(img.getHeight() * k));
      } catch (e) { /* Company text remains visible when the optional logo is unavailable. */ }
    }
    para(co.name || 'RICH INSURANS', true, 16);
    if (co.nameEn) para(co.nameEn);
    if (co.address) para(co.address);
    if (co.phone || co.email) para([co.phone, co.email].filter(String).join(' · '));
    if (co.taxId) para(lbl('tax', inv.lang) + ': ' + co.taxId);
    para(text('ใบแจ้งหนี้ พ.ร.บ.', 'PRB INVOICE'), true, 18);
    para(lbl('unpaid', inv.lang), true);
    para(lbl('no', inv.lang) + ': ' + inv.no, true);
    para(lbl('issue', inv.lang) + ': ' + dmy(inv.issue, dateFmt) + (inv.due ? '   ' + lbl('due', inv.lang) + ': ' + dmy(inv.due, dateFmt) : ''));
    para(lbl('billTo', inv.lang) + ': ' + inv.cust.name, true, 11);
    if (inv.cust.taxId) para(lbl('tax', inv.lang) + ': ' + inv.cust.taxId);
    if (inv.cust.address) para(inv.cust.address);
    para('');
    const rows = [[text('เลข พ.ร.บ.', 'PRB no.'), lbl('plate', inv.lang), text('รุ่น', 'Model'),
      text('เบี้ยสุทธิ', 'Net premium'), text('อากร', 'Stamps'), text('ภาษี', 'VAT'), lbl('total', inv.lang)]];
    inv.lines.forEach(l => rows.push([l.prbNo, l.plate, l.model, baht(l.net), baht(l.stamps), baht(l.vat), baht(l.total)]));
    rows.push([lbl('total', inv.lang), '', '', baht(inv.t.net), baht(inv.t.stamps), baht(inv.t.vat), baht(inv.t.total)]);
    const table = body.appendTable(rows);
    table.setBorderColor('#e5e7eb').setBorderWidth(0.5);
    [85, 75, 75, 78, 65, 65, 88].forEach((w, i) => table.setColumnWidth(i, w));
    for (let r = 0; r < table.getNumRows(); r++) {
      for (let c = 0; c < rows[r].length; c++) {
        const cell = table.getCell(r, c), bold = r === 0 || r === rows.length - 1;
        cell.setPaddingTop(5).setPaddingBottom(5).setPaddingLeft(4).setPaddingRight(4);
        if (bold) cell.setBackgroundColor('#f3f5f9');
        style(cell.getChild(0).asParagraph(), bold, 8).setAlignment(c >= 3 ? H.RIGHT : H.LEFT);
      }
    }
    if (inv.notes) { para(lbl('notes', inv.lang), true); para(inv.notes); }
    if (co.bank) { para(lbl('pay', inv.lang), true); para(co.bank); }
    if (co.footer) para(co.footer);
    doc.saveAndClose();
    return DriveApp.getFileById(id).getAs('application/pdf').setName(inv.no + '.pdf');
  } finally {
    try { Drive.Files.update({ trashed: true }, id); } catch (e) { }
  }
}

/* ============================ company settings ============================ */

function companyGet() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('COMPANY') || '{}'); } catch (e) { return {}; }
}
function companyPut(c) { PropertiesService.getScriptProperties().setProperty('COMPANY', JSON.stringify(c)); }
function settingsView(withLogo) {
  const c = companyGet();
  const out = { name: c.name || 'RICH INSURANS', nameEn: c.nameEn || '', address: c.address || '', phone: c.phone || '', email: c.email || '', taxId: c.taxId || '', bank: c.bank || '', footer: c.footer || '', prefix: c.prefix || 'RI', logo: '' };
  if (withLogo && c.logoId) {
    try {
      const tb = DriveApp.getFileById(c.logoId).getBlob();
      if (tb.getBytes().length < 600000) out.logo = 'data:' + tb.getContentType() + ';base64,' + Utilities.base64Encode(tb.getBytes());
    } catch (e) { }
  }
  return out;
}

/* ============================ invoices ============================ */

const INV_STATUS = ['unpaid', 'partial', 'paid'];

/** Money is handled in satang (integer) so totals never get rounding errors. */
function satang(v) {
  const n = Number(String(v == null ? '' : v).replace(/[,\s฿]/g, ''));
  if (!isFinite(n)) throw err('bad_request', 'Invalid amount');
  if (n < 0) throw err('bad_request', 'Amounts cannot be negative');
  return Math.round(n * 100);
}
/**
 * THE invoice calculation. js/invoice.js `calcTotals` is an exact copy for the live preview only;
 * the numbers saved and printed always come from here.
 */
function invoiceTotals(items, discount, vat, paid) {
  let sub = 0;
  items.forEach(it => { sub += Math.round(it.q * satang(it.p)); });
  const disc = satang(discount);
  if (disc > sub) throw err('bad_request', 'Discount is larger than the subtotal');
  const net = sub - disc;
  const v = vat ? Math.round(net * 7 / 100) : 0;
  const total = net + v;
  const pd = satang(paid);
  if (pd > total) throw err('bad_request', 'Amount paid is larger than the total');
  const status = pd === 0 ? (total === 0 ? 'paid' : 'unpaid') : pd >= total ? 'paid' : 'partial';
  const b = n => n / 100;
  return { sub: b(sub), disc: b(disc), net: b(net), vat: b(v), total: b(total), paid: b(pd), bal: b(total - pd), status };
}

function invoiceClean(x) {
  const s = (v, n) => clean(v, n);
  const items = (Array.isArray(x.items) ? x.items : []).slice(0, 60).map(it => {
    const q = Number(it.q);
    if (!isFinite(q) || q <= 0) throw err('bad_request', 'Quantity must be more than 0');
    return { d: s(it.d, 200), q: Math.round(q * 1000) / 1000, p: satang(it.p) / 100 };
  }).filter(it => it.d || it.p);
  if (!items.length) throw err('bad_request', 'Add at least one line item');
  const issue = date(x.issue) || Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd');
  const due = date(x.due);
  if (due && due < issue) throw err('bad_request', 'Due date is before the issue date');
  const inv = {
    v: 1, customerId: s(x.customerId, 80), vehicleId: s(x.vehicleId, 80), issue, due, lang: ['th', 'en', 'both'].indexOf(x.lang) >= 0 ? x.lang : 'both',
    cust: { name: s(x.cust && x.cust.name, 160), phone: s(x.cust && x.cust.phone, 40), address: s(x.cust && x.cust.address, 300) },
    veh: { brand: s(x.veh && x.veh.brand, 40), model: s(x.veh && x.veh.model, 60), plate: s(x.veh && x.veh.plate, 40), province: s(x.veh && x.veh.province, 60) },
    pol: { type: s(x.pol && x.pol.type, 60), insurer: s(x.pol && x.pol.insurer, 80), no: s(x.pol && x.pol.no, 60), start: date(x.pol && x.pol.start), end: date(x.pol && x.pol.end) },
    items, discount: satang(x.discount) / 100, vat: !!x.vat, paid: satang(x.paid) / 100, notes: s(x.notes, 500),
  };
  if (!inv.cust.name) throw err('bad_request', 'Customer name is required');
  inv.t = invoiceTotals(inv.items, inv.discount, inv.vat, inv.paid);
  inv.status = inv.t.status;
  return inv;
}

function nextInvoiceNo(issue) {
  const props = PropertiesService.getScriptProperties();
  const year = (issue || '').slice(0, 4) || Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy');
  let seq = {};
  try { seq = JSON.parse(props.getProperty('INV_SEQ') || '{}'); } catch (e) { }
  const prefix = companyGet().prefix || 'RI';
  let n = (seq[year] || 0) + 1, no;
  // Extra safety: skip any number that already exists in Drive
  for (let i = 0; i < 50; i++) {
    no = prefix + '-' + year + '-' + ('000' + n).slice(-4);
    const dup = Drive.Files.list({ q: "appProperties has { key='invNo' and value='" + no + "' } and trashed=false", fields: 'files(id)' }).files || [];
    if (!dup.length) break;
    n++;
  }
  seq[year] = n;
  props.setProperty('INV_SEQ', JSON.stringify(seq));
  return no;
}

function invoiceProps(inv, user) {
  return {
    bimeyar: 'item', kind: 'invoice', type: 'payment', invNo: inv.no, status: inv.status,
    total: String(inv.t.total), by: user.email.slice(0, 100), at: new Date().toISOString(), expiry: '',
  };
}
function toInvoice(f, customerId) {
  let d = {};
  try { d = JSON.parse(f.description || '{}'); } catch (e) { }
  d.id = f.id; d.customerId = customerId; d.fileName = f.name; d.createdTime = f.createdTime;
  d.no = d.no || (f.appProperties || {}).invNo || f.name;
  d.status = d.status || (f.appProperties || {}).status || 'unpaid';
  return d;
}

/* ---------- invoice PDF (Google Docs -> PDF, Sarabun font, so Thai always renders correctly) ---------- */

const L = {
  title: ['ใบแจ้งหนี้', 'INVOICE'], no: ['เลขที่', 'Invoice no.'], issue: ['วันที่ออก', 'Issue date'], due: ['ครบกำหนด', 'Due date'],
  billTo: ['ลูกค้า', 'Bill to'], vehicle: ['รถยนต์', 'Vehicle'], policy: ['กรมธรรม์', 'Policy'], insurer: ['บริษัทประกัน', 'Insurer'],
  period: ['ระยะเวลาคุ้มครอง', 'Coverage period'], plate: ['ทะเบียน', 'Plate'], ptype: ['ประเภท', 'Type'], pno: ['เลขกรมธรรม์', 'Policy no.'],
  desc: ['รายการ', 'Description'], qty: ['จำนวน', 'Qty'], price: ['ราคาต่อหน่วย', 'Unit price'], amount: ['จำนวนเงิน', 'Amount'],
  sub: ['รวม', 'Subtotal'], disc: ['ส่วนลด', 'Discount'], vat: ['ภาษีมูลค่าเพิ่ม 7%', 'VAT 7%'], total: ['ยอดรวมทั้งสิ้น', 'Total'],
  paid: ['ชำระแล้ว', 'Amount paid'], bal: ['ยอดคงเหลือ', 'Balance due'], pay: ['ช่องทางการชำระเงิน', 'Payment details'],
  tax: ['เลขประจำตัวผู้เสียภาษี', 'Tax ID'], tel: ['โทร', 'Tel'], notes: ['หมายเหตุ', 'Notes'],
  unpaid: ['ยังไม่ชำระ', 'UNPAID'], partial: ['ชำระบางส่วน', 'PARTIALLY PAID'], paidS: ['ชำระแล้ว', 'PAID'],
};
function lbl(k, lang) { const x = L[k]; return lang === 'th' ? x[0] : lang === 'en' ? x[1] : x[0] + ' / ' + x[1]; }
function baht(n) {
  const neg = n < 0, s = Math.abs(Math.round(n * 100) / 100).toFixed(2).split('.');
  return (neg ? '-' : '') + '฿' + s[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',') + '.' + s[1];
}
function dmy(iso, fmt) {
  if (!iso) return '—';
  const p = iso.split('-');
  return p[2] + '/' + p[1] + '/' + (fmt === 'be' ? (+p[0] + 543) : p[0]);
}

function invoicePdf(inv, dateFmt) {
  const co = companyGet(), lang = inv.lang, A = DocumentApp.Attribute, H = DocumentApp.HorizontalAlignment;
  const INK = '#1f2430', MUTED = '#6b7280', ACCENT = '#2f5bea', LINE = '#e5e7eb', SOFT = '#f3f5f9';
  const doc = DocumentApp.create('tmp-' + inv.no);
  const docId = doc.getId();
  try {
    const body = doc.getBody();
    body.setPageWidth(595.28).setPageHeight(841.89).setMarginTop(40).setMarginBottom(40).setMarginLeft(46).setMarginRight(46);
    const base = {}; base[A.FONT_FAMILY] = 'Sarabun'; base[A.FONT_SIZE] = 10; base[A.FOREGROUND_COLOR] = INK; base[A.LINE_SPACING] = 1.1;
    body.setAttributes(base);

    const style = (p, o, defSize, defColor, after) => {
      const a = {};
      a[A.FONT_FAMILY] = 'Sarabun'; a[A.FONT_SIZE] = o.size || defSize; a[A.BOLD] = !!o.bold;
      a[A.FOREGROUND_COLOR] = o.color || defColor; a[A.SPACING_AFTER] = after; a[A.SPACING_BEFORE] = 0;
      p.setAttributes(a);
      if (o.align) p.setAlignment(o.align);
      return p;
    };
    const para = (el, text, o) => { o = o || {}; return style(el.appendParagraph(text), o, 10, INK, o.after == null ? 1 : o.after); };
    const cellText = (cell, text, o) => {
      o = o || {};
      const p = cell.getChild(0).asParagraph();
      p.setText(text || '');
      style(p, o, 10, INK, 0);
      cell.setPaddingTop(o.pad == null ? 5 : o.pad).setPaddingBottom(o.pad == null ? 5 : o.pad).setPaddingLeft(6).setPaddingRight(6);
      if (o.bg) cell.setBackgroundColor(o.bg);
      return p;
    };
    const cellMore = (cell, text, o) => { if (!text) return; o = o || {}; style(cell.appendParagraph(text), o, 9, MUTED, 0); };

    // ---- header: logo left, company right
    const head = body.appendTable([['', '']]);
    head.setBorderWidth(0);
    head.setColumnWidth(0, 230);
    const hl = head.getCell(0, 0), hr = head.getCell(0, 1);
    cellText(hl, '', { pad: 0 });
    if (co.logoId) {
      try {
        const img = hl.getChild(0).asParagraph().appendInlineImage(DriveApp.getFileById(co.logoId).getBlob());
        const k = Math.min(1, 150 / img.getWidth(), 60 / img.getHeight());
        img.setWidth(Math.round(img.getWidth() * k)).setHeight(Math.round(img.getHeight() * k));
      } catch (e) { cellText(hl, co.name || 'RICH INSURANS', { bold: true, size: 16, pad: 0 }); }
    } else cellText(hl, co.name || 'RICH INSURANS', { bold: true, size: 16, color: ACCENT, pad: 0 });
    cellText(hr, co.name || 'RICH INSURANS', { bold: true, size: 12, align: H.RIGHT, pad: 0 });
    if (co.nameEn) cellMore(hr, co.nameEn, { align: H.RIGHT });
    if (co.address) co.address.split(/\n/).forEach(l => cellMore(hr, l, { align: H.RIGHT }));
    if (co.phone || co.email) cellMore(hr, [co.phone ? lbl('tel', lang === 'both' ? 'en' : lang) + ' ' + co.phone : '', co.email].filter(String).join('  ·  '), { align: H.RIGHT });
    if (co.taxId) cellMore(hr, lbl('tax', lang) + ' ' + co.taxId, { align: H.RIGHT });

    // ---- title + status
    para(body, '', { after: 6 });
    const tp = para(body, lbl('title', lang), { size: 20, bold: true, color: ACCENT, after: 2 });
    const stKey = inv.status === 'paid' ? 'paidS' : inv.status;
    para(body, lbl(stKey, lang), { size: 9, bold: true, color: inv.status === 'paid' ? '#15803d' : inv.status === 'partial' ? '#b45309' : '#b91c1c', after: 8 });

    // ---- info block: bill to (left) / invoice meta (right)
    const info = body.appendTable([['', '']]);
    info.setBorderWidth(0);
    info.setColumnWidth(0, 270);
    const il = info.getCell(0, 0), ir = info.getCell(0, 1);
    cellText(il, lbl('billTo', lang), { size: 8, bold: true, color: MUTED, pad: 2 });
    cellMore(il, inv.cust.name, { size: 11, bold: true, color: INK });
    cellMore(il, inv.cust.phone);
    if (inv.cust.address) inv.cust.address.split(/\n/).forEach(l => cellMore(il, l));
    cellText(ir, lbl('no', lang) + ':  ' + inv.no, { bold: true, align: H.RIGHT, pad: 2 });
    cellMore(ir, lbl('issue', lang) + ':  ' + dmy(inv.issue, dateFmt), { align: H.RIGHT, color: INK });
    if (inv.due) cellMore(ir, lbl('due', lang) + ':  ' + dmy(inv.due, dateFmt), { align: H.RIGHT, color: INK });

    // ---- vehicle & policy
    const v = inv.veh, p = inv.pol;
    const vehLine = [v.brand, v.model].filter(String).join(' ') + (v.plate ? '  ·  ' + lbl('plate', lang) + ' ' + v.plate + (v.province ? ' ' + v.province : '') : '');
    const polLine = [p.type ? lbl('ptype', lang) + ' ' + p.type : '', p.insurer ? lbl('insurer', lang) + ' ' + p.insurer : '', p.no ? lbl('pno', lang) + ' ' + p.no : ''].filter(String).join('  ·  ');
    const perLine = p.start || p.end ? lbl('period', lang) + ':  ' + dmy(p.start, dateFmt) + ' – ' + dmy(p.end, dateFmt) : '';
    if (vehLine.trim() || polLine || perLine) {
      para(body, '', { after: 4 });
      const vp = body.appendTable([['']]);
      vp.setBorderWidth(0);
      const c = vp.getCell(0, 0);
      cellText(c, '', { bg: SOFT, pad: 8 });
      let first = true;
      const line = (k, t) => { if (!t.trim()) return; if (first) { cellText(c, lbl(k, lang) + ':  ' + t, { bg: SOFT, pad: 8 }); first = false; } else cellMore(c, lbl(k, lang) + ':  ' + t, { size: 10, color: INK }); };
      line('vehicle', vehLine); line('policy', polLine);
      if (perLine) { if (first) cellText(c, perLine, { bg: SOFT, pad: 8 }); else cellMore(c, perLine, { size: 10, color: INK }); }
    }

    // ---- line items
    para(body, '', { after: 6 });
    const rows = [['#', lbl('desc', lang), lbl('qty', lang), lbl('price', lang), lbl('amount', lang)]];
    inv.items.forEach((it, i) => rows.push([String(i + 1), it.d, String(it.q), baht(it.p), baht(Math.round(it.q * Math.round(it.p * 100)) / 100)]));
    const tb = body.appendTable(rows);
    tb.setBorderColor(LINE).setBorderWidth(0.5);
    [24, 251, 50, 88, 90].forEach((w, i) => tb.setColumnWidth(i, w));
    for (let r = 0; r < tb.getNumRows(); r++) {
      const row = tb.getRow(r);
      for (let ci = 0; ci < row.getNumCells(); ci++) {
        const cell = row.getCell(ci);
        cellText(cell, cell.getText(), { bold: r === 0, size: r === 0 ? 8.5 : 10, color: r === 0 ? MUTED : INK, bg: r === 0 ? SOFT : null, align: ci >= 2 ? H.RIGHT : (ci === 0 ? H.CENTER : H.LEFT) });
      }
    }

    // ---- totals (right-aligned block)
    para(body, '', { after: 4 });
    const T = inv.t, trows = [['', lbl('sub', lang), baht(T.sub)]];
    if (T.disc) trows.push(['', lbl('disc', lang), '-' + baht(T.disc)]);
    if (inv.vat) trows.push(['', lbl('vat', lang), baht(T.vat)]);
    trows.push(['', lbl('total', lang), baht(T.total)]);
    if (T.paid) { trows.push(['', lbl('paid', lang), baht(T.paid)]); trows.push(['', lbl('bal', lang), baht(T.bal)]); }
    const tt = body.appendTable(trows);
    tt.setBorderWidth(0);
    [250, 163, 90].forEach((w, i) => tt.setColumnWidth(i, w));
    for (let r = 0; r < tt.getNumRows(); r++) {
      const isTotal = trows[r][1] === lbl('total', lang), isBal = trows[r][1] === lbl('bal', lang);
      cellText(tt.getCell(r, 0), '', { pad: 3 });
      cellText(tt.getCell(r, 1), trows[r][1], { align: H.RIGHT, bold: isTotal || isBal, size: isTotal ? 11 : 10, color: isTotal || isBal ? INK : MUTED, bg: isTotal ? SOFT : null, pad: isTotal ? 7 : 3 });
      cellText(tt.getCell(r, 2), trows[r][2], { align: H.RIGHT, bold: isTotal || isBal, size: isTotal ? 12 : 10, color: isTotal ? ACCENT : INK, bg: isTotal ? SOFT : null, pad: isTotal ? 7 : 3 });
    }

    // ---- notes, payment details, footer
    if (inv.notes) { para(body, '', { after: 4 }); para(body, lbl('notes', lang), { size: 8.5, bold: true, color: MUTED }); inv.notes.split(/\n/).forEach(l => para(body, l)); }
    if (co.bank) { para(body, '', { after: 6 }); para(body, lbl('pay', lang), { size: 8.5, bold: true, color: MUTED }); co.bank.split(/\n/).forEach(l => para(body, l)); }
    if (co.footer) { para(body, '', { after: 12 }); co.footer.split(/\n/).forEach(l => para(body, l, { size: 8.5, color: MUTED, align: H.CENTER })); }

    // the empty first paragraph Docs always adds
    try { const first = body.getChild(0); if (first.getType() === DocumentApp.ElementType.PARAGRAPH && !first.asParagraph().getText()) first.removeFromParent(); } catch (e) { }
    doc.saveAndClose();
    return DriveApp.getFileById(docId).getAs('application/pdf').setName(inv.no + '.pdf');
  } finally {
    // the temporary Google Doc goes to the trash (never a permanent delete)
    try { Drive.Files.update({ trashed: true }, docId); } catch (e) { }
  }
}

/* ============================ AI (Claude first, Gemini only with per-request consent) ============================ */

/** Gemini key (fallback). */
function aiKey() { return PropertiesService.getScriptProperties().getProperty('GEMINI_API_KEY') || ''; }
/** Claude key (v4.4). Only read here; never logged, never sent to the app. */
function claudeKey() { return PropertiesService.getScriptProperties().getProperty('CLAUDE_API_KEY') || ''; }

/** Claude first; Gemini models are eligible only with explicit consent for this request. */
function aiChain(files, allowGemini) {
  const chain = [];
  if (claudeKey() && files.every(f => CLAUDE_MIMES.test(String(f.mime || '')))) chain.push({ prov: 'claude', id: CLAUDE_MODEL });
  if (allowGemini === true && aiKey()) AI_MODELS.forEach(m => chain.push(Object.assign({ prov: 'gemini' }, m)));
  return chain;
}

/**
 * Claude gets NO strict json_schema: a schema with this many fields gives "compiled grammar is too large" (400).
 * The JSON shape is written in the prompt instead (AI_PROMPT_CLAUDE), and the reply is parsed (claudeParse) and
 * normalized (claudeNormalize) into exactly the structure Gemini returns. A reply that cannot be parsed counts as
 * a Claude failure; Gemini is used only with consent.
 */

/** The first complete {...} block of a reply (```json fences and text around it are ignored). null = none. */
function claudeParse(text) {
  const s = String(text || '').replace(/```(?:json)?/gi, '');
  const a = s.indexOf('{');
  if (a < 0) return null;
  let depth = 0, inStr = false, esc = false;
  for (let i = a; i < s.length; i++) {
    const ch = s[i];
    if (inStr) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; continue; }
    if (ch === '"') inStr = true;
    else if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) {
      try { const o = JSON.parse(s.slice(a, i + 1)); return o && typeof o === 'object' && !Array.isArray(o) ? o : null; } catch (e) { return null; }
    }
  }
  return null;
}

/** Claude's parsed reply -> { docType, docName, slot, fields: { key: { value: string|null, confidence: 0-1 } } } */
function claudeNormalize(o) {
  const DOC_TYPES = ['policy', 'prb', 'registration', 'id_card', 'receipt', 'other'];
  const docType = DOC_TYPES.indexOf(String(o.docType || '')) >= 0 ? String(o.docType) : 'other';
  const slot = VFILE_SLOTS.indexOf(String(o.slot == null ? '' : o.slot)) >= 0 ? String(o.slot) : 'unknown';
  const src = o.fields && typeof o.fields === 'object' ? o.fields : {};
  const fields = {};
  Object.keys(AI_FIELDS).forEach(k => {
    const x = src[k];
    let v = x && typeof x === 'object' ? x.value : x;   // also accepts a bare value instead of { value, confidence }
    v = v == null || typeof v === 'object' ? '' : String(v).trim();
    let c = x && typeof x === 'object' ? Number(x.confidence) : 0;
    c = isFinite(c) ? Math.min(1, Math.max(0, c)) : 0;
    fields[k] = v ? { value: v, confidence: c } : { value: null, confidence: 0 };
  });
  return Object.assign({ docType: docType, docName: typeof o.docName === 'string' ? o.docName : '', slot: slot, fields: fields }, aiSuggestions(o));
}

/** Whitelist suggestions from either provider; no writes or automatic classification. */
function aiSuggestions(o) {
  const ptype = ['motor', 'nonmotor', 'prb'].indexOf(o.ptype) >= 0 ? o.ptype : '';
  const nmtype = ptype === 'nonmotor' && ['carrier', 'cargo', 'fire', 'pa', 'liability', 'other'].indexOf(o.nmtype) >= 0 ? o.nmtype : '';
  const cslot = ['id', 'cert'].indexOf(o.cslot) >= 0 ? o.cslot : '';
  return { ptype, nmtype, cslot };
}

/** Request body for Claude: the files as document / image blocks, then the prompt. Effort low, no output format. */
function claudeBody(content) {
  return JSON.stringify({
    model: CLAUDE_MODEL,
    max_tokens: CLAUDE_MAX_TOKENS,
    output_config: { effort: CLAUDE_EFFORT },
    messages: [{ role: 'user', content: content }],
  });
}

const AI_FIELDS = {
  nameTh: 'Customer full name in Thai script, exactly as printed',
  nameEn: 'Customer full name in Latin letters, exactly as printed',
  phone: 'Customer phone number, digits only',
  idNo: 'Thai national ID (13 digits) or passport number',
  address: 'Customer address',
  dob: 'Date of birth, YYYY-MM-DD with the year exactly as printed (do not convert Buddhist years)',
  brand: 'Vehicle brand, e.g. Toyota', model: 'Vehicle model, e.g. Yaris', year: 'Vehicle model/registration year as printed',
  color: 'Vehicle colour', plate: 'Licence plate number without the province, written NN-NNNN when it is 2 + 4 digits', province: 'Province of the licence plate',
  vin: 'Chassis number / VIN (line 1 of เลขตัวถัง / Chassis No., never the engine number on line 2)', engineNo: 'Engine number (เลขเครื่องยนต์, or line 2 of the Chassis No. cell when two lines are printed)',
  insurer: 'Insurance company name exactly as printed, in Thai when printed in Thai (with บริษัท … จำกัด (มหาชน))', policyNo: 'Policy number', policyType: 'Policy class as printed (ชั้น 1, 2, 2+, 3, 3+), "พ.ร.บ." for compulsory insurance, or null if no class is printed',
  coverage: 'Sum insured / coverage amount, digits only', premium: 'Total premium, digits only, with decimals if printed',
  policyStart: 'Coverage start date, YYYY-MM-DD with the year exactly as printed', policyExpiry: 'Coverage end date, YYYY-MM-DD with the year exactly as printed',
  contractDate: 'Contract date of the insurance (วันทำสัญญาประกันภัย / วันที่ทำสัญญา, not coverage start), YYYY-MM-DD with the year exactly as printed',
  receiptAmount: 'For a payment receipt or slip: amount paid, digits only', receiptDate: 'For a payment receipt: payment date, YYYY-MM-DD with the year exactly as printed',
  payer: 'For a payment receipt: name of the payer',
  insuredName: 'Name of the insured person or company (ผู้เอาประกันภัย / ชื่อ : on พ.ร.บ.) or the vehicle owner, exactly as printed',   // v4
  bodyType: 'Vehicle body type (แบบตัวถัง) copied exactly as printed on THIS document; never a synonym or a more general word',                                    // v4
  carValue: 'Vehicle value (ราคารถยนต์ / ทุนประกันภัยรถยนต์), digits only',
  odCover: 'Own damage coverage (ความเสียหายต่อตัวรถยนต์): the amount, or "ไม่คุ้มครอง" when printed as not covered',
  tfCover: 'Theft / fire coverage (รถยนต์สูญหาย ไฟไหม้): the amount, or "ไม่คุ้มครอง" when printed as not covered',
  companyCode: 'For พ.ร.บ.: insurer short code printed with the number (3 capital letters)',
  prbNo: 'For พ.ร.บ.: the digits of the LAST segment of the policy number of THIS document (after the last /)',
  barcode: 'For พ.ร.บ.: the long number printed under/next to the barcode at the top right of THIS document, digits only',
  receiptNo: 'For พ.ร.บ.: เลขที่ of the receipt',
  vehicleCode: 'For พ.ร.บ.: รหัสรถ as printed',
  cc: 'For พ.ร.บ.: engine size in C.C. only: the FIRST number of the cell "C.C./No. of Seats/Weight" (A/B/C -> A), digits only; never the vehicle code (รหัสรถ)',
  seats: 'For พ.ร.บ.: number of seats only (the SECOND number of that cell)',
  weight: 'For พ.ร.บ.: total weight only (the THIRD number of that cell, tons)',
  taxId: 'For พ.ร.บ.: insured tax ID, digits only',
  periodTime: 'For พ.ร.บ.: start/end time of the coverage period as printed (HH.MM)',
  issueDate: 'For พ.ร.บ.: วันที่ออกกรมธรรม์/วันทำ, YYYY-MM-DD with the year as printed',
  netPremium: 'For พ.ร.บ.: เบี้ยประกันภัยสุทธิ, digits only with decimals',
  discount: 'For พ.ร.บ.: ส่วนลด, digits only with decimals',
  stamps: 'For พ.ร.บ.: อากรแสตมป์, digits only with decimals',
  vat: 'For พ.ร.บ.: ภาษีมูลค่าเพิ่ม, digits only with decimals',
  total: 'For พ.ร.บ.: เบี้ยประกันภัยรวม, digits only with decimals',
  brokerName: 'For พ.ร.บ.: broker or agent name as printed',
  brokerLicense: 'For พ.ร.บ.: broker or agent licence number as printed',
  plateText: 'The licence plate cell exactly as printed, including the province text after the number',   // v4.5.2
  branchCode: 'For พ.ร.บ.: the 5-digit branch number printed directly under the company code (e.g. under VIB), next to the policy number',   // v4.5.3
  cswText: 'For พ.ร.บ.: the cell "ขนาดเครื่องยนต์/จำนวนที่นั่ง/น้ำหนักรวม (C.C./No. of Seats/Weight)" copied exactly as printed (three numbers with /)',   // v4.5.3
};

/** v4: the folder of the vehicle file a document belongs to (see VSLOTS). */
const AI_SLOT_HELP = 'Folder for this document: 1 = voluntary car insurance policy or schedule (กรมธรรม์ประกันภัยรถยนต์, ชั้น 1/2/3); ' +
  '2 = goods-in-transit / cargo / carrier liability policy (กรมธรรม์ขนส่งสินค้า, ประกันภัยสินค้า); 3 = compulsory motor insurance (พ.ร.บ., ประกันภัยรถยนต์ภาคบังคับ); ' +
  '4 = bill, invoice or quotation (ใบวางบิล, ใบแจ้งหนี้, ใบเสนอราคา); 5.1 = vehicle registration book or its copy (สำเนาทะเบียนรถ, เล่มทะเบียน); ' +
  '5.2 = an old / previous policy (กรมธรรม์เดิม); 5.3 = photo of the car or of damage; 5.4 = bank transfer slip or payment receipt (หลักฐานการโอนเงิน, สลิป); ' +
  '5.5 = ID card, driving licence, passport, company certificate (หนังสือรับรองบริษัท) or letter of appointment / power of attorney (หนังสือแต่งตั้ง, หนังสือมอบอำนาจ); ' +
  'unknown = you cannot tell.';

/** Thai document names for file names (v3.2); the same names as DOC_NAMES in js/naming.js. */
const AI_DOC_NAMES = ['กรมธรรม์', 'บัตรประชาชน', 'ทะเบียนรถ', 'ใบขับขี่', 'หนังสือเดินทาง', 'หนังสือรับรองบริษัท', 'ภาพถ่ายรถ', 'สลิปโอนเงิน', 'ใบแจ้งหนี้', 'ใบเสร็จ'];

function aiSchema() {
  const field = { type: 'object', properties: { value: { type: ['string', 'null'] }, confidence: { type: 'number', minimum: 0, maximum: 1 } }, required: ['value', 'confidence'] };
  const props = {};
  Object.keys(AI_FIELDS).forEach(k => { props[k] = Object.assign({ description: AI_FIELDS[k] }, field); });
  return {
    type: 'object',
    properties: {
      docType: { type: 'string', enum: ['policy', 'prb', 'registration', 'id_card', 'receipt', 'other'], description: 'policy = insurance policy or schedule; prb = Thai compulsory motor insurance (พ.ร.บ.), recognised when the title is "ตารางกรมธรรม์ประกันภัยคุ้มครองผู้ประสบภัยจากรถ" (THE SCHEDULE / RECEIPT / TAX INVOICE); registration = vehicle registration book; id_card = ID card, passport or driving licence; receipt = payment receipt, transfer slip or invoice' },
      docName: { type: 'string', description: 'Short Thai name of this document. Use one of: ' + AI_DOC_NAMES.join(', ') + '. If none fits, a short Thai name of the document as it calls itself.' },
      slot: { type: 'string', enum: VFILE_SLOTS.concat(['unknown']), description: AI_SLOT_HELP },
      ptype: { type: 'string', enum: ['motor', 'nonmotor', 'prb', ''] },
      nmtype: { type: 'string', enum: ['carrier', 'cargo', 'fire', 'pa', 'liability', 'other', ''] },
      cslot: { type: 'string', enum: ['id', 'cert', ''] },
      fields: { type: 'object', properties: props, required: Object.keys(AI_FIELDS) },
    },
    required: ['docType', 'docName', 'slot', 'ptype', 'nmtype', 'cslot', 'fields'],
  };
}

const AI_PROMPT = [
  'You read Thai car-insurance documents for an insurance agency (policies, vehicle registration books, ID cards, payment receipts). Text may be Thai or English.',
  'Extract the fields of the JSON schema from the attached pages (all pages belong to ONE document).',
  'STRICT RULES:',
  'Insurance suggestions: ptype = motor for voluntary motor insurance, nonmotor for other insurance, prb for Thai compulsory motor insurance, or "" if not a policy or unclear. nmtype only when ptype = nonmotor: carrier (carrier liability), cargo (goods in transit), fire, pa (personal accident), liability (other liability), other; otherwise "".',
  'Customer document suggestion: cslot = id for a Thai ID card or passport copy of the customer; cert for a company registration certificate (หนังสือรับรองบริษัท); "" otherwise. Do not classify vehicle registration or a driving licence as a customer ID copy.',
  '1. Only return a value when it is clearly printed in the document. If a field is missing, unreadable or you are unsure what it is, return value null. NEVER guess, infer or invent data.',
  '2. Copy names, numbers and plates exactly as printed. Convert Thai digits (๐-๙) to 0-9.',
  '3. Dates: return YYYY-MM-DD but keep the YEAR NUMBER EXACTLY AS PRINTED (for example a Buddhist year 2569 stays 2569). Do not convert eras.',
  '4. confidence is 0-1: 0.9+ only when the text is sharp and unambiguous; below 0.6 when partly blurred or the label is unclear.',
  '5. The customer is the insured person / owner, never the insurance company or the agent.',
  '6. docName: the Thai name of what this document is (for example กรมธรรม์ for any insurance policy or schedule, ภาพถ่ายรถ for a photo of a car, สลิปโอนเงิน for a bank transfer slip).',
  '7. slot: the folder of this document (see its description). A พ.ร.บ. (compulsory insurance) is 3, not 1. Use unknown when you cannot tell.',
  '8. plate and vin: read them from the document itself (a photo may show the plate on the car). Never guess them.',
  '9. policyType: if a class is printed (ชั้น 1, 2, 2+, 3, 3+) return it exactly; if none is printed return null and fill odCover and tfCover from the coverage table (never guess the class). A พ.ร.บ. has no class: policyType = "พ.ร.บ.".',
  '10. Always fill bodyType (แบบตัวถัง) exactly as printed (never a synonym) and carValue when printed. insurer: the name as printed, in Thai when printed in Thai.',
  '11. The "เลขตัวถัง / Chassis No." cell often has TWO lines: line 1 = chassis/VIN, line 2 = ENGINE number. vin = line 1 only, engineNo = line 2. Never return an engine number as vin.',
  '12. plate: registration number only, written NN-NNNN when it is 2 + 4 digits. plateText: the plate cell exactly as printed (number AND the province text after it). province: ONLY the text after the number in that cell (or its short form as printed); never take it from the address.',
  '13. On a พ.ร.บ. the insured (insuredName and nameTh) is exactly the text after "ชื่อ :" on THIS document, with the same spacing (no space after บริษัท when none is printed). Never return a name that is not printed on THIS document; never the broker, agent or insurer.',
  '14. contractDate = วันทำสัญญาประกันภัย (not the coverage start). policyNo = the full number as printed with ALL its groups (on Viriyah: two groups of 5 digits, then /กธ/, then the PRB number; the FIRST group is the branch number printed under VIB, also return it as branchCode); keep every group and the Thai letters exactly. Every number (policyNo, prbNo, receiptNo, barcode) must be read from THIS document only: documents of one customer look alike and differ in single digits, so read each digit; never reuse a number from another document or from these rules.',
  '15. For a พ.ร.บ.: docType prb, slot 3, fill the พ.ร.บ. keys (companyCode … brokerLicense) and premium = total. The cell "ขนาดเครื่องยนต์/จำนวนที่นั่ง/น้ำหนักรวม (C.C./No. of Seats/Weight)" holds 3 numbers A/B/C: copy that cell exactly into cswText (the app splits it); cc = A, seats = B, weight = C; never the whole text in one field.',
].join('\n');
/** Claude has no response schema (see claudeParse), so the JSON shape is in the prompt. Built from AI_FIELDS. */
const AI_PROMPT_CLAUDE = [
  AI_PROMPT,
  '',
  'ANSWER FORMAT: Reply with ONLY one JSON object, no markdown, no code fences, no text before or after it. Shape:',
  '{"docType": "...", "docName": "...", "slot": "...", "ptype": "motor|nonmotor|prb|", "nmtype": "carrier|cargo|fire|pa|liability|other|", "cslot": "id|cert|", "fields": {"<key>": {"value": "..." or null, "confidence": 0.0-1.0}, ...}}',
  '- docType: one of policy, prb, registration, id_card, receipt, other (policy = insurance policy or schedule; ' +
  'prb = Thai compulsory motor insurance (พ.ร.บ.), recognised when the title is "ตารางกรมธรรม์ประกันภัยคุ้มครองผู้ประสบภัยจากรถ" (THE SCHEDULE / RECEIPT / TAX INVOICE); ' +
  'registration = vehicle registration book; id_card = ID card, passport or driving licence; receipt = payment receipt, transfer slip or invoice).',
  '- docName: short Thai name of this document. Use one of: ' + AI_DOC_NAMES.join(', ') + '. If none fits, a short Thai name of the document as it calls itself.',
  '- slot: one of ' + VFILE_SLOTS.concat(['unknown']).join(', ') + '. ' + AI_SLOT_HELP,
  '- fields: include EVERY key below; value null when not clearly printed:',
].concat(Object.keys(AI_FIELDS).map(k => '  ' + k + ': ' + AI_FIELDS[k])).join('\n');

const BILL_AI_FIELDS = {
  insurer: "Insurance company's full registered name exactly as printed in the header",
  insurerAddress: "Insurer's head-office address as printed in the header",
  insurerTaxId: 'Insurer tax ID, digits only',
  insuredName: 'ผู้เอาประกันภัย exactly as printed; NEVER the beneficiary / ผู้รับประโยชน์, leasing company or agent',
  insuredAddress: "The insured's address exactly as printed",
  policyNo: 'The full policy number as printed, including ALL groups',
  plate: 'Plate number only, NN-NNNN when 2 + 4 digits; null on Non-Motor',
  province: 'ONLY the province text in the plate cell, never from an address; null on Non-Motor',
  start: 'Coverage period start, YYYY-MM-DD with the YEAR EXACTLY AS PRINTED',
  end: 'Coverage period end, YYYY-MM-DD with the YEAR EXACTLY AS PRINTED',
  net: 'เบี้ยประกันภัยสุทธิ (NET premium); NEVER เบี้ยตามความคุ้มครองหลัก or premium before discounts',
  stamp: 'อากรแสตมป์ (stamp duty)',
  vat: 'ภาษีมูลค่าเพิ่ม (VAT)',
  total: 'เบี้ยประกันภัยรวม (total premium)',
};
const BILL_AI_CAPS = { insurer: 300, insurerAddress: 1500, insurerTaxId: 20, insuredName: 300,
  insuredAddress: 1500, policyNo: 200, plate: 100, province: 100, start: 10, end: 10,
  net: 15, stamp: 15, vat: 15, total: 15 };
const BILL_AI_PROMPT = [
  'Read ONE Thai insurance policy / schedule (motor, Non-Motor or พ.ร.บ.). All attached pages belong to that one policy.',
  'Return ONLY one JSON object, no markdown: {"fields":{"key":{"value":string|null,"confidence":number}}}.',
  'Include every key listed below and no other fields.',
  'STRICT RULES: Only copy clearly printed values. Missing, unreadable or uncertain values must be null. Never guess, infer, calculate or invent data.',
  'Convert Thai digits (๐-๙) to 0-9. Preserve names and addresses as printed.',
  'Dates: YYYY-MM-DD, keeping the YEAR EXACTLY AS PRINTED (2569 stays 2569). Do not convert eras.',
  'Money: digits with a dot and exactly 2 decimals, no commas or currency. Read the printed NET premium after discounts, not the premium before discounts.',
  'Confidence: 0 to 1; 0.9+ only for sharp, unambiguous text; below 0.6 for partly blurred text or unclear labels; 0 for null.',
  'Fields:',
  Object.keys(BILL_AI_FIELDS).map(k => '  ' + k + ': ' + BILL_AI_FIELDS[k]).join('\n'),
].join('\n');

function billAiSchema() {
  const props = {};
  Object.keys(BILL_AI_FIELDS).forEach(k => {
    props[k] = { type: 'object', description: BILL_AI_FIELDS[k], properties: {
      value: { type: ['string', 'null'] }, confidence: { type: 'number', minimum: 0, maximum: 1 },
    }, required: ['value', 'confidence'] };
  });
  return { type: 'object', properties: { fields: { type: 'object', properties: props, required: Object.keys(props) } }, required: ['fields'] };
}

/** Whitelist both providers before caching; no model-supplied metadata or field values enter logs. */
function billAiNormalize(o) {
  const src = o && o.fields && typeof o.fields === 'object' && !Array.isArray(o.fields) ? o.fields : {};
  const fields = {};
  Object.keys(BILL_AI_FIELDS).forEach(k => {
    const x = src[k];
    let v = x && typeof x.value === 'string' ? x.value.trim().replace(/[๐-๙]/g, d => String('๐๑๒๓๔๕๖๗๘๙'.indexOf(d))) : '';
    // Reject overlong values rather than truncating identifiers or amounts into different values.
    if (v.length > BILL_AI_CAPS[k]) v = '';
    if (/^(net|stamp|vat|total)$/.test(k) && !/^\d{1,12}(\.\d{1,2})?$/.test(v)) v = '';
    if (/^(start|end)$/.test(k) && !/^\d{4}-\d{2}-\d{2}$/.test(v)) v = '';
    if (k === 'insurerTaxId' && !/^\d+$/.test(v)) v = '';
    const c = x && (typeof x.confidence === 'number' || typeof x.confidence === 'string') ? Number(x.confidence) : 0;
    fields[k] = { value: v || null, confidence: v && isFinite(c) ? Math.min(1, Math.max(0, c)) : 0 };
  });
  return { fields: fields };
}

function billAiCacheKey(files) {
  const d = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, files.map(f => f.mime + ':' + f.data).join('|'));
  return 'bl1_' + Utilities.base64EncodeWebSafe(d).replace(/=+$/, '');
}

function aiExtract(req) { return aiReadCore(req, false); }
function billAiRead(req) { return aiReadCore(req, true); }

/** Shared transport only: legacy extraction retains its prompt, normalization, cache and logs. */
function aiReadCore(req, bill) {
  const allowGemini = req.allowGemini === true;
  const files = (req.files || []).slice(0, 8);
  if (!files.length) throw err('bad_request', 'No file');
  if (!claudeKey() && !aiKey()) throw err('ai_nokey', 'CLAUDE_API_KEY / GEMINI_API_KEY is not set in Script Properties');
  let bytes = 0;
  const parts = files.map(f => {
    const mime = String(f.mime || '');
    if (!/^(image\/(jpeg|png|webp|heic|heif)|application\/pdf)$/.test(mime)) throw err('bad_request', 'Only photos and PDF files can be read');
    bytes += String(f.data || '').length * 0.75;
    return { inline_data: { mime_type: mime, data: String(f.data || '') } };
  });
  if (bytes > AI_MAX_BYTES) throw err('too_big', 'Files are too large for reading');
  parts.push({ text: bill ? BILL_AI_PROMPT : AI_PROMPT });
  const chain = aiChain(files, allowGemini);
  const keys = { claude: claudeKey(), gemini: aiKey() };
  const payloadFor = m => m.prov === 'claude' ? claudeBody(
    files.map(f => f.mime === 'application/pdf'
      ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: String(f.data || '') } }
      : { type: 'image', source: { type: 'base64', media_type: String(f.mime), data: String(f.data || '') } })
      .concat([{ type: 'text', text: bill ? BILL_AI_PROMPT : AI_PROMPT_CLAUDE }])
  ) : JSON.stringify({
    contents: [{ role: 'user', parts }],
    generationConfig: { responseMimeType: 'application/json', responseJsonSchema: bill ? billAiSchema() : aiSchema(), thinkingConfig: { thinkingLevel: m.think } },
  });

  const t0 = Date.now(), attempts = [];
  const cache = CacheService.getScriptCache(), ck = bill ? billAiCacheKey(files) : aiCacheKey(files);
  let last = null;   // last error: { busy, code, msg }
  let mine = false;  // this request runs provider calls (and must clear the "running" mark)
  try {
    // 1) same files read in the last 10 minutes (for example the app gave up waiting): answer at once
    const hit = aiCached(cache, ck);
    if (hit) { attempts.push({ prov: hit.prov || 'gemini', model: hit.model, status: 'cache', ms: 0 }); return Object.assign(hit, { cached: true }); }
    // 2) the same files are being read right now by an earlier request: wait for that result instead of asking Google again
    if (cache.get(ck + ':run')) {
      while (Date.now() - t0 < AI_JOIN_MS && cache.get(ck + ':run')) {
        Utilities.sleep(3000);
        const r = aiCached(cache, ck);
        if (r) { attempts.push({ prov: r.prov || 'gemini', model: r.model, status: 'joined', ms: Date.now() - t0 }); return Object.assign(r, { cached: true }); }
      }
      const r = aiCached(cache, ck);
      if (r) { attempts.push({ prov: r.prov || 'gemini', model: r.model, status: 'joined', ms: Date.now() - t0 }); return Object.assign(r, { cached: true }); }
      if (Date.now() - t0 >= AI_JOIN_MS - 5000) throw err('ai_busy', 'Google AI is busy right now');
    }
    if (!chain.length) throw err('claude_failed', !claudeKey() ? 'Claude is not configured' : 'Claude cannot read this file type');
    // 3) ask Claude, then Gemini only if allowed (aiChain); the clock starts now
    cache.put(ck + ':run', '1', 360);
    mine = true;
    const t1 = Date.now();
    const left = () => AI_BUDGET_MS - (Date.now() - t1);
    let fatal = null;   // a bad key of one provider: remembered, the next provider is still tried
    let busy = false;   // any attempt was busy (429/5xx/timeout)
    for (const m of chain) {
      if (fatal && fatal.prov === m.prov) continue;   // same provider, same bad key
      const payload = payloadFor(m), key = keys[m.prov];
      for (let i = 0; i < AI_TRIES_PER_MODEL; i++) {
        if (i > 0) {
          const wait = Math.round(AI_BACKOFF_MS[Math.min(i - 1, AI_BACKOFF_MS.length - 1)] * (0.7 + Math.random() * 0.6));   // jitter
          if (left() - wait < AI_MIN_LEFT_MS) break;
          Utilities.sleep(wait);
        }
        if (left() < AI_MIN_LEFT_MS) break;
        const r = aiAttempt(m, payload, key, bill ? billAiNormalize : null);
        attempts.push({ prov: m.prov, model: m.id, status: r.status, ms: r.ms, tokens: r.tokens || 0 });
        if (r.out) {
          const slot = VFILE_SLOTS.indexOf(String(r.out.slot || '')) >= 0 ? String(r.out.slot) : '';
          const res = bill ? Object.assign(billAiNormalize(r.out), { prov: m.prov, model: m.id })
            : Object.assign({ docType: r.out.docType || 'other', docName: String(r.out.docName || '').slice(0, 60), slot: slot, fields: r.out.fields || {}, prov: m.prov, model: m.id, tries: attempts.length }, aiSuggestions(r.out));
          try { cache.put(ck + ':res', JSON.stringify(res), AI_CACHE_S); } catch (e) { }   // kept even if the app stopped waiting
          return res;
        }
        last = r;
        if (r.busy) busy = true;
        if (r.fatal) { fatal = { prov: m.prov, code: r.fatal, msg: r.msg }; break; }   // bad key: skip this provider's other models
        if (!r.retry) break;                      // this model refused the request: try the next model
        if (r.ms > AI_SLOW_MS) break;             // overloaded and slow: switch model instead of waiting again
      }
      if (left() < AI_MIN_LEFT_MS) break;
    }
    if (!allowGemini) throw err('claude_failed', (last && last.msg) || 'Claude could not read this document');
    if (busy) throw err('ai_busy', 'The AI is busy right now');
    if (fatal && last && last.fatal) throw err(fatal.code, fatal.msg);   // every provider tried had a bad key
    throw err('ai_error', (last && last.msg) || 'The AI could not read this document');
  } catch (e) {
    if (e.code === 'claude_failed') attempts.push({ prov: 'claude', model: CLAUDE_MODEL, status: 'claude_failed', ms: Date.now() - t0 });
    throw e;
  } finally {
    if (mine) try { cache.remove(ck + ':run'); } catch (e) { }
    const base = { at: new Date().toISOString(), files: files.length, kb: Math.round(bytes / 1024), allowGemini };
    if (bill) base.kind = 'bill';
    aiLog(attempts.map((a, i) => Object.assign({}, base, a, { try: i + 1, of: attempts.length, totalMs: Date.now() - t0 })));
  }
}

/** Cache key for a set of files: SHA-256 of their types and contents (the hash is not logged). */
function aiCacheKey(files) {
  const d = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, files.map(f => f.mime + ':' + f.data).join('|'));
  return 'ai8_' + Utilities.base64EncodeWebSafe(d).replace(/=+$/, '');   // v5.3 insurance/customer document suggestions
}
function aiCached(cache, ck) {
  try { const v = cache.get(ck + ':res'); return v ? JSON.parse(v) : null; } catch (e) { return null; }
}

/**
 * One request to one model. Returns { out } on success, otherwise
 * { status, retry, busy, fatal?, msg }. retry/busy = 429, 500, 503, 504, timeout or network error.
 */
function aiAttempt(m, payload, key, normalize) {
  return m.prov === 'claude' ? claudeAttempt(m, payload, key, normalize) : geminiAttempt(m, payload, key);
}

/** One request to Claude (Messages API). Same return shape as geminiAttempt. */
function claudeAttempt(m, payload, key, normalize) {
  const t = Date.now();
  let res;
  try {
    res = UrlFetchApp.fetch(CLAUDE_URL, {
      method: 'post', contentType: 'application/json', payload: payload, muteHttpExceptions: true,
      headers: { 'x-api-key': key, 'anthropic-version': CLAUDE_API_VERSION },
    });
  } catch (e) {
    return { status: /time/i.test(String(e)) ? 'timeout' : 'neterr', ms: Date.now() - t, retry: true, busy: true, msg: 'AI service did not answer' };
  }
  const code = res.getResponseCode(), ms = Date.now() - t;
  if (code === 200) {
    let j, out;
    try { j = JSON.parse(res.getContentText()); } catch (e) { return { status: 'badjson', ms: ms, retry: false, msg: 'The AI answer was not valid' }; }
    const u = j.usage || {}, tokens = (u.input_tokens || 0) + (u.output_tokens || 0);
    if (j.stop_reason === 'refusal') return { status: 'refusal', ms: ms, tokens: tokens, retry: false, msg: 'The AI could not read this document' };
    if (j.stop_reason === 'max_tokens') return { status: 'maxtokens', ms: ms, tokens: tokens, retry: false, msg: 'The AI could not read this document' };
    const text = (j.content || []).filter(b => b.type === 'text').map(b => b.text || '').join('');
    if (!text) return { status: 'empty', ms: ms, tokens: tokens, retry: false, msg: 'The AI could not read this document' };
    out = claudeParse(text);
    if (!out) return { status: 'badjson', ms: ms, tokens: tokens, retry: false, msg: 'The AI answer was not valid' };   // -> Gemini
    return { status: 'ok', ms: ms, tokens: tokens, out: (normalize || claudeNormalize)(out) };
  }
  const status = 'http' + code;
  // 529 = Anthropic overloaded
  if (code === 429 || code === 500 || code === 502 || code === 503 || code === 504 || code === 529) return { status: status, ms: ms, retry: true, busy: true, msg: 'AI service busy (' + code + ')' };
  // detail = Anthropic's error text, shown only by aiModelsCheck in the editor (never put in AI_LOG)
  const detail = String(res.getContentText()).slice(0, 300);
  if (code === 401 || code === 403) return { status: status, ms: ms, fatal: 'ai_nokey', msg: 'The Claude API key is not valid', detail: detail };
  return { status: status, ms: ms, retry: false, msg: 'AI request rejected (' + code + ')', detail: detail };   // e.g. 400 no credit / bad request -> Gemini
}

/** One request to one Gemini model. */
function geminiAttempt(m, payload, key) {
  const t = Date.now();
  let res;
  try {
    res = UrlFetchApp.fetch(GEMINI_URL + m.id + ':generateContent', {
      method: 'post', contentType: 'application/json', payload: payload, muteHttpExceptions: true,
      headers: { 'x-goog-api-key': key },
    });
  } catch (e) {   // timeout or network problem inside Google
    return { status: /time/i.test(String(e)) ? 'timeout' : 'neterr', ms: Date.now() - t, retry: true, busy: true, msg: 'AI service did not answer' };
  }
  const code = res.getResponseCode(), ms = Date.now() - t;
  if (code === 200) {
    let j, out, tokens = 0;
    try { j = JSON.parse(res.getContentText()); } catch (e) { return { status: 'badjson', ms: ms, retry: false, msg: 'The AI answer was not valid' }; }
    tokens = (j.usageMetadata && j.usageMetadata.totalTokenCount) || 0;
    const c = (j.candidates || [])[0];
    const text = c && c.content && (c.content.parts || []).map(p => p.text || '').join('');
    if (!text) return { status: 'empty', ms: ms, tokens: tokens, retry: false, msg: 'The AI could not read this document' };
    try { out = JSON.parse(text); } catch (e) { return { status: 'badjson', ms: ms, tokens: tokens, retry: false, msg: 'The AI answer was not valid' }; }
    return { status: 'ok', ms: ms, tokens: tokens, out: out };
  }
  const status = 'http' + code;
  if (code === 429 || code === 500 || code === 503 || code === 504) return { status: status, ms: ms, retry: true, busy: true, msg: 'AI service busy (' + code + ')' };
  const text = String(res.getContentText()).slice(0, 300);
  if ((code === 400 || code === 401 || code === 403) && /API key/i.test(text)) return { status: status, ms: ms, fatal: 'ai_nokey', msg: 'The Gemini API key is not valid' };
  return { status: status, ms: ms, retry: false, msg: 'AI request rejected (' + code + ')' };   // e.g. 404: model not available -> next model
}

/** Usage log without any customer data. Script properties hold max 9 KB, so the oldest entries are dropped to fit. */
function aiLog(entries) {
  entries = [].concat(entries || []);
  if (!entries.length) return;
  try {
    for (const e of entries) console.log('ai ' + JSON.stringify(e));
    withLock(() => {
      const p = PropertiesService.getScriptProperties();
      let log = [];
      try { log = JSON.parse(p.getProperty('AI_LOG') || '[]'); } catch (e) { }
      log = log.concat(entries).slice(-200);
      let s = JSON.stringify(log);
      while (s.length > 8500 && log.length > 1) { log = log.slice(Math.ceil(log.length / 10)); s = JSON.stringify(log); }
      p.setProperty('AI_LOG', s);
    });
  } catch (e) { }
}

/* ============================ daily expiry e-mail (optional) ============================ */

/** Run once from the editor to turn ON the daily e-mail (08:00 Bangkok time). */
function enableDailyDigest() {
  disableDailyDigest();
  ScriptApp.newTrigger('dailyExpiryDigest').timeBased().everyDays(1).atHour(8).inTimezone('Asia/Bangkok').create();
  console.log('Daily expiry e-mail is ON. It goes to ' + ownerEmail());
}
/** Run once from the editor to turn the daily e-mail OFF. */
function disableDailyDigest() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'dailyExpiryDigest').forEach(t => ScriptApp.deleteTrigger(t));
}
/** Sends the owner a list of policies that expire in the next 30 days (and ones expired in the last 7). */
function dailyExpiryDigest() {
  const root = rootId();
  const customers = listAll("'" + root + "' in parents and mimeType='" + FOLDER + "' and trashed=false and appProperties has { key='bimeyar' and value='item' }").map(toCustomer);
  const today = Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd');
  const day = iso => Math.round((new Date(iso + 'T12:00:00Z') - new Date(today + 'T12:00:00Z')) / 864e5);
  // v4: one row per vehicle (its latest month), plus the old single plate of customers that have no vehicle with that plate yet
  const ids = {};
  customers.forEach(c => { ids[c.id] = c; });
  const latest = {};
  vehicleTree(ids).vehicles.forEach(v => { const k = v.customerId + '|' + plateKey(v.plate); if (!latest[k] || v.ym > latest[k].ym) latest[k] = v; });
  const off = lapseMail(ids);   // v6.2 "not renewed" leaves this e-mail too
  const items = Object.keys(latest).map(k => latest[k]).filter(v => v.policyExpiry && !off(v.customerId, v)).map(v => ({ c: { name: ids[v.customerId].name, phone: ids[v.customerId].phone, plate: v.plate, policyExpiry: v.policyExpiry } }));
  customers.forEach(c => { if (!c.legacyHidden && c.policyExpiry && !latest[c.id + '|' + plateKey(c.plate)] && !off(c.id, Object.assign({}, c, { id: 'L:' + c.id }))) items.push({ c }); });
  const rows = items.map(x => ({ c: x.c, d: day(x.c.policyExpiry) })).filter(x => x.d <= 30 && x.d >= -7).sort((a, b) => a.d - b.d);
  if (!rows.length) return;
  const esc = s => String(s || '').replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
  const html = '<p>Policies expiring in the next 30 days (' + rows.length + '):</p><table cellpadding="6" style="border-collapse:collapse;font-family:sans-serif;font-size:14px">' +
    rows.map(x => '<tr style="border-bottom:1px solid #eee"><td><b>' + esc(x.c.name) + '</b></td><td>' + esc(x.c.plate) + '</td><td>' + esc(x.c.phone) + '</td><td>' + dmy(x.c.policyExpiry) + '</td><td>' +
      (x.d < 0 ? 'expired ' + (-x.d) + ' d ago' : x.d === 0 ? 'today' : 'in ' + x.d + ' d') + '</td></tr>').join('') + '</table><p><a href="https://ghosmali22-prog.github.io/bimeyar/">Open Bimeyar</a></p>';
  MailApp.sendEmail({ to: ownerEmail(), subject: 'Bimeyar: ' + rows.length + ' policies expiring soon', htmlBody: html });
}

/* ============================ misc ============================ */

/** Trims and limits text. Line breaks are kept only for multi-line fields (address, bank, notes...). */
const MULTI = { 300: 1, 500: 1, 600: 1, 2000: 1 };
function clean(s, max) {
  const re = MULTI[max] ? /[\u0000-\u0009\u000b-\u001f]/g : /[\u0000-\u001f]/g;
  return String(s == null ? '' : s).replace(/\r\n?/g, '\n').replace(re, ' ').trim().slice(0, max);
}
function type(t) { return ['policy', 'car', 'id', 'claim', 'payment', 'other'].indexOf(t) >= 0 ? t : 'other'; }
/**
 * v5.2 optional insurance type of a file (additive tags; files without them get their type from their folder in the
 * app). ptype = motor | nonmotor | prb, nmtype = kind of Non-Motor policy. Anything else = '' (tag not written).
 */
const PTYPES = ['motor', 'nonmotor', 'prb'];
const NMTYPES = ['carrier', 'cargo', 'fire', 'pa', 'liability', 'other'];
function ptypeOf(v) { return PTYPES.indexOf(v) >= 0 ? v : ''; }
function nmtypeOf(v) { return NMTYPES.indexOf(v) >= 0 ? v : ''; }
function date(d) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d || '')) return '';
  const x = new Date(d + 'T12:00:00Z');
  return isNaN(x) || x.toISOString().slice(0, 10) !== d ? '' : d;
}
function err(code, msg) { const e = new Error(msg); e.code = code; return e; }
let lockDepth = 0;
function withLock(fn) {
  if (lockDepth) return fn();
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  lockDepth++;
  try { return fn(); } finally { lockDepth--; lock.releaseLock(); }
}
function json(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function fail(code, message, extra) { return json(Object.assign({ ok: false, error: code, message }, extra || {})); }

/** Run once from the editor to grant access (Drive, Docs, e-mail, triggers) and create the Bimeyar folder. */
function setup() {
  const id = rootId();
  console.log('Owner: ' + ownerEmail() + ' | Bimeyar folder: https://drive.google.com/drive/folders/' + id);
  console.log('Claude key set: ' + (claudeKey() ? 'yes (model ' + CLAUDE_MODEL + ')' : 'NO - add CLAUDE_API_KEY in Project Settings > Script properties'));
  console.log('Gemini key set (fallback): ' + (aiKey() ? 'yes' : 'NO - add GEMINI_API_KEY in Project Settings > Script properties'));
  // touch the Docs service so the editor asks for the new permission
  try { DocumentApp.getActiveDocument(); } catch (e) { }
}

/**
 * Run from the editor: sends a one-line test sentence (no customer data) to every model in AI_MODELS
 * and prints status and time for each. Shows which models work and which are busy right now.
 */
function aiModelsCheck() {
  const ck = claudeKey();
  if (!ck) console.log('CLAUDE_API_KEY is not set (Gemini is used)');
  else {
    // the same request, prompt, parsing and normalizing as aiExtract, with no document attached (no customer data)
    const r = claudeAttempt({ prov: 'claude', id: CLAUDE_MODEL }, claudeBody([
      { type: 'text', text: 'TEST ONLY: no document is attached. Follow the answer format, with docType other, slot unknown and every value null.\n\n' + AI_PROMPT_CLAUDE },
    ]), ck);
    console.log(CLAUDE_MODEL + ' (Claude, effort ' + CLAUDE_EFFORT + '): ' + r.status + ' in ' + r.ms + ' ms' +
      (r.out ? ' | parsed: docType ' + r.out.docType + ', slot ' + r.out.slot + ', ' + Object.keys(r.out.fields).length + ' fields' : '') +
      (r.detail ? ' | ' + r.detail : ''));
  }
  const key = aiKey();
  if (!key) return console.log('GEMINI_API_KEY is not set');
  for (const m of AI_MODELS) {
    const payload = JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: 'Reply with the JSON {"ok": true}.' }] }],
      generationConfig: { responseMimeType: 'application/json', thinkingConfig: { thinkingLevel: m.think } },
    });
    const r = aiAttempt(m, payload, key);
    console.log(m.id + ' (thinking ' + m.think + '): ' + r.status + ' in ' + r.ms + ' ms');
  }
}

/** Run from the editor: dry-run report of the sub-folder migration (writes nothing). */
function migrationDryRun() {
  let from = 0, tot = { customers: 0, create: 0, adopt: 0, loose: 0 };
  do {
    const r = ACTIONS.migrateFolders.run({ dryRun: true, from, limit: 80 });
    r.rows.forEach(x => { tot.customers++; tot.create += x.create.length; tot.adopt += x.adopt.length; tot.loose += x.loose; if (x.create.length || x.adopt.length) console.log(x.name + ': create ' + x.create.join(', ') + (x.adopt.length ? ' | adopt ' + x.adopt.join(', ') : '') + ' | loose files ' + x.loose); });
    from = r.next;
  } while (from !== null);
  console.log('DRY RUN. Customers: ' + tot.customers + ', folders to create: ' + tot.create + ', to adopt: ' + tot.adopt + ', loose files (will stay where they are): ' + tot.loose);
}

/* Billing settings: data stored only in the dedicated Drive file. */
// Pure billing settings. Keep the cleaner in sync with billSetClean in Code.gs.
function billSetDefaults() {
  return { rev: 0, banks: [], issuer: {
    // Public repo: no personal / licence / phone data in code; entered once in Settings (stored in Drive).
    name: 'RICH INSURANCE', person: '', licence: '', phone: '', signer: '',
  }, vatRate: 7, creditDays: 30, reminderDays: 3, maxInst: 6,
  insurers: [{ id: 'viriyah', name: 'บริษัท วิริยะประกันภัย จำกัด (มหาชน)',
    aliases: ['Viriyah Insurance'],
    address: '121/28, 121/65 อาคารอาร์ เอส ทาวเวอร์ ถ.รัชดาภิเษก แขวงดินแดง เขตดินแดง กรุงเทพฯ 10400', taxId: '0107555000139' }] };
}

const BILL_SET_BANK_FIELDS = { label: 60, bank: 100, name: 120, no: 40, card: 40, promptpay: 40, note: 200 };
const billSetObject = x => x && typeof x === 'object' && !Array.isArray(x) ? x : {};
const billSetString = (x, cap) => (typeof x === 'string' ? x : typeof x === 'number' && Number.isFinite(x) ? String(x) : '').replace(/[\u0000-\u001f\u007f-\u009f]/g, '').trim().slice(0, cap);
const billSetFields = (x, caps) => Object.fromEntries(Object.entries(caps).map(([k, cap]) => [k, billSetString(billSetObject(x)[k], cap)]));
function billSetIds(rows, prefix) {
  const used = new Set(), reserved = new Set(rows.map(r => r.id).filter(id => typeof id === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(id)));
  let n = 0;
  return rows.map(r => {
    let id = r.id;
    if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,40}$/.test(id) || used.has(id)) {
      do { id = prefix + (++n); } while (used.has(id) || reserved.has(id));
    }
    used.add(id);
    return { ...r, id };
  });
}

function billSetClean(x) {
  x = billSetObject(x);
  const out = billSetDefaults();
  out.rev = Number.isSafeInteger(x.rev) && x.rev >= 0 ? x.rev : 0;
  out.banks = billSetIds((Array.isArray(x.banks) ? x.banks : []).map(b => ({ ...billSetFields(b, BILL_SET_BANK_FIELDS), id: billSetObject(b).id, def: billSetObject(b).def === true }))
    .filter(b => b.label || b.bank || b.no).slice(0, 20), 'bank_');
  const selected = Math.max(0, out.banks.findIndex(b => b.def));
  out.banks.forEach((b, i) => { b.def = i === selected; });
  for (const k of Object.keys(out.issuer)) {
    if (Object.prototype.hasOwnProperty.call(billSetObject(x.issuer), k)) out.issuer[k] = billSetString(x.issuer[k], 160);
  }
  for (const [k, min, max, decimals] of [['vatRate', 0, 30, 2], ['creditDays', 0, 365, 0], ['reminderDays', 0, 60, 0], ['maxInst', 1, 6, 0]]) {
    const raw = x[k], n = (typeof raw === 'number' || typeof raw === 'string' && raw.trim() !== '') ? Number(raw) : NaN;
    if (Number.isFinite(n) && n >= min && n <= max) out[k] = Math.round(n * 10 ** decimals) / 10 ** decimals;
  }
  if (Array.isArray(x.insurers)) out.insurers = billSetIds(x.insurers.map(r => ({ ...billSetFields(r, { name: 160, address: 300, taxId: 20 }), id: billSetObject(r).id }))
    .filter(r => r.name).slice(0, 60), 'insurer_');
  // Optional aliases; old settings without the field remain valid.
  if (Array.isArray(x.insurers)) x.insurers.filter(r => billSetString(billSetObject(r).name, 160)).slice(0, 60).forEach((r, i) => {
    if (!Object.prototype.hasOwnProperty.call(billSetObject(r), 'aliases')) return;
    const a = Array.isArray(r.aliases) ? r.aliases : typeof r.aliases === 'string' ? r.aliases.split(/[|\n]/) : [];
    out.insurers[i].aliases = [...new Set(a.map(v => billSetString(v, 160)).filter(Boolean))].slice(0, 20);
  });
  return out;
}


function billSetDir(create, rootGiven) {
  const root = rootGiven || prbAppRoot();
  if (!root) return '';
  const app = appChild(root, 'app', '_app', create);
  return app ? appChild(app, 'bills', 'bills', create) : '';
}
function billSetFile(dir) {
  if (!dir) return null;
  return listAll("'" + dir + "' in parents and " + tagQuery('billset'))
    .filter(f => f.mimeType !== FOLDER)
    .sort((a, b) => String(a.createdTime).localeCompare(String(b.createdTime)) || String(a.id).localeCompare(String(b.id)))[0] || null;
}
function billSetRead(file) {
  if (!file) return null;
  try {
    const value = JSON.parse(DriveApp.getFileById(file.id).getBlob().getDataAsString('UTF-8'));
    if (!value || typeof value !== 'object' || Array.isArray(value) || !Number.isSafeInteger(value.rev) || value.rev < 0) throw new Error();
    return billSetClean(value);
  } catch (e) { throw err('server', 'Cannot read bill settings'); }
}

/* Personal billing layouts; pure cleaners mirror js/billlayout.js. */
// Pure layout data. Keep the matching billLay* cleaners in Code.gs in sync.
const BILL_LAY_TYPES = Object.freeze(['full', 'inst', 'part']);
const BILL_LAY_BLOCKS = Object.freeze(['logo', 'title', 'customer', 'docinfo', 'insurer', 'table', 'instbox', 'summary', 'total', 'notes', 'bank', 'issuer', 'sign_left', 'sign_right']);
function billLayEmpty() { return { pos: {}, text: {}, hidden: [] }; }
// Descriptors avoid invoking accessors or reading anything from a prototype.
function billLayOwn(x, k) {
  try {
    const d = x && typeof x === 'object' ? Object.getOwnPropertyDescriptor(x, k) : undefined;
    return d && Object.prototype.hasOwnProperty.call(d, 'value') ? d.value : undefined;
  }
  catch { return undefined; }
}
function billLayKeys(x) { try { return x && typeof x === 'object' ? Object.keys(x) : []; } catch { return []; } }
function billLayNumber(x, fallback) {
  const n = typeof x === 'number' || typeof x === 'string' && x.trim() !== '' ? Number(x) : NaN;
  return Number.isFinite(n) ? n : fallback;
}
function billLayTextKey(k) { return typeof k === 'string' && /^[a-z0-9_.]{1,30}$/.test(k) && !['__proto__', 'constructor', 'prototype'].includes(k); }
function billLayClean(x) {
  const out = billLayEmpty(), pos = billLayOwn(x, 'pos'), text = billLayOwn(x, 'text'), hidden = billLayOwn(x, 'hidden');
  for (const b of BILL_LAY_BLOCKS) {
    const p = billLayOwn(pos, b);
    const v = { x: Math.round(Math.min(1200, Math.max(-1200, billLayNumber(billLayOwn(p, 'x'), 0)))) || 0,
      y: Math.round(Math.min(1200, Math.max(-1200, billLayNumber(billLayOwn(p, 'y'), 0)))) || 0,
      s: Math.round(Math.min(3, Math.max(0.3, billLayNumber(billLayOwn(p, 's'), 1))) * 100) / 100 };
    if (v.x || v.y || v.s !== 1) out.pos[b] = v;
  }
  let count = 0;
  for (const k of billLayKeys(text).sort()) {
    const v = billLayOwn(text, k);
    if (!billLayTextKey(k) || typeof v !== 'string') continue;
    out.text[k] = v.replace(/\r\n|[\r\n]/g, ' ').replace(/[\u0000-\u001f\u007f-\u009f]/g, '').slice(0, 300);
    if (++count === 80) break;
  }
  const selected = new Set();
  // Enumerate own indexes so sparse arrays cannot pick up inherited values.
  for (const k of billLayKeys(hidden)) if (/^(0|[1-9][0-9]*)$/.test(k)) {
    const b = billLayOwn(hidden, k);
    if (BILL_LAY_BLOCKS.includes(b)) selected.add(b);
  }
  out.hidden = BILL_LAY_BLOCKS.filter(b => selected.has(b));
  return out;
}
function billLayCleanAll(x) { return Object.fromEntries(BILL_LAY_TYPES.map(t => [t, billLayClean(billLayOwn(x, t))])); }

function billLayFiles(dir, uh) {
  return dir ? listAll("'" + dir + "' in parents and " + tagQuery('billlay'))
    .filter(f => f.mimeType !== FOLDER && tagOf(f, 'uh') === uh)
    .sort((a, b) => String(a.createdTime).localeCompare(String(b.createdTime)) || String(a.id).localeCompare(String(b.id))) : [];
}
function billLayRead(file) {
  if (!file) return billLayCleanAll(null);
  try {
    const value = JSON.parse(DriveApp.getFileById(file.id).getBlob().getDataAsString('UTF-8'));
    if (!value || typeof value !== 'object' || Array.isArray(value) ||
        BILL_LAY_TYPES.some(t => !value[t] || typeof value[t] !== 'object' || Array.isArray(value[t]))) throw new Error();
    return billLayCleanAll(value);
  } catch (e) { throw err('server', 'Cannot read bill layouts'); }
}
function billLayTrash(email) {
  withLock(() => { billLayFiles(billSetDir(false), bgHash(email)).forEach(f => softTag(f.id)); });
}

/* Bill records and PDFs (v2): independent numbering, integer satang arithmetic. */
function isInvKind(ap) { return !!ap && (ap.kind === 'invoice' || ap.kind === 'bill'); }
const blLatinDigits = s => String(s ?? '').replace(/[\u0e50-\u0e59\u06f0-\u06f9\u0660-\u0669]/g, d => {
  for (const start of [0x0e50, 0x06f0, 0x0660]) { const i = d.charCodeAt(0) - start; if (i >= 0 && i < 10) return String(i); }
  return d;
});
const blBad = (key = 'bill.badAmount') => { throw err('bad_request', key); };
const blSafe = n => { if (!Number.isSafeInteger(n)) blBad(); return n; };
const blAmount = n => blSafe(n);
const blPositive = n => { const v = blAmount(n); if (v < 0) blBad(); return v; };
const blSum = values => values.reduce((s, v) => blSafe(s + blAmount(v)), 0);
// Subtract the remainder before division: a rounded floating quotient can cross an integer boundary.
const blDiv = (n, d) => {
  blPositive(n); blPositive(d); if (!d) blBad();
  return blSafe(blSafe(n - blSafe(n % d)) / d);
};
const blHalfUp = (n, d) => {
  const q = blDiv(n, d), r = blSafe(n % d);
  const half = blSafe(blDiv(d, 2) + blSafe(d % 2));
  return blSafe(q + (r >= half ? 1 : 0));
};

// Expand numeric scientific notation as a blDecimal string; never multiply money as floats.
function blDecimal(v) {
  if (typeof v !== 'string' && typeof v !== 'number') blBad();
  let s = blLatinDigits(v).replace(/[\s฿]/g, '');
  if (typeof v === 'number' && /e/i.test(s)) {
    const m = s.match(/^(\d+)(?:\.(\d+))?e([+-]?\d+)$/i);
    if (!m) blBad();
    const digits = m[1] + (m[2] || ''), point = blSafe(m[1].length + blSafe(Number(m[3])));
    s = point <= 0 ? '0.' + '0'.repeat(-point) + digits
      : point >= digits.length ? digits + '0'.repeat(point - digits.length)
        : digits.slice(0, point) + '.' + digits.slice(point);
  }
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d*)?$|^\.\d+$/.test(s)) blBad();
  const [whole, fraction = ''] = s.replace(/,/g, '').split('.');
  return [whole || '0', fraction];
}

// Only the first three fractional digits affect half-up rounding to integer hundredths.
function blHundredths(whole, fraction) {
  let n = 0;
  for (const digit of whole + fraction.padEnd(2, '0').slice(0, 2)) {
    n = blSafe(blSafe(n * 10) + blSafe(Number(digit)));
  }
  return blSafe(n + (fraction.length > 2 && fraction[2] >= '5' ? 1 : 0));
}
function blToSatang(v) {
  if (v == null || (typeof v === 'string' && !v.trim())) return null;
  return blHundredths(...blDecimal(v));
}

const blStampOf = net => {
  const q = blDiv(net, 25000), r = blSafe(net % 25000);
  return blSafe(blSafe(q + (r ? 1 : 0)) * 100);
};
function blVatOf(net, stamp, ratePercent = 7) {
  const [whole, fraction] = blDecimal(ratePercent);
  if (fraction.replace(/0+$/, '').length > 2) blBad();
  const bp = blHundredths(whole, fraction), base = blSafe(blPositive(net) + blPositive(stamp));
  return blHalfUp(blSafe(base * bp), 10000);
}
const blWhtOf = (net, stamp) => blVatOf(net, stamp, 1);

/** Printed amounts win. Each formula uses the selected amounts of its dependencies. */
function blRowCalc(row, { company = false, vatRate = 7 } = {}) {
  const warn = [], typedNet = blToSatang(row.net), net = typedNet ?? 0;
  if (typedNet == null) warn.push({ f: 'net' });
  const choose = (f, calc) => {
    const got = blToSatang(row[f]);
    if (got != null && got !== calc) warn.push({ f, got, calc });
    return got ?? calc;
  };
  const stamp = choose('stamp', blStampOf(net)), vat = choose('vat', blVatOf(net, stamp, vatRate));
  const total = choose('total', blSum([net, stamp, vat]));
  const wht = company ? choose('wht', blWhtOf(net, stamp)) : 0;
  const calc = blSum([total, -wht]), final = blToSatang(row.final), payable = final ?? calc;
  if (final != null && final > calc) warn.push({ f: 'final', got: final, calc });
  return { net, stamp, vat, total, wht, payable, discounted: payable < calc, warn };
}
function blTotals(rows, opt) {
  const out = { rows: rows.map(row => blRowCalc(row, opt)) };
  for (const f of ['net', 'stamp', 'vat', 'total', 'wht', 'payable']) out[f] = blSum(out.rows.map(row => row[f]));
  return out;
}

function billMoney(v) {
  const s = clean(v, 200).replace(/,/g, '');
  return /^-?\d{1,12}(\.\d{1,2})?$/.test(s) ? s : '';
}
function billClean(x) {
  x = billSetObject(x);
  const fields = (o, caps) => Object.fromEntries(Object.entries(caps).map(([k, cap]) => [k, clean(billSetObject(o)[k], cap)]));
  const rec = { v: 2, customerId: clean(x.customerId, 80), company: x.company === true,
    issue: date(x.issue) || Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd'), due: date(x.due),
    vatRate: billLayNumber(x.vatRate, 7), cust: fields(x.cust, { name: 160, address: 400 }),
    insurer: fields(x.insurer, { name: 160, address: 400, taxId: 200 }),
    rows: (Array.isArray(x.rows) ? x.rows : []).slice(0, 200).map(r => {
      r = billSetObject(r);
      const row = fields(r, { vehicleId: 80, plate: 200, policyNo: 200, insurer: 160 });
      for (const k of ['start', 'end']) row[k] = date(r[k]);
      for (const k of ['net', 'stamp', 'vat', 'total', 'wht', 'final']) row[k] = billMoney(r[k]);
      return row;
    }), n: Number(x.n == null ? 1 : x.n),
    inst: (Array.isArray(x.inst) ? x.inst : []).slice(0, 6).map(r => ({ due: date(billSetObject(r).due), pay: billMoney(billSetObject(r).pay) })),
    part: {}, bank: fields(x.bank, { id: 200, label: 160, bank: 160, name: 160, no: 200, card: 200, promptpay: 200, note: 200 }),
    issuer: fields(x.issuer, { name: 160, person: 160, licence: 200, phone: 200, signer: 160 }), layouts: {}, prb: false };
  if (!rec.cust.name || !rec.rows.length || rec.vatRate < 0 || rec.vatRate > 30 || !Number.isInteger(rec.n) || rec.n < 1 || rec.n > 6) throw err('bad_request', 'Invalid bill');
  for (let k = 1; k <= 6; k++) {
    const p = billSetObject(billSetObject(x.part)[k]);
    rec.part[k] = { issue: date(p.issue), paid: billMoney(p.paid), left: billMoney(p.left) };
  }
  for (const type of BILL_LAY_TYPES) {
    const input = billLayOwn(x.layouts, type), layout = billLayClean(input);
    // Saved copies allow 400 characters per label; settings retain their existing 300-character cap.
    for (const k of Object.keys(layout.text)) layout.text[k] = clean(billLayOwn(billLayOwn(input, 'text'), k), 400);
    rec.layouts[type] = layout;
  }
  const src = billSrcClean(x.src);
  if (src.length) rec.src = src;   // v6.2 optional; a bill without it is saved exactly as before
  const totals = blTotals(rec.rows, rec);
  rec.t = Object.fromEntries(['net', 'stamp', 'vat', 'total', 'wht', 'payable'].map(k => [k, totals[k]]));
  rec.dues = rec.n > 1 ? Array.from({ length: rec.n }, (_, i) => rec.inst[i] ? rec.inst[i].due : '') : [rec.due];
  billJson(rec, 400 * 1024);
  return rec;
}
function billJson(value, cap) {
  const json = JSON.stringify(value);
  if (Utilities.newBlob(json).getBytes().length > cap) throw err('bad_request', 'Bill is too large');
  return json;
}
function billSummary(rec) {
  const paid = rec.paid || {}, count = Array.from({ length: rec.n }, (_, i) => paid[i + 1]).filter(Boolean).length;
  const out = { no: rec.no, cid: rec.customerId, name: clean(rec.cust.name, 120), issue: rec.issue, due: rec.due,
    n: rec.n, payable: rec.t.payable, dues: rec.dues, status: paid.main || count === rec.n ? 'paid' : count ? 'partial' : 'unpaid',
    pdf: { ...rec.pdf }, vids: [...new Set(rec.rows.map(r => r.vehicleId).filter(Boolean))].slice(0, 20) };
  while (out.vids.length && Utilities.newBlob(JSON.stringify(out)).getBytes().length > 4096) out.vids.pop();
  billJson(out, 4096);
  return out;
}
function billRecords(dir) {
  const ok = {};   // one check per customer, not per bill
  return dir ? listAll("'" + dir + "' in parents and " + tagQuery('bill')).filter(f => {
    if (f.mimeType !== 'application/json') return false;
    const cid = tagOf(f, 'cid');
    if (!Object.prototype.hasOwnProperty.call(ok, cid)) { try { assertCustomer(cid); ok[cid] = true; } catch (e) { ok[cid] = false; } }
    return ok[cid];
  }) : [];
}
function billRead(id) {
  const dir = billSetDir(false), f = meta(id);
  if (!dir || f.trashed || tagOf(f, 'bimeyar') !== 'bill' || f.mimeType !== 'application/json' || !(f.parents || []).includes(dir)) throw err('not_found', 'Bill not found');
  assertCustomer(tagOf(f, 'cid'));
  try {
    const rec = JSON.parse(DriveApp.getFileById(id).getBlob().getDataAsString('UTF-8'));
    if (!rec || rec.v !== 2 || rec.no !== tagOf(f, 'blNo') || rec.customerId !== tagOf(f, 'cid') || !rec.t || !Array.isArray(rec.rows)) throw new Error();
    return rec;
  } catch (e) { throw err('server', 'Cannot read bill'); }
}
// Caller owns the script lock. Sequence is never shared with RI or PRB invoices.
/** Every bill record ever made, INCLUDING the ones in the Drive trash: a restored bill can never share a number. */
function billRecordsAll() {
  return listAll("appProperties has { key='bimeyar' and value='bill' }", true).filter(f => f.mimeType === 'application/json');
}
/** Test series: Script property BL_TEST_CID = id of the one test customer (set and removed by the owner by hand).
 *  Its bills get TEST-BL-… numbers from BL_TEST_SEQ, so the real BL series is never used by a test. */
function blTestCustomer(cid) { return !!cid && PropertiesService.getScriptProperties().getProperty('BL_TEST_CID') === cid; }
function nextBlNo(issue, cid) {
  const year = Number((date(issue) || Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd')).slice(0, 4)) + 543;
  const test = blTestCustomer(cid), key = test ? 'BL_TEST_SEQ' : 'BL_SEQ', prefix = test ? 'TEST-BL-' : 'BL-';
  const props = PropertiesService.getScriptProperties(), seq = parseObj(props.getProperty(key));
  let n = Number(seq[year] || 0), no;
  if (!Number.isSafeInteger(n) || n < 0) throw err('server', 'Invalid bill sequence');
  const used = new Set(billRecordsAll().map(f => tagOf(f, 'blNo')));
  do {
    if (!Number.isSafeInteger(++n)) throw err('server', 'Bill sequence exhausted');
    no = prefix + year + '-' + String(n).padStart(4, '0');
  } while (used.has(no));
  seq[year] = n;
  return { no, key, seq };
}
function billPdfBytes(pdf) {
  if (pdf === '') return null;
  if (typeof pdf !== 'string' || pdf.length > 4 * Math.ceil(8 * 1048576 / 3) || pdf.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(pdf)) throw err('bad_request', 'Invalid PDF');
  let bytes;
  try { bytes = Utilities.base64Decode(pdf); } catch (e) { throw err('bad_request', 'Invalid PDF'); }
  if (bytes.length > 8 * 1048576 || bytes.slice(0, 5).map(b => String.fromCharCode(b & 255)).join('') !== '%PDF-') throw err('bad_request', 'Invalid PDF');
  return bytes;
}
function billVehicles(rec) {
  return [...new Set(rec.rows.map(r => r.vehicleId).filter(id => id && !id.startsWith('L:')))].map(id => {
    let v;
    try { v = assertVehicle(id); } catch (e) { throw err('bad_request', 'Invalid bill vehicle'); }
    if (v.customer !== rec.customerId) throw err('bad_request', 'Invalid bill vehicle');
    return v.id;
  });
}
function billPdfFile(id, blid, no, cid) {
  if (!id) return null;
  let f;
  try { f = Drive.Files.get(id, { fields: FIELDS + ',trashed' }); }
  catch (e) {
    if (Number(e.code) === 404 || /\b404\b|not found/i.test(String(e.message || e))) return null;
    throw e;
  }
  if (f.trashed || isDel(f) || f.mimeType === FOLDER || tagOf(f, 'bimeyar') !== 'item' ||
      tagOf(f, 'kind') !== 'bill' || tagOf(f, 'blid') !== blid || tagOf(f, 'invNo') !== no) return null;
  try { return ownerOf(f).customer === cid ? f : null; } catch (e) { if (e.code === 'deleted' || e.code === 'not_found') return null; throw e; }
}
function billWrite(id, rec) {
  const summary = billSummary(rec), json = billJson(rec, 400 * 1024);
  Drive.Files.update({ description: JSON.stringify(summary), appProperties: { status: summary.status } }, id,
    Utilities.newBlob(json, 'application/json'));
  return summary;
}
function billSave(req, user) {
  const rec = billClean(req.bill), view = String(req.view || '');
  if (!/^(main|[1-6])$/.test(view)) throw err('bad_request', 'Invalid bill view');
  const bytes = billPdfBytes(req.pdf), cache = CacheService.getScriptCache();
  if (!req.id && (typeof req.reqId !== 'string' || !/^[A-Za-z0-9_-]{8,64}$/.test(req.reqId))) throw err('bad_request', 'Invalid request id');
  const cached = !req.id && cache.get('blq_' + req.reqId), root = rootId();
  if (req.id || cached) {
    if (billRead(req.id || cached).customerId !== rec.customerId) throw err('bad_request', 'Bill customer cannot change');
  }
  assertCustomer(rec.customerId);
  const vids = billVehicles(rec);
  // Folder helpers acquire their own locks; resolve destinations before the record mutation lock.
  const folders = bytes ? vids.map(id => vehicleSlots(id, true)['4']) : [];
  const fallback = bytes && !folders.length ? ensureSubs(rec.customerId, false).folders.pay : '';
  let name = clean(req.name, 200);
  if (!/\.pdf$/i.test(name)) name = name.slice(0, 196) + '.pdf';
  return withLock(() => {
    let id = req.id || cache.get('blq_' + req.reqId);
    if (!id) {
      // Persisted request tags survive cache expiry and interrupted saves, including trash.
      const found = listAll("appProperties has { key='bimeyar' and value='bill' } and appProperties has { key='brq' and value='" + req.reqId + "' }")[0];
      if (found) id = found.id;
    }
    const old = id ? billRead(id) : null;
    // v6.0: with the address hidden, a Staff re-save keeps the stored address (a NEW bill keeps what Staff typed)
    if (old && roleOf(user.email) === 'staff' && staffHide().includes('address')) rec.cust.address = (old.cust && old.cust.address) || '';
    if (old && old.customerId !== rec.customerId) throw err('bad_request', 'Bill customer cannot change');
    assertCustomer(rec.customerId);
    billVehicles(rec); // Recheck ownership after waiting for the lock.
    const at = new Date().toISOString();
    const next = old ? null : nextBlNo(rec.issue, rec.customerId);
    Object.assign(rec, { no: old ? old.no : next.no, createdAt: old ? old.createdAt : at,
      createdBy: old ? old.createdBy : clean(user.email, 200), updatedAt: at, updatedBy: clean(user.email, 200),
      pdf: old ? { ...old.pdf } : {}, paid: old ? { ...old.paid } : {} });
    billJson(rec, 400 * 1024);
    if (!id) {
      const summary = billSummary(rec);
      id = Drive.Files.create({ name: 'bill_' + rec.no + '.json', mimeType: 'application/json', parents: [billSetDir(true, root)],
        description: JSON.stringify(summary), appProperties: { bimeyar: 'bill', brq: req.reqId, blNo: rec.no, cid: rec.customerId, status: summary.status } },
        Utilities.newBlob(billJson(rec, 400 * 1024), 'application/json'), { fields: 'id' }).id;
      // The record reserves its number even if persisting the counter fails.
      PropertiesService.getScriptProperties().setProperty(next.key, JSON.stringify(next.seq));
      // Cache before PDF work: retries after an interrupted export retain this number and record.
      cache.put('blq_' + req.reqId, id, 21600);
    }
    if (bytes) {
      const no = rec.no + (view === 'main' ? '' : '-' + view), summary = billSummary(rec);
      let pdf = billPdfFile(rec.pdf[view], id, no, rec.customerId);
      // Include trash and interrupted exports; validate the live parent chain before restoring.
      if (!pdf) {
        const matches = listAll("appProperties has { key='bimeyar' and value='item' } and appProperties has { key='blid' and value='" + id + "' } and appProperties has { key='invNo' and value='" + no + "' }");
        // Prefer a live replacement left by an older save before restoring a trashed match.
        pdf = matches.map(f => billPdfFile(f.id, id, no, rec.customerId)).find(Boolean) ||
          matches.find(f => f.mimeType !== FOLDER && tagOf(f, 'kind') === 'bill' && ownerOf({ parents: f.parents }).customer === rec.customerId) || null;
      }
      const ap = { bimeyar: 'item', kind: 'bill', type: 'payment', invNo: no, blid: id, status: summary.status,
        total: billBaht(rec.t.payable), by: clean(user.email, 100), at, expiry: '' };
      const blob = Utilities.newBlob(bytes, 'application/pdf', name);
      if (pdf) Drive.Files.update({ trashed: false, appProperties: ap }, pdf.id, blob);
      else pdf = Drive.Files.create({ name, mimeType: 'application/pdf', parents: [folders[0] || fallback],
        description: 'Bill ' + no, appProperties: ap }, blob, { fields: 'id,parents' });
      rec.pdf[view] = pdf.id;
    }
    const summary = billWrite(id, rec);
    if (bytes && view === 'main') {
      const pdf = Drive.Files.get(rec.pdf.main, { fields: 'name,parents' });
      for (const folder of [...new Set(folders.slice(1))]) {
        if ((pdf.parents || []).includes(folder)) continue;
        if (listAll("'" + folder + "' in parents and " + tagQuery('billsc')).some(f => tagOf(f, 'blid') === id && tagOf(f, 'invNo') === rec.no &&
            (!tagOf(f, 'pid') || tagOf(f, 'pid') === rec.pdf.main))) continue;
        Drive.Files.create({ name: pdf.name, mimeType: 'application/vnd.google-apps.shortcut', parents: [folder],
          shortcutDetails: { targetId: rec.pdf.main }, appProperties: { bimeyar: 'billsc', invNo: rec.no, blid: id, pid: rec.pdf.main } }, null, { fields: 'id' });
      }
    }
    if (!old) {
      const del = [{ k: 'del', old: '1', new: '' }], targets = [{ type: 'bill', id }];
      Object.values(rec.pdf || {}).forEach(pid => { if (pid && !targets.some(t => t.id === pid)) targets.push({ type: 'file', id: pid }); });
      listAll(tagQuery('billsc') + " and appProperties has { key='blid' and value='" + id + "' }").forEach(f => { if (!targets.some(t => t.id === f.id)) targets.push({ type: 'file', id: f.id }); });
      histRecord('create','bill',{id,cid:rec.customerId,label:rec.no},[],{ops:targets.map(t=>({type:t.type,id:t.id,cid:rec.customerId,changes:del}))},user);
    } else {
      histRecord('edit','bill',{id,cid:rec.customerId,label:rec.no},[],{norestore:1},user);
    }
    return { id, no: rec.no, pdfId: rec.pdf[view] || '', view, summary };
  });
}
function billStatus(req, user) {
  if (!req.paid || typeof req.paid !== 'object' || Array.isArray(req.paid)) throw err('bad_request', 'Invalid payment dates');
  const paid = billSetObject(req.paid);
  for (const k of Object.keys(paid)) {
    if (!/^(main|[1-6])$/.test(k) || typeof paid[k] !== 'string' || (paid[k] !== '' && !date(paid[k]))) throw err('bad_request', 'Invalid payment date');
  }
  return withLock(() => {
    return billSetPaid(req.id, paid, user, true);
  });
}
function billSetPaid(id, paid, user, recordHistory, replace) {
  const rec = billRead(id), oldPaid = { ...(rec.paid || {}) }, oldStatus = billSummary(rec).status;
  rec.paid = replace ? { ...(paid || {}) } : { ...rec.paid, ...paid };
  rec.updatedAt = new Date().toISOString();
  rec.updatedBy = clean(user.email, 200);
  const summary = billWrite(id, rec);
  for (const [view, pid] of Object.entries(rec.pdf || {})) if (billPdfFile(pid, id, rec.no + (view === 'main' ? '' : '-' + view), rec.customerId)) Drive.Files.update({ appProperties: { status: summary.status } }, pid);
  if (recordHistory && oldStatus !== summary.status) histRecord('edit', 'bill', { id, cid: rec.customerId, label: rec.no }, [{ k: 'status', old: oldStatus, new: summary.status }], { billStatus: { oldStatus, newStatus: summary.status, oldPaid, newPaid: { ...rec.paid } } }, user);
  return summary;
}
/** v5.8.1 (admin): soft delete of ONE bill = its record + every PDF of its number + the shortcuts in other vehicles.
 *  Only tags `del` (never the Drive trash), ONE history line written first (the owner restores all of it in one go).
 *  The number stays used: nextBlNo reads billRecordsAll() (deleted included), so it is never given again. */
function billDelete(req, user) {
  const id = String(req.id || '');
  if (!/^[A-Za-z0-9_-]{10,100}$/.test(id)) throw err('bad_request', 'Invalid bill id');
  return withLock(() => {
    const rec = billRead(id), cid = rec.customerId;   // billRead -> meta(): an already deleted bill is refused ('deleted')
    if (req.no != null && req.no !== rec.no) throw err('changed', 'Bill changed');
    const targets = [{ type: 'bill', id }];
    for (const [view, pid] of Object.entries(rec.pdf || {})) {
      const p = billPdfFile(pid, id, rec.no + (view === 'main' ? '' : '-' + view), cid);
      if (p && !targets.some(t => t.id === p.id)) targets.push({ type: 'file', id: p.id, pdf: true });
    }
    listAll(tagQuery('billsc') + " and appProperties has { key='blid' and value='" + id + "' }")
      .forEach(s => { if (!targets.some(t => t.id === s.id)) targets.push({ type: 'file', id: s.id }); });
    const del = [{ k: 'del', old: '', new: '1' }], summary = billSummary(rec);
    const h = histEntry('delete', 'bill', { id, cid, label: rec.no }, del,
      { ops: targets.map(t => ({ type: t.type, id: t.id, cid, changes: del })), status: summary.status, payable: rec.t.payable }, user);
    histAppend(h, true);   // first: if the history line cannot be written nothing is hidden
    // record LAST: if Drive fails midway the bill stays listed and a second Delete hides the rest (hidden ones are skipped)
    targets.slice(1).concat(targets[0]).forEach(t => softTag(t.id, h.id));
    targets.filter(t => t.pdf).forEach(t => unshareUnder(t.id, 'file'));   // a hidden PDF never stays public
    return { ok: true, no: rec.no, hidden: targets.length };
  });
}
function billBaht(satang) {
  const n = blAmount(satang), a = blSafe(Math.abs(n));
  return (n < 0 ? '-' : '') + String(blDiv(a, 100)) + '.' + String(blSafe(a % 100)).padStart(2, '0');
}

/* =====================================================================================================================
   v6.2 MONEY SECTION (own block, add-only): bill source files + draft check, net income, prospects and quotations.
   The actions are added to ACTIONS at the end of this block. Shared code above calls only: billSrcClean, moneyFlags.
   ===================================================================================================================== */

/** What the app may show (feature flags only, never data) */
function moneyFlags(role) { return role === 'admin' ? { bdraft: 1, qt: 1, lapse: 1, inc: 1 } : { bdraft: 1, qt: 1, lapse: 1 }; }   // `inc` exists for admins only: nobody else learns about it

/* ---------- bill: the saved files it was made from (ids + names only; a file is opened through getFile, which checks it) ---------- */
function billSrcClean(list) {
  return (Array.isArray(list) ? list : []).slice(0, 40).map(s => {
    s = billSetObject(s);
    const row = Number(s.row);
    return { id: clean(s.id, 100), name: clean(s.name, 200), row: Number.isInteger(row) && row >= -2 && row < 200 ? row : -2 };
  }).filter(s => /^[\w-]{3,100}$/.test(s.id));
}
/** A draft is continued: does this bill already have a number? Read only. state: free | saved | deleted */
function billDraftCheck(req) {
  const id = String(req.id || ''), reqId = String(req.reqId || ''), cid = String(req.cid || '');
  assertCustomer(cid);
  let f = null;
  if (id) {
    if (!/^[\w-]{3,100}$/.test(id)) throw err('bad_request', 'Invalid bill id');
    f = billRecordsAll().find(x => x.id === id) || null;
    if (!f) return { state: 'deleted', no: '' };
  } else if (/^[A-Za-z0-9_-]{8,64}$/.test(reqId)) f = billRecordsAll().find(x => tagOf(x, 'brq') === reqId) || null;
  if (!f) return { state: 'free' };
  if (tagOf(f, 'cid') !== cid) throw err('bad_request', 'Bill customer cannot change');
  const no = tagOf(f, 'blNo');
  if (isDel(f) || f.trashed) return { state: 'deleted', no };
  const pdf = billSetObject(parseObj(f.description).pdf);
  return { state: 'saved', id: f.id, no, issued: Object.keys(pdf).some(k => !!pdf[k]) };
}

/* ---------- net income per sale: OWNER AND ADMINS ONLY ----------
   root/_app/incomes (bimeyar='incomes') → one file per sale (bimeyar='income'), data = JSON in its description.
   HARD RULE: only the income* actions (need 'admin'), the owner's history and the owner's backup may read these files. Never
   add income to list, search, bills, quotations, customer files, logs, CacheService or a "something changed" signal. Drive
   queries for customers use the tag 'item' and can never return them. */
const INCOME_TYPES = ['motor', 'nonmotor', 'prb'];
const INCOME_FIELDS = ['amount', 'date', 'ptype', 'note', 'policyNo', 'start', 'py'];
function incomeDir(create) {
  const root = create ? rootId() : prbAppRoot();
  if (!root) return '';
  const app = appChild(root, 'app', '_app', create);
  return app ? appChild(app, 'incomes', 'incomes', create) : '';
}
/** Deleted ones too (tag del): the caller decides */
function incomeFiles() {
  const dir = incomeDir(false);
  return dir ? listAll("'" + dir + "' in parents and " + tagQuery('income'), true).filter(f => f.mimeType !== FOLDER && !f.trashed) : [];
}
function incomeOut(f) { return Object.assign({}, parseObj(f.description), { id: f.id }, isDel(f) ? { del: '1', delH: tagOf(f, 'delH') } : {}); }
function incomeFile(id) {
  const f = /^[\w-]{3,100}$/.test(String(id || '')) ? incomeFiles().find(x => x.id === id) : null;
  if (!f) throw err('not_found', 'Income not found');
  return f;
}
function incomeAmount(v) {
  const m = String(v == null ? '' : v).replace(/[\s,฿]/g, '').match(/^(-?)0*(\d{1,10})(?:\.(\d{1,2}))?$/);
  if (!m || !Number(m[2] + (m[3] || ''))) return '';
  return m[1] + m[2] + '.' + ((m[3] || '') + '00').slice(0, 2);
}
/** ISO date; a Buddhist year (2400+) becomes CE */
function moneyDate(v) { return date(String(v == null ? '' : v).trim().replace(/^(2[4-9]\d\d)(?=-)/, y => String(y - 543))); }
function incomeClean(x) {
  x = billSetObject(x);
  const out = { amount: incomeAmount(x.amount), date: moneyDate(x.date), ptype: INCOME_TYPES.indexOf(x.ptype) >= 0 ? x.ptype : '', note: clean(x.note, 500), policyNo: clean(x.policyNo, 80).replace(/\n/g, ' '), start: moneyDate(x.start) };
  out.py = (out.start || out.date).slice(0, 4);
  if (!out.amount || !out.date || !out.ptype) throw err('bad_request', 'Invalid income');
  return out;
}
/** Same rule as sameSale() in js/income.js */
function incomeSame(a, b) {
  const no = s => String(s || '').replace(/[\s.\-\/]/g, '').toLowerCase();
  if (a.py !== b.py) return false;
  if (no(a.policyNo) && no(a.policyNo) === no(b.policyNo)) return true;
  return a.cid === b.cid && a.ptype === b.ptype && (a.vid === b.vid || (!!plateKey(a.plate) && plateKey(a.plate) === plateKey(b.plate)));
}
function incomeDups(rec, id) { return incomeFiles().filter(f => f.id !== id && !isDel(f)).map(incomeOut).filter(r => incomeSame(rec, r)); }
function incomeLabel(r) { return [r.plate || r.name, r.py].filter(Boolean).join(' · '); }
function incomeList() { return { items: incomeFiles().map(incomeOut) }; }
/** Returns { income } or { dup: [...] } (nothing saved): the app asks, then sends confirm: true */
function incomeSave(req, user) {
  const input = incomeClean(req.income);
  return withLock(() => {
    const at = new Date().toISOString();
    if (req.id) {
      const f = incomeFile(req.id), old = parseObj(f.description);
      if (isDel(f)) throw err('deleted', 'Income is deleted');
      if (String(req.was || '') !== String(old.upAt || old.at || '')) throw err('changed', 'Income was changed meanwhile');
      const next = Object.assign({}, old, input);
      if (['ptype', 'policyNo', 'py'].some(k => old[k] !== next[k])) {
        const dup = req.confirm === true ? [] : incomeDups(next, f.id);
        if (dup.length) return { dup };
      }
      const changes = histDiff(old, next, INCOME_FIELDS);
      if (!changes.length) return { income: incomeOut(f) };
      next.upAt = at; next.upBy = user.email;
      const h = histEntry('edit', 'income', { id: f.id, cid: old.cid, label: incomeLabel(old) }, changes, {}, user);
      histAppend(h, true);   // first the history line: every edit can be undone
      return { income: incomeOut(Drive.Files.update({ description: JSON.stringify(next) }, f.id, null, { fields: FIELDS })), h: h.id };
    }
    if (typeof req.reqId !== 'string' || !/^[A-Za-z0-9_-]{8,64}$/.test(req.reqId)) throw err('bad_request', 'Invalid request id');
    const again = incomeFiles().find(f => tagOf(f, 'irq') === req.reqId);
    if (again) return { income: incomeOut(again) };   // the same click sent twice
    // who and which car: taken from the records here, never from the request, and kept as a snapshot
    const x = billSetObject(req.income), c = assertCustomer(String(x.cid || '')), vid = String(x.vid || '');
    let plate = '';
    if (vid === 'L:' + c.id) plate = String(parseObj(c.description).plate || '');
    else if (vid) {
      const v = assertVehicle(vid), vf = meta(vid);
      if (v.customer !== c.id) throw err('bad_request', 'Vehicle belongs to another customer');
      plate = String(parseObj(vf.description).plate || tagOf(vf, 'plate') || vf.name);
    }
    const rec = Object.assign({ cid: c.id, name: c.name, vid, plate }, input, { at, by: user.email });
    const dup = req.confirm === true ? [] : incomeDups(rec, '');
    if (dup.length) return { dup };
    const f = Drive.Files.create({ name: 'income.json', mimeType: 'application/json', parents: [incomeDir(true)], description: JSON.stringify(rec),
      appProperties: { bimeyar: 'income', irq: req.reqId } }, Utilities.newBlob('{}', 'application/json', 'income.json'), { fields: FIELDS });
    return { income: incomeOut(f) };
  });
}
function incomeDelete(req, user) {
  return withLock(() => {
    const f = incomeFile(req.id), rec = parseObj(f.description);
    if (isDel(f)) throw err('deleted', 'Income is deleted');
    const h = histEntry('delete', 'income', { id: f.id, cid: rec.cid, label: incomeLabel(rec) }, [{ k: 'del', old: '', new: '1' }], {}, user);
    histAppend(h, true);
    softTag(f.id, h.id);
    return { h: h.id };
  });
}
/** Changes of ONE income record, newest first (an admin does not see the other history lines) */
function incomeHist(req) {
  const id = incomeFile(req.id).id, items = [];
  histEach((f, a) => { a.forEach(h => { if (h.type === 'income' && h.target && h.target.id === id) items.push({ id: h.id, at: h.at, by: h.byName || h.by, kind: h.kind, changes: h.changes, undone: !!h.undone }); }); });
  return { items: items.sort((a, b) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id)).slice(0, 60) };
}
/** Undo one edit / delete of an income record, for admins (histRestore itself stays owner-only) */
function incomeUndo(req, user) {
  return withLock(() => {
    let h = null;
    histEach((f, a) => { h = a.find(x => x.id === req.h) || null; return !!h; });
    if (!h || h.type !== 'income' || (h.extra && h.extra.ops || []).some(o => o.type !== 'income')) throw err('not_found', 'History entry not found');
    const f = incomeFile(h.target.id), back = h.changes.some(c => c.k === 'del' && !c.old);
    if (back && req.confirm !== true) { const dup = incomeDups(parseObj(f.description), f.id); if (dup.length) return { dup }; }
    const r = histRestore({ id: h.id, pick: req.pick }, user);
    return r.conflict ? r : { income: incomeOut(incomeFile(f.id)), h: r.id };
  });
}

/* ---------- prospects + quotations (ใบเสนอราคา) ----------
   root/_app/prospects (tag 'prospects') → one file per person who may buy (tag 'prospect'), data = JSON in its description.
   root/_app/quotes (tag 'quotes') → one file per quotation (tag 'quote', qtNo) + its last PDF (tag 'quotepdf', qid).
   None of these tags is ever 'item': they can not appear in the customer list, the customer search or the customer numbers.
   Numbers QT-<BE year>-0001 come from Script property QT_SEQ, never from BL_SEQ / INV_SEQ / PRB_SEQ, and are never reused.
   A quotation belongs to a prospect (pid) or to a customer (cid). Its price rows are a JSON string (`items`), so every edit
   can be undone from Trash & History. After a prospect became a customer its quotations keep `pid`; the prospect has `cid`. */
const PROSPECT_FIELDS = { name: 120, phone: 40, lineId: 60, plate: 40, vehicle: 80, ptype: 12, start: 'date', note: 500, status: 10 };
const QUOTE_FIELDS = { name: 200, address: 300, plate: 80, vehicle: 120, ptype: 12, start: 'date', issue: 'date', note: 600 };
const QUOTE_KEYS = Object.keys(QUOTE_FIELDS).concat(['validDays', 'mode', 'items', 'status']);
const DEAL_STATUS = ['waiting', 'bought', 'lost'];
function moneyDir(kind, create) {
  const root = create ? rootId() : prbAppRoot();
  if (!root) return '';
  const app = appChild(root, 'app', '_app', create);
  return app ? appChild(app, kind, kind, create) : '';
}
function moneyFiles(folder, tag, deleted) {
  const dir = moneyDir(folder, false);
  return dir ? listAll("'" + dir + "' in parents and " + tagQuery(tag), true).filter(f => f.mimeType !== FOLDER && !f.trashed && (deleted || !isDel(f))) : [];
}
function moneyFile(folder, tag, id) {
  const f = /^[\w-]{3,100}$/.test(String(id || '')) ? moneyFiles(folder, tag, true).find(x => x.id === id) : null;
  if (!f) throw err('not_found', 'Not found');
  if (isDel(f)) throw err('deleted', 'Item is deleted');
  return f;
}
function moneyOut(f) { return Object.assign({}, parseObj(f.description), { id: f.id }); }
function moneyReq(req) { if (typeof req.reqId !== 'string' || !/^[A-Za-z0-9_-]{8,64}$/.test(req.reqId)) throw err('bad_request', 'Invalid request id'); return req.reqId; }
function moneyPick(x, caps) {
  const out = {};
  Object.keys(caps).forEach(k => { out[k] = caps[k] === 'date' ? moneyDate(x[k]) : k === 'note' || k === 'address' ? clean(x[k], caps[k]) : clean(x[k], caps[k]).replace(/\n/g, ' '); });
  out.ptype = INCOME_TYPES.indexOf(out.ptype) >= 0 ? out.ptype : 'motor';
  return out;
}
/** Staff never sees hidden fields, so on an edit the stored values stay (a NEW record keeps what Staff typed) */
function moneyKeepHidden(next, old, user) {
  if (old && roleOf(user.email) === 'staff') staffHide().forEach(k => { if (k in next) next[k] = old[k] || ''; });
  return next;
}
/** One edit of a stored JSON record: history line first, then the merged data */
function moneyUpdate(f, type, old, next, keys, label, user) {
  const changes = histDiff(old, next, keys);
  if (!changes.length) return moneyOut(f);
  Object.assign(next, { upAt: new Date().toISOString(), upBy: user.email });
  histAppend(histEntry('edit', type, { id: f.id, cid: old.cid || '', label }, changes, {}, user), true);
  return moneyOut(Drive.Files.update({ description: JSON.stringify(next) }, f.id, null, { fields: FIELDS }));
}
function moneyCreate(folder, tag, name, rec, props, label, user) {
  const f = Drive.Files.create({ name, mimeType: 'application/json', parents: [moneyDir(folder, true)], description: JSON.stringify(rec),
    appProperties: Object.assign({ bimeyar: tag }, props) }, Utilities.newBlob('{}', 'application/json', name), { fields: FIELDS });
  histRecord('create', tag, { id: f.id, cid: rec.cid || '', label }, [], { ops: [{ type: tag, id: f.id, cid: rec.cid || '', changes: [{ k: 'del', old: '1', new: '' }] }] }, user);
  return f;
}
function moneyDelete(folder, tag, id, labelOf, user) {
  return withLock(() => {
    const f = moneyFile(folder, tag, id), rec = parseObj(f.description);
    const h = histEntry('delete', tag, { id: f.id, cid: rec.cid || '', label: labelOf(rec) }, [{ k: 'del', old: '', new: '1' }], {}, user);
    histAppend(h, true); softTag(f.id, h.id);
    return { h: h.id };
  });
}

/** Everything for the quotations page. Quotations of a deleted prospect / customer are not sent (they come back with it). */
function quoteData() {
  const prospects = moneyFiles('prospects', 'prospect').map(moneyOut), ids = new Set(prospects.map(p => p.id));
  let quotes = moneyFiles('quotes', 'quote').map(moneyOut);
  if (quotes.some(q => q.cid)) {
    const root = prbAppRoot();
    listAll("'" + root + "' in parents and " + tagQuery('item')).forEach(f => { if (f.mimeType === FOLDER) ids.add(f.id); });
  }
  quotes = quotes.filter(q => ids.has(q.pid || q.cid));
  return { prospects, quotes };
}
function prospectSave(req, user) {
  const input = moneyPick(billSetObject(req.prospect), PROSPECT_FIELDS);
  if (!input.name) throw err('bad_request', 'Name is required');
  if (DEAL_STATUS.indexOf(input.status) < 0) input.status = 'waiting';
  return withLock(() => {
    if (req.id) {
      const f = moneyFile('prospects', 'prospect', req.id), old = parseObj(f.description);
      if (String(req.was || '') !== String(old.upAt || old.at || '')) throw err('changed', 'Prospect was changed meanwhile');
      return { prospect: moneyUpdate(f, 'prospect', old, moneyKeepHidden(Object.assign({}, old, input), old, user), Object.keys(PROSPECT_FIELDS), old.name, user) };
    }
    const rq = moneyReq(req), again = moneyFiles('prospects', 'prospect', true).find(f => tagOf(f, 'prq') === rq);
    if (again) return { prospect: moneyOut(again) };   // the same click sent twice
    const lid = lapseLid(req.prospect), rec = Object.assign(input, lid, { at: new Date().toISOString(), by: user.email });
    return { prospect: moneyOut(moneyCreate('prospects', 'prospect', 'prospect.json', rec, { prq: rq }, rec.name, user)) };
  });
}
/** Price rows: same rules as cleanItems() in js/quotes.js */
function quoteItems(list) {
  return (Array.isArray(list) ? list : []).slice(0, 10).map(r => {
    r = billSetObject(r);
    const m = v => { const a = incomeAmount(v); return a[0] === '-' ? '' : a; }, s = (v, n) => clean(v, n).replace(/\n/g, ' ');
    return { insurer: s(r.insurer, 160), cls: s(r.cls, 60), cover: m(r.cover), ded: m(r.ded), price: m(r.price), remark: s(r.remark, 160) };
  }).filter(r => Object.keys(r).some(k => r[k]));
}
function quoteClean(x) {
  x = billSetObject(x);
  const out = moneyPick(x, QUOTE_FIELDS), days = Number(x.validDays), items = quoteItems(x.items);
  out.validDays = Number.isInteger(days) && days >= 1 && days <= 365 ? days : 30;
  out.mode = x.mode === 'compare' ? 'compare' : 'single';
  if (!out.name || !out.issue || !items.length || items.some(r => !r.price)) throw err('bad_request', 'Invalid quotation');
  out.items = JSON.stringify(items);
  return out;
}
/** Caller owns the script lock. Every quotation ever made counts, deleted and trashed ones too. */
function nextQtNo(issue) {
  const year = Number(issue.slice(0, 4)) + 543, seq = parseObj(PropertiesService.getScriptProperties().getProperty('QT_SEQ'));
  const used = new Set(listAll("appProperties has { key='bimeyar' and value='quote' }", true).map(f => tagOf(f, 'qtNo')));
  let n = Number(seq[year] || 0), no;
  if (!Number.isSafeInteger(n) || n < 0) throw err('server', 'Invalid quotation sequence');
  do { no = 'QT-' + year + '-' + String(++n).padStart(4, '0'); } while (used.has(no));
  seq[year] = n;
  return { no, seq };
}
function quoteSave(req, user) {
  const input = quoteClean(req.quote), bytes = billPdfBytes(req.pdf == null ? '' : req.pdf);
  return withLock(() => {
    let f, rec;
    if (req.id) {
      f = moneyFile('quotes', 'quote', req.id); const old = parseObj(f.description);
      if (String(req.was || '') !== String(old.upAt || old.at || '')) throw err('changed', 'Quotation was changed meanwhile');
      rec = moneyUpdate(f, 'quote', old, moneyKeepHidden(Object.assign({}, old, input), old, user), QUOTE_KEYS, old.no, user);
    } else {
      const rq = moneyReq(req), x = billSetObject(req.quote), again = moneyFiles('quotes', 'quote', true).find(q => tagOf(q, 'qrq') === rq);
      if (again) { f = again; rec = moneyOut(again); }
      else {
        if (!!x.pid === !!x.cid) throw err('bad_request', 'A quotation needs one prospect or one customer');
        const own = x.pid ? { pid: moneyFile('prospects', 'prospect', x.pid).id } : { cid: assertCustomer(String(x.cid)).id };
        const next = nextQtNo(input.issue);
        const data = Object.assign(own, input, lapseLid(x), { no: next.no, status: 'waiting', at: new Date().toISOString(), by: user.email });
        f = moneyCreate('quotes', 'quote', 'quote_' + next.no + '.json', data, { qrq: rq, qtNo: next.no }, next.no, user);
        PropertiesService.getScriptProperties().setProperty('QT_SEQ', JSON.stringify(next.seq));   // the record already holds its number if this fails
        rec = moneyOut(f);
      }
    }
    if (bytes) {
      const name = rec.no + '.pdf', blob = Utilities.newBlob(bytes, 'application/pdf', name), dir = moneyDir('quotes', true);
      const pdf = listAll("'" + dir + "' in parents and " + tagQuery('quotepdf') + " and appProperties has { key='qid' and value='" + f.id + "' }")[0];
      if (pdf) Drive.Files.update({ name }, pdf.id, blob);
      else Drive.Files.create({ name, mimeType: 'application/pdf', parents: [dir], appProperties: { bimeyar: 'quotepdf', qid: f.id } }, blob, { fields: 'id' });
    }
    return { quote: rec };
  });
}
/** waiting / bought / lost of a quotation of an existing customer (a prospect has its own status) */
function quoteStatus(req, user) {
  if (DEAL_STATUS.indexOf(req.status) < 0) throw err('bad_request', 'Invalid status');
  return withLock(() => {
    const f = moneyFile('quotes', 'quote', req.id), old = parseObj(f.description);
    return { quote: moneyUpdate(f, 'quote', old, Object.assign({}, old, { status: req.status }), ['status'], old.no, user) };
  });
}

/** Customers that may be the same person: name, phone, LINE or plate (also the plates of their vehicles) */
function prospectMatches(p) {
  const name = s => String(s || '').toLowerCase().replace(/^(คุณ|นาย|นางสาว|นาง|บริษัท|บจก\.?|mrs?\.?\s|ms\.?\s)/, '').replace(/(จำกัด|\(มหาชน\)|co\.?,?\s*ltd\.?)/g, '').replace(/[\s.,\-]/g, '');
  const phones = s => (String(s || '').match(/[\d+][\d\s\-]{7,}/g) || []).map(x => x.replace(/\D/g, '').slice(-9)).filter(x => x.length === 9);
  const line = s => String(s || '').toLowerCase().replace(/[\s@]/g, '');
  const live = cnoLive(), ids = {}, plates = {};
  live.forEach(c => { ids[c.id] = c; plates[c.id] = [plateKey(c.d.plate)]; });
  if (plateKey(p.plate)) vehicleTree(ids).vehicles.forEach(v => plates[v.customerId].push(plateKey(v.plate)));
  return live.map(c => {
    const why = [];
    if (name(p.name) && name(p.name) === name(c.name)) why.push('name');
    if (phones(p.phone).some(x => phones(c.d.phone).concat(phones(c.d.contact2)).indexOf(x) >= 0)) why.push('phone');
    if (line(p.lineId) && line(p.lineId) === line(c.d.lineId)) why.push('lineId');
    if (plateKey(p.plate) && plates[c.id].indexOf(plateKey(p.plate)) >= 0) why.push('plate');
    return { id: c.id, name: c.name, no: c.no, why };
  }).filter(c => c.why.length).sort((a, b) => b.why.length - a.why.length).slice(0, 10);
}
/** Motor, Non-Motor and พ.ร.บ. have separate dates (v6.1): `starts` = { motor, nonmotor, prb } as confirmed on the screen, else the prospect's own type + date */
const START_KEY = { motor: 'policyStart', nonmotor: 'nmOtherStart', prb: 'prbStart' };
function prospectVehicle(p, starts) {
  const v = { plate: p.plate, model: p.vehicle }, s = starts == null ? { [p.ptype]: p.start } : billSetObject(starts);
  INCOME_TYPES.forEach(k => { const d = moneyDate(s[k]); if (d) v[START_KEY[k]] = d; });
  return vehicleFields(v);
}
/** Does this customer have this plate already (any month, any spelling, also "vehicle #1")? */
function customerHasPlate(c, plate) {
  const d = parseObj(c.description), k = plateKey(plate);
  return (!d.legacyHidden && plateKey(d.plate) === k) || vehicleTree({ [c.id]: c }).vehicles.some(v => plateKey(v.plate) === k);
}
/**
 * "Convert to customer". { id } → { dup: [...] } when a similar customer exists (nothing written), else a new customer.
 * { id, cid } links to an existing customer (its data is not changed); when the plate is not in its file yet the answer is
 * { askCar } (nothing written) and the app asks: car: true adds the vehicle, car: false only links. { id, confirm: true } makes a new one anyway.
 * Never a half or a double customer: the new folder is created HIDDEN (tag del + cvp) and tagged with the prospect (cvq);
 * its vehicle is made inside; one last write shows it. After an error the next try continues with the same folder.
 */
function prospectConvert(req, user) {
  return withLock(() => {
    const f = moneyFile('prospects', 'prospect', req.id), p = parseObj(f.description);
    const alive = id => { try { return assertCustomer(id); } catch (e) { if (e.code === 'not_found' || e.code === 'deleted') return null; throw e; } };
    const car = prospectVehicle(p, req.starts);   // checked before anything is written
    const done = (c, vid) => {   // vid: '' = no vehicle made, null = made by an earlier try
      if (p.cid !== c.id || p.status !== 'bought') moneyUpdate(f, 'prospect', p, Object.assign({}, p, { cid: c.id, status: 'bought' }), ['cid', 'status'], p.name, user);
      return { customer: toCustomer(c), prospect: moneyOut(Drive.Files.get(f.id, { fields: FIELDS })), vehicleId: vid };
    };
    const linked = p.cid ? alive(p.cid) : null;
    if (linked) return done(linked, null);
    if (req.cid) {
      const c = assertCustomer(String(req.cid));
      if (!plateKey(car.plate) || customerHasPlate(c, car.plate)) return done(c, '');
      if (typeof req.car !== 'boolean') return { askCar: { plate: car.plate, vehicle: car.model || '' } };
      if (!req.car) return done(c, '');
      const v = ACTIONS.saveVehicle.run({ vehicle: Object.assign({ customerId: c.id }, car) }, user);   // after an error the next try finds the plate: never two
      histRecord('create', 'vehicle', { id: v.id, cid: c.id, label: v.plate }, [], { ops: [{ type: 'vehicle', id: v.id, cid: c.id, changes: [{ k: 'del', old: '1', new: '' }] }] }, user);
      return done(c, v.id);
    }
    const root = rootId();
    const mine = listAll("'" + root + "' in parents and " + tagQuery('item') + " and appProperties has { key='cvq' and value='" + f.id + "' }", true).filter(c => c.mimeType === FOLDER);
    const ready = mine.find(c => !isDel(c));
    if (ready) return done(ready, null);   // made by an earlier try that stopped before the prospect was marked
    if (req.confirm !== true) { const dup = prospectMatches(p); if (dup.length) return { dup }; }
    let c = mine.find(x => tagOf(x, 'cvp') === '1');
    const d = { by: user.email };
    ['phone', 'lineId', 'note'].forEach(k => { if (p[k]) d[k] = p[k]; });
    if (!car.plate && p.vehicle) d.car = p.vehicle;   // without a plate there is no vehicle folder: the text stays with the customer
    if (c) { const n = cnoOf(parseObj(c.description)); if (n) d.no = n; } else if (cnoSeq() !== null) d.no = cnoTop(cnoLive()) + 1;
    const description = JSON.stringify(d);
    if (c) c = Drive.Files.update({ name: p.name, description }, c.id, null, { fields: FIELDS });
    else {
      c = Drive.Files.create({ name: p.name, description, mimeType: FOLDER, parents: [root], appProperties: { bimeyar: 'item', kind: 'customer', by: user.email.slice(0, 100),
        cvq: f.id, cvp: '1', del: '1', delAt: new Date().toISOString(), delH: 'convert' } }, null, { fields: FIELDS });
      if (d.no) PropertiesService.getScriptProperties().setProperty('CNO_SEQ', String(d.no));
    }
    let vid = '';
    if (car.plate) {
      const v = vehicleMerge({}, car, user, false), ym = ymOf(v), mid = monthFolder(c.id, ym, true);
      const old = listAll(tagQuery('vehicle') + " and appProperties has { key='cvq' and value='" + f.id + "' }", true).filter(x => !isDel(x) && x.mimeType === FOLDER);
      const same = old.find(x => (x.parents || [])[0] === mid && plateKey(tagOf(x, 'plate')) === plateKey(v.plate));
      old.filter(x => x !== same).forEach(x => softTag(x.id, 'convert'));   // the prospect was corrected between two tries
      vid = same ? Drive.Files.update({ description: JSON.stringify(v) }, same.id).id : Drive.Files.create({ name: fileName(v.plate), mimeType: FOLDER, parents: [mid],
        description: JSON.stringify(v), appProperties: { bimeyar: 'vehicle', plate: tagVal(v.plate), year: ym.slice(0, 4), month: ym.slice(5, 7), cvq: f.id } }, null, { fields: 'id' }).id;
    }
    histAppend(histEntry('create', 'customer', { id: c.id, cid: c.id, label: p.name }, [], { ops: [{ type: 'customer', id: c.id, cid: c.id, changes: [{ k: 'del', old: '1', new: '' }] }] }, user), true);
    c = Drive.Files.update({ appProperties: { del: null, delAt: null, delH: null, cvp: null } }, c.id, null, { fields: FIELDS });   // from here on it is a normal customer
    liveReset();
    if (vid) try { vehicleSlots(vid, true); } catch (e) { console.error('convert: folders later', e && e.message); }   // an upload makes the missing ones
    return done(c, vid);
  });
}

/* ---------- "Not renewed" (تمدید نکرد) ----------
   root/_app/lapses (tag 'lapses') → one small file per mark (tag 'lapse'), data = JSON in its description. A mark only points to
   ONE insurance (kind + nm + end date) of one vehicle or of one row of the พ.ร.บ. section. The policy, its dates and its files are
   NEVER written here. Which marks still count, the yearly reminder and "a newer policy ends the mark" are worked out in
   js/lapses.js. Name, plate and vehicle are read from the records; no phone / LINE / address is ever copied. */
const CMI_TEXT = /พ\s*\.?\s*ร\s*\.?\s*บ|ภาคบังคับ|compulsory|\bcmi\b/i;   // = CMI in js/vehicles.js
const LAPSE_NM = ['carrier', 'cargo', 'fire', 'pa', 'liability', 'other'];
function lapseLabel(r) { return [r.plate || r.name, r.end].filter(Boolean).join(' · '); }
/** For the list: marks of a deleted customer are not sent (they come back with the customer) */
function lapsesOf(files, ids) { return files.filter(f => f.mimeType !== FOLDER).map(moneyOut).filter(l => l.end && (!l.cid || ids[l.cid])); }
/** The optional daily e-mail: is the end date in the Motor fields of this vehicle marked? (an old พ.ร.บ. can stand there) */
function lapseMail(ids) {
  let a = [];
  try { a = lapsesOf(moneyFiles('lapses', 'lapse'), ids); } catch (e) { console.error('lapses', e && e.message); }
  return (cid, v) => a.some(l => l.cid === cid && l.kind === (CMI_TEXT.test(String(v.policyType || '')) ? 'prb' : 'motor') && l.end >= v.policyExpiry &&
    (l.vid === v.id || (!!plateKey(v.plate) && plateKey(l.plate) === plateKey(v.plate))));
}
function lapseList() {
  const ids = {}, files = moneyFiles('lapses', 'lapse');
  if (files.length) listAll("'" + prbAppRoot() + "' in parents and " + tagQuery('item')).forEach(f => { if (f.mimeType === FOLDER) ids[f.id] = f; });
  return { lapses: lapsesOf(files, ids) };
}
/** A quotation / prospect made from a mark remembers it (optional, only when it exists) */
function lapseLid(x) { const id = x && x.lid; return id && moneyFiles('lapses', 'lapse').some(f => f.id === id) ? { lid: String(id) } : {}; }
/**
 * New: { reqId, lapse: { cid, vid, rowId, kind, nm, end, no, insurer, note } } · edit: { id, was, note?, skip? }
 * (skip = "still did not buy": the anniversary that needs no more reminder). The same policy is never marked twice.
 */
function lapseSave(req, user) {
  const day = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
  return withLock(() => {
    if (req.id) {
      const f = moneyFile('lapses', 'lapse', req.id), old = parseObj(f.description), next = Object.assign({}, old);
      if (String(req.was || '') !== String(old.upAt || old.at || '')) throw err('changed', 'Changed meanwhile');
      if (req.note !== undefined) next.note = clean(req.note, 500);
      if (req.skip !== undefined) { next.skip = moneyDate(req.skip); if (req.skip && (!next.skip || next.skip > day(32))) throw err('bad_request', 'Invalid date'); }
      ['note', 'skip'].forEach(k => { if (!next[k] && !old[k]) delete next[k]; });
      return { lapse: moneyUpdate(f, 'lapse', old, moneyKeepHidden(next, old, user), ['note', 'skip'], lapseLabel(old), user) };
    }
    const rq = moneyReq(req), x = billSetObject(req.lapse), all = moneyFiles('lapses', 'lapse', true);
    const again = all.find(f => tagOf(f, 'lrq') === rq);
    if (again && !isDel(again)) return { lapse: moneyOut(again) };   // the same click sent twice
    const line = (v, n) => clean(v, n).replace(/\n/g, ' '), rec = { kind: x.kind, nm: x.kind === 'nonmotor' ? String(x.nm || '') : '', end: moneyDate(x.end) };
    if (INCOME_TYPES.indexOf(rec.kind) < 0 || (rec.kind === 'nonmotor' && LAPSE_NM.indexOf(rec.nm) < 0)) throw err('bad_request', 'Invalid insurance type');
    if (!rec.end || rec.end > day(32)) throw err('bad_request', 'Only a policy that ended or ends within 30 days');
    let row = null;
    if (x.rowId) {
      if (rec.kind !== 'prb') throw err('bad_request', 'Invalid insurance type');
      const f = prbAssertFile(String(x.rowId), 'prb'); row = parseObj(f.description);
      if (moneyDate(row.end) !== rec.end) throw err('changed', 'The policy was changed meanwhile');
      const ins = prbToInsured(prbRead(f.parents[0]));
      Object.assign(rec, { rowId: f.id, insuredId: ins.id, name: ins.name, plate: line(row.plate, 40), province: line(row.province, 60), vin: line(row.vin, 40), vehicle: line([row.brand, row.model].filter(Boolean).join(' '), 80) });
    }
    if (x.cid) {
      const c = assertCustomer(String(x.cid)), vid = String(x.vid || ''); let v = null;
      if (vid === 'L:' + c.id) v = parseObj(c.description);
      else if (vid) {
        const a = assertVehicle(vid); if (a.customer !== c.id) throw err('bad_request', 'Vehicle belongs to another customer');
        v = Object.assign({ plate: tagOf(a.file, 'plate') }, parseObj(a.file.description));
      }
      Object.assign(rec, { cid: c.id, vid, name: c.name });
      if (v) Object.assign(rec, { plate: line(v.plate, 40), province: line(v.province, 60), vin: line(v.vin, 40), vehicle: line([v.brand, v.model].filter(Boolean).join(' ') || v.car, 80) });
    } else if (!row) throw err('bad_request', 'A customer or a พ.ร.บ. record is needed');
    const live = all.filter(f => !isDel(f)).map(moneyOut).find(l => l.kind === rec.kind && (l.nm || '') === rec.nm && l.end === rec.end && (l.cid || '') === (rec.cid || '') &&
      (rec.cid ? (l.vid || '') === rec.vid || (!!plateKey(rec.plate) && plateKey(l.plate) === plateKey(rec.plate)) : l.rowId === rec.rowId));
    if (live) return { lapse: live };   // somebody else marked it a moment ago
    Object.assign(rec, { no: line(x.no, 80), insurer: line(x.insurer, 160), note: clean(x.note, 500), at: new Date().toISOString(), by: user.email });
    Object.keys(rec).forEach(k => { if (rec[k] === '') delete rec[k]; });
    return { lapse: moneyOut(moneyCreate('lapses', 'lapse', 'lapse.json', rec, { lrq: rq }, lapseLabel(rec), user)) };
  });
}

/** The owner's daily records backup */
function moneyBackupItems(items, root) {
  const app = appChild(root, 'app', '_app', false);
  if (app) [['incomes', 'income', incomeLabel], ['prospects', 'prospect', r => r.name], ['quotes', 'quote', r => r.no], ['lapses', 'lapse', lapseLabel]].forEach(([folder, type, label]) => {
    const dir = appChild(app, folder, folder, false);
    if (dir) listAll("'" + dir + "' in parents and " + tagQuery(type), true).filter(f => f.mimeType !== FOLDER)
      .forEach(f => { const json = parseObj(f.description); items.push({ type, id: f.id, cid: json.cid || '', name: label(json), json, del: tagOf(f, 'del') || '' }); });
  });
}

Object.assign(ACTIONS, {
  billDraftCheck: { need: 'editor', run: req => billDraftCheck(req) },
  quoteData: { need: 'viewer', run: () => quoteData() },
  prospectSave: { need: 'editor', run: (req, user) => prospectSave(req, user) },
  prospectConvert: { need: 'editor', run: (req, user) => prospectConvert(req, user) },
  prospectDelete: { need: 'admin', run: (req, user) => moneyDelete('prospects', 'prospect', req.id, r => r.name, user) },
  quoteSave: { need: 'editor', run: (req, user) => quoteSave(req, user) },
  quoteStatus: { need: 'editor', run: (req, user) => quoteStatus(req, user) },
  quoteDelete: { need: 'admin', run: (req, user) => moneyDelete('quotes', 'quote', req.id, r => r.no, user) },
  lapseList: { need: 'viewer', run: () => lapseList() },
  lapseSave: { need: 'editor', run: (req, user) => lapseSave(req, user) },
  lapseUndo: { need: 'editor', run: (req, user) => moneyDelete('lapses', 'lapse', req.id, lapseLabel, user) },   // takes back the mark only; soft, in History
  incomeList: { need: 'admin', run: () => incomeList() },
  incomeSave: { need: 'admin', run: (req, user) => incomeSave(req, user) },
  incomeDelete: { need: 'admin', run: (req, user) => incomeDelete(req, user) },
  incomeHist: { need: 'admin', run: req => incomeHist(req) },
  incomeUndo: { need: 'admin', run: (req, user) => incomeUndo(req, user) },
});
