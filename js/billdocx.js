// Editable Word export. Amounts and wording follow billpaper.js; layout uses flowing tables.
import { fmt, bahtText, beDMY, thaiDate } from './bill.js';
import { zip } from './zip.js';

const xml = value => String(value ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
const declaration = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const relsNS = 'http://schemas.openxmlformats.org/package/2006/relationships';
// Fonts that exist on Windows with Office (the bill fonts are not installed there): Thai + text = Leelawadee UI (alt Tahoma),
// INVOICE + RICH INSURANCE = Garamond (alt Times New Roman). The PDF / PNG keep the real bill fonts.
const bodyFont = 'Leelawadee UI', titleFont = 'Garamond';
const width = 9980;
function run(text, { font = bodyFont, size = 18, bold = false, color = '141414' } = {}) {
  const properties = `<w:rFonts w:ascii="${xml(font)}" w:hAnsi="${xml(font)}" w:eastAsia="${xml(font)}" w:cs="${xml(font)}"/>${bold ? '<w:b/><w:bCs/>' : ''}<w:color w:val="${color}"/><w:sz w:val="${Math.round(size)}"/><w:szCs w:val="${Math.round(size)}"/><w:cs/><w:lang w:val="th-TH" w:eastAsia="th-TH" w:bidi="th-TH"/>`;
  return `<w:r><w:rPr>${properties}</w:rPr>${String(text ?? '').split(/\r\n|\r|\n/).map(t => `<w:t xml:space="preserve">${xml(t)}</w:t>`).join('<w:br/>')}</w:r>`;
}
function p(text = '', opt = {}) {
  const { align = 'left', after = 40, before = 0, rule = false, keep = false, indent = 0 } = opt;
  return `<w:p><w:pPr>${keep ? '<w:keepNext/>' : ''}${rule ? '<w:pBdr><w:top w:val="single" w:sz="6" w:space="6" w:color="141414"/></w:pBdr>' : ''}<w:spacing w:before="${before}" w:after="${after}"/>${indent ? `<w:ind w:left="${indent}" w:right="${indent}"/>` : ''}<w:jc w:val="${align}"/></w:pPr>${opt.raw ?? run(text, opt)}</w:p>`;
}
const border = (side, val = 'nil') => `<w:${side} w:val="${val}"${val === 'single' ? ' w:sz="6" w:color="141414"' : ''}/>`;
function cell(content, w, { span = 1, rule = false, top = false } = {}) {
  return `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/>${span > 1 ? `<w:gridSpan w:val="${span}"/>` : ''}<w:tcBorders>${border('bottom', rule ? 'single' : 'nil')}${border('top', top ? 'single' : 'nil')}</w:tcBorders><w:vAlign w:val="top"/></w:tcPr>${content || p()}${content?.endsWith('</w:tbl>') ? p('', { after: 0, size: 2 }) : ''}</w:tc>`;
}
const row = (cells, header = false) => `<w:tr><w:trPr><w:cantSplit/>${header ? '<w:tblHeader/>' : ''}</w:trPr>${cells.join('')}</w:tr>`;
function table(rows, widths, { margin = 60 } = {}) {
  return `<w:tbl><w:tblPr><w:tblW w:w="${widths.reduce((a, b) => a + b, 0)}" w:type="dxa"/><w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(s => border(s)).join('')}</w:tblBorders><w:tblLayout w:type="fixed"/><w:tblCellMar><w:top w:w="${margin}" w:type="dxa"/><w:left w:w="40" w:type="dxa"/><w:bottom w:w="${margin}" w:type="dxa"/><w:right w:w="40" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${widths.map(w => `<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid>${rows.join('')}</w:tbl>`;
}
const pair = (left, right) => table([row([cell(left, width / 2), cell(right, width / 2)])], [width / 2, width / 2]);
function logoDrawing(w, h) {
  const cy = 80 * 9525, cx = Math.round(cy * w / h);
  return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="1" name="Invoice logo"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="0" name="logo.png"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rIdLogo"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
}

export async function billDocx(vm, layout = {}, { logoPng, logoW, logoH } = {}) {
  const text = layout.text || {}, hidden = new Set(layout.hidden || []);
  const t = (key, fallback) => Object.hasOwn(text, key) ? text[key] : fallback;
  const filled = (key, value) => !!String(value ?? '').trim() || Object.hasOwn(text, key);   // same rule as the bill paper
  const block = (key, content) => hidden.has(key) ? '' : content;
  const part = vm.type === 'part', P = vm.part, T = vm.totals, wht = vm.company && !part;
  const big = part ? P.now : T.payable, out = [];
  let logo = '';
  if (!hidden.has('logo')) {
    if (!(logoPng instanceof Uint8Array) || !logoPng.length || !(logoW > 0 && logoH > 0)) throw Error('DOCX requires PNG logo bytes and dimensions');
    logo = p('', { raw: logoDrawing(logoW, logoH) });
  }
  out.push(pair(logo, block('title', p(t('title', 'INVOICE'), { font: titleFont, size: 72, bold: false, align: 'right', after: 0 })
    + p(t('subtitle', 'ใบแจ้งหนี้ / ใบวางบิล') + (part ? ` · งวดที่ ${P.k}/${P.n}` : ''), { size: 22, align: 'right' }))));
  out.push(p('', { before: 240, after: 0, size: 2 }));
  out.push(pair(block('customer', p(t('to', 'เรียน'), { bold: true }) + p(vm.cust.name) + p(vm.cust.address)),
    block('docinfo', p(`${t('no', 'เลขที่')} ${vm.no}`, { align: 'right' }) + p(`${t('date', 'วันที่')} ${thaiDate(vm.issue)}`, { align: 'right' })
      + p(`${vm.type === 'inst' ? t('due1', 'งวดแรกครบกำหนด') : t('due', 'ครบกำหนดชำระ')} ${thaiDate(vm.due)}`, { align: 'right' }))));
  out.push(block('insurer', p(`${vm.prb ? t('ins.prb', 'เบี้ยประกันภัย พ.ร.บ.') : t('ins', 'เบี้ยประกันภัยรถยนต์')}${vm.insurer.name ? ` · ${vm.insurer.name}` : ''} · ${vm.rows.length} ${t('cars', 'คัน')}`, { bold: true, before: 240, keep: true })));
  if (!hidden.has('table')) {
    // weights = the column widths of the bill paper (px at 794 px wide)
    const cols = [['no', 'ลำดับ', 46], ['plate', 'ทะเบียนรถ', 60], ['policy', 'เลขที่กรมธรรม์', 116], ['period', 'ระยะเวลาคุ้มครอง', 80], ['net', 'เบี้ยสุทธิ', 68], ['stamp', 'อากร', 44], ['vat', 'ภาษี', 54], ['total', 'เบี้ยรวม', 68], ...(wht ? [['wht', 'หัก ณ ที่จ่าย 1%', 58]] : []), ...(!part ? [['pay', 'ยอดที่ต้องชำระ', 72]] : [])];
    const sum = cols.reduce((s, c) => s + c[2], 0), widths = cols.map(c => Math.floor(width * c[2] / sum));
    widths[widths.length - 1] += width - widths.reduce((a, b) => a + b, 0);
    const align = i => i === 0 ? 'center' : i < 4 ? 'left' : 'right';
    // Word has no Thai word breaks in a narrow cell: a zero-width space marks where the bill paper breaks the header
    const zw = s => s.replace('ระยะเวลาคุ้มครอง', 'ระยะเวลา​คุ้มครอง').replace('ยอดที่ต้องชำระ', 'ยอดที่ต้อง​ชำระ').replace('หัก ณ ที่จ่าย', 'หัก ณ ที่​จ่าย');
    const rows = [row(cols.map(([key, label], i) => cell(p(zw(t(`th.${key}`, label)) + (key === 'vat' ? ` ${vm.vatRate}%` : ''), { size: 16, bold: true, align: align(i), after: 20 }), widths[i], { rule: true, top: true })), true)];
    vm.rows.forEach((r, index) => {
      const nb = s => String(s ?? '').replace(/-/g, '‑');   // plates / policy numbers never break at a hyphen
      const values = [index + 1, nb(r.plate), nb(r.policyNo), beDMY(r.start), fmt(r.net), fmt(r.stamp), fmt(r.vat), fmt(r.total), ...(wht ? [fmt(r.wht)] : []), ...(!part ? [fmt(r.payable)] : [])];
      rows.push(row(values.map((value, i) => cell(p(value, { size: 16, align: align(i), bold: i === cols.length - 1, after: 20 }) + (i === 3 && r.end ? p(`${t('td.to', 'ถึง')} ${beDMY(r.end)}`, { size: 15, color: '6b6b6b', after: 0 }) : ''), widths[i], { rule: true }))));
    });
    if (!part) rows.push(row([cell(p(t('tf.sum', 'รวมทั้งสิ้น'), { bold: true, size: 16 }), widths.slice(0, 4).reduce((a, b) => a + b), { span: 4 }),
      ...['net', 'stamp', 'vat', 'total', ...(wht ? ['wht'] : []), 'payable'].map((key, i) => cell(p(fmt(T[key]), { size: 16, bold: true, align: 'right' }), widths[i + 4]))]));
    out.push(table(rows, widths, { margin: 100 }));
  }
  const amountRows = (lines, w = width / 2) => table(lines.map(([label, amount, bold = false]) => row([cell(p(label, { size: 17, bold }), Math.round(w * .72), { rule: true }), cell(p(fmt(amount), { size: 18, bold, align: 'right' }), w - Math.round(w * .72), { rule: true })])), [Math.round(w * .72), w - Math.round(w * .72)]);
  if (part && !hidden.has('summary')) {
    const range = a => a.length > 1 ? `${a[0]}-${a.at(-1)}` : String(a[0] ?? '');
    const lines = [[t('sum.all', 'ยอดที่ต้องชำระทั้งหมด'), P.all]];
    if (P.k > 1) lines.push([`${t('sum.paid', 'ชำระแล้ว')} (งวดที่ ${range(P.paidList)})`, P.paid]);
    lines.push([`${t('sum.now', 'งวดนี้')} (งวดที่ ${P.k}/${P.n})`, P.wht ? P.nowGross : P.now, true]);
    if (P.wht) lines.push([t('sum.wht', 'หัก ณ ที่จ่าย 1%'), P.wht]);
    lines.push([t('sum.left', 'คงเหลือหลังงวดนี้') + (P.next ? ` (งวดที่ ${P.k + 1}${P.n > P.k + 1 ? '-' + P.n : ''} · ${beDMY(P.next)})` : ''), P.left]);
    out.push(pair('', amountRows(lines)));
  }
  const instbox = vm.type === 'inst' ? block('instbox', p(`${t('ibox.t', 'ผ่อนชำระ')} ${vm.inst.length} ${t('ibox.n', 'งวด (ไม่มีดอกเบี้ย)')}`, { bold: true, size: 17 })
    + amountRows(vm.inst.map(x => [`${t('ibox.k', 'งวดที่')} ${x.k} · ${t('ibox.due', 'ครบกำหนด')} ${beDMY(x.due)}${x.wht ? ` ${t('ibox.wht', '(หัก 1% แล้ว)')}` : ''}`, x.pay]))) : '';
  const total = block('total', (wht ? amountRows([[t('wht', 'ภาษีหัก ณ ที่จ่าย 1%'), T.wht]]) : '')
    + p(`${part ? t('big.part', 'ยอดชำระงวดนี้') : t('big', 'ยอดชำระสุทธิ')}      ${fmt(big)}`, { size: 34, bold: true, align: 'right', rule: !wht, before: 200 })
    + p(`(${bahtText(big)})`, { size: 17, align: 'right', color: '555555' }));
  out.push(pair(instbox, total));
  if (vm.company && !hidden.has('notes')) {
    const later = part && P.k > 1 && !P.wht;
    const one = later ? t('note1.later', 'งวดนี้ไม่มีการหักภาษี ณ ที่จ่าย (หักครบแล้วในงวดแรก)')
      : vm.type === 'full' ? t('note1.full', 'ผู้เอาประกันต้องออกหนังสือรับรองการหักภาษี ณ ที่จ่าย ให้บริษัทฯ 2 ชุด (ตัวจริง + สำเนา) วันที่ต้องตรงกับวันที่ชำระเงิน')
        : t('note1.inst', 'หักภาษี ณ ที่จ่าย 1% ครั้งเดียวในงวดแรก · ออกหนังสือรับรองฯ 2 ชุด (ตัวจริง + สำเนา) วันที่ตรงกับวันที่ชำระงวดแรก');
    out.push(p(t('notes', 'หมายเหตุ'), { bold: true, size: 16, before: 720, keep: true }), p(`1. ${one}`, { size: 16 }),
      p(`2. ${t('note2', 'ออกในนาม')} ${vm.insurer.name} ${vm.insurer.address}${vm.insurer.taxId ? ` · ${t('note2.tax', 'เลขประจำตัวผู้เสียภาษี')} ${vm.insurer.taxId}` : ''}`, { size: 16 }));
  }
  out.push(pair(block('bank', p(t('bank', 'ข้อมูลการชำระเงิน'), { bold: true, before: 160 })
    + p(`${t('bank.name', 'ธนาคาร')}   ${vm.bank.bank}`) + p(`${t('bank.acc', 'ชื่อบัญชี')}   ${vm.bank.name}`) + p(`${t('bank.no', 'เลขที่บัญชี')}   ${vm.bank.no}`)),
  block('issuer', p(t('iss.name', vm.issuer.name), { font: titleFont, size: 34, bold: false, align: 'right', before: 160 })
    + (filled('iss.person', vm.issuer.person) ? p(t('iss.person', vm.issuer.person), { align: 'right' }) : '')
    + (filled('iss.licno', vm.issuer.licence) ? p(`${t('iss.lic', 'ใบอนุญาตนายหน้า')} ${t('iss.licno', vm.issuer.licence)}`, { align: 'right' }) : '')
    + (filled('iss.phone', vm.issuer.phone) ? p(`${t('iss.tel', 'TEL.')} ${t('iss.phone', vm.issuer.phone)}`, { align: 'right' }) : ''))));
  const signature = (label, sub) => p('', { rule: true, indent: Math.round(width / 8), before: 600, after: 60, size: 2 })
    + p(label, { align: 'center', size: 17 }) + (sub ? p(sub, { align: 'center', size: 16, color: '5d6b64' }) : '');
  out.push(pair(block('sign_left', signature(t('sign.l', 'ผู้วางบิล'), filled('sign.name', vm.issuer.signer) ? `( ${t('sign.name', vm.issuer.signer)} )` : '')),
    block('sign_right', signature(t('sign.r', 'ผู้รับวางบิล'), t('sign.date', 'วันที่ ______ / ______ / ______')))));
  const document = `${declaration}<w:document xmlns:w="${W}" xmlns:r="${R}" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:background w:color="F6F4EF"/><w:body>${out.join('')}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="794" w:right="963" w:bottom="794" w:left="963" w:header="0" w:footer="0" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  const relation = (id, type, target) => `<Relationship Id="${id}" Type="${R}/${type}" Target="${target}"/>`;
  const contentTypes = `${declaration}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>${['document', 'styles', 'settings', 'fontTable'].map(name => `<Override PartName="/word/${name}.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.${name === 'document' ? 'document.main' : name}+xml"/>`).join('')}<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`;
  const files = [
    { name: '[Content_Types].xml', data: contentTypes },
    { name: '_rels/.rels', data: `${declaration}<Relationships xmlns="${relsNS}">${relation('rId1', 'officeDocument', 'word/document.xml')}<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>` },
    { name: 'word/document.xml', data: document },
    { name: 'word/styles.xml', data: `${declaration}<w:styles xmlns:w="${W}"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${bodyFont}" w:hAnsi="${bodyFont}" w:cs="${bodyFont}"/><w:sz w:val="18"/><w:szCs w:val="18"/><w:cs/><w:lang w:val="th-TH" w:bidi="th-TH"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="40"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style></w:styles>` },
    { name: 'word/settings.xml', data: `${declaration}<w:settings xmlns:w="${W}"><w:displayBackgroundShape/><w:defaultTabStop w:val="720"/></w:settings>` },
    { name: 'word/fontTable.xml', data: `${declaration}<w:fonts xmlns:w="${W}">${[[bodyFont, 'Tahoma'], [titleFont, 'Times New Roman']].map(([font, alt]) => `<w:font w:name="${font}"><w:altName w:val="${alt}"/></w:font>`).join('')}</w:fonts>` },
    { name: 'word/_rels/document.xml.rels', data: `${declaration}<Relationships xmlns="${relsNS}">${['styles', 'settings', 'fontTable'].map(name => relation(`rId${name}`, name, `${name}.xml`)).join('')}${logo ? relation('rIdLogo', 'image', 'media/logo.png') : ''}</Relationships>` },
    { name: 'docProps/core.xml', data: `${declaration}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${xml(vm.no)}</dc:title><dc:creator>RICH INSURANCE</dc:creator></cp:coreProperties>` },
  ];
  if (logo) files.push({ name: 'word/media/logo.png', data: logoPng });
  return new Blob([zip(files)], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
}
