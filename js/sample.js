// Verzonnen voorbeelddata in ING-formaat (geen echte gegevens)
export function sampleCsv({ from = '2026-01-01', to = '2026-11-28', semicolon = false } = {}) {
  let s = 20260101 >>> 0; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const rows = []; let bal = 150000;
  const add = (date, name, af, cents, kind, notes = '') => { bal += af ? -cents : cents; rows.push([date, name, af ? 'Af' : 'Bij', cents, kind, notes, bal]); };
  for (let d = new Date(from + 'T12:00:00'); d <= new Date(to + 'T12:00:00'); d.setDate(d.getDate() + 1)) {
    const day = d.getDate(), wd = d.getDay(), m = d.getMonth() + 1;
    const ds = d.toISOString().slice(0, 10).replace(/-/g, '');
    const pin = (n, c) => add(ds, n, true, c, 'Betaalautomaat', `Pasvolgnr: ${(day + wd + n.length) % 3 ? "001" : "002"} Datum: ${ds.slice(6)}-${ds.slice(4, 6)}-${ds.slice(0, 4)} Tijd: 17:12`);
    if (day === 24) add(ds, 'Voorbeeld Werkgever BV', false, 345000, 'Overschrijving', 'Salaris');
    if (day === 25) add(ds, 'Voorbeeld Bedrijf Twee', false, 160000, 'Overschrijving', 'Salaris');
    if (day === 28) add(ds, 'Voorbeeldbank Hypotheken', true, 165000, 'Incasso', 'Termijnbetaling hypotheek');
    if (day === 2) add(ds, 'Zekerheid Verzekeringen NV', true, m >= 9 ? 3517 : 3264, 'Incasso', 'Premie inboedel');
    if (day === 6) add(ds, 'Stroom en Gas BV', true, 21000, 'Incasso', 'Termijnbedrag energie');
    if (day === 12) add(ds, 'Belnet Mobiel', true, 4500, 'Incasso', 'Abonnement');
    if (day === 27 && m <= 9) add(ds, 'Oude Autoverzekering', true, 4384, 'Incasso', 'Autoverzekering');
    if (day === 5 && m >= 10) add(ds, 'Nieuwe Autoverzekering', true, 4384, 'Incasso', 'Autoverzekering');
    if (day === 26) add(ds, 'Oranje spaarrekening', true, 30000, 'Online bankieren', 'Naar Oranje spaarrekening');
    if (wd === 1 || wd === 4) pin('Albert Heijn 1234 PLAATS NLD', 4000 + Math.round(rnd() * 6000));
    if (wd === 6) { pin('Lidl 99 PLAATS NLD', 5000 + Math.round(rnd() * 5000)); pin('Slagerij Voorbeeld PLAATS', 1500 + Math.round(rnd() * 2500)); }
    if (wd === 5 && rnd() < 0.5) pin('Restaurant De Proef PLAATS', 4000 + Math.round(rnd() * 6000));
    if (rnd() < 0.08) pin('Sportclub Bar PLAATS', 450 + Math.round(rnd() * 900));
    if (Math.round(d.getTime() / 864e5) % 42 === 0) pin('Kapper Knipwerk PLAATS', 3500);
    if (rnd() < 0.06) add(ds, 'bol.com', true, 1500 + Math.round(rnd() * 5000), 'iDEAL', '');
    if (rnd() < 0.3) add(ds, 'NOTPROVIDED', true, Math.round(rnd() * 99), 'Overschrijving', 'Naar Oranje spaarrekening X00000000 Afronding');
  }
  rows.reverse(); // ING: nieuwste bovenaan
  const S = semicolon ? ';' : ',';
  const money = c => (c / 100).toFixed(2).replace('.', ',');
  const q = v => `"${String(v).replace(/"/g, '""')}"`;
  const head = semicolon ? ['Datum', 'Naam / Omschrijving', 'Rekening', 'Tegenrekening', 'Code', 'Af Bij', 'Bedrag (EUR)', 'Mutatiesoort', 'Mededelingen', 'Saldo na mutatie', 'Tag']
    : ['Datum', 'Naam / Omschrijving', 'Code', 'Af Bij', 'Bedrag (EUR)', 'Mutatiesoort', 'Mededelingen', 'Saldo na mutatie', 'Tag'];
  return [head.join(S), ...rows.map(r => (semicolon
    ? [r[0], r[1], 'NL00TEST0000000000', '', 'BA', r[2], money(r[3]), r[4], r[5], money(r[6]), '']
    : [r[0], r[1], 'BA', r[2], money(r[3]), r[4], r[5], money(r[6]), '']).map(q).join(S))].join('\r\n');
}
