// ING CSV-import. Werkt met komma- en puntkommabestanden, met of zonder
// de kolommen Rekening/Tegenrekening. Pure functies, ook te testen in Node.

export function parseCsv(text) {
  text = text.replace(/^﻿/, '');
  const first = text.split(/\r?\n/, 1)[0] || '';
  const sep = (first.match(/;/g) || []).length > (first.match(/,/g) || []).length ? ';' : ',';
  const rows = [];
  let row = [], field = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else q = false;
      } else field += c;
    } else if (c === '"') q = true;
    else if (c === sep) { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some(v => v !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some(v => v !== '')) rows.push(row);
  return rows;
}

const norm = s => s.toLowerCase().replace(/[^a-z]/g, '');

function findCol(header, ...names) {
  const h = header.map(norm);
  for (const n of names) {
    const i = h.indexOf(norm(n));
    if (i >= 0) return i;
  }
  return -1;
}

export function parseAmount(s) {
  s = String(s).trim().replace(/\s/g, '');
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  return Math.round(parseFloat(s) * 100); // centen
}

function ymd(s) {
  s = String(s).trim();
  if (/^\d{8}$/.test(s)) return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  const m = s.match(/^(\d{2})-(\d{2})-(\d{4})$/);
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  return s.slice(0, 10);
}

// Eenvoudige, stabiele hash voor ontdubbelen
export function hash(str) {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(36) + (h1 >>> 0).toString(36);
}

// Geeft { transactions, account, errors }
export function parseIng(text) {
  const rows = parseCsv(text);
  if (!rows.length) return { transactions: [], errors: ['Leeg bestand'] };
  const header = rows[0];
  const c = {
    date: findCol(header, 'Datum'),
    name: findCol(header, 'Naam / Omschrijving', 'Naam/Omschrijving', 'Omschrijving'),
    account: findCol(header, 'Rekening'),
    counter: findCol(header, 'Tegenrekening'),
    code: findCol(header, 'Code'),
    dir: findCol(header, 'Af Bij', 'Af/Bij'),
    amount: findCol(header, 'Bedrag (EUR)', 'Bedrag'),
    kind: findCol(header, 'Mutatiesoort'),
    notes: findCol(header, 'Mededelingen'),
    balance: findCol(header, 'Saldo na mutatie'),
    tag: findCol(header, 'Tag'),
  };
  if (c.date < 0 || c.amount < 0 || c.dir < 0) {
    return { transactions: [], errors: ['Dit lijkt geen ING CSV-bestand: kolommen Datum, Af Bij of Bedrag ontbreken.'] };
  }
  const get = (r, i) => (i >= 0 ? (r[i] ?? '').trim() : '');
  const seen = new Map();
  const out = [], errors = [];
  for (let k = 1; k < rows.length; k++) {
    const r = rows[k];
    const cents = parseAmount(get(r, c.amount));
    if (!Number.isFinite(cents)) { errors.push(`Regel ${k + 1}: bedrag onleesbaar`); continue; }
    const af = /^af$/i.test(get(r, c.dir));
    const notes = get(r, c.notes);
    const bookDate = ymd(get(r, c.date));
    // Echte pindatum en -tijd staan in de mededelingen
    const pm = notes.match(/Datum:\s*(\d{2})-(\d{2})-(\d{4})(?:\s+Tijd:\s*(\d{2}:\d{2}))?/);
    const date = pm ? `${pm[3]}-${pm[2]}-${pm[1]}` : bookDate;
    const t = {
      date, bookDate, time: pm && pm[4] ? pm[4] : '',
      name: get(r, c.name),
      account: get(r, c.account),
      counter: get(r, c.counter),
      code: get(r, c.code),
      kind: get(r, c.kind),
      notes,
      amount: af ? -cents : cents,
      balance: c.balance >= 0 && get(r, c.balance) ? parseAmount(get(r, c.balance)) : null,
      source: 'ing',
      seq: k,
    };
    t.roundup = /afronding/i.test(notes) && /spaar/i.test(notes);
    const base = [bookDate, t.name, t.amount, t.balance, notes].join('|');
    const n = (seen.get(base) || 0) + 1; // identieke regels op één dag blijven apart
    seen.set(base, n);
    t.id = 'ing_' + hash(base + '#' + n);
    out.push(t);
  }
  return { transactions: out, account: out.find(t => t.account)?.account || '', errors };
}
