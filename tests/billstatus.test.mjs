// Paid status reaches the list (record content AND the summary in the description), and survives a re-export,
// a delete + restore and a fresh read. Synthetic data only. Run: node tests/billstatus.test.mjs
import assert from 'node:assert/strict';
import { loadBackend } from './fake-drive.mjs';

let checks = 0;
const eq = (a, b, m = '') => { assert.deepEqual(a, b, m); checks++; };
const { B, Drive, props } = loadBackend('ACTIONS, billRead');
const owner = { email: 'owner@example.com', name: 'TEST' };
const run = (a, req = {}) => B.ACTIONS[a].run(req, owner, 'admin');
const c = run('saveCustomer', { customer: { name: 'ทดสอบ TEST' } });
props.BL_TEST_CID = c.id;
const v = run('saveVehicle', { vehicle: { customerId: c.id, plate: '99-9999', ym: '2026-12' } });
const pdf = Buffer.from('%PDF-1.7\nSynthetic\n%%EOF').toString('base64');
const bill = { customerId: c.id, company: false, issue: '2026-12-18', due: '2027-01-17', vatRate: 7, cust: { name: 'ทดสอบ TEST', address: '' },
  rows: [{ net: '10000', final: '9500', plate: '99-9999', vehicleId: v.id }], n: 1 };
const r = run('billSave', { reqId: 'status_request_1', view: 'main', name: 'test', pdf, bill });
const listed = () => run('billList').bills.find(b => b.id === r.id)?.status;
const desc = () => JSON.parse(Drive.files[r.id].description).status;
const content = () => B.billRead(r.id).paid;
const all = st => { eq([listed(), desc(), run('billList', { cid: c.id }).bills[0].status, Drive.files[r.id].appProperties.status, Drive.files[r.pdfId].appProperties.status], [st, st, st, st, st]); };

all('unpaid');
run('billStatus', { id: r.id, paid: { main: '2026-12-18' } });
all('paid'); eq(content().main, '2026-12-18');
// re-export from a window opened BEFORE Paid (its form has no paid field): Paid stays
run('billSave', { id: r.id, reqId: 'status_request_2', view: 'main', name: 'test', pdf, bill });
all('paid'); eq(content().main, '2026-12-18');
// the window can also send the single instalment key for a one-payment bill
run('billStatus', { id: r.id, paid: { main: '' } }); all('unpaid');
run('billStatus', { id: r.id, paid: { '1': '2026-12-19' } }); all('paid');
run('billStatus', { id: r.id, paid: { '1': '' } }); all('unpaid');
run('billStatus', { id: r.id, paid: { main: '2026-12-18' } }); all('paid');
// delete + restore (Trash & History) keeps Paid
run('billDelete', { id: r.id });
eq(listed(), undefined);
run('histRestore', { id: run('histList').items.find(h => h.type === 'bill').id });
all('paid'); eq(content().main, '2026-12-18');
console.log(`billstatus: ${checks} checks passed`);
