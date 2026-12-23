import test from 'node:test';
import assert from 'node:assert/strict';
import { parseIng, parseAmount } from '../js/ing.js';
import { categorize } from '../js/categories.js';
import * as A from '../js/analysis.js';
import { sampleCsv } from '../js/sample.js';

const load = (o) => parseIng(sampleCsv(o)).transactions.map(t => ({ ...t, ...categorize(t) }));
const TODAY = '2026-11-28';

test('bedragen', () => {
  assert.equal(parseAmount('1783,84'), 178384);
  assert.equal(parseAmount('1.783,84'), 178384);
  assert.equal(parseAmount('0,02'), 2);
});

test('beide ING-formaten', () => {
  const a = parseIng(sampleCsv()), b = parseIng(sampleCsv({ semicolon: true }));
  assert.equal(a.errors.length, 0); assert.equal(b.errors.length, 0);
  assert.equal(a.transactions.length, b.transactions.length);
  assert.ok(a.transactions.length > 300);
  const pin = a.transactions.find(t => t.kind === 'Betaalautomaat');
  assert.equal(pin.time, '17:12');
  assert.ok(a.transactions.some(t => t.roundup));
});

test('ontdubbelen: zelfde bestand twee keer geeft dezelfde ids', () => {
  const ids1 = parseIng(sampleCsv()).transactions.map(t => t.id);
  const lines = sampleCsv().split('\r\n');
  const ids2 = parseIng([lines[0], ...lines.slice(100)].join('\r\n')).transactions.map(t => t.id);
  assert.equal(new Set(ids1).size, ids1.length);
  const shared = ids2.filter(i => ids1.includes(i)).length;
  assert.equal(shared, ids2.length);
});

test('fout bestand', () => {
  assert.ok(parseIng('a,b,c\n1,2,3').errors.length);
});

test('categorieën', () => {
  const t = load();
  const by = n => t.find(x => x.name.startsWith(n)).category;
  assert.equal(by('Albert Heijn'), 'boodschappen');
  assert.equal(by('Voorbeeldbank Hyp'), 'wonen');
  assert.equal(by('Restaurant'), 'genieten');
  assert.equal(by('NOTPROVIDED'), 'sparen');
  assert.equal(by('Voorbeeld Werkgever'), 'inkomen');
});

test('terugkerend, meldingen en vooruitzicht', () => {
  const t = load();
  const rec = A.recurring(t, TODAY);
  assert.ok(rec.monthly.find(r => r.name.startsWith('Voorbeeldbank')));
  const al = A.alerts(t, { budgets: {}, goals: [] }, TODAY);
  assert.ok(al.some(a => a.title.startsWith('Zekerheid') && /duurder/.test(a.title)), JSON.stringify(al.map(a => a.title)));
  assert.ok(al.some(a => a.title === 'Overgestapt?'));
  const f = A.forecast(t, { yearly: [] }, TODAY, 6);
  assert.equal(f.points.length, 6);
  assert.ok(f.parts.fixedOut > 160000 && f.parts.variable > 0);
  const p = A.weekdayPattern(t, TODAY);
  assert.ok(p.weekend > p.workday);
});

test('handmatige invoer koppelen aan bankboeking', () => {
  const t = load();
  const bank = t.find(x => x.name.startsWith('Lidl'));
  const manual = { id: 'm_1', source: 'manual', date: A.addDays(bank.date, -1), amount: bank.amount, category: 'boodschappen', post: 'Boodschappen week', who: 'samen' };
  const ch = A.matchManual([...t, manual]);
  assert.equal(ch.find(c => c.id === 'm_1').linkedTo, bank.id);
  assert.equal(ch.find(c => c.id === bank.id).post, 'Boodschappen week');
});

test('spaardoel', () => {
  const s = A.goalStatus({ target: 300000, saved: 100000, date: '2027-07-01', created: '2026-07-01' }, '2026-12-01');
  assert.equal(s.onTrack, false);
  assert.ok(s.perMonth > 25000);
});

test('zelf ingevuld saldo gaat voor een ouder bankbestand', () => {
  const t = load();
  const bank = A.latestBalance(t);
  const o = A.latestBalance(t, { balanceOverride: { amount: -133179, date: '2026-12-02' } });
  assert.equal(o.amount, -133179); assert.equal(o.from, 'zelf');
  const old = A.latestBalance(t, { balanceOverride: { amount: 5, date: '2020-01-01' } });
  assert.equal(old.amount, bank.amount);
  const f = A.forecast(t, { balanceOverride: { amount: -133179, date: '2026-12-02' } }, '2026-12-02', 2);
  assert.equal(f.start.balance, -133179);
});

test('prognose eind van de week en maand', () => {
  const t = load();
  const bal = A.latestBalance(t);
  const w = A.projectTo(t, {}, '2026-11-28', '2026-11-29');
  const m = A.projectTo(t, {}, '2026-11-28', '2026-12-31');
  assert.ok(w.amount < bal.amount); // alleen dagelijkse uitgaven
  assert.ok(m.fixed !== 0); // salaris en vaste lasten vallen erin
  assert.ok(Number.isFinite(m.amount));
});

test('ING-pushmelding wordt herkend', async () => {
  const A = await import('../js/analysis.js');
  const a = A.parsePush('ING', '€ 12,34 betaald bij ALBERT HEIJN 1234');
  assert.equal(a.amount, -1234); assert.equal(a.name, 'ALBERT HEIJN 1234');
  const b = A.parsePush('Bijschrijving', '€ 3.450,00 bijgeschreven van Voorbeeld Werkgever BV');
  assert.equal(b.amount, 345000);
  const c = A.parsePush('ING', 'Er is € 45,00 afgeschreven door Belnet Mobiel. Saldo € 1.234,56');
  assert.equal(c.balance, 123456);
  assert.equal(A.parsePush('ING', 'Welkom terug'), null);
});

test('dezelfde pushmelding van twee telefoons telt één keer', async () => {
  const A = await import('../js/analysis.js');
  const base = { source: 'melding', date: '2026-12-02', amount: -1234, notes: '€ 12,34 betaald bij AH' };
  const txs = [{ ...base, id: 'tx_melding_a', at: '2026-12-02T10:00:00Z' }, { ...base, id: 'tx_melding_b', at: '2026-12-02T10:01:10Z' }, { ...base, id: 'tx_melding_c', at: '2026-12-02T15:00:00Z' }];
  assert.equal(A.effective(txs).length, 2);
});

test('alleen meldingen van rekening ...918', async () => {
  const A = await import('../js/analysis.js');
  assert.equal(A.pushFromAccount('€ 5,00 betaald bij AH. Rekening ***918', '918'), true);
  assert.equal(A.pushFromAccount('€ 5,00 afgeschreven van NL12INGB0001234567', '918'), false);
  assert.equal(A.pushFromAccount('€ 5,00 afgeschreven van NL12 INGB 0006 543918', '918'), true);
  assert.equal(A.pushFromAccount('€ 5,00 betaald bij Albert Heijn 1234', '918'), true);
  assert.equal(A.pushFromAccount('Betaalrekening …742: € 5,00', '918'), false);
});

test('echt ING-formaat: Naar/Van en rekening *860', async () => {
  const A = await import('../js/analysis.js');
  const a = A.parsePush('Bedrag betaald', '-29,98 EUR van rekening *860.\nNaar: bol.com');
  assert.equal(a.amount, -2998); assert.equal(a.name, 'bol.com');
  assert.equal(A.pushFromAccount('-29,98 EUR van rekening *860.\nNaar: bol.com', '918'), false);
  assert.equal(A.pushFromAccount('-29,98 EUR van rekening *918.\nNaar: bol.com', '918'), true);
});

test('prognose loopt gelijk met het echte verloop, ook met wisselend salaris en onbekende uitgaven', () => {
  let i = 0;
  const t = load().map(x => x.category === 'inkomen' ? { ...x, amount: Math.round(x.amount * [0.8, 1.25, 0.95][i++ % 3]) }
    : x.category === 'boodschappen' && (i++ % 2) ? { ...x, category: 'overig' } : x);
  const today = A.addDays(t.map(x => x.date).sort().at(-1), 1);
  const fm = A.flowModel(t, today);
  // gemiddelde netto stroom per maand volgens het model en volgens de boekingen zelf
  const model = fm.fixed.reduce((a, r) => a + r.amount, 0) - fm.perDay.reduce((a, b) => a + b, 0) * 52 / 12 + fm.otherPerDay * 30.4;
  const real = fm.months.reduce((a, m) => a + A.effective(t).filter(x => x.source === 'ing' && x.date.slice(0, 7) === m).reduce((s, x) => s + x.amount, 0), 0) / fm.months.length;
  assert.ok(Math.abs(model - real) < 30000, `model ${model} vs echt ${real}`);
  assert.ok(fm.fixed.some(r => r.amount > 0)); // salaris staat op zijn eigen dag
});

test('indeelregel op omschrijving gaat voor regel op naam', async () => {
  const { categorize } = await import('../js/categories.js');
  const rules = [{ match: 'mw s voorbeeld', category: 'zakgeld' }, { match: 'mw s voorbeeld', text: 'creditcard', category: 'creditcard' }];
  assert.equal(categorize({ name: 'Mw S Voorbeeld', notes: 'Omschrijving: Creditcard december IBAN: NL00', amount: -50000 }, rules).category, 'creditcard');
  assert.equal(categorize({ name: 'Mw S Voorbeeld', notes: 'Omschrijving: zakgeld IBAN: NL00', amount: -5000 }, rules).category, 'zakgeld');
});

test('eenmalig hoger salaris loopt niet door in de verwachting, en is zelf aan te passen', () => {
  const t = load();
  const today = A.addDays(t.map(x => x.date).sort().at(-1), 1);
  const sal = t.filter(x => x.category === 'inkomen' && x.amount > 100000).sort((a, b) => a.date < b.date ? -1 : 1);
  const last = sal.at(-1);
  const spiked = t.map(x => x.id === last.id ? { ...x, amount: x.amount + 150000 } : x);
  const it = A.flowModel(spiked, today).fixed.find(r => r.amount > 100000);
  assert.ok(Math.abs(it.amount - last.amount) < 20000, `verwacht ${it.amount}, gewoon ${last.amount}`);
  const d = '2027-02-' + String(Math.min(it.day, 28)).padStart(2, '0');
  assert.equal(A.adjusted({ fixedAdj: { [it.key + '@2027-02']: 123400 } }, it, d), 123400);
  assert.equal(A.adjusted({ fixedAdj: { [it.key]: { amount: 99900, from: '2027-03' } } }, it, d), it.amount);
});

test('overboeking van de andere eigen rekening wordt herkend', () => {
  const m = '-0,01 EUR van rekening *860.\nNaar: Mw X Voorbeeld,Hr Y Voorbeeld';
  assert.equal(A.pushFromAccount(m, '918'), false);
  const q = A.parsePush('Bedrag betaald', m);
  assert.equal(q.amount, -1);
  assert.ok(q.name.toLowerCase().includes('mw x voorbeeld'));
  assert.equal(A.pushAccounts(m)[0], '860');
});

test('storting en opname voor de aannemer: als paar herkend, en doorgeboekt telt niet mee', () => {
  const t = load();
  const today = A.addDays(t.map(x => x.date).sort().at(-1), 1);
  const d = A.addDays(today, -200);
  const pin = { id: 'ing_test_in', source: 'ing', date: d, name: 'Hr Voorbeeld', amount: 200000, category: 'inkomen', notes: '' };
  const pout = { id: 'ing_test_out', source: 'ing', date: A.addDays(d, 3), name: 'Geldmaat Plaats', amount: -200000, category: 'contant', notes: '', kind: 'Geldautomaat' };
  const withPair = [...t, pin, pout];
  const pr = A.passPairs(withPair, today);
  assert.ok(pr.some(p => p.in.id === 'ing_test_in' && p.out.id === 'ing_test_out'));
  const marked = [...t, { ...pin, passThrough: true }, { ...pout, passThrough: true }];
  assert.equal(A.passPairs(marked, today).some(p => p.in.id === 'ing_test_in'), false);
  const m = d.slice(0, 7), next = (Number(m.slice(0, 4)) + 1) + m.slice(4);
  assert.equal(A.seasonFactor(marked, next).factor?.toFixed(3), A.seasonFactor(t, next).factor?.toFixed(3));
  assert.equal(A.incidental(marked, today).perMonth, A.incidental(t, today).perMonth);
});

test('melding zonder winkelnaam krijgt een neutrale naam, die je niet als vaste naam kunt onthouden', () => {
  const p = A.parsePush('Bedrag betaald', '-24,08 EUR van rekening *918.');
  assert.equal(p.amount, -2408);
  assert.equal(p.name, A.GENERIC_OUT);
  assert.ok(A.isGenericName(p.name));
  assert.ok(A.isGenericName('van rekening *918.'));
  assert.equal(A.isGenericName('Albert Heijn'), false);
  assert.equal(A.parsePush('Bedrag betaald', '-24,08 EUR van rekening *918. Naar: Albert Heijn 1234').name, 'Albert Heijn 1234');
  assert.equal(A.parsePush('Bedrag ontvangen', '+150,00 EUR op rekening *918.').name, A.GENERIC_IN);
});

test('winkel na rekeningnummer in ING-melding', () => {
  const a = A.parsePush('ING', '-25,99 EUR van rekening *918. Gall & Gall 6883');
  assert.equal(a.name, 'Gall & Gall'); assert.equal(a.amount, -2599);
  assert.equal(A.parsePush('', '-102,86 EUR van rekening *918. Albert Heijn 1045').name, 'Albert Heijn');
  assert.ok(A.isGenericName(A.parsePush('', '-24,08 EUR van rekening *918.').name));
});

test('vaste post verzetten naar andere datum', () => {
  const r = { key: '+salaris', day: 25, amount: 300000 };
  const st = { fixedAdj: { '+salaris#2026-12': '2026-12-19' } };
  assert.deepEqual(A.fixedOn(st, r, '2026-12-25'), []);
  assert.deepEqual(A.fixedOn(st, r, '2026-12-19'), ['2026-12']);
  assert.deepEqual(A.fixedOn(st, r, '2027-01-25'), ['2027-01']);
  const st2 = { fixedAdj: { '+salaris#2027-01': '2026-12-30' } };
  assert.deepEqual(A.fixedOn(st2, r, '2026-12-30'), ['2027-01']);
  assert.deepEqual(A.fixedOn(st2, r, '2026-12-25'), ['2026-12']);
});

test('instellingen samenvoegen per onderdeel', async () => {
  const S = await import('../js/store.js');
  const rainer = S.stampSettings(null, { id: 'settings', balanceOverride: { amount: 100 }, rules: [{ match: 'x' }], people: ['R', 'S'], updatedAt: 100 }, 100);
  // ander apparaat wijzigt later alleen de namen
  const sandra = S.stampSettings({ ...rainer }, { ...rainer, people: ['Rainer', 'Sandra'], updatedAt: 200 }, 200);
  const m = S.mergeSettings(rainer, sandra);
  assert.deepEqual(m.people, ['Rainer', 'Sandra']);
  assert.deepEqual(m.balanceOverride, { amount: 100 });
  // ondertussen past dit apparaat het saldo aan (nog later): blijft staan
  const r2 = S.stampSettings(rainer, { ...rainer, balanceOverride: { amount: 200 }, updatedAt: 300 }, 300);
  const m2 = S.mergeSettings(r2, sandra);
  assert.deepEqual(m2.balanceOverride, { amount: 200 }); assert.deepEqual(m2.people, ['Rainer', 'Sandra']);
});

test('saldo blijft kloppen na import zonder saldokolom', () => {
  const st = { balanceOverride: { amount: 10000, date: '2026-12-10', at: '2026-12-10T10:00:00.000Z' } };
  const m1 = { id: 'tx_melding_a', source: 'melding', at: '2026-12-12T09:00:00.000Z', date: '2026-12-12', amount: 613629, notes: 'a', balance: null };
  const m2 = { id: 'tx_melding_b', source: 'melding', at: '2026-12-13T09:00:00.000Z', date: '2026-12-13', amount: -2000, notes: 'b', balance: null };
  assert.equal(A.latestBalance([m1, m2], st).amount, 10000 + 613629 - 2000);
  // ING-bestand komt binnen: meldingen gekoppeld, plus een gemiste boeking en een van vóór het saldo
  const i1 = { id: 'ing_1', source: 'ing', date: '2026-12-12', amount: 613629, balance: null };
  const i2 = { id: 'ing_2', source: 'ing', date: '2026-12-13', amount: -2000, balance: null };
  const i3 = { id: 'ing_3', source: 'ing', date: '2026-12-14', amount: -500, balance: null };
  const i4 = { id: 'ing_4', source: 'ing', date: '2026-12-10', amount: -700, balance: null };
  const txs = [{ ...m1, linkedTo: 'ing_1' }, { ...m2, linkedTo: 'ing_2' }, i1, i2, i3, i4];
  assert.equal(A.latestBalance(txs, st).amount, 10000 + 613629 - 2000 - 500);
});

test('mogelijk dubbele melding: eerst melden, pas na bevestigen meetellen', () => {
  const st = { balanceOverride: { amount: 100000, date: '2026-12-22', at: '2026-12-22T10:00:00.000Z' } };
  const a = { id: 'tx_melding_1', source: 'melding', at: '2026-12-23T07:00:00.000Z', date: '2026-12-23', amount: -55676, notes: 'x', name: 'SPORT BSO', balance: null };
  const b = { ...a, id: 'tx_melding_2', at: '2026-12-23T07:00:05.000Z', maybeDup: true };
  assert.equal(A.latestBalance([a, b], st).amount, 100000 - 55676);
  assert.ok(A.alerts([a, b], {}, '2026-12-23').some(x => x.dup === 'tx_melding_2'));
  const ok = { ...b, maybeDup: false, dupOk: true };
  assert.equal(A.latestBalance([a, ok], st).amount, 100000 - 2 * 55676);
});
