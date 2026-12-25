// v6.2 quotation paper (ใบเสนอราคา): one A4 sheet in the look of the bill (css/bill.css), always Thai.
// Never on it: bank data, instalments, payments, net income. Several insurers compared = no grand total.
import { fmt, bahtText, beDMY, thaiDate } from './bill.js';
import { PAGE, LOGO } from './billpaper.js';
import { satangOf } from './income.js';
import { itemsOf, quoteTotal, validUntil } from './quotes.js';

const e = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const br = s => e(s).replace(/\n/g, '<br>');
const KIND = { motor: 'เบี้ยประกันภัยรถยนต์', nonmotor: 'เบี้ยประกันภัย Non-Motor', prb: 'เบี้ยประกันภัย พ.ร.บ.' };
const amt = v => v ? fmt(satangOf(v)) : '-';

export function quoteHtml(q, issuer = {}) {
  const items = itemsOf(q), total = quoteTotal(q), compare = q.mode === 'compare';
  const what = [KIND[q.ptype], q.plate && `ทะเบียน ${q.plate}`, q.vehicle].filter(Boolean).map(e).join(' · ');
  return `<article class="bill-sheet quote-sheet" lang="th" dir="ltr"><header class="hd"><img class="logo" src="${LOGO}" alt=""><div class="ttl"><h1>QUOTATION</h1><p>ใบเสนอราคา</p></div></header>
    <section class="bp-top"><div><h3>เรียน</h3><p>${e(q.name)}</p><p class="addr">${br(q.address)}</p></div>
      <div class="r"><p>เลขที่ <span class="num">${e(q.no || 'QT-…')}</span></p><p>วันที่ ${e(q.issue ? thaiDate(q.issue) : '-')}</p>${q.issue ? `<p>ยืนราคาถึงวันที่ ${e(thaiDate(validUntil(q)))}</p>` : ''}${q.start ? `<p>เริ่มคุ้มครอง <span class="num">${e(beDMY(q.start))}</span></p>` : ''}</div></section>
    <p class="ins">${what}</p>
    <table><thead><tr><th class="c">${compare ? 'ข้อเสนอ' : 'ลำดับ'}</th><th class="l">บริษัทประกันภัย</th><th class="l">ประเภท / ชั้น</th><th>ทุนประกัน</th><th>ค่าเสียหายส่วนแรก</th><th>เบี้ยประกันรวม</th></tr></thead>
      <tbody>${items.map((r, i) => `<tr><td class="c">${i + 1}</td><td class="l">${e(r.insurer || '-')}${r.remark ? `<span class="d">${e(r.remark)}</span>` : ''}</td><td class="l">${e(r.cls || '-')}</td><td class="num">${amt(r.cover)}</td><td class="num">${amt(r.ded)}</td><td class="num pay">${amt(r.price)}</td></tr>`).join('')}</tbody></table>
    <section class="mid">${compare ? `<p class="qt-pick">เปรียบเทียบข้อเสนอ ${items.length} รายการ กรุณาเลือก 1 รายการ</p>`
      : `<div></div><div><div class="tot"><div class="bp-big"><span>รวมทั้งสิ้น</span><span class="num">${fmt(total)}</span></div></div><p class="words">(${e(bahtText(total))})</p></div>`}</section>
    <div class="notes"><b>หมายเหตุ</b><ol><li><span class="mk">1. </span>ราคานี้ยังไม่ถือเป็นการทำประกันภัย ความคุ้มครองเป็นไปตามเงื่อนไขของบริษัทประกันภัย</li>${q.note ? `<li><span class="mk">2. </span>${br(q.note)}</li>` : ''}</ol></div>
    <section class="bot qt-bot"><div class="iss">${issuer.name ? `<b>${e(issuer.name)}</b>` : ''}${issuer.person ? `<p>${e(issuer.person)}</p>` : ''}${issuer.licence ? `<p>ใบอนุญาตเลขที่ <span class="num">${e(issuer.licence)}</span></p>` : ''}${issuer.phone ? `<p>โทร. <span class="num">${e(issuer.phone)}</span></p>` : ''}</div></section>
    <section class="sign"><div><div class="ln"></div><span>ผู้เสนอราคา</span>${issuer.signer ? `<span class="sub">( ${e(issuer.signer)} )</span>` : ''}</div><div><div class="ln"></div><span>ผู้รับข้อเสนอ</span><span class="sub">วันที่ ______ / ______ / ______</span></div></section></article>`;
}
/** Draws the sheet into host. False when the text is too long for one page (call billFonts() first). */
export function renderQuote(host, q, issuer) {
  const probe = document.createElement('div'); probe.className = 'bill-probe'; probe.innerHTML = quoteHtml(q, issuer);
  document.body.append(probe);
  const last = probe.firstElementChild.lastElementChild, fits = last.offsetTop + last.offsetHeight <= PAGE.h - PAGE.padB;
  probe.remove();
  host.innerHTML = `<div class="bill-slot">${quoteHtml(q, issuer)}</div>`;
  return fits;
}
