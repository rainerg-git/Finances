// Berekeningen: weekpatroon, terugkerende lasten, vooruitzicht, meldingen.
// Bedragen in centen. Datums als 'JJJJ-MM-DD'. Pure functies.
import { catById, payeeKey, CATEGORIES } from './categories.js';

export const toDate = s => new Date(s + 'T12:00:00');
export const iso = d => d.toISOString().slice(0, 10);
export const addDays = (s, n) => { const d = toDate(s); d.setDate(d.getDate() + n); return iso(d); };
export const daysBetween = (a, b) => Math.round((toDate(b) - toDate(a)) / 864e5);
export function weekStart(s) { const d = toDate(s); const wd = (d.getDay() + 6) % 7; d.setDate(d.getDate() - wd); return iso(d); }
export function isoWeek(s) {
  const d = toDate(s); d.setDate(d.getDate() + 3 - ((d.getDay() + 6) % 7));
  const y = new Date(d.getFullYear(), 0, 4);
  return 1 + Math.round(((d - y) / 864e5 - 3 + ((y.getDay() + 6) % 7)) / 7);
}
const median = a => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const typeOf = t => catById(t.category).type;

// Handmatige uitgaven die al aan een bankboeking gekoppeld zijn tellen niet mee
// Zonder gekoppelde, verwijderde en dubbele pushmeldingen (en/of-rekening: beide telefoons krijgen dezelfde melding)
// Rekenwerk onthouden zolang de boekingen niet veranderen (de app maakt bij elke wijziging een nieuwe lijst)
const memo = new WeakMap();
function cached(txs, key, fn) {
  let m = memo.get(txs); if (!m) { m = new Map(); memo.set(txs, m); }
  if (!m.has(key)) m.set(key, fn());
  return m.get(key);
}

export function effective(txs) { return cached(txs, 'eff', () => effective0(txs)); }
function effective0(txs) {
  // mogelijk dubbele melding: telt pas mee als jullie zeggen dat hij er echt twee keer in hoort
  const out = txs.filter(t => !t.linkedTo && !t.deleted && !t.maybeDup);
  if (!out.some(t => t.source === 'melding')) return out;
  const seen = [];
  return out.filter(t => {
    if (t.source !== 'melding' || t.dupOk) return true;
    const ms = Date.parse(t.at || t.date);
    if (seen.some(x => x.amount === t.amount && x.notes === t.notes && Math.abs(x.ms - ms) <= 15 * 60000)) return false;
    seen.push({ amount: t.amount, notes: t.notes, ms });
    return true;
  });
}

// Paren: grote bijschrijving en binnen 14 dagen een afschrijving van ongeveer hetzelfde bedrag (laatste 2 jaar)
export function passPairs(txs, today) {
  return cached(txs, 'pairs' + today, () => {
    const from = addDays(today, -730);
    const bank = effective(txs).filter(t => isBank(t) && !t.passThrough && !t.oneOff && t.date >= from && !t.roundup);
    const recKeys = new Set(recurring(txs, today).monthly.map(r => r.key));
    const used = new Set(), out = [];
    const ins = bank.filter(t => t.amount >= 25000 && !recKeys.has('+' + payeeKey(t.name))).sort((a, b) => b.amount - a.amount);
    for (const i of ins) {
      const o = bank.filter(t => t.amount < 0 && !used.has(t.id) && !recKeys.has('-' + payeeKey(t.name)) && daysBetween(i.date, t.date) >= 0 && daysBetween(i.date, t.date) <= 14 && Math.abs(-t.amount - i.amount) <= i.amount * 0.1 && catById(t.category).type !== 'sparen')
        .sort((a, b) => Math.abs(-a.amount - i.amount) - Math.abs(-b.amount - i.amount))[0];
      if (o) { used.add(o.id); out.push({ in: i, out: o }); }
    }
    return out.sort((a, b) => a.in.date < b.in.date ? 1 : -1);
  });
}

// Echte bankboekingen: uit het ING-bestand of via een ING-pushmelding (de hoofdbron; het bestand is aanvulling).
// Na een import is een melding gekoppeld (linkedTo) en telt alleen de boeking uit het bestand.
export const isBank = t => t.source === 'ing' || t.source === 'melding';
// voor herkenning van vaste posten: meldingen zonder winkelnaam niet groeperen
const named = t => t.source === 'ing' || !isGenericName(t.name);

// Voor gemiddelden en voorspellingen: zonder boekingen die als eenmalig zijn gemarkeerd
export const modelTxs = txs => cached(txs, 'model', () => effective(txs).filter(t => !t.oneOff && !t.passThrough));

// Dagelijkse, beïnvloedbare uitgaven: geen vaste lasten, sparen of eigen overboekingen
export const isDaily = t => t.amount < 0 && ['variabel', 'genieten', 'onvoorzien'].includes(typeOf(t)) && t.category !== 'reizen';

// Koppel handmatige invoer aan latere bankboekingen (zelfde bedrag, binnen een week)
export function matchManual(txs) {
  const bank = txs.filter(t => t.source === 'ing' && !t.deleted);
  const used = new Set(txs.filter(t => t.linkedTo).map(t => t.linkedTo));
  const changes = [];
  for (const m of txs.filter(t => (t.source === 'manual' || t.source === 'melding') && !t.linkedTo && !t.deleted && !t.cash)) {
    const hit = bank.find(b => !used.has(b.id) && b.amount === m.amount && !b.fromManual &&
      daysBetween(m.date, b.date) >= -1 && daysBetween(m.date, b.date) <= 6);
    if (hit) {
      used.add(hit.id);
      changes.push({ ...m, linkedTo: hit.id });
      changes.push({ ...hit, category: m.category, post: m.post || hit.post, who: m.who || hit.who, note: m.note || hit.note, fromManual: m.id, sure: true });
    }
  }
  return changes;
}

export function dayTotals(txs, ws) {
  const days = Array.from({ length: 7 }, (_, i) => ({ date: addDays(ws, i), total: 0 }));
  for (const t of effective(txs)) {
    if (!isDaily(t)) continue;
    const i = daysBetween(ws, t.date);
    if (i >= 0 && i < 7) days[i].total += -t.amount;
  }
  return days;
}

// Referentiedatum voor gemiddelden: niet later dan de laatste bankgegevens,
// anders tellen weken zonder gegevens als "niets uitgegeven"
export function refDate(txs, today) {
  let last = '';
  for (const t of txs) if (isBank(t) && !t.deleted && t.date > last) last = t.date;
  if (!last || last >= today) return today;
  return addDays(last, 1);
}

// Gemiddelde per weekdag over de laatste `weeks` volle weken
export function weekdayPattern(txs, today, weeks = 12) {
  today = refDate(txs, today);
  const end = weekStart(today), start = addDays(end, -7 * weeks);
  const sum = Array(7).fill(0);
  for (const t of modelTxs(txs)) {
    if (!isDaily(t) || t.date < start || t.date >= end) continue;
    sum[(toDate(t.date).getDay() + 6) % 7] += -t.amount;
  }
  const per = sum.map(v => Math.round(v / weeks));
  const workday = Math.round(per.slice(0, 4).reduce((a, b) => a + b, 0) / 4);
  const weekend = Math.round(per.slice(4).reduce((a, b) => a + b, 0) / 3);
  return { per, workday, weekend, start, end };
}

export function weeklyAverage(txs, today, cat, weeks = 12) {
  today = refDate(txs, today);
  const end = weekStart(today), start = addDays(end, -7 * weeks);
  let s = 0;
  for (const t of modelTxs(txs)) if (t.amount < 0 && t.category === cat && t.date >= start && t.date < end) s += -t.amount;
  return Math.round(s / weeks);
}

export function spentInWeek(txs, ws, cat) {
  const we = addDays(ws, 7);
  return effective(txs).filter(t => t.amount < 0 && t.category === cat && t.date >= ws && t.date < we).reduce((a, t) => a - t.amount, 0);
}

// Terugkerende boekingen herkennen (maandelijks en jaarlijks)
export function recurring(txs, today) { return cached(txs, 'rec' + today, () => recurring0(txs, today)); }
function recurring0(txs, today) {
  const groups = new Map();
  for (const t of modelTxs(txs)) {
    if (!isBank(t) || !named(t) || t.roundup) continue;
    const k = (t.amount < 0 ? '-' : '+') + payeeKey(t.name);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(t);
  }
  const monthly = [], yearly = [];
  for (const [k, list] of groups) {
    list.sort((a, b) => a.date < b.date ? -1 : 1);
    const byMonth = new Map();
    for (const t of list) { const m = t.date.slice(0, 7); byMonth.set(m, (byMonth.get(m) || 0) + t.amount); }
    const months = [...byMonth.keys()];
    const amounts = [...byMonth.values()];
    const med = median(amounts);
    const steady = amounts.filter(a => Math.abs(a - med) <= Math.abs(med) * 0.2 + 100).length;
    const last = list[list.length - 1];
    const active = daysBetween(last.date, today) <= 45;
    if (months.length >= 3 && steady >= months.length * 0.7 && list.length <= months.length * 3) {
      const lastAmt = byMonth.get(months[months.length - 1]);
      // vorige afwijkende bedrag en de maand waarin het veranderde
      let prevAmt = lastAmt, changedAt = null;
      for (let i = months.length - 2; i >= 0; i--) {
        if (Math.abs(byMonth.get(months[i]) - lastAmt) > 50) { prevAmt = byMonth.get(months[i]); changedAt = months[i + 1]; break; }
      }
      // verwachting: mediaan van de laatste drie maanden, zodat één uitschieter niet doorloopt
      const expect = Math.round(median(amounts.slice(-3)));
      monthly.push({ key: k, expect, name: last.name, category: last.category, direct: list.every(t => /incasso/i.test(t.kind || '')), amount: lastAmt, previous: prevAmt, changedAt, median: med,
        day: Math.round(median(list.map(t => toDate(t.date).getDate()))), first: list[0].date, last: last.date, active, count: list.length, months: months.length });
    } else if (list.length >= 2) {
      // jaarlijks: twee boekingen ~ een jaar uit elkaar, vergelijkbaar bedrag
      for (let i = 1; i < list.length; i++) {
        const gap = daysBetween(list[i - 1].date, list[i].date);
        if (gap >= 330 && gap <= 400 && Math.abs(list[i].amount - list[i - 1].amount) <= Math.abs(list[i - 1].amount) * 0.3) {
          yearly.push({ key: k, name: last.name, category: last.category, amount: list[i].amount, previous: list[i - 1].amount,
            next: addDays(list[i].date, 365), last: list[i].date });
          break;
        }
      }
    }
  }
  return { monthly, yearly };
}

// Maandoverzicht: in, uit, per categorie
export function monthSummary(txs, month) {
  const cats = {}; let income = 0, expense = 0, saved = 0;
  for (const t of effective(txs)) {
    if (t.date.slice(0, 7) !== month) continue;
    const type = typeOf(t);
    if (type === 'intern') continue;
    if (type === 'sparen') { saved -= t.amount; continue; }
    if (t.amount > 0) income += t.amount; else { expense -= t.amount; cats[t.category] = (cats[t.category] || 0) - t.amount; }
  }
  return { month, income, expense, saved, cats };
}

export function monthsBack(today, n) {
  const out = []; const d = toDate(today.slice(0, 8) + '15');
  for (let i = n - 1; i >= 0; i--) { const x = new Date(d); x.setMonth(d.getMonth() - i); out.push(iso(x).slice(0, 7)); }
  return out;
}

// Saldo: uit het laatste ING-bestand, of het zelf ingevulde saldo als dat nieuwer is.
export function latestBalance(txs, settings = {}) {
  const bank = txs.filter(t => t.source === 'ing' && t.balance != null && !t.deleted);
  let base = null;
  if (bank.length) {
    bank.sort((a, b) => (a.bookDate || a.date) < (b.bookDate || b.date) ? 1 : -1);
    const maxDay = bank[0].bookDate || bank[0].date;
    // ING zet de nieuwste boeking bovenaan; bij gelijke datum de laagste importvolgorde
    const b = bank.filter(t => (t.bookDate || t.date) === maxDay).sort((x, y) => (x.seq ?? 0) - (y.seq ?? 0))[0];
    base = { amount: b.balance, date: maxDay, from: 'ing', bankDate: maxDay };
  }
  const o = settings.balanceOverride;
  if (o && (!base || o.date >= base.date)) base = { amount: o.amount, date: o.date, from: 'zelf', bankDate: base?.bankDate || null };
  // alles wat na dat beginpunt van de rekening ging of erop kwam:
  // - pushmeldingen (op tijdstip), ook als ze inmiddels aan een boeking uit een ING-bestand zijn gekoppeld
  // - boekingen uit een ING-bestand zonder melding (gemist): als ze na de dag van het zelf ingevulde saldo vallen
  let baseAt = !base ? '' : base.from === 'zelf' ? (o.at || o.date + 'T00:00') : base.date + 'T23:59:59';
  const eff = effective(txs);
  const linked = new Map();
  for (const m of txs) if (m.source === 'melding' && m.linkedTo && !m.deleted && m.at) linked.set(m.linkedTo, m);
  const events = [];
  for (const t of eff) {
    if (t.source === 'melding' && t.at) events.push({ at: t.at, amount: t.amount, balance: t.balance, date: t.date });
    else if (t.source === 'ing' && base && base.from === 'zelf') {
      const m = linked.get(t.id);
      if (m) events.push({ at: m.at, amount: t.amount, balance: null, date: m.date });
      else if (t.date > base.date) events.push({ at: t.date + 'T12:00:00', amount: t.amount, balance: null, date: t.date });
    }
  }
  events.sort((a, b) => a.at < b.at ? -1 : a.at > b.at ? 1 : 0);
  for (const p of events) {
    if (p.at <= baseAt) continue;
    if (p.balance != null) base = { amount: p.balance, date: p.date, from: 'melding', at: p.at, bankDate: base?.bankDate || null };
    else if (base) base = { ...base, amount: base.amount + p.amount, date: p.date > base.date ? p.date : base.date, from: 'melding', at: p.at };
    baseAt = p.at;
  }
  if (!base) return null;
  // puur de bankrekening: zelf ingevoerde uitgaven tellen niet mee
  return base;
}

// Vooruitzicht per maand
export function forecast(txs, settings, today, months = 6) {
  const rec = recurring(txs, today);
  const eff = effective(txs);
  const ref = refDate(txs, today);
  const past = monthsBack(ref, 7).slice(0, 6); // laatste 6 volle maanden met gegevens
  const sums = past.map(m => monthSummary(txs, m));
  const activeMonthly = rec.monthly.filter(r => r.active);
  const fixedIn = activeMonthly.filter(r => r.amount > 0 && catById(r.category).type !== 'intern').reduce((a, r) => a + r.amount, 0);
  const fixedOut = activeMonthly.filter(r => r.amount < 0 && !['sparen', 'intern'].includes(catById(r.category).type)).reduce((a, r) => a - r.amount, 0);
  const savingOut = activeMonthly.filter(r => r.amount < 0 && catById(r.category).type === 'sparen').reduce((a, r) => a - r.amount, 0);
  const recKeys = new Set(activeMonthly.map(r => r.key));
  const isRec = t => recKeys.has((t.amount < 0 ? '-' : '+') + payeeKey(t.name));

  // variabel en genieten: weekgemiddelde laatste 12 weken, omgerekend naar maand
  const wEnd = weekStart(ref), wStart = addDays(wEnd, -84);
  let varSum = 0;
  for (const t of eff) {
    if (t.date < wStart || t.date >= wEnd || isRec(t) || !isDaily(t) || t.category === 'overig') continue;
    varSum -= t.amount;
  }
  const variable = Math.round(varSum * 52 / 12 / 12);
  // de rest (onvoorzien, overig, vakantie, losse overboekingen) en sparen: mediaan per maand
  const rest = [], save = [], inc = [];
  for (const m of past) {
    let r = 0, sv = 0, i = 0;
    for (const t of eff) {
      if (t.date.slice(0, 7) !== m) continue;
      const type = typeOf(t);
      if (type === 'intern') continue;
      // sparen netto: geld naar en van de spaarrekening tegen elkaar weggestreept
      if (type === 'sparen') { if (!isRec(t)) sv -= t.amount; continue; }
      if (t.amount > 0) { i += t.amount; continue; }
      if (isRec(t)) continue;
      if (!isDaily(t) || t.category === 'overig') r -= t.amount;
    }
    rest.push(r); save.push(sv); inc.push(i);
  }
  const mean = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0;
  const unforeseen = Math.round(mean(rest));
  const roundups = Math.round(mean(save));
  const income = Math.max(fixedIn, Math.round(mean(inc)));

  // seizoenspieken: zelfde maand vorig jaar t.o.v. gemiddelde
  // alleen volle maanden (niet de eerste en de lopende maand)
  const allMonths = [...new Set(eff.map(t => t.date.slice(0, 7)))].sort().slice(1).filter(m => m !== today.slice(0, 7));
  const dailyByMonth = {};
  for (const t of eff) if (isDaily(t)) { const m = t.date.slice(0, 7); if (allMonths.includes(m)) dailyByMonth[m] = (dailyByMonth[m] || 0) - t.amount; }
  const dailyAvg = allMonths.length ? Object.values(dailyByMonth).reduce((a, b) => a + b, 0) / allMonths.length : 0;
  const seasonal = m => {
    const sz = seasonFactor(txs, m);
    if (sz.known) return sz.peak ? Math.round(dailyAvg * Math.min(2, sz.factor - 1)) : 0;
    if (m.endsWith('-12')) return Math.round(dailyAvg * 0.15); // geen historie: december iets duurder
    return 0;
  };
  const yearlyAll = [...rec.yearly, ...(settings.yearly || []).map(y => ({ name: y.name, amount: -Math.abs(y.amount), next: y.next, manual: true }))];

  const bal = latestBalance(txs, settings);
  let balance = bal ? bal.amount : 0;
  const start = { month: today.slice(0, 7), balance };
  const points = [];
  const future = [];
  const d = toDate(today.slice(0, 8) + '15');
  for (let i = 1; i <= months; i++) { const x = new Date(d); x.setMonth(d.getMonth() + i); future.push(iso(x).slice(0, 7)); }
  // saldo per maandeinde met hetzelfde geldstroom-model als de week- en maandprognose
  let peakSum = 0, prev = balance;
  for (const m of future) {
    const peaks = seasonal(m);
    const yearlyHere = yearlyAll.filter(y => y.next && y.next.slice(5, 7) === m.slice(5, 7)).reduce((a, y) => a + y.amount, 0);
    peakSum += peaks;
    const end = iso(new Date(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0, 12));
    const pr = bal ? projectTo(txs, settings, today, end) : null;
    balance = (pr ? pr.amount : prev + income - fixedOut - variable - unforeseen - savingOut - roundups + yearlyHere) - peakSum;
    points.push({ month: m, balance, net: balance - prev, peaks, yearly: yearlyHere });
    prev = balance;
  }
  // bandbreedte: spreiding van het maandresultaat in het verleden
  const nets = sums.map(s => s.income - s.expense - s.saved);
  const mu = mean(nets);
  const sd = Math.sqrt(mean(nets.map(n => (n - mu) ** 2)));
  points.forEach((p, i) => { p.low = p.balance - sd * Math.sqrt(i + 1) * 0.6; p.high = p.balance + sd * Math.sqrt(i + 1) * 0.6; });
  return { start, points, parts: { income, fixedOut, variable, unforeseen, savingOut, roundups }, recurring: rec, yearly: yearlyAll, hasBalance: !!bal };
}

// Spaardoel: hoeveel per maand nodig en op schema?
export function goalStatus(g, today) {
  const left = Math.max(0, g.target - (g.saved || 0));
  const monthsLeft = Math.max(1, Math.round(daysBetween(today, g.date) / 30.4));
  const total = Math.max(1, daysBetween(g.created || today, g.date));
  const done = Math.min(1, Math.max(0, daysBetween(g.created || today, today) / total));
  const expected = g.target * done;
  return { left, perMonth: Math.ceil(left / monthsLeft), onTrack: (g.saved || 0) >= expected * 0.95, progress: Math.min(1, (g.saved || 0) / g.target) };
}

const eur = c => '€ ' + (Math.abs(c) / 100).toLocaleString('nl-NL', { minimumFractionDigits: 0, maximumFractionDigits: 0 });
const eur2 = c => '€ ' + (Math.abs(c) / 100).toLocaleString('nl-NL', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// Meldingen. Elke melding: { id, level: 'let'|'info'|'goed', title, text, action? }
export function alerts(txs, settings, today) {
  const out = [];
  // twee gelijke meldingen kort na elkaar: zelf laten kiezen of het er één of twee zijn
  for (const t of txs) if (t.maybeDup && !t.deleted && !t.linkedTo) out.unshift({ id: 'dup_' + t.id, level: 'let', title: `Dubbele boeking? ${String(t.name).slice(0, 30)}`,
    text: `Er kwam twee keer dezelfde melding binnen: ${eur2(t.amount)} op ${t.date.slice(8)}-${t.date.slice(5, 7)}${t.time ? ' om ' + t.time : ''}. Staat hij in de ING-app ook twee keer, kies dan "Twee keer". Anders telt hij één keer.`, dup: t.id });
  const rec = recurring(txs, today);
  for (const r of rec.monthly) {
    if (!r.active || r.amount >= 0 || r.previous >= 0 || !(r.direct || catById(r.category).type === 'vast')) continue;
    const inc = (r.previous - r.amount) / -r.previous;
    if (inc >= 0.04 && r.previous - r.amount >= 100 && r.changedAt && daysBetween(r.changedAt + '-01', today) <= 120) {
      const cat = catById(r.category);
      out.push({ id: 'duurder_' + r.key + r.changedAt, level: 'let', title: `${r.name.slice(0, 30)} is ${Math.round(inc * 100)}% duurder`, id2: r.changedAt,
        text: `Van ${eur2(r.previous)} naar ${eur2(r.amount)} per maand. Dat is ${eur((r.previous - r.amount) * 12)} per jaar extra.`,
        action: ['verzekering', 'energie', 'abonnement'].includes(r.category) ? { label: 'Vergelijken', tip: r.category } : null, category: cat.id });
    }
  }
  for (const y of rec.yearly) {
    if (y.amount < y.previous * 1.04 && -y.amount + y.previous >= 500) {
      out.push({ id: 'jaar_' + y.key + y.last, level: 'let', title: `${y.name.slice(0, 30)} is duurder dan vorig jaar`,
        text: `Van ${eur2(y.previous)} naar ${eur2(y.amount)}.`, action: { label: 'Vergelijken', tip: y.category } });
    }
  }
  // nieuwe incasso's
  const groups = new Map();
  for (const t of effective(txs)) if (t.source === 'ing' && t.kind === 'Incasso' && t.amount < 0) {
    const k = payeeKey(t.name); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(t);
  }
  const bankDates = txs.filter(t => isBank(t) && !t.deleted).map(t => t.date).sort();
  const firstBank = bankDates[0];
  for (const [k, list] of groups) {
    const first = list.map(t => t.date).sort()[0];
    if (firstBank && daysBetween(firstBank, first) > 60 && daysBetween(first, today) <= 45) {
      out.push({ id: 'nieuw_' + k + first, level: 'info', title: `Nieuwe incasso: ${list[0].name.slice(0, 30)}`,
        text: `Sinds ${first.slice(8)}-${first.slice(5, 7)}: ${eur2(list[0].amount)}. Klopt dit, of is het een nieuw abonnement?` });
    }
  }
  // mogelijk dubbel: twee actieve vaste lasten in dezelfde categorie met hetzelfde bedrag
  const act = rec.monthly.filter(r => r.amount < 0 && ['verzekering', 'abonnement', 'energie'].includes(r.category));
  for (let i = 0; i < act.length; i++) for (let j = i + 1; j < act.length; j++) {
    const a = act[i], b = act[j];
    if (a.category === b.category && Math.abs(a.amount - b.amount) <= 50 && a.active && b.active && daysBetween(a.last, b.first) < 0 && daysBetween(b.last, a.first) < 0) {
      out.push({ id: 'dubbel_' + a.key + b.key, level: 'let', title: 'Mogelijk dubbel betaald',
        text: `${a.name.slice(0, 24)} en ${b.name.slice(0, 24)} rekenen allebei ${eur2(a.amount)} per maand af. Twee keer dezelfde dekking?` });
    }
  }
  // overstap: oude stopt, nieuwe met zelfde bedrag begint
  for (const [k, list] of groups) {
    const first = list.map(t => t.date).sort()[0];
    const old = rec.monthly.find(r => r.amount < 0 && !r.key.endsWith(k) && Math.abs(r.amount - list[0].amount) <= 50 && Math.abs(daysBetween(r.last, first)) <= 40 && r.last < first);
    if (old && firstBank && daysBetween(firstBank, first) > 60) {
      out.push({ id: 'overstap_' + k, level: 'info', title: 'Overgestapt?', text: `${old.name.slice(0, 24)} stopte, ${list[0].name.slice(0, 24)} begon met hetzelfde bedrag. Controleer of de oude echt is opgezegd.` });
    }
  }
  // deze week boven gemiddeld
  const ws = weekStart(today);
  for (const c of CATEGORIES.filter(c => ['variabel', 'genieten'].includes(c.type) && !['overig', 'contant', 'reizen'].includes(c.id))) {
    const avg = weeklyAverage(txs, today, c.id);
    const now = spentInWeek(txs, ws, c.id);
    if (avg > 1000 && now > avg * 1.3 && now - avg > 2000) {
      out.push({ id: 'week_' + c.id + ws, level: 'let', title: `${c.name}: deze week ${Math.round((now / avg - 1) * 100)}% boven gemiddeld`,
        text: `${eur(now)} uitgegeven, normaal ${eur(avg)} per week.`, category: c.id });
    }
  }
  // potjes bijna leeg
  const daysLeft = 6 - (toDate(today).getDay() + 6) % 7;
  for (const [cat, budget] of Object.entries(settings.budgets || {})) {
    if (!budget) continue;
    const spent = spentInWeek(txs, ws, cat);
    if (spent > budget) out.push({ id: 'pot_' + cat + ws, level: 'let', title: `Potje ${catById(cat).name} is op`, text: `${eur(spent - budget)} over het weekbudget van ${eur(budget)}.` });
    else if (budget - spent < budget * 0.15 && daysLeft >= 2) out.push({ id: 'pot_' + cat + ws, level: 'info', title: `Potje ${catById(cat).name} bijna leeg`, text: `Nog ${eur(budget - spent)} voor ${daysLeft} dagen.` });
  }
  // spaardoelen
  for (const g of settings.goals || []) {
    const s = goalStatus(g, today);
    if (!s.onTrack && s.left > 0) out.push({ id: 'doel_' + g.id, level: 'info', title: `Spaardoel ${g.name} loopt achter`, text: `Nog ${eur(s.left)} nodig, dat is ${eur(s.perMonth)} per maand.` });
  }
  // geld dat alleen langs de rekening ging (storting en daarna opname of betaling): voorstellen om niet mee te tellen
  for (const pr of passPairs(txs, today).slice(0, 3)) {
    out.push({ id: 'paar_' + pr.in.id + pr.out.id, level: 'info', title: 'Hoort dit bij elkaar?',
      text: `${eur2(pr.in.amount)} binnen op ${pr.in.date.split('-').reverse().join('-')} (${pr.in.name.slice(0, 30)}) en ${eur2(pr.out.amount)} eraf op ${pr.out.date.split('-').reverse().join('-')} (${pr.out.name.slice(0, 30)}). Als dit geld alleen langs de rekening ging, telt het beter niet mee in de voorspelling.`,
      pair: [pr.in.id, pr.out.id] });
  }
  // eenmalige uitgaven lopen op: laatste 3 maanden tegenover het gemiddelde van het jaar
  {
    const ref = refDate(txs, today), from3 = addDays(ref, -91), from12 = addDays(ref, -365);
    const one = effective(txs).filter(t => t.oneOff && !t.passThrough && t.amount < 0 && isBank(t));
    const sum = (a, b) => one.filter(t => t.date >= a && t.date < b).reduce((x, t) => x - t.amount, 0);
    const recent = sum(from3, ref) / 3, base = sum(from12, ref) / 12;
    const planned = settings.incidentalMonthly;
    const norm = planned != null ? planned : base;
    if (recent > 10000 && recent > norm * 1.5) out.push({ id: 'eenmalig_' + ref.slice(0, 7), level: 'let', title: 'Meer eenmalige uitgaven dan normaal',
      text: `De afgelopen 3 maanden gemiddeld ${eur(recent)} per maand aan eenmalige uitgaven, tegen ${eur(norm)} ${planned != null ? 'dat jullie zelf hebben ingesteld' : 'gemiddeld over het jaar'}. De voorspelling rekent met ± ${eur(Math.round(incidental(txs, today, settings).perMonth))} per maand.` });
  }
  return out;
}

// Bespaartips per categorie; alleen tonen als die categorie bij jullie opvalt
export const TIPS = {
  verzekering: ['Vergelijk eens per jaar je verzekeringen op een vergelijkingssite, vooral auto, inboedel en zorg (zorg alleen in november/december).', 'Hoger eigen risico op de autoverzekering scheelt vaak 10–20% premie.', 'Check of je niet dubbel verzekerd bent, bijvoorbeeld reis- en annuleringsdekking via creditcard of pakket.'],
  energie: ['Vergelijk je energiecontract als het afloopt; een vast contract van 1 of 3 jaar geeft rust.', 'Kijk in je jaarafrekening of je termijnbedrag past bij je echte verbruik.'],
  abonnement: ['Zet streamingdiensten om de paar maanden op pauze en wissel af.', 'Bel je telecomaanbieder bij het einde van je contract: vaak krijg je dezelfde bundel goedkoper.', 'SIM-only is vaak de helft goedkoper dan een abonnement met toestel.'],
  boodschappen: ['Maak een weekmenu en een lijst; dat scheelt vaak 10–15%.', 'Huismerken en de aanbiedingenfolder schelen gemiddeld veel zonder dat het minder lekker is.', 'Eén grote boodschappendag in plaats van elke dag even langs scheelt impulsaankopen.'],
  genieten: ['Kies bewust: een vast weekbedrag voor lekkere dingen, zonder schuldgevoel.', 'Samen koken in plaats van uit eten op een doordeweekse avond scheelt veel en is ook gezellig.'],
  vervoer: ['Tank buiten de snelweg en vergelijk prijzen met een tank-app.', 'Kijk of een OV-abonnement voordeliger is bij vaste ritten.'],
  winkelen: ['Zet achteraf betalen (Klarna) uit; dan zie je beter wat je uitgeeft.', 'Laat iets 48 uur in je winkelmandje staan voor je het koopt.'],
  onvoorzien: ['Leg elke maand een vast bedrag opzij voor onvoorziene dingen; dan voelt een fietsband niet als tegenvaller.'],
};

// Geldstroom-model voor de saldoprognose. Alles wat in de afgelopen weken echt op de
// rekening binnenkwam en afging telt mee (ook onregelmatige inkomsten en overboekingen
// van eigen rekeningen), zodat de prognose gemiddeld net zo loopt als in het echt.
// - vaste maandposten (salaris, huur, verzekeringen) op hun eigen dag
// - dagelijkse uitgaven verdeeld over de weekdagen
// - de rest (losse inkomsten en uitgaven) als gemiddelde per dag
export function flowModel(txs, today, weeks = 13) { return cached(txs, 'flow' + today + weeks, () => flowModel0(txs, today, weeks)); }
function flowModel0(txs, today, weeks) {
  const ref = refDate(txs, today);
  const rec = recurring(txs, today);
  const fixed = rec.monthly.filter(r => r.active).map(r => ({ ...r, amount: r.expect ?? r.amount }));
  const recKeys = new Set(fixed.map(r => r.key));
  const isRec = t => recKeys.has((t.amount < 0 ? '-' : '+') + payeeKey(t.name));
  const bank = modelTxs(txs).filter(isBank);
  const first = bank.map(t => t.date).sort()[0];
  const end = weekStart(ref);
  let start = addDays(end, -7 * weeks);
  // niet verder terug dan de eerste volle week in het bestand
  if (first && first > start) start = weekStart(first) === first ? first : addDays(weekStart(first), 7);
  const nWeeks = Math.max(1, daysBetween(start, end) / 7);
  const per = Array(7).fill(0);
  for (const t of bank) if (t.date >= start && t.date < end && !isRec(t) && isDaily(t)) per[(toDate(t.date).getDay() + 6) % 7] += -t.amount;
  // de rest over hele maanden, zodat een maandelijkse bijschrijving precies één keer per maand meetelt
  let months = monthsBack(ref, 4).slice(0, 3);
  if (first) months = months.filter(m => m > first.slice(0, 7) || first.slice(8) === '01');
  if (!months.length && first) months = [...new Set(bank.map(t => t.date.slice(0, 7)))];
  let other = 0, days = 0;
  for (const m of months) days += new Date(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0).getDate();
  // posten die (bijna) elke maand terugkomen maar wisselen in bedrag (salaris, toeslag, overboeking
  // van een eigen rekening): gemiddeld bedrag op hun gebruikelijke dag
  const groups = new Map();
  for (const t of bank) {
    if (!months.includes(t.date.slice(0, 7)) || isRec(t) || isDaily(t) || t.roundup) continue;
    if (!named(t)) { other += t.amount; continue; }
    const k = (t.amount < 0 ? '-' : '+') + payeeKey(t.name);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(t);
  }
  const extra = [];
  for (const [key, list] of groups) {
    const inMonths = new Set(list.map(t => t.date.slice(0, 7))).size;
    const sum = list.reduce((a, t) => a + t.amount, 0);
    if (months.length >= 2 && inMonths >= Math.max(2, months.length - 1) && list.length <= months.length * 2 && Math.abs(sum) / months.length >= 5000) {
      const perMonth = months.map(m => list.filter(t => t.date.slice(0, 7) === m).reduce((a, t) => a + t.amount, 0));
      extra.push({ key, name: list[list.length - 1].name, category: list[list.length - 1].category, amount: Math.round(months.length >= 3 ? median(perMonth) : sum / months.length),
        day: Math.round(median(list.map(t => toDate(t.date).getDate()))), active: true, varying: true });
    } else other += sum;
  }
  return { fixed: [...fixed, ...extra], perDay: per.map(v => v / nWeeks), otherPerDay: days ? other / days : 0, months, start, end, weeks: nWeeks };
}

// Zelf aangepast verwacht bedrag van een vaste post: alleen voor één maand, of vanaf een maand standaard
export function adjusted(settings, r, d) {
  const a = (settings && settings.fixedAdj) || {}, m = d.slice(0, 7);
  const one = a[r.key + '@' + m];
  if (one != null) return one;
  const std = a[r.key];
  if (std && (!std.from || m >= std.from)) return std.amount;
  return r.amount;
}

// Op welke dag valt een vaste post? Standaard op zijn gebruikelijke dag; zelf verzet via fixedAdj[key#maand] = datum.
// Geeft de maanden (YYYY-MM) waarvan de post op dag d valt.
export function fixedOn(settings, r, d) {
  const a = (settings && settings.fixedAdj) || {}, m = d.slice(0, 7), x = toDate(d), out = [];
  const lastDom = new Date(x.getFullYear(), x.getMonth() + 1, 0).getDate();
  if (Math.min(r.day, lastDom) === x.getDate() && !a[r.key + '#' + m]) out.push(m);
  for (const mm of [addMonths(m, -1), m, addMonths(m, 1)]) if (a[r.key + '#' + mm] === d && !out.includes(mm)) out.push(mm);
  return out;
}
export const defaultFixedDate = (r, m) => { const last = new Date(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0).getDate(); return m + '-' + String(Math.min(r.day, last)).padStart(2, '0'); };

// Verwacht saldo op een datum (eind van de week of maand), dag voor dag. Begint bij het laatst bekende saldo.
export function projectTo(txs, settings, today, target) {
  const bal = latestBalance(txs, settings);
  if (!bal) return null;
  const fm = flowModel(txs, today);
  const yearly = [...recurring(txs, today).yearly, ...(settings.yearly || []).map(y => ({ name: y.name, amount: -Math.abs(y.amount), next: y.next }))];
  const inc = incidental(txs, today, settings);
  let amount = bal.amount, fixed = 0, daily = 0, other = 0;
  for (let d = addDays(bal.date, 1); d <= target; d = addDays(d, 1)) {
    const x = toDate(d), dom = x.getDate();
    const lastDom = new Date(x.getFullYear(), x.getMonth() + 1, 0).getDate();
    for (const r of fm.fixed) for (const mm of fixedOn(settings, r, d)) { const v = adjusted(settings, r, mm + '-01'); amount += v; fixed += v; }
    for (const y of yearly) if (y.next === d) { amount += y.amount; fixed += y.amount; }
    const v = fm.perDay[(x.getDay() + 6) % 7];
    amount += fm.otherPerDay - v - inc.perDay; daily -= v + inc.perDay; other += fm.otherPerDay;
  }
  // geplande uitgaven die nog niet door de bank zijn verwerkt
  let planned = 0;
  for (const p of settings.plans || []) if (!p.deleted && p.date > bal.date && p.date <= target) planned += p.amount;
  // zelf aangepaste weekverwachting: verschil met het gemiddelde, naar rato van de resterende dagen
  for (const o of settings.overrides || []) {
    if (o.deleted) continue;
    let n = 0;
    for (let i = 0; i < 7; i++) { const d = addDays(o.week, i); if (d > bal.date && d <= target) n++; }
    if (n) planned -= (o.amount - weeklyAverage(txs, today, o.category)) * n / 7;
  }
  planned = Math.round(planned);
  amount += planned;
  return { amount: Math.round(amount), from: bal, fixed, daily: Math.round(daily), other: Math.round(other), planned, target };
}

// Verwachte vaste in- en uitgaven tussen twee datums (inclusief), op hun gebruikelijke dag
export function expectedItems(txs, settings, today, from, to) {
  const rec = flowModel(txs, today).fixed;
  const yearly = [...recurring(txs, today).yearly, ...(settings.yearly || []).map(y => ({ name: y.name, amount: -Math.abs(y.amount), next: y.next }))];
  const out = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const x = toDate(d), dom = x.getDate();
    const lastDom = new Date(x.getFullYear(), x.getMonth() + 1, 0).getDate();
    for (const r of rec) for (const mm of fixedOn(settings, r, d)) { const v = adjusted(settings, r, mm + '-01'), def = defaultFixedDate(r, mm); out.push({ date: d, month: mm, def, name: r.name, amount: v, auto: r.amount, key: r.key, adj: v !== r.amount || def !== d, moved: def !== d, category: r.category }); }
    for (const y of yearly) if (y.next === d) out.push({ date: d, name: y.name, amount: y.amount, category: y.category || 'overig', yearly: true });
  }
  return out;
}

// ---------- maandoverzicht ----------
export function addMonths(m, n) {
  const d = new Date(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1 + n, 15);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
}
export function spentInMonth(txs, month, cat) {
  const by = cached(txs, 'spent', () => { const o = {}; for (const t of effective(txs)) if (t.amount < 0) { const k = t.date.slice(0, 7) + '|' + t.category; o[k] = (o[k] || 0) - t.amount; } return o; });
  return by[month + '|' + cat] || 0;
}
// zelfde, maar zonder eenmalige boekingen (voor gemiddelden)
function usualInMonth(txs, month, cat) {
  const by = cached(txs, 'usual', () => { const o = {}; for (const t of modelTxs(txs)) if (t.amount < 0) { const k = t.date.slice(0, 7) + '|' + t.category; o[k] = (o[k] || 0) - t.amount; } return o; });
  return by[month + '|' + cat] || 0;
}
// Eenmalige uitgaven gebeuren niet elke maand, maar wel geregeld (weekendje weg, nieuwe wasmachine).
// Gemiddelde per dag over de laatste 12 maanden (of korter als er minder gegevens zijn), zelf aan te passen per maand.
export function incidental(txs, today, settings = {}) {
  if (settings.incidentalMonthly != null) return { perDay: settings.incidentalMonthly * 12 / 365, perMonth: settings.incidentalMonthly, manual: true, count: 0 };
  return cached(txs, 'inc' + today, () => {
    const ref = refDate(txs, today), from = addDays(ref, -365);
    const bank = effective(txs).filter(isBank);
    const first = bank.map(t => t.date).sort()[0] || ref;
    const days = Math.max(90, daysBetween(first > from ? first : from, ref));
    const list = bank.filter(t => t.oneOff && !t.passThrough && t.amount < 0 && t.date >= from && t.date < ref);
    const sum = list.reduce((a, t) => a - t.amount, 0);
    // lopen ze de laatste drie maanden op, dan telt dat voor de helft mee
    const from3 = addDays(ref, -91), recent = list.filter(t => t.date >= from3).reduce((a, t) => a - t.amount, 0) / Math.min(91, days);
    const perDay = Math.max(sum / days, (sum / days + recent) / 2);
    return { perDay, perMonth: Math.round(perDay * 365 / 12), manual: false, count: list.length, total: sum, rising: perDay > sum / days * 1.1 };
  });
}
// Gemiddelde per maand over de laatste `n` volle maanden met bankgegevens
export function monthlyAverage(txs, today, cat, n = 6) {
  const ref = refDate(txs, today);
  const first = effective(txs).filter(isBank).map(t => t.date).sort()[0];
  let months = monthsBack(ref, n + 1).slice(0, n);
  // de eerste maand van het bestand is vaak niet compleet
  if (first) months = months.filter(m => m > first.slice(0, 7) || first.slice(8) === '01');
  if (!months.length) return 0;
  return Math.round(months.reduce((a, m) => a + usualInMonth(txs, m, cat), 0) / months.length);
}
// Verwachting voor een categorie in een toekomstige maand, met seizoenspiek
// (zelfde maand vorig jaar duidelijk hoger, of december zonder historie)
export function expectedInMonth(txs, today, month, cat) {
  const avg = monthlyAverage(txs, today, cat);
  const sz = seasonFactor(txs, month);
  if (sz.peak) {
    // deze categorie in die maand vorig jaar tegenover haar eigen gemiddelde over dat jaar
    const ly = usualInMonth(txs, sz.prev, cat), lyAvg = sz.months.reduce((a, m) => a + usualInMonth(txs, m, cat), 0) / sz.months.length;
    if (lyAvg > 0 && ly > lyAvg * 1.15 && ly - lyAvg > 2500) return { amount: Math.round(avg * Math.min(3, ly / lyAvg)), avg, peak: true, lastYear: ly };
    return { amount: avg, avg, peak: false };
  }
  if (!sz.known && month.endsWith('-12') && ['boodschappen', 'genieten', 'winkelen'].includes(cat) && avg > 0) return { amount: Math.round(avg * 1.15), avg, peak: true };
  return { amount: avg, avg, peak: false };
}
// Is deze maand vorig jaar duidelijk duurder geweest dan de andere maanden van datzelfde jaar?
// Vergelijkt binnen hetzelfde jaar, zodat een jaar waarin alles duurder was niet elke maand een piek maakt.
const monthDiff = (a, b) => (Number(a.slice(0, 4)) - Number(b.slice(0, 4))) * 12 + Number(a.slice(5, 7)) - Number(b.slice(5, 7));
export function seasonFactor(txs, month) { return cached(txs, 'sz' + month, () => seasonFactor0(txs, month)); }
function seasonFactor0(txs, month) {
  const prev = (Number(month.slice(0, 4)) - 1) + month.slice(4);
  const bank = effective(txs).filter(isBank);
  const have = new Set(bank.map(t => t.date.slice(0, 7)));
  const first = bank.map(t => t.date).sort()[0] || '';
  // de twaalf maanden met gegevens die het dichtst bij die maand liggen
  const months = Array.from({ length: 23 }, (_, i) => addMonths(prev, i - 11))
    .filter(m => have.has(m) && (m > first.slice(0, 7) || first.slice(8) === '01'))
    .sort((a, b) => Math.abs(monthDiff(a, prev)) - Math.abs(monthDiff(b, prev))).slice(0, 12);
  if (!have.has(prev) || months.length < 9) return { known: false, peak: false, prev, months };
  const tot = m => bank.filter(t => isDaily(t) && !t.oneOff && !t.passThrough && t.date.slice(0, 7) === m).reduce((a, t) => a - t.amount, 0);
  const mean = months.reduce((a, m) => a + tot(m), 0) / months.length;
  const ly = tot(prev);
  return { known: true, peak: mean > 0 && ly > mean * 1.15 && ly - mean > 15000, factor: mean ? ly / mean : 1, prev, months };
}
// Saldo aan het eind van een maand volgens de bank (laatste boeking in die maand)
export function monthEndBalance(txs, month) {
  const b = txs.filter(t => t.source === 'ing' && !t.deleted && t.balance != null && (t.bookDate || t.date).slice(0, 7) === month);
  if (!b.length) return null;
  b.sort((x, y) => (x.bookDate || x.date) < (y.bookDate || y.date) ? 1 : (x.bookDate || x.date) > (y.bookDate || y.date) ? -1 : (x.seq ?? 0) - (y.seq ?? 0));
  return { amount: b[0].balance, date: b[0].bookDate || b[0].date };
}

// ---------- geplande uitgaven ----------
// Telt alleen mee zolang de bank nog niet zover is (daarna staat de echte boeking erin)
export function plannedIn(plans, from, to, after = '', cat = null) {
  return (plans || []).filter(p => !p.deleted && p.amount < 0 && p.date >= from && p.date <= to && p.date > after && (!cat || p.category === cat)).reduce((a, p) => a - p.amount, 0);
}
// Zoek de echte bankboeking bij een geplande uitgave: binnen 4 dagen, bedrag ongeveer gelijk
export function matchPlan(plan, txs) {
  let best = null, score = 1e9;
  for (const t of effective(txs)) {
    if (!isBank(t) || (t.amount >= 0) !== (plan.amount >= 0)) continue;
    const d = Math.abs(daysBetween(plan.date, t.date));
    if (d > 4) continue;
    const r = Math.abs(t.amount - plan.amount) / Math.abs(plan.amount);
    if (r > 0.35) continue;
    const sc = d + r * 10 + (t.category === plan.category ? 0 : 3);
    if (sc < score) { score = sc; best = t; }
  }
  return best;
}

// ---------- terugkerende patronen die niet maandelijks zijn (kapper elke 6 weken e.d.) ----------
export function cycles(txs, today) {
  const ref = refDate(txs, today);
  const g = new Map();
  for (const t of modelTxs(txs)) {
    if (!isBank(t) || !named(t) || t.amount >= 0 || !isDaily(t)) continue;
    const k = payeeKey(t.name); if (!k) continue;
    if (!g.has(k)) g.set(k, []); g.get(k).push(t);
  }
  const out = [];
  for (const [key, list] of g) {
    // één bezoek per dag
    const days = [...new Set(list.map(t => t.date))].sort();
    if (days.length < 3) continue;
    const gaps = days.slice(1).map((d, i) => daysBetween(days[i], d));
    const mean = gaps.reduce((a, b) => a + b, 0) / gaps.length;
    if (mean < 14 || mean > 120 || (mean >= 26 && mean <= 35 && list.some(t => t.kind === 'Incasso'))) continue;
    const sd = Math.sqrt(gaps.reduce((a, b) => a + (b - mean) ** 2, 0) / gaps.length);
    if (sd > mean * 0.35) continue;
    const last = days[days.length - 1];
    if (daysBetween(last, ref) > mean * 2) continue; // gestopt
    const amounts = list.map(t => -t.amount).sort((a, b) => a - b);
    const amount = amounts[Math.floor(amounts.length / 2)];
    const every = Math.round(mean);
    let next = addDays(last, every);
    while (next <= ref) next = addDays(next, every);
    out.push({ key, name: list[list.length - 1].name, category: list[0].category, amount, every, last, next, count: days.length });
  }
  return out;
}
// Verwachte patroon-uitgaven tussen twee datums. Een zelf geplande post in dezelfde
// categorie rond die datum vervangt het patroon (niet dubbel tellen).
export function cycleItems(txs, today, from, to, plans = []) {
  const out = [];
  for (const c of cycles(txs, today)) {
    for (let d = c.next; d <= to; d = addDays(d, c.every)) {
      if (d < from) continue;
      const pl = plans.find(p => !p.deleted && p.category === c.category && Math.abs(daysBetween(p.date, d)) <= Math.min(10, c.every / 3));
      out.push({ ...c, date: d, replacedBy: pl ? pl.name : null });
    }
  }
  return out;
}

// ---------- ING-pushmelding (via Tasker) omzetten naar een boeking ----------
// Ruim opgezet: ING verandert de tekst weleens. Zoekt bedrag, richting, naam en eventueel saldo.
const AMT = /([+\-−–]?)\s*€\s*([+\-−–]?)\s*(\d{1,3}(?:\.\d{3})*(?:,\d{1,2})?|\d+(?:,\d{1,2})?)|([+\-−–]?)(\d{1,3}(?:\.\d{3})*,\d{2})\s*(?:euro|eur)\b/gi;
const cents = s => Math.round(Number(s.replace(/\./g, '').replace(',', '.')) * 100);
// Naam als de melding geen tegenpartij noemt (de echte naam komt met het ING-bestand)
export const GENERIC_OUT = 'Betaling (naam volgt)', GENERIC_IN = 'Bijschrijving (naam volgt)';
export const isGenericName = n => /^(betaling|bijschrijving) \(naam volgt\)$|^(van|op|naar) (je )?rekening\b|^ing-?melding$|^bedrag (betaald|ontvangen)$/i.test(String(n || '').trim());
export function parsePush(title = '', text = '') {
  const s = `${title} ${text}`.replace(/\s+/g, ' ').trim();
  const found = [...s.matchAll(AMT)].map(m => ({ i: m.index, end: m.index + m[0].length, sign: (m[1] || m[2] || m[4] || ''), v: cents(m[3] || m[5]) }));
  if (!found.length) return null;
  const low = s.toLowerCase();
  const sIdx = low.search(/saldo/);
  let balance = null;
  const bal = sIdx >= 0 ? found.find(f => f.i > sIdx) : null;
  if (bal) balance = /[-−–]/.test(bal.sign) || /rood|negatief/.test(low.slice(sIdx, bal.i)) ? -bal.v : bal.v;
  const tx = found.find(f => f !== bal);
  if (!tx) return balance != null ? { amount: 0, name: 'Saldo', balance, onlyBalance: true } : null;
  const inc = /\+/.test(tx.sign) || /bijgeschreven|ontvangen|gestort|binnengekomen|teruggestort|terugbetaald|heeft je .*betaald|betaalverzoek .*betaald|salaris/.test(low);
  const out = /[-−–]/.test(tx.sign) || /afgeschreven|betaald (bij|aan)|uitgegeven|afschrijving|incasso|pinbetaling|gepind|overgemaakt naar/.test(low);
  const amount = inc && !out ? tx.v : -tx.v;
  let name = '';
  // ING-formaat: "-29,98 EUR van rekening *860. Naar: bol.com" / "Van: Naam"
  const lbl = /\b(?:naar|van|aan|bij|tegenpartij|omschrijving)\s*:\s*([^\n]+?)\s*(?:\n|$|\.\s)/i.exec(s.replace(/\s+(?=\b(?:naar|van|aan|bij)\s*:)/gi, '\n'));
  if (lbl) name = lbl[1].replace(/[.\s]+$/, '').trim();
  const m = name ? null : /(?:\bbij|\baan|\bvan|\bnaar|\bdoor)\s+(.+?)(?=\s(?:op|om|met|via|is|zijn|voor)\s|[,;!]|\.(?=\s*(?:$|saldo|je|jouw|nieuw|het|bekijk))|\s[-–]\s|\s€|$)/i.exec(s.slice(0, sIdx >= 0 && sIdx > tx.i ? sIdx : s.length));
  if (m) name = m[1].trim();
  if (!name) { const rest = /^\s*([A-Za-zÀ-ÿ][^.,;!€]{1,50})/.exec(s.slice(tx.end)); if (rest && !/^(is|zijn|op|om|af|bij)\b/i.test(rest[1])) name = rest[1].trim(); }
  // "-24,08 EUR van rekening *918." zonder winkelnaam: de naam komt later met het ING-bestand
  if (/^((van|op|naar)\s+)?(je\s+|jouw\s+|uw\s+)?(betaal)?rekening\b/i.test(name)) name = '';
  if (!name) {
    const left = String(text).replace(AMT, ' ').replace(/\b(van|op|naar)\s+(je\s+)?rekening\s*[*•·.…xX]*\s*\d{0,4}/gi, ' ').replace(/[.…\s]+/g, ' ').trim();
    if (!left || /^(eur|euro)?$/i.test(left)) return { amount, name: amount > 0 ? GENERIC_IN : GENERIC_OUT, balance, unknown: true };
    // "-25,99 EUR van rekening *918. Gall & Gall 6883": de winkel staat na het rekeningnummer
    const shop = left.replace(/^(eur|euro)\b\s*/i, '').replace(/^(naar|aan|bij|van)\s*:?\s+/i, '').replace(/\s+(nr\.?\s*)?\d{2,6}$/i, '').trim();
    if (shop.length > 1) name = shop;
  }
  if (!name || /^(je|jouw|uw|rekening|betaalrekening)\b/i.test(name)) {
    // geen "bij/aan/van": neem de meldingstekst zonder bedragen en standaardwoorden
    const clean = String(text).replace(AMT, ' ').replace(/\b(je hebt|er is|er zijn|is|zijn|betaald|afgeschreven|bijgeschreven|ontvangen|met je (pas|telefoon|kaart)|via|op je rekening|van je rekening|bedrag|euro)\b/gi, ' ').replace(/[-–:|]+/g, ' ').replace(/\s+/g, ' ').trim();
    name = clean.length > 2 ? clean : title && !/^ing\b/i.test(title.trim()) ? title.trim() : 'ING-melding';
  }
  return { amount, name: name.slice(0, 60), balance };
}

// Van welke rekening komt een melding? Geeft de laatste cijfers van genoemde rekeningnummers.
// Geen rekening in de tekst: lege lijst (dan nemen we de melding mee).
export function pushAccounts(text) {
  const out = [];
  const s = String(text);
  for (const m of s.matchAll(/NL\d{2}\s?INGB[\s\d]{8,14}/gi)) out.push(m[0].replace(/\D/g, '').slice(-4));
  for (const m of s.matchAll(/(?:[*•·.…xX]{1,6}\s?|rekening(?:nummer)?\s(?:eindigend\sop\s)?|eindigend\sop\s)(\d{3,4})\b/gi)) out.push(m[1]);
  return out;
}
export function pushFromAccount(text, ending) {
  if (!ending) return true;
  const acc = pushAccounts(text);
  return !acc.length || acc.some(a => a.endsWith(ending) || ending.endsWith(a));
}
