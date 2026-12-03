// Bill paper ("model 2"): A4 sheets (794x1123 px) as HTML, always in Thai. Design approved by the owner.
// Everything shown comes from a view model (vm) that is already calculated: amounts are integer satang.
//   data-b = block (moved / resized / hidden in the layout editor)
//   data-t = FIXED wording (editable on the bill). Customer data and amounts are never inside a data-t element, because
//            edited wording becomes the default of the next bill.
import { fmt, bahtText, beDMY, thaiDate } from './bill.js';

export const PAGE = { w: 794, h: 1123, padB: 40 };
export const BLOCKS = ['logo', 'title', 'customer', 'docinfo', 'insurer', 'table', 'instbox', 'summary', 'total', 'notes', 'bank', 'issuer', 'sign_left', 'sign_right'];
export const LOGO = 'assets/rich-mark-invoice.png';

const e = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const has = (o, k) => Object.prototype.hasOwnProperty.call(o || {}, k);
const num = v => Number.isFinite(+v) ? +v : 0;

function kit(lay = {}) {
  const pos = lay.pos || {}, text = lay.text || {}, hidden = lay.hidden || [];
  return {
    /** attributes of a movable block */
    b: k => {
      const p = has(pos, k) ? pos[k] : {}, x = num(p.x), y = num(p.y), s = p.s == null ? 1 : num(p.s) || 1;
      const st = (x || y ? `translate:${x}px ${y}px;` : '') + (s !== 1 ? `scale:${s};transform-origin:top left;` : '');
      return `data-b="${k}"${st ? ` style="${st}"` : ''}${hidden.includes(k) ? ' data-gone' : ''}`;
    },
    /** fixed wording: the edited text when there is one */
    t: (k, def, tag = 'span', cls = '') => `<${tag} data-t="${k}" data-o="${e(def)}"${cls ? ` class="${cls}"` : ''}>${e(has(text, k) ? text[k] : def)}</${tag}>`,
  };
}

function table(vm, rows, K, { from, totals }) {
  const inst = vm.type === 'part', wht = vm.company && !inst;
  const th = (k, d, c = '', tail = '') => `<th class="${c}">${K.t('th.' + k, d)}${tail}</th>`;
  const T = vm.totals;
  return `<table ${K.b('table')}${T.total >= 1e8 ? ' class="tight"' : ''}><thead><tr>${th('no', 'ลำดับ', 'c')}${th('plate', 'ทะเบียนรถ', 'l')}${th('policy', 'เลขที่กรมธรรม์', 'l')}${th('period', 'ระยะเวลาคุ้มครอง', 'l')}${th('net', 'เบี้ยสุทธิ')}${th('stamp', 'อากร')}${th('vat', 'ภาษี', '', ` ${e(vm.vatRate)}%`)}${th('total', 'เบี้ยรวม')}${wht ? th('wht', 'หัก ณ ที่จ่าย 1%') : ''}${inst ? '' : th('pay', 'ยอดที่ต้องชำระ')}</tr></thead>
    <tbody>${rows.map((r, i) => `<tr><td class="c">${from + i + 1}</td><td class="l num">${e(r.plate)}</td><td class="l num">${e(r.policyNo)}</td><td class="l num">${e(beDMY(r.start))}<span class="d">${r.end ? `${K.t('td.to', 'ถึง')} ${e(beDMY(r.end))}` : ''}</span></td><td class="num">${fmt(r.net)}</td><td class="num">${fmt(r.stamp)}</td><td class="num">${fmt(r.vat)}</td><td class="num${inst ? ' pay' : ''}">${fmt(r.total)}</td>${wht ? `<td class="num">${fmt(r.wht)}</td>` : ''}${inst ? '' : `<td class="num pay">${fmt(r.payable)}</td>`}</tr>`).join('')}</tbody>
    ${totals && !inst ? `<tfoot><tr><td colspan="4" class="l">${K.t('tf.sum', 'รวมทั้งสิ้น')}</td><td class="num">${fmt(T.net)}</td><td class="num">${fmt(T.stamp)}</td><td class="num">${fmt(T.vat)}</td><td class="num">${fmt(T.total)}</td>${wht ? `<td class="num">${fmt(T.wht)}</td>` : ''}<td class="num pay">${fmt(T.payable)}</td></tr></tfoot>` : ''}</table>`;
}

const range = a => a.length > 1 ? `${a[0]}-${a[a.length - 1]}` : String(a[0] ?? '');

/** One sheet. part: { rows, from, first, last, page, pages } */
function sheet(vm, p, lay) {
  const K = kit(lay), inst = vm.type === 'part', P = vm.part, big = inst ? P.now : vm.totals.payable;
  const on = (k, v) => !!String(v ?? '').trim() || has(lay?.text, k);   // an empty issuer line (not set in Settings yet) is left out
  const line = (a, b, cls = '') => `<div class="${cls}"><span>${a}</span><span class="num">${b}</span></div>`;
  const head = `<header class="hd"><img class="logo" ${K.b('logo')} src="${e(vm.logo || LOGO)}" alt="">
      <div class="ttl" ${K.b('title')}>${K.t('title', 'INVOICE', 'h1')}<p>${K.t('subtitle', 'ใบแจ้งหนี้ / ใบวางบิล')}${inst ? ` · งวดที่ ${P.k}/${P.n}` : ''}</p></div></header>`;
  const top = `<section class="bp-top"><div ${K.b('customer')}>${K.t('to', 'เรียน', 'h3')}<p>${e(vm.cust.name)}</p><p class="addr">${e(vm.cust.address).replace(/\n/g, '<br>')}</p></div>
      <div class="r" ${K.b('docinfo')}><p>${K.t('no', 'เลขที่')} <span class="num">${e(vm.no)}</span></p><p>${K.t('date', 'วันที่')} ${e(thaiDate(vm.issue))}</p><p>${vm.type === 'inst' ? K.t('due1', 'งวดแรกครบกำหนด') : K.t('due', 'ครบกำหนดชำระ')} ${e(thaiDate(vm.due))}</p></div></section>`;
  const ins = `<p class="ins" ${K.b('insurer')}>${vm.prb ? K.t('ins.prb', 'เบี้ยประกันภัย พ.ร.บ.') : K.t('ins', 'เบี้ยประกันภัยรถยนต์')}${vm.insurer.name ? ` · ${e(vm.insurer.name)}` : ''} · ${vm.rows.length} ${K.t('cars', 'คัน')}</p>`;
  const tail = !p.last ? '' : `${inst ? `<section class="inst" ${K.b('summary')}>
      ${line(K.t('sum.all', 'ยอดที่ต้องชำระทั้งหมด'), fmt(P.all))}
      ${P.k > 1 ? line(`${K.t('sum.paid', 'ชำระแล้ว')} (งวดที่ ${range(P.paidList)})`, fmt(P.paid)) : ''}
      ${line(`${K.t('sum.now', 'งวดนี้')} (งวดที่ ${P.k}/${P.n})`, fmt(P.wht ? P.nowGross : P.now), 'now')}
      ${P.wht ? line(K.t('sum.wht', 'หัก ณ ที่จ่าย 1%'), fmt(P.wht)) : ''}
      ${line(`${K.t('sum.left', 'คงเหลือหลังงวดนี้')}${P.next ? ` (งวดที่ ${P.k + 1}${P.n > P.k + 1 ? '-' + P.n : ''} · ${e(beDMY(P.next))})` : ''}`, fmt(P.left))}</section>` : ''}
    <section class="mid"><div class="ibox" ${vm.type === 'inst' ? K.b('instbox') : ''}>${vm.type === 'inst' ? `<b>${K.t('ibox.t', 'ผ่อนชำระ')} ${vm.inst.length} ${K.t('ibox.n', 'งวด (ไม่มีดอกเบี้ย)')}</b>${vm.inst.map(x => line(`${K.t('ibox.k', 'งวดที่')} ${x.k} · ${K.t('ibox.due', 'ครบกำหนด')} ${e(beDMY(x.due))}${x.wht ? ` <small>${K.t('ibox.wht', '(หัก 1% แล้ว)')}</small>` : ''}`, fmt(x.pay))).join('')}` : ''}</div>
      <div ${K.b('total')}><div class="tot">${vm.company && !inst ? line(K.t('wht', 'ภาษีหัก ณ ที่จ่าย 1%'), fmt(vm.totals.wht), 'wht') : ''}${line(inst ? K.t('big.part', 'ยอดชำระงวดนี้') : K.t('big', 'ยอดชำระสุทธิ'), fmt(big), 'bp-big')}</div><p class="words">(${e(bahtText(big))})</p></div></section>
    ${vm.company ? `<div class="notes" ${K.b('notes')}>${K.t('notes', 'หมายเหตุ', 'b')}<ol>${noteList(vm, K)}</ol></div>` : ''}
    <section class="bot${vm.company ? '' : ' solo'}"><div class="payinfo" ${K.b('bank')}>${K.t('bank', 'ข้อมูลการชำระเงิน', 'h3')}<dl class="pdl"><dt>${K.t('bank.name', 'ธนาคาร')}</dt><dd>${e(vm.bank.bank)}</dd><dt>${K.t('bank.acc', 'ชื่อบัญชี')}</dt><dd>${e(vm.bank.name)}</dd><dt>${K.t('bank.no', 'เลขที่บัญชี')}</dt><dd class="num">${e(vm.bank.no)}</dd></dl></div>
      <div class="iss" ${K.b('issuer')}>${on('iss.name', vm.issuer.name) ? K.t('iss.name', vm.issuer.name, 'b') : ''}${on('iss.person', vm.issuer.person) ? K.t('iss.person', vm.issuer.person, 'p') : ''}${on('iss.licno', vm.issuer.licence) ? `<p>${K.t('iss.lic', 'ใบอนุญาตนายหน้า')} ${K.t('iss.licno', vm.issuer.licence, 'span', 'num')}</p>` : ''}${on('iss.phone', vm.issuer.phone) ? `<p>${K.t('iss.tel', 'TEL.')} ${K.t('iss.phone', vm.issuer.phone, 'span', 'num')}</p>` : ''}</div></section>
    <section class="sign"><div ${K.b('sign_left')}><div class="ln"></div>${K.t('sign.l', 'ผู้วางบิล')}${on('sign.name', vm.issuer.signer) ? `<span class="sub">( ${K.t('sign.name', vm.issuer.signer)} )</span>` : ''}</div>
      <div ${K.b('sign_right')}><div class="ln"></div>${K.t('sign.r', 'ผู้รับวางบิล')}${K.t('sign.date', 'วันที่ ______ / ______ / ______', 'span', 'sub')}</div></section>`;
  return `<article class="bill-sheet" lang="th" dir="ltr">${p.first ? head + top + ins : ''}${table(vm, p.rows, K, { from: p.from, totals: p.last })}${tail}${p.pages > 1 ? `<span class="pg num">${p.first ? '' : e(vm.no) + ' · '}${p.page}/${p.pages}</span>` : ''}</article>`;
}

function noteList(vm, K) {
  const i = vm.insurer, later = vm.type === 'part' && vm.part.k > 1 && !vm.part.wht;
  const one = later ? K.t('note1.later', 'งวดนี้ไม่มีการหักภาษี ณ ที่จ่าย (หักครบแล้วในงวดแรก)')
    : vm.type === 'full' ? K.t('note1.full', 'ผู้เอาประกันต้องออกหนังสือรับรองการหักภาษี ณ ที่จ่าย ให้บริษัทฯ 2 ชุด (ตัวจริง + สำเนา) วันที่ต้องตรงกับวันที่ชำระเงิน')
    : K.t('note1.inst', 'หักภาษี ณ ที่จ่าย 1% ครั้งเดียวในงวดแรก · ออกหนังสือรับรองฯ 2 ชุด (ตัวจริง + สำเนา) วันที่ตรงกับวันที่ชำระงวดแรก');
  const two = `${K.t('note2', 'ออกในนาม')} ${e(i.name)} ${e(i.address)}${i.taxId ? ` · ${K.t('note2.tax', 'เลขประจำตัวผู้เสียภาษี')} <span class="num">${e(i.taxId)}</span>` : ''}`;
  return `<li><span class="mk">1. </span>${one}</li><li><span class="mk">2. </span>${two}</li>`;
}

/** How many rows fit: one page when possible, else the table continues and the totals, bank and signatures go on the last page. */
function paginate(vm, lay, fits) {
  const all = vm.rows, pages = [];
  let from = 0;
  for (;;) {
    const rest = all.slice(from), first = !from;
    const part = (rows, last) => ({ rows, from, first, last, page: pages.length + 1, pages: 2 });
    if (fits(sheet(vm, { ...part(rest, true), pages: pages.length ? 2 : 1 }, lay))) { pages.push(part(rest, true)); break; }
    if (rest.length < 2) { pages.push(part(rest, true)); break; }          // cannot be split further
    let lo = 1, hi = rest.length - 1;                                        // at least one row stays for the last page
    while (lo < hi) { const m = Math.ceil((lo + hi) / 2); if (fits(sheet(vm, part(rest.slice(0, m), false), lay))) lo = m; else hi = m - 1; }
    pages.push(part(rest.slice(0, lo), false)); from += lo;
  }
  return pages.map(p => ({ ...p, pages: pages.length }));
}

/** Renders the sheets into host (needs the DOM to measure). Call billFonts() first so the measuring is right. */
export function renderBill(host, vm, lay = {}) {
  const probe = document.createElement('div');
  probe.className = 'bill-probe';
  document.body.append(probe);
  const fits = html => {
    probe.innerHTML = html;
    const s = probe.firstElementChild;
    const flow = [...s.children].filter(x => !x.classList.contains('pg')).at(-1);
    return flow.offsetTop + flow.offsetHeight <= PAGE.h - PAGE.padB;
  };
  const pages = paginate(vm, { text: lay.text }, fits);                      // moved blocks never change the page breaks
  probe.remove();
  host.innerHTML = pages.map(p => `<div class="bill-slot">${sheet(vm, p, lay)}</div>`).join('');
  return pages.length;
}

/** Scales the sheets to the width of the host; layout positions stay in A4 px. Returns the scale. */
export function fitBill(host, max = 1) {
  const k = Math.min(max, host.clientWidth / PAGE.w) || 1;
  host.style.setProperty('--bill-k', k);
  return k;
}

export function billFonts() {
  const th = 'ก', f = [];
  for (const w of [400, 500, 600, 700]) f.push([`${w} 12px "IBM Plex Sans Thai"`, 'A'], [`${w} 12px "IBM Plex Sans Thai"`, th]);
  f.push(['600 12px "Cormorant Garamond"', 'A'], ['500 12px "Noto Serif Thai"', th], ['500 12px "Noto Serif Thai"', 'A']);
  return Promise.all(f.map(([a, b]) => document.fonts.load(a, b)));
}
