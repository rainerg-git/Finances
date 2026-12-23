// Finances: de app zelf (schermen en bediening)
import * as store from './store.js';
import { parseIng, hash } from './ing.js';
import { CATEGORIES, catById, categorize, payeeKey, applyCategories, CAT_TYPES, builtinName, ruleFor, resolveCat, KEEP_CATS } from './categories.js';
import * as A from './analysis.js';

const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const eur = (c, dec = false) => (c < 0 ? '−' : '') + '€ ' + (Math.abs(c) / 100).toLocaleString('nl-NL', { minimumFractionDigits: dec ? 2 : 0, maximumFractionDigits: dec ? 2 : 0 });
const signed = c => (c > 0 ? '+' : '') + eur(c, true);
const today = () => A.iso(new Date());
const MONTHS = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];
const MONTHS_LONG = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december'];
const DAYS = ['ma', 'di', 'wo', 'do', 'vr', 'za', 'zo'];
const DAYS_LONG = ['maandag', 'dinsdag', 'woensdag', 'donderdag', 'vrijdag', 'zaterdag', 'zondag'];
const fmtDay = d => { const x = A.toDate(d); return `${DAYS_LONG[(x.getDay() + 6) % 7]} ${x.getDate()} ${MONTHS[x.getMonth()]}`; };
const fmtShort = d => { const x = A.toDate(d); return `${x.getDate()} ${MONTHS[x.getMonth()]}`; };
const monthName = m => MONTHS[Number(m.slice(5)) - 1] + ' ' + m.slice(0, 4);
const uid = () => 'm_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const parseEuro = s => { s = String(s).replace(/[€\s]/g, '').replace(/[−–]/g, '-'); if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.'); const v = Math.round(parseFloat(s) * 100); return Number.isFinite(v) ? v : NaN; };

const S = { details: (() => { try { return !!localStorage.getItem('details'); } catch { return false; } })(), start: 1, settings: null, txs: [], tab: 'week', ws: A.weekStart(today()), sub: null, filter: 'alles', month: '', q: '', me: 0, sync: 'lokaal', range: 12 };

const SEARCH_SVG = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg>';
const ICON = {
  cat: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="17" rx="2"/><path d="M3 9h18M8 2v4M16 2v4M7 13h4M7 17h7"/></svg>',
  week: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 20V11M9 20V6M14 20v-8M19 20V9"/></svg>',
  lijst: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/></svg>',
  maand: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>',
  jaar: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 20V14M9 20V9M14 20v-5M19 20V5M3 20h18"/></svg>',
  inzicht: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-4 10.5c.7.7 1 1.5 1 2.5h6c0-1 .3-1.8 1-2.5A6 6 0 0 0 12 3z"/></svg>',
  vooruit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 17l6-6 4 4 8-8M15 7h6v6"/></svg>',
  terug: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3 2"/></svg>',
  meer: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/></svg>',
};
const TABS = [['week', 'Rekening'], ['cat', 'Week'], ['maand', 'Maand'], ['jaar', 'Jaar'], ['inzicht', 'Inzicht'], ['meer', 'Meer']];

function toast(msg) {
  document.querySelectorAll('.toast').forEach(x => x.remove());
  const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg;
  document.body.appendChild(t); setTimeout(() => t.remove(), 2600);
}

async function load() {
  const { settings, txs, plans, ovr } = await store.all();
  S.settings = settings; announcePushes(txs); S.txs = txs; S.plans = plans; S.ovr = ovr;
  S.me = (await store.meta('me')) ?? 0;
  await handlePush();
  await fixPushNames();
  render();
}

// Oudere meldingen zonder naam opnieuw lezen met de verbeterde herkenning
async function fixPushNames() {
  const upd = [];
  for (const t of S.txs) {
    if (t.source !== 'melding' || t.deleted || (t.nameFixed === 4 || (t.nameFixed === 3 && !/^(van|op|naar) (je )?rekening\b/i.test(t.name || ''))) || t.transferIn || !t.notes) continue;
    // melding van een andere rekening (van vóór het filter): weghalen
    if (!A.pushFromAccount(t.notes, S.settings.pushAccount)) { upd.push({ ...t, deleted: true, nameFixed: 4 }); continue; }
    const p = A.parsePush('', t.notes);
    if (p && p.name && p.name !== t.name && p.name !== 'ING-melding') upd.push({ ...t, name: p.name, ...(t.manualCat ? {} : categorize({ ...t, name: p.name }, S.settings.rules)), nameFixed: 4 });
    else if (t.nameFixed !== 4) upd.push({ ...t, nameFixed: 4 });
  }
  if (upd.length) { await store.put(upd); S.txs = (await store.all()).txs; }
}

// Tasker opent de app met ?k=sleutel&t=titel&m=tekst (oude manier: de app springt even open)
async function handlePush() {
  const q = new URLSearchParams(location.search);
  if (!q.has('k')) return;
  history.replaceState(null, '', location.pathname);
  const k = q.get('k'), t = q.get('t') || '', m = q.get('m') || '';
  if (!S.settings.pushKey || k !== S.settings.pushKey) { setTimeout(() => toast('Melding genegeerd: onbekende sleutel'), 300); return; }
  const msg = await addPush(t, m, new Date());
  S.tab = 'week';
  if (msg) setTimeout(() => toast(msg), 300);
}

// naam van de ontvanger in een overgeslagen melding (voor 'ging naar onze gezamenlijke rekening')
const skipName = l => { if (l.n) return l.n; const q = A.parsePush(l.t || '', l.m || ''); return q && !q.onlyBalance && q.amount < 0 && q.name !== 'ING-melding' ? q.name : ''; };

// Een ING-melding verwerken (uit de link of uit het postvak). itemId maakt de boeking op beide telefoons gelijk.
async function addPush(t, m, when, itemId = null) {
  if (/%evtprm|%ntitle|%titel|%tekst/i.test(t + m)) return 'Tasker stuurde geen meldingstekst mee';
  const at = when.toISOString();
  if (t === 'Finances-test') {
    await saveSettings({ pushLog: [{ at, t: 'Verbindingstest', m: 'postvak werkt', ok: true }, ...(S.settings.pushLog || [])].slice(0, 8) });
    toast('Verbindingstest ontvangen: het postvak werkt');
    return null;
  }
  // alleen de gekozen rekening (en/of-rekening op ...918); meldingen van een andere rekening overslaan
  let p = null, transfer = false;
  if (!A.pushFromAccount(t + ' ' + m, S.settings.pushAccount)) {
    // van de andere eigen rekening naar de gezamenlijke rekening: telt als bijschrijving
    const q = A.parsePush(t, m);
    const joint = (S.settings.jointNames || []).map(n => n.toLowerCase());
    if (q && !q.onlyBalance && q.amount < 0 && joint.some(n => n && q.name.toLowerCase().includes(n))) {
      const from = A.pushAccounts(t + ' ' + m)[0];
      p = { amount: -q.amount, name: 'Overboeking' + (from ? ' van *' + from : ' van eigen rekening'), balance: null };
      transfer = true;
    } else {
      await saveSettings({ pushLog: [{ at, t: t.slice(0, 120), m: m.slice(0, 240), ok: false, skip: true, n: q && q.amount < 0 ? q.name : '' }, ...(S.settings.pushLog || [])].slice(0, 8) });
      return null;
    }
  }
  if (!p) p = A.parsePush(t, m);
  const log = [{ at, t: t.slice(0, 120), m: m.slice(0, 240), ok: !!p }, ...(S.settings.pushLog || [])].slice(0, 8);
  if (!p) { await saveSettings({ pushLog: log }); return 'ING-melding niet herkend, zie Meer › Automatisch'; }
  const date = new Date(when.getTime() - when.getTimezoneOffset() * 60000).toISOString().slice(0, 10), time = when.toTimeString().slice(0, 5);
  // zelfde melding op beide telefoons: zelfde id, en een bestaande gelijke melding telt niet nog eens
  const id = 'tx_melding_' + hash(itemId || (t + '|' + m + '|' + date + '|' + Math.floor(when.getTime() / 900000)));
  const near = x => x.source === 'melding' && !x.deleted && x.amount === p.amount && Math.abs(Date.parse(x.at) - when.getTime()) <= 15 * 60000;
  // dezelfde overboeking kan twee meldingen geven: "betaald" van de andere rekening en "ontvangen" op deze
  if (S.txs.some(x => x.id === id || (near(x) && (x.transferIn || transfer)))) return null;
  // zelfde tekst kort na elkaar: kan dezelfde melding twee keer zijn, of echt twee betalingen (twee kinderen op de BSO).
  // Niet stil weglaten: bewaren als 'mogelijk dubbel' en laten kiezen.
  const maybeDup = S.txs.some(x => near(x) && x.notes === m && !x.maybeDup);
  const doc = { id, source: 'melding', date, time, at, name: p.name, notes: m, amount: p.amount, balance: p.balance, kind: 'Pushmelding', nameFixed: 4, ...(maybeDup ? { maybeDup: true } : {}), ...(transfer ? { transferIn: true, category: 'intern' } : {}) };
  const docs = p.onlyBalance ? [] : [transfer ? doc : { ...doc, ...categorize(doc, S.settings.rules) }];
  const patch = { pushLog: log };
  if (p.onlyBalance) patch.balanceOverride = { amount: p.balance, date, at };
  await store.put([...docs, { ...S.settings, ...patch }]);
  const r = await store.all(); S.settings = r.settings; S.txs = r.txs;
  if (maybeDup) return `Twee keer dezelfde melding: ${signed(p.amount)} ${p.name}. Kijk bij Inzicht of hij er twee keer in hoort.`;
  return p.onlyBalance ? `Saldo bijgewerkt: ${eur(p.balance, true)}` : `Melding verwerkt: ${signed(p.amount)} ${p.name}`;
}

// zelf gekozen nette namen: één keer hernoemen geldt voor alle boekingen met dezelfde naam
const nameKey = raw => payeeKey(raw) || String(raw || '').toLowerCase().trim();
const nice = raw => A.isGenericName(raw) ? raw : (S.settings.aliases || {})[nameKey(raw)] || raw;
const SP = () => ({ ...S.settings, plans: S.plans || [], overrides: S.ovr || [] });
const ovrOf = (ws, cat) => (S.ovr || []).find(o => o.week === ws && o.category === cat);
const visible = () => A.effective(S.txs).filter(t => t.source !== 'manual');
const people = () => S.settings.people;
const whoLabel = w => w === 'samen' ? 'samen' : w === 0 || w === 1 ? people()[w] : '';
const saveSettings = patch => { S.settings = { ...S.settings, ...patch }; applyCategories(S.settings); return store.put(S.settings); };
const activeAlerts = () => A.alerts(S.txs, S.settings, today()).filter(a => !(S.settings.dismissed || []).includes(a.id));

// ---------- grafieken ----------
function drawAll() {
  document.querySelectorAll('[data-chart]').forEach(el => {
    const fn = CHARTS[el.dataset.chart]; if (!fn) return;
    const go = () => { const W = el.clientWidth, H = el.clientHeight; if (W) el.innerHTML = fn(W, H, el); };
    go(); new ResizeObserver(go).observe(el);
  });
}
const CHARTS = {
  week(W, H) {
    const days = A.dayTotals(S.txs, S.ws);
    const pat = A.weekdayPattern(S.txs, today());
    const max = Math.max(...days.map(d => d.total), ...pat.per, 1000) * 1.15;
    const top = 22, bot = 24, cw = W / 7, bw = Math.min(56, cw * 0.62);
    const y = v => H - bot - (H - top - bot) * v / max;
    let g = '';
    days.forEach((d, i) => {
      const x = i * cw + (cw - bw) / 2, we = i >= 4, isToday = d.date === today();
      g += `<rect x="${x}" y="${y(d.total)}" width="${bw}" height="${Math.max(2, H - bot - y(d.total))}" rx="6" fill="${we ? 'var(--acc)' : 'var(--bar)'}"/>`;
      g += `<line x1="${x - 2}" x2="${x + bw + 2}" y1="${y(pat.per[i])}" y2="${y(pat.per[i])}" stroke="var(--ink)" stroke-opacity=".45" stroke-dasharray="3 3"/>`;
      if (d.total > 0) g += `<text x="${x + bw / 2}" y="${y(d.total) - 6}" text-anchor="middle" font-size="12" fill="var(--ink)">${Math.round(d.total / 100)}</text>`;
      g += `<text x="${x + bw / 2}" y="${H - 6}" text-anchor="middle" font-size="12.5" fill="${isToday ? 'var(--ink)' : 'var(--mute)'}" font-weight="${isToday ? 700 : 400}">${DAYS[i]}</text>`;
    });
    return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Uitgaven per dag">${g}</svg>`;
  },
  forecast(W, H) {
    const f = A.forecast(S.txs, S.settings, today(), S.fmonths || 6);
    const hist = A.monthsBack(today(), 4).slice(0, 3).map(m => ({ month: m, balance: null }));
    const pts = [{ month: f.start.month, balance: f.start.balance, low: f.start.balance, high: f.start.balance }, ...f.points];
    const vals = pts.flatMap(p => [p.low, p.high]);
    let lo = Math.min(...vals, 0), hi = Math.max(...vals, 1);
    const pad = (hi - lo) * 0.12; lo -= pad; hi += pad;
    const L = 8, R = 64, T = 14, B = 26;
    const X = i => L + i * (W - L - R) / (pts.length - 1), Y = v => T + (H - T - B) * (1 - (v - lo) / (hi - lo));
    const band = pts.map((p, i) => `${X(i)},${Y(p.high)}`).join(' ') + ' ' + pts.map((p, i) => `${X(i)},${Y(p.low)}`).reverse().join(' ');
    const line = pts.map((p, i) => `${X(i)},${Y(p.balance)}`).join(' ');
    const last = pts[pts.length - 1];
    let g = `<polygon points="${band}" fill="var(--acc)" opacity=".13"/>`;
    if (lo < 0 && hi > 0) g += `<line x1="${L}" x2="${W - R + 30}" y1="${Y(0)}" y2="${Y(0)}" stroke="var(--out)" stroke-opacity=".6" stroke-dasharray="4 4"/><text x="${W - R + 34}" y="${Y(0) + 4}" font-size="11" fill="var(--out)">€ 0</text>`;
    g += `<polyline points="${line}" fill="none" stroke="var(--acc)" stroke-width="2.6" stroke-linejoin="round"/>`;
    pts.forEach((p, i) => {
      g += `<circle cx="${X(i)}" cy="${Y(p.balance)}" r="${i === 0 || i === pts.length - 1 ? 4 : 2.5}" fill="${i === 0 ? 'var(--ink)' : 'var(--acc)'}"/>`;
      if (W > 420 || i % 2 === 0) g += `<text x="${X(i)}" y="${H - 7}" font-size="11.5" text-anchor="middle" fill="var(--mute)">${i === 0 ? 'nu' : MONTHS[Number(p.month.slice(5)) - 1]}</text>`;
      if (p.peaks > 2000) g += `<text x="${X(i)}" y="${Y(p.balance) + 18}" font-size="10.5" text-anchor="middle" fill="var(--out)">piek</text>`;
    });
    g += `<text x="${X(pts.length - 1) + 8}" y="${Y(last.balance) + 4}" font-size="13" font-weight="700" fill="var(--ink)">${eur(last.balance)}</text>`;
    void hist;
    return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Verwacht saldo">${g}</svg>`;
  },
  months(W, H) {
    const ms = A.monthsBack(today(), S.range).map(m => A.monthSummary(S.txs, m));
    const max = Math.max(...ms.flatMap(m => [m.income, m.expense]), 1000) * 1.1;
    const T = 10, B = 24, cw = W / ms.length, bw = Math.max(3, Math.min(18, cw / 2 - 3));
    const y = v => H - B - (H - T - B) * v / max;
    let g = '';
    ms.forEach((m, i) => {
      const x = i * cw + cw / 2;
      g += `<rect x="${x - bw - 1}" y="${y(m.income)}" width="${bw}" height="${H - B - y(m.income)}" rx="3" fill="var(--in)"/>`;
      g += `<rect x="${x + 1}" y="${y(m.expense)}" width="${bw}" height="${H - B - y(m.expense)}" rx="3" fill="var(--out)"/>`;
      if (ms.length <= 8 || i % 2 === (ms.length - 1) % 2) g += `<text x="${x}" y="${H - 7}" font-size="11.5" text-anchor="middle" fill="var(--mute)">${MONTHS[Number(m.month.slice(5)) - 1]}</text>`;
    });
    return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Inkomsten en uitgaven per maand">${g}</svg>`;
  },
  pattern(W, H) {
    const p = A.weekdayPattern(S.txs, today(), 26);
    const max = Math.max(...p.per, 1000) * 1.2;
    const cw = W / 7, bw = Math.min(46, cw * .6), B = 24, T = 20;
    const y = v => H - B - (H - T - B) * v / max;
    return `<svg viewBox="0 0 ${W} ${H}">${p.per.map((v, i) => {
      const x = i * cw + (cw - bw) / 2;
      return `<rect x="${x}" y="${y(v)}" width="${bw}" height="${H - B - y(v)}" rx="5" fill="${i >= 4 ? 'var(--acc)' : 'var(--bar)'}"/><text x="${x + bw / 2}" y="${y(v) - 6}" font-size="12" text-anchor="middle" fill="var(--ink)">${Math.round(v / 100)}</text><text x="${x + bw / 2}" y="${H - 6}" font-size="12" text-anchor="middle" fill="var(--mute)">${DAYS[i]}</text>`;
    }).join('')}</svg>`;
  },
};

// ---------- onderdelen ----------
// Kleur van een saldo: rond nul zacht, hoe dieper in het rood hoe feller rood, hoe hoger hoe voller groen.
function balHsl(c, alpha = 1) {
  const neg = c < 0, e = Math.abs(c) / 100;
  const t = Math.min(1, Math.sqrt(e / (neg ? 2500 : 5000))); // vol rood bij -€ 2.500, vol groen bij € 5.000
  const mix = (a, b) => a + (b - a) * t;
  const [h, sat, l] = neg ? [(mix(18, -4) + 360) % 360, mix(40, 88), mix(80, 62)] : [mix(80, 145), mix(25, 68), mix(80, 56)];
  return `hsl(${h.toFixed(0)} ${sat.toFixed(0)}% ${l.toFixed(0)}% / ${alpha})`;
}
const balStyle = c => `style="color:${balHsl(c)}"`;
// eenmalige uitgaven: wel meenemen in de verwachting, gespreid over het jaar
function incRow(v, per) {
  const inc = A.incidental(S.txs, today(), S.settings);
  if (!v) return '';
  return `<div class="catrow tap" role="button" tabindex="0" data-act="incEdit"><div class="ct"><span>Eenmalig en incidenteel${inc.manual ? ' <span class="tag acc">aangepast</span>' : ''}</span><span class="n"><b>± ${eur(v)}</b> <span class="muted">per ${per}</span></span></div><div class="cbar exp"><i style="width:4%"></i></div></div>`;
}
function incSheet() {
  const auto = A.incidental(S.txs, today(), { ...S.settings, incidentalMonthly: null });
  const cur = S.settings.incidentalMonthly;
  openSheet(`<div class="hd"><h2 style="margin:0">Eenmalig en incidenteel</h2><button class="iconbtn" data-act="close" aria-label="Sluiten">×</button></div>
  <p class="muted" style="margin-top:0">Boekingen die jullie op <b>eenmalig</b> zetten (een weekendje weg, een nieuwe wasmachine) tellen niet mee in de gewone gemiddelden. Maar zulke uitgaven komen wel vaker voor. Daarom rekent de app ze gespreid mee in de verwachting: de afgelopen 12 maanden ${auto.count} ${auto.count === 1 ? 'boeking' : 'boekingen'}, samen ${eur(auto.total || 0)}, dus ± <b class="n">${eur(auto.perMonth)}</b> per maand.${auto.rising ? ' De laatste drie maanden waren het er meer; dat telt voor de helft mee.' : ''}</p>
  <form id="incF"><label class="small muted">Zelf een bedrag per maand kiezen</label><input class="amount" id="i_amount" inputmode="decimal" value="${((cur ?? auto.perMonth) / 100).toFixed(0)}" required>
  <button class="btn wide">Gebruik dit bedrag</button>${cur != null ? `<button type="button" class="link" id="i_reset" style="display:block;margin:12px auto 0">Terug naar automatisch (± ${eur(auto.perMonth)})</button>` : ''}</form>`);
  $('#incF').onsubmit = async e => { e.preventDefault(); const v = parseEuro($('#i_amount').value); if (!Number.isFinite(v) || v < 0) return toast('Vul een bedrag in'); await saveSettings({ incidentalMonthly: Math.abs(v) }); closeSheet(); toast('Aangepast'); };
  const r = $('#i_reset'); if (r) r.onclick = async () => { await saveSettings({ incidentalMonthly: null }); closeSheet(); toast('Weer automatisch'); };
}

// verwachte vaste post (salaris, huur): tik om het bedrag aan te passen
function expRow(it) {
  if (!it.key) return `<div class="row"><span class="l"><span class="t">${esc(nice(it.name))}</span><em>${fmtDay(it.date)} · verwacht</em></span><span class="n ${it.amount > 0 ? 'pos' : ''}">${signed(it.amount)}</span></div>`;
  return `<button class="row" data-act="fixEdit" data-key="${esc(it.key)}" data-date="${it.date}" data-m="${it.month || it.date.slice(0, 7)}" data-def="${it.def || it.date}" data-auto="${it.auto}" data-name="${esc(nice(it.name))}"><span class="l"><span class="t">${esc(nice(it.name))}</span><em>${fmtDay(it.date)} · verwacht${it.moved ? ' · <span class="acc">verzet</span>' : it.adj ? ' · <span class="acc">aangepast</span>' : ''}</em></span><span class="n ${it.amount > 0 ? 'pos' : ''}">${signed(it.amount)}</span></button>`;
}
function fixSheet(key, date, auto, name, m = date.slice(0, 7), def = date) {
  const adj = S.settings.fixedAdj || {};
  const one = adj[key + '@' + m], std = adj[key], moved = adj[key + '#' + m];
  const cur = A.adjusted(S.settings, { key, amount: auto }, m + '-01');
  const lastOf = mm => { const d = new Date(Number(mm.slice(0, 4)), Number(mm.slice(5, 7)), 0); return mm + '-' + String(d.getDate()).padStart(2, '0'); };
  const mn = MONTHS_LONG[Number(m.slice(5, 7)) - 1];
  openSheet(`<div class="hd"><h2 style="margin:0">${esc(name)}</h2><button class="iconbtn" data-act="close" aria-label="Sluiten">×</button></div>
  <p class="muted" style="margin-top:0">Verwacht rond ${fmtDay(date)}. De app rekent automatisch met <b class="n">${signed(auto)}</b>, het gewone bedrag van de laatste maanden. Klopt het bedrag of de datum niet, pas het dan hier aan.</p>
  <form id="fixF"><input class="amount" id="f_amount" inputmode="decimal" value="${(Math.abs(cur) / 100).toFixed(2).replace('.', ',')}" required>
  <div class="field" style="margin-top:12px"><label for="f_date">Datum${moved ? ` <span class="acc">(normaal ${fmtShort(def)})</span>` : ''}</label><input id="f_date" type="date" value="${date}" min="${A.addMonths(m, -1)}-01" max="${lastOf(A.addMonths(m, 1))}"></div>
  <div class="field" style="margin-top:12px"><label class="small" style="display:flex;gap:8px;align-items:center"><input type="radio" name="f_when" value="one" style="width:auto" ${std && one == null ? '' : 'checked'}> Bedrag alleen in ${mn}</label>
  <label class="small" style="display:flex;gap:8px;align-items:center;margin-top:6px"><input type="radio" name="f_when" value="std" style="width:auto" ${std && one == null ? 'checked' : ''}> Bedrag vanaf ${mn} elke maand</label></div>
  <div style="display:flex;gap:10px;flex-wrap:wrap"><button class="btn">Opslaan</button><button type="button" class="btn ghost" id="f_zero">Komt niet in ${mn}</button></div>
  ${one != null || std || moved ? `<button type="button" class="link" id="f_reset" style="display:block;margin:12px auto 0">Terug naar automatisch (${signed(auto)})</button>` : ''}</form>`);
  const save = async (val, when) => {
    const a = { ...(S.settings.fixedAdj || {}) };
    if (when === 'std') { a[key] = { amount: val, from: m }; delete a[key + '@' + m]; } else if (when !== 'keep') a[key + '@' + m] = val;
    const nd = $('#f_date').value;
    if (nd && nd !== def) a[key + '#' + m] = nd; else delete a[key + '#' + m];
    await saveSettings({ fixedAdj: a }); closeSheet(); toast('Verwachting aangepast');
  };
  $('#fixF').onsubmit = e => {
    e.preventDefault();
    const v = parseEuro($('#f_amount').value);
    if (!Number.isFinite(v)) return toast('Vul een bedrag in');
    const val = Math.sign(auto || 1) * Math.abs(v);
    // alleen de datum verzet: bedrag niet als aanpassing opslaan
    save(val, val === cur && one == null && !std ? 'keep' : $('#fixF').querySelector('input[name=f_when]:checked').value);
  };
  $('#f_zero').onclick = () => save(0, 'one');
  const r = $('#f_reset');
  if (r) r.onclick = async () => { const a = { ...(S.settings.fixedAdj || {}) }; delete a[key]; delete a[key + '@' + m]; delete a[key + '#' + m]; await saveSettings({ fixedAdj: a }); closeSheet(); toast('Weer automatisch'); };
}

function txRow(t) {
  const c = catById(t.category);
  const meta = [t.post ? '<span class="dot"></span>' + esc(t.post) : esc(c.name), whoLabel(t.who) && esc(whoLabel(t.who)), t.bookDate && t.date !== t.bookDate ? 'betaald ' + fmtShort(t.date) : '', t.source === 'manual' ? (t.cash ? 'contant' : 'zelf ingevoerd') : t.source === 'melding' ? (t.added ? 'zelf toegevoegd' : 'pushmelding' + (t.time ? ' ' + esc(t.time) : '')) : '', t.passThrough ? 'doorgeboekt' : t.oneOff ? 'eenmalig' : '', !t.sure && A.isBank(t) ? '<span class="acc">nog indelen</span>' : ''].filter(Boolean).join(' · ');
  return `<button class="row" data-act="edit" data-id="${esc(t.id)}"><span class="l"><span class="t">${esc(t.label || nice(t.name) || c.name)}</span><em>${meta}</em></span><span class="n ${t.amount > 0 ? 'pos' : ''}">${signed(t.amount)}</span></button>`;
}

function alertHtml(a) {
  return `<div class="alert ${a.level}"><div class="ic">${a.level === 'let' ? '!' : 'i'}</div><div class="l"><b>${esc(a.title)}</b><p>${esc(a.text)}</p><div class="acts">${a.action ? `<button class="btn small" data-act="tip" data-tip="${esc(a.action.tip)}">${esc(a.action.label)}</button>` : ''}${a.category && A.TIPS[a.category] ? `<button class="btn small ghost" data-act="tip" data-tip="${esc(a.category)}">Bespaartips</button>` : ''}${a.dup ? `<button class="btn small" data-act="dupKeep" data-id="${esc(a.dup)}">Twee keer</button><button class="btn small ghost" data-act="dupDrop" data-id="${esc(a.dup)}">Eén keer</button>` : ''}${a.pair ? `<button class="btn small" data-act="pairMark" data-ids="${esc(a.pair.join(','))}" data-id="${esc(a.id)}">Ja, niet meetellen</button>` : ''}${a.dup ? '' : `<button class="btn small ghost" data-act="dismiss" data-id="${esc(a.id)}">Gezien</button>`}</div></div></div>`;
}

function potsHtml(ws) {
  const b = S.settings.budgets || {};
  const ids = Object.keys(b).filter(k => b[k] > 0);
  if (!ids.length) return `<p class="muted small">Nog geen potjes. <button class="btn small ghost" data-act="sub" data-sub="potjes">Potjes instellen</button></p>`;
  const daysLeft = ws === A.weekStart(today()) ? 7 - (A.toDate(today()).getDay() + 6) % 7 : 0;
  return ids.map(id => {
    const spent = A.spentInWeek(S.txs, ws, id), left = b[id] - spent, pct = Math.min(100, spent / b[id] * 100);
    const cls = left < 0 ? 'over' : left < b[id] * .2 ? 'warn' : '';
    return `<div class="pot"><span>${esc(catById(id).name)}</span><span class="n ${left < 0 ? 'neg' : ''}">${left < 0 ? eur(-left) + ' over' : 'nog ' + eur(left)}</span><div class="track"><i class="${cls}" style="width:${pct}%"></i></div><span class="small muted">${eur(spent)} van ${eur(b[id])}${daysLeft ? ` · nog ${daysLeft} ${daysLeft === 1 ? 'dag' : 'dagen'}` : ''}</span></div>`;
  }).join('');
}

// ---------- schermen ----------
function emptyState() {
  return `<div class="empty"><h1>Welkom bij Finances</h1><p>Begin met een ING-bestand: download je af- en bijschrijvingen in Mijn ING als CSV en zet ze hier in. Of probeer de app eerst met verzonnen voorbeelddata.</p>
  <div class="chips" style="justify-content:center"><button class="btn" data-act="sub" data-sub="import">ING-bestand importeren</button><button class="btn ghost" data-act="demo">Probeer met voorbeelddata</button></div></div>`;
}

const intro = t => `<p class="intro">${t}</p>`;

// Wanneer en waarvandaan is het saldo voor het laatst bijgewerkt
const SOURCES = { ing: 'ING-bestand', zelf: 'zelf ingevuld', melding: 'pushmelding' };
const fmtAt = iso => { const x = new Date(iso); return `${DAYS[(x.getDay() + 6) % 7]} ${x.getDate()} ${MONTHS[x.getMonth()]} ${String(x.getHours()).padStart(2, '0')}:${String(x.getMinutes()).padStart(2, '0')}`; };
function updatedLine(bal) {
  if (!bal) return 'Vul het saldo één keer zelf in; daarna rekent de app door met de pushmeldingen.';
  const at = bal.from === 'zelf' ? S.settings.balanceOverride?.at : bal.from === 'ing' ? S.settings.lastImport?.at : bal.at;
  const src = bal.from === 'ing' ? `uit ING-bestand, boekingen t/m ${fmtShort(bal.date)}` : bal.from === 'zelf' ? 'zelf ingevuld' : 'via ' + (SOURCES[bal.from] || bal.from);
  return `${at ? `Bijgewerkt ${fmtAt(at)}` : `Saldo van ${fmtShort(bal.date)}`}<br>${src}`;
}

// Boekingen gegroepeerd per dag, elke dag een eigen kader met het dagtotaal
function dayCards(txs, byBook = false) {
  const days = [];
  for (const t of txs) { const d = byBook ? t.bookDate || t.date : t.date; if (!days.length || days[days.length - 1].date !== d) days.push({ date: d, list: [] }); days[days.length - 1].list.push(t); }
  const t0 = today(), y1 = A.addDays(t0, -1);
  return days.map(d => {
    const sum = d.list.reduce((a, t) => a + t.amount, 0), x = A.toDate(d.date);
    const rel = d.date === t0 ? 'Vandaag' : d.date === y1 ? 'Gisteren' : '';
    const wd = DAYS_LONG[(x.getDay() + 6) % 7];
    const full = `${wd[0].toUpperCase() + wd.slice(1)} ${x.getDate()} ${MONTHS_LONG[x.getMonth()]}${x.getFullYear() !== Number(t0.slice(0, 4)) ? ' ' + x.getFullYear() : ''}`;
    return `<section class="daycard dayb"><header class="dk"><span>${rel ? `<small>${rel}</small>` : ''}<b>${full}</b></span><span class="n pill ${sum > 0 ? 'pos' : ''}">${signed(sum)}</span></header><div class="list">${d.list.map(txRow).join('')}</div></section>`;
  }).join('');
}

// laatste dag met gegevens: ING-bestand of pushmelding
const lastDataDate = () => S.txs.filter(t => (t.source === 'ing' || t.source === 'melding') && !t.deleted).map(t => t.date).sort().pop() || '';
function viewWeek() {
  if (!S.txs.length) return emptyState();
  const t0 = today();
  const bal = A.latestBalance(S.txs, S.settings);
  const lastBank = lastDataDate() || null;
  const stale = !!bal && bal.date < A.addDays(t0, -7);
  const weekEnd = A.addDays(A.weekStart(t0), 6);
  const d = A.toDate(t0), monthEnd = A.iso(new Date(d.getFullYear(), d.getMonth() + 1, 0, 12));
  const pw = bal ? A.projectTo(S.txs, SP(), t0, weekEnd) : null;
  const pm = bal ? A.projectTo(S.txs, SP(), t0, monthEnd) : null;
  const al = activeAlerts();
  // zoals in de ING-app: per boekdatum (een pinbetaling van gisteravond kan vandaag geboekt zijn)
  const bd = t => t.bookDate || t.date;
  const all = visible().filter(t => t.source === 'ing' || t.source === 'melding').sort((x, y) => bd(x) < bd(y) ? 1 : bd(x) > bd(y) ? -1 : within(x, y));
  const lim = S.limit || 60;
  const list = dayCards(all.slice(0, lim), true);
  const prog = (label, date, p) => { const x = A.toDate(date); return `<div class="stat"><span>${label}</span><b class="n" ${balStyle(p.amount)}>${eur(p.amount)}</b><span>verwacht op ${DAYS[(x.getDay() + 6) % 7]} ${fmtShort(date)}</span></div>`; };
  return `<button class="iconbtn srch" data-act="search" aria-label="Zoeken">${SEARCH_SVG}</button><div class="acct"${bal ? ` style="background:radial-gradient(ellipse 70% 60% at 50% 18%, ${balHsl(bal.amount, .13)}, transparent 70%)"` : ''}>
    <div class="muted">Betaalrekening</div>
    <div class="saldo n" ${bal ? `style="color:${balHsl(bal.amount)};text-shadow:0 0 28px ${balHsl(bal.amount, .35)}"` : ''}>${bal ? eur(bal.amount, true) : '–'}</div>
    <div class="small muted upd">${updatedLine(bal)} · <button class="link" data-act="saldo" style="padding:0;min-height:0;font-size:13px">${bal ? 'aanpassen' : 'saldo invullen'}</button></div>
    ${stale ? `<div class="warn">Al een week geen nieuwe pushmeldingen (laatste: <b>${fmtShort(lastBank || bal.date)}</b>). Staat Tasker nog aan? Stond je telefoon uit, lees dan een ING-bestand in of vul het saldo van vandaag in.<div class="chips" style="margin-top:10px;justify-content:center"><button class="btn small" data-act="sub" data-sub="import">Nieuw bestand inlezen</button><button class="btn small ghost" data-act="saldo">Saldo invullen</button></div></div>` : ''}
    ${pw && pm ? `<div class="stats progn">${prog('Eind van de week', weekEnd, pw)}${prog('Eind van de maand', monthEnd, pm)}</div>` : ''}
    ${al.length ? `<button class="link" data-act="tab" data-tab="inzicht" style="margin-top:6px">${al.length} ${al.length === 1 ? 'melding' : 'meldingen'} bekijken ›</button>` : ''}
  </div>
  <div class="days"><h2>Bij- en afschrijvingen</h2>${all.length ? `${list}${all.length > lim ? '<button class="btn ghost wide" data-act="more">Meer laden</button>' : ''}` : '<p class="muted">Nog niets.</p>'}<button class="link" data-act="miss" style="display:block;margin:14px auto 0">Boeking gemist? Zelf toevoegen</button></div>`;
}

// ---------- Scherm 2 · Week: per categorie deze week tegen het weekgemiddelde ----------
function viewCat() {
  if (!S.txs.length) return emptyState();
  const t0 = today(), cw = A.weekStart(t0), ws = S.ws, we = A.addDays(ws, 6);
  const isNow = ws === cw, future = ws > cw;
  const lastBank = lastDataDate();
  const lastData = lastDataDate();
  const hasData = !future && lastData >= ws;
  const partial = hasData && lastData < we;
  const cats = CATEGORIES.filter(c => ['variabel', 'genieten', 'onvoorzien'].includes(c.type));
  const cycFrom = future ? ws : A.addDays(lastBank || t0, 1);
  const cyc = future || isNow ? A.cycleItems(S.txs, t0, cycFrom > ws ? cycFrom : ws, we, S.plans) : [];
  const cycAll = future ? A.cycles(S.txs, t0) : [];
  // patronen (kapper e.d.): het weekgemiddelde bevat ze al uitgesmeerd; in hun week tellen ze in één keer
  const wk = (c, avg) => { if (!future) return avg; const share = cycAll.filter(x => x.category === c.id).reduce((a, x) => a + x.amount * 7 / x.every, 0); const here = cyc.filter(x => x.category === c.id && !x.replacedBy).reduce((a, x) => a + x.amount, 0); return Math.round(Math.max(0, avg - share) + here); };
  const rows = cats.map(c => ({ c, now: future ? 0 : A.spentInWeek(S.txs, ws, c.id), auto: wk(c, A.weeklyAverage(S.txs, t0, c.id, 12)), ov: future || isNow ? ovrOf(ws, c.id)?.amount ?? null : null, plan: future || isNow ? A.plannedIn(S.plans, ws, we, lastBank, c.id) : 0 })).filter(r => r.now > 0 || r.auto >= 500 || r.plan > 0 || r.ov != null);
  rows.forEach(r => { r.avg = r.ov ?? r.auto; });
  rows.sort((a, b) => Math.max(b.auto + b.plan, b.now) - Math.max(a.auto + a.plan, a.now));
  const incW = future ? Math.round(A.incidental(S.txs, t0, S.settings).perDay * 7) : 0;
  const totNow = rows.reduce((a, r) => a + r.now, 0), totAvg = rows.reduce((a, r) => a + r.avg, 0) + incW, totPlan = rows.reduce((a, r) => a + r.plan, 0);
  const max = Math.max(...rows.map(r => Math.max(r.now, r.avg + r.plan)), 1);
  // vaste posten: echte boekingen (verleden) of verwachte (toekomst / rest van deze week)
  const bankFixed = A.effective(S.txs).filter(t => (t.source === 'ing' || t.source === 'melding') && t.date >= ws && t.date <= we && (catById(t.category).type === 'vast' || catById(t.category).type === 'inkomen' || t.amount > 0));
  const expFrom = future ? ws : A.addDays(lastBank || t0, 1);
  const expected = !future && !isNow ? [] : A.expectedItems(S.txs, S.settings, t0, expFrom > ws ? expFrom : ws, we);
  const proj = (future || isNow) ? A.projectTo(S.txs, SP(), t0, we) : null;
  const row = r => {
    const tap = future ? ` role="button" tabindex="0" data-act="ovEdit" data-cat="${r.c.id}" data-ws="${ws}" data-auto="${r.auto}"`
      : ` role="button" tabindex="0" data-act="catList" data-cat="${r.c.id}" data-from="${ws}" data-to="${we}"${isNow ? ` data-ws="${ws}" data-auto="${r.auto}"` : ''}`;
    const aTag = r.ov != null ? ' <span class="tag acc">aangepast</span>' : '';
    if (future) return `<div class="catrow tap"${tap}><div class="ct"><span>${esc(r.c.name)}${aTag}</span><span class="n"><b>± ${eur(r.avg + r.plan)}</b>${r.plan ? ` <span class="muted">· ${eur(r.plan)} gepland</span>` : ''}</span></div><div class="cbar exp"><i style="width:${r.avg / max * 100}%"></i>${r.plan ? `<b class="pl" style="left:${r.avg / max * 100}%;width:${r.plan / max * 100}%"></b>` : ''}</div></div>`;
    const over = r.now > r.avg * 1.1 && r.now - r.avg > 500;
    return `<div class="catrow ${tap ? 'tap' : ''}"${tap}><div class="ct"><span>${esc(r.c.name)}${aTag}</span><span class="n"><b class="${over ? 'neg' : ''}">${eur(r.now)}</b> <span class="muted">/ ${r.ov != null ? 'budget' : 'gem.'} ${eur(r.avg)}</span></span></div>
      <div class="cbar"><i class="${over ? 'over' : ''}" style="width:${r.now / max * 100}%"></i><s style="left:${r.avg / max * 100}%"></s></div></div>`;
  };
  const itemRow = (it, exp) => exp ? expRow(it) : `<div class="row"><span class="l"><span class="t">${esc(nice(it.name))}</span><em>${fmtDay(it.date)}</em></span><span class="n ${it.amount > 0 ? 'pos' : ''}">${signed(it.amount)}</span></div>`;
  const fixedList = [...bankFixed.sort((a, b) => a.date < b.date ? -1 : 1).map(t => itemRow(t, false)), ...expected.map(e => itemRow(e, true))].join('');
  const title = isNow ? 'Deze week' : future && ws === A.addDays(cw, 7) ? 'Volgende week' : !future && ws === A.addDays(cw, -7) ? 'Vorige week' : 'Week ' + A.isoWeek(ws);
  return `<div class="top"><div><h1>${title}</h1><div class="sub">${future ? '<span class="tag">verwachting</span> ' : ''}week ${A.isoWeek(ws)} · ${fmtShort(ws)} – ${fmtShort(we)}</div></div>
    <div class="chips"><button class="iconbtn" data-act="wk" data-d="-7" aria-label="Vorige week">‹</button><button class="iconbtn" data-act="wk" data-d="7" aria-label="Volgende week">›</button></div></div>
  ${intro(future ? 'Wat jullie deze week naar verwachting uitgeven, op basis van jullie gemiddelden en vaste lasten. Veeg naar rechts voor eerdere weken.' : 'Per categorie wat er van de bankrekening ging, tegenover jullie gemiddelde week. Veeg naar links voor de komende weken.')}
  <div class="days ${future ? 'future' : ''}">
    <div class="stats">
      ${future ? `<div class="stat"><span>Verwacht uit te geven</span><b class="n">± ${eur(totAvg + totPlan)}</b><span>${totPlan ? `waarvan ${eur(totPlan)} gepland` : 'zonder vaste lasten'}</span></div>`
        : `<div class="stat"><span>Uitgegeven</span><b class="n ${totNow > totAvg ? 'neg' : ''}">${hasData ? eur(totNow) : '–'}</b><span>gemiddeld ${eur(totAvg)}</span></div>`}
      ${proj ? `<div class="stat"><span>Saldo eind van de week</span><b class="n" ${balStyle(proj.amount)}>${eur(proj.amount)}</b><span>verwacht op zo ${fmtShort(we)}</span></div>` : ''}
    </div>
    ${!future && !hasData ? `<div class="warn">Er zijn nog geen boekingen van deze week. Ze komen binnen via de pushmeldingen of een nieuw ING-bestand.</div>` : partial ? `<p class="small muted">Gegevens tot en met ${fmtShort(lastData)}${lastData > lastBank ? ' (deels via pushmeldingen)' : ''}.</p>` : ''}
    <section class="daycard" style="margin-top:14px"><header><span>Per categorie</span></header>${rows.map(row).join('')}${incRow(incW, 'week')}${future ? `<p class="small muted legend"><i class="exp"></i> verwacht${totPlan ? ' <i class="pl"></i> gepland' : ''} · tik op een regel om aan te passen</p>` : `<p class="small muted legend"><i></i> deze week <s></s> gemiddelde week <i class="over"></i> boven gemiddeld · tik op een regel voor de boekingen</p>`}</section>
    ${planSection(ws, we, lastBank, future || isNow, future ? A.addDays(ws, 5) : t0, cyc)}
    <section class="daycard"><header><span>Vaste lasten en inkomsten</span></header>${fixedList ? `<div class="list">${fixedList}</div>` : '<p class="small muted" style="margin:8px 0 10px">Geen vaste lasten deze week.</p>'}</section>
  </div>`;
}

// ---------- Scherm 3: Maand (zelfde opbouw als Week, per maand) ----------
function viewMonth() {
  if (!S.txs.length) return emptyState();
  const t0 = today(), cm = t0.slice(0, 7), m = S.mo || cm;
  const ms = m + '-01', me = A.addDays(A.addMonths(m, 1) + '-01', -1);
  const isNow = m === cm, future = m > cm;
  const lastBank = lastDataDate();
  const lastData = lastDataDate();
  const hasData = !future && lastData >= ms;
  const partial = hasData && lastData < me;
  const cats = CATEGORIES.filter(c => ['variabel', 'genieten', 'onvoorzien'].includes(c.type));
  const rows = cats.map(c => { const e = A.expectedInMonth(S.txs, t0, m, c.id), pl = future || isNow ? A.plannedIn(S.plans, ms, me, lastBank, c.id) : 0; return { c, now: future ? 0 : A.spentInMonth(S.txs, m, c.id), avg: e.avg, exp: e.amount + pl, plan: pl, peak: (future || isNow) && e.peak }; })
    .filter(r => r.now > 0 || r.avg >= 2000 || r.plan > 0);
  rows.sort((a, b) => Math.max(b.avg, b.now) - Math.max(a.avg, a.now));
  const incM = future ? A.incidental(S.txs, t0, S.settings).perMonth : 0;
  const totNow = rows.reduce((a, r) => a + r.now, 0), totAvg = rows.reduce((a, r) => a + r.avg, 0) + incM, totExp = rows.reduce((a, r) => a + r.exp, 0) + incM;
  const max = Math.max(...rows.map(r => Math.max(r.now, r.avg, r.exp)), 1);
  const bankFixed = A.effective(S.txs).filter(t => A.isBank(t) && t.date >= ms && t.date <= me && (catById(t.category).type === 'vast' || catById(t.category).type === 'inkomen' || t.amount > 0));
  const expFrom = future ? ms : A.addDays(lastBank || t0, 1);
  const expected = !future && !isNow ? [] : A.expectedItems(S.txs, S.settings, t0, expFrom > ms ? expFrom : ms, me);
  const proj = (future || isNow) ? A.projectTo(S.txs, SP(), t0, me) : null;
  const endBank = !future && !isNow ? A.monthEndBalance(S.txs, m) : null;
  const row = r => {
    if (future) return `<div class="catrow"><div class="ct"><span>${esc(r.c.name)}${r.peak ? ' <span class="tag acc">piek</span>' : ''}</span><span class="n"><b>± ${eur(r.exp)}</b>${r.plan ? ` <span class="muted">· ${eur(r.plan)} gepland</span>` : r.peak ? ` <span class="muted">/ gem. ${eur(r.avg)}</span>` : ''}</span></div><div class="cbar exp"><i style="width:${(r.exp - r.plan) / max * 100}%"></i>${r.plan ? `<b class="pl" style="left:${(r.exp - r.plan) / max * 100}%;width:${r.plan / max * 100}%"></b>` : ''}${r.peak ? `<s style="left:${r.avg / max * 100}%"></s>` : ''}</div></div>`;
    const over = r.now > r.avg * 1.1 && r.now - r.avg > 2000;
    return `<div class="catrow tap" role="button" tabindex="0" data-act="catList" data-cat="${r.c.id}" data-from="${ms}" data-to="${me}"><div class="ct"><span>${esc(r.c.name)}${r.peak ? ' <span class="tag acc">piek</span>' : ''}</span><span class="n"><b class="${over ? 'neg' : ''}">${eur(r.now)}</b> <span class="muted">/ ${r.peak ? '± ' + eur(r.exp) : 'gem. ' + eur(r.avg)}</span></span></div>
      <div class="cbar"><i class="${over ? 'over' : ''}" style="width:${r.now / max * 100}%"></i><s style="left:${(r.peak ? r.exp : r.avg) / max * 100}%"></s></div></div>`;
  };
  const items = [...bankFixed.map(t => ({ ...t, exp: false })), ...expected.map(e => ({ ...e, exp: true }))].sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
  const sumIn = items.filter(i => i.amount > 0).reduce((a, i) => a + i.amount, 0), sumOut = items.filter(i => i.amount < 0).reduce((a, i) => a + i.amount, 0);
  const itemRow = it => it.exp ? expRow(it) : `<div class="row"><span class="l"><span class="t">${esc(nice(it.name))}</span><em>${fmtDay(it.date)}</em></span><span class="n ${it.amount > 0 ? 'pos' : ''}">${signed(it.amount)}</span></div>`;
  // totaal inkomsten en uitgaven van de maand (sparen en eigen overboekingen apart)
  const ms0 = A.monthSummary(S.txs, m);
  const notSave = e => !['sparen', 'intern'].includes(catById(e.category).type);
  const expIn = expected.filter(e => e.amount > 0 && notSave(e)).reduce((a, e) => a + e.amount, 0);
  const expOut = expected.filter(e => e.amount < 0 && notSave(e)).reduce((a, e) => a - e.amount, 0);
  const inc = future ? expIn : ms0.income + (isNow ? expIn : 0);
  const out = future ? expOut + totExp : ms0.expense + (isNow ? expOut + Math.max(0, totExp - totNow) : 0);
  const pre = future || isNow ? '± ' : '';
  const totals = `<div class="stats three"><div class="stat"><span>Inkomsten</span><b class="n pos">${pre}${eur(inc)}</b></div><div class="stat"><span>Uitgaven</span><b class="n">${pre}${eur(out)}</b></div><div class="stat"><span>Over</span><b class="n ${inc - out < 0 ? 'neg' : 'acc'}">${pre}${eur(inc - out)}</b></div></div>
    <p class="small muted" style="margin:6px 0 12px">${future ? 'Verwacht, alles bij elkaar.' : isNow ? 'Wat er al is geweest plus wat er nog verwacht wordt.' : 'Alles van de bankrekening deze maand.'} Sparen telt niet mee als uitgave.</p>`;
  const mName = MONTHS_LONG[Number(m.slice(5)) - 1];
  const title = isNow ? 'Deze maand' : m === A.addMonths(cm, 1) ? 'Volgende maand' : m === A.addMonths(cm, -1) ? 'Vorige maand' : mName[0].toUpperCase() + mName.slice(1);
  const peaks = rows.filter(r => r.peak);
  return `<div class="top"><div><h1>${title}</h1><div class="sub">${future ? '<span class="tag">verwachting</span> ' : ''}${mName} ${m.slice(0, 4)}</div></div>
    <div class="chips"><button class="iconbtn" data-act="mo" data-d="-1" aria-label="Vorige maand">‹</button><button class="iconbtn" data-act="mo" data-d="1" aria-label="Volgende maand">›</button></div></div>
  ${intro(future ? 'Wat jullie deze maand naar verwachting uitgeven, op basis van jullie gemiddelden, vaste lasten en drukke maanden. Veeg naar rechts voor eerdere maanden.' : 'Per categorie wat er van de bankrekening ging, tegenover jullie gemiddelde maand. Veeg naar links voor de komende maanden.')}
  <div class="days ${future ? 'future' : ''}">
    ${totals}
    <div class="stats">
      ${future ? `<div class="stat"><span>Dagelijkse uitgaven</span><b class="n">± ${eur(totExp)}</b><span>verwacht</span></div>`
        : `<div class="stat"><span>Dagelijkse uitgaven</span><b class="n ${totNow > totAvg ? 'neg' : ''}">${hasData ? eur(totNow) : '–'}</b><span>${totExp > totAvg ? 'verwacht ± ' + eur(totExp) : 'gemiddeld ' + eur(totAvg)}</span></div>`}
      ${proj ? `<div class="stat"><span>Saldo eind van de maand</span><b class="n" ${balStyle(proj.amount)}>${eur(proj.amount)}</b><span>verwacht op ${fmtShort(me)}</span></div>`
        : endBank ? `<div class="stat"><span>Saldo eind van de maand</span><b class="n ${endBank.amount < 0 ? 'neg' : ''}">${eur(endBank.amount)}</b><span>volgens ING, ${fmtShort(endBank.date)}</span></div>` : ''}
    </div>
    ${!future && !hasData ? `<div class="warn">Er zijn nog geen boekingen van deze maand.</div>` : partial ? `<p class="small muted">Gegevens tot en met ${fmtShort(lastData)}${lastData > lastBank ? ' (deels via pushmeldingen)' : ''}.</p>` : ''}
    ${peaks.length && totExp - totAvg >= 2500 ? `<div class="warn">${mName[0].toUpperCase() + mName.slice(1)} ${['11', '12'].includes(m.slice(5)) ? 'is meestal duurder dan een gewone maand, door feestdagen en cadeaus' : 'was vorig jaar duidelijk duurder dan een gewone maand'}. Reken op ongeveer ${eur(totExp - totAvg)} extra${peaks.length ? ', vooral bij ' + peaks.slice(0, 3).map(r => r.c.name.toLowerCase()).join(', ') : ''}.</div>` : ''}
    <section class="daycard" style="margin-top:14px"><header><span>Per categorie</span></header>${rows.map(row).join('')}${incRow(incM, 'maand')}${future ? '<p class="small muted" style="margin:4px 0 12px">Gestreept = verwachting, op basis van de laatste 6 maanden en dezelfde maand vorig jaar.</p>' : '<p class="small muted legend"><i></i> deze maand <s></s> gemiddelde maand <i class="over"></i> boven gemiddeld</p>'}</section>
    ${planSection(ms, me, lastBank, future || isNow, future ? m + '-15' : t0, future || isNow ? A.cycleItems(S.txs, t0, future ? ms : (A.addDays(lastBank || t0, 1) > ms ? A.addDays(lastBank || t0, 1) : ms), me, S.plans) : [])}
    <section class="daycard"><header><span>Vaste lasten en inkomsten</span>${items.length ? `<span class="small muted">netto <span class="n">${signed(sumIn + sumOut)}</span></span>` : ''}</header>${items.length ? `<div class="list">${items.map(itemRow).join('')}</div>` : '<p class="small muted" style="margin:8px 0 10px">Geen vaste lasten deze maand.</p>'}</section>
  </div>`;
}

// ---------- Scherm 4: Jaar (zelfde opbouw als Maand, per jaar) ----------
const DAILY_CATS = () => CATEGORIES.filter(c => ['variabel', 'genieten', 'onvoorzien'].includes(c.type));
// Cijfers van één maand: echt (verleden), echt + nog verwacht (deze maand) of verwacht (toekomst)
function monthFig(m, lastBank, t0) {
  const cm = t0.slice(0, 7), isNow = m === cm, future = m > cm;
  const ms = m + '-01', me = A.addDays(A.addMonths(m, 1) + '-01', -1);
  const cats = {};
  let totNow = 0, totExp = 0;
  for (const c of DAILY_CATS()) {
    const now = future ? 0 : A.spentInMonth(S.txs, m, c.id);
    const exp = future || isNow ? A.expectedInMonth(S.txs, t0, m, c.id).amount + A.plannedIn(S.plans, ms, me, lastBank, c.id) : 0;
    cats[c.id] = future ? exp : isNow ? Math.max(now, exp) : now;
    cats[c.id + ':now'] = now;
    totNow += now; totExp += exp;
  }
  if (future) totExp += A.incidental(S.txs, t0, S.settings).perMonth;
  const notSave = e => !['sparen', 'intern'].includes(catById(e.category).type);
  const expFrom = future ? ms : A.addDays(lastBank || t0, 1);
  const expected = !future && !isNow ? [] : A.expectedItems(S.txs, S.settings, t0, expFrom > ms ? expFrom : ms, me);
  const sum = A.monthSummary(S.txs, m);
  const expIn = expected.filter(e => e.amount > 0 && notSave(e)).reduce((a, e) => a + e.amount, 0);
  const expOut = expected.filter(e => e.amount < 0 && notSave(e)).reduce((a, e) => a - e.amount, 0);
  const inc = future ? expIn : sum.income + (isNow ? expIn : 0);
  const out = future ? expOut + totExp : sum.expense + (isNow ? expOut + Math.max(0, totExp - totNow) : 0);
  const bankFixed = A.effective(S.txs).filter(t => A.isBank(t) && t.date >= ms && t.date <= me && notSave(t) && (catById(t.category).type === 'vast' || t.amount > 0));
  return { m, inc, out, cats, fixed: [...bankFixed, ...expected.filter(notSave)], future, isNow };
}

function viewYear() {
  if (!S.txs.length) return emptyState();
  const t0 = today(), cy = Number(t0.slice(0, 4)), y = S.yr || cy;
  const isNow = y === cy, future = y > cy;
  const lastBank = lastDataDate();
  const months = Array.from({ length: 12 }, (_, i) => y + '-' + String(i + 1).padStart(2, '0'));
  const figs = months.map(m => monthFig(m, lastBank, t0));
  const inc = figs.reduce((a, f) => a + f.inc, 0), out = figs.reduce((a, f) => a + f.out, 0);
  const pre = future || isNow ? '± ' : '';
  // per categorie: dit jaar tegenover vorig jaar (als dat er helemaal is) of de verwachting voor het hele jaar
  const firstBank = S.txs.filter(t => A.isBank(t) && !t.deleted).map(t => t.date).sort()[0] || '';
  const prevFull = firstBank && firstBank <= (y - 1) + '-01-15';
  const prevSpent = id => Array.from({ length: 12 }, (_, i) => A.spentInMonth(S.txs, (y - 1) + '-' + String(i + 1).padStart(2, '0'), id)).reduce((a, b) => a + b, 0);
  const rows = DAILY_CATS().map(c => {
    const val = figs.reduce((a, f) => a + f.cats[c.id], 0), now = figs.reduce((a, f) => a + f.cats[c.id + ':now'], 0);
    return { c, val, now, prev: prevFull && !future ? prevSpent(c.id) : null };
  }).filter(r => r.val >= 5000 || r.now > 0);
  rows.sort((a, b) => b.val - a.val);
  const max = Math.max(...rows.map(r => Math.max(r.val, r.prev || 0)), 1);
  const row = r => {
    if (future) return `<div class="catrow"><div class="ct"><span>${esc(r.c.name)}</span><span class="n"><b>± ${eur(r.val)}</b></span></div><div class="cbar exp"><i style="width:${r.val / max * 100}%"></i></div></div>`;
    const tap = ` role="button" tabindex="0" data-act="catList" data-cat="${r.c.id}" data-from="${y}-01-01" data-to="${y}-12-31"`;
    if (isNow) return `<div class="catrow tap"${tap}><div class="ct"><span>${esc(r.c.name)}</span><span class="n"><b>${eur(r.now)}</b> <span class="muted">/ ± ${eur(r.val)}</span></span></div><div class="cbar"><i style="width:${r.now / max * 100}%"></i><s style="left:${r.val / max * 100}%"></s></div></div>`;
    const over = r.prev != null && r.val > r.prev * 1.1 && r.val - r.prev > 10000;
    return `<div class="catrow tap"${tap}><div class="ct"><span>${esc(r.c.name)}</span><span class="n"><b class="${over ? 'neg' : ''}">${eur(r.val)}</b>${r.prev != null ? ` <span class="muted">/ ${y - 1}: ${eur(r.prev)}</span>` : ''}</span></div><div class="cbar"><i class="${over ? 'over' : ''}" style="width:${r.val / max * 100}%"></i>${r.prev != null ? `<s style="left:${r.prev / max * 100}%"></s>` : ''}</div></div>`;
  };
  // per maand: staaf = uitgaven, streepje = inkomsten
  const mmax = Math.max(...figs.map(f => Math.max(f.inc, f.out)), 1);
  const bars = `<div class="ybars">${figs.map((f, i) => `<div class="yb ${f.future || f.isNow ? 'exp' : ''} ${f.isNow ? 'now' : ''}"><div class="col"><i style="height:${f.out / mmax * 100}%"></i>${f.inc ? `<s style="bottom:${f.inc / mmax * 100}%"></s>` : ''}</div><span>${MONTHS[i][0]}</span></div>`).join('')}</div>`;
  // vaste lasten en inkomsten, per naam opgeteld
  const g = new Map();
  for (const f of figs) for (const t of f.fixed) { const k = (t.amount < 0 ? '-' : '+') + (payeeKey(t.name) || t.name); const x = g.get(k) || { name: t.name, amount: 0, n: 0, exp: 0 }; x.amount += t.amount; x.n++; if (f.future || !A.isBank(t)) x.exp++; g.set(k, x); }
  const fixed = [...g.values()].sort((a, b) => (b.amount > 0) - (a.amount > 0) || Math.abs(b.amount) - Math.abs(a.amount));
  const fIn = fixed.filter(x => x.amount > 0).reduce((a, x) => a + x.amount, 0), fOut = fixed.filter(x => x.amount < 0).reduce((a, x) => a + x.amount, 0);
  const fixedRow = x => `<div class="row"><span class="l"><span class="t">${esc(nice(x.name))}</span><em>${x.n}× ${x.exp === x.n ? '· verwacht' : x.exp ? `· waarvan ${x.exp} verwacht` : ''}</em></span><span class="n ${x.amount > 0 ? 'pos' : ''}">${signed(x.amount)}</span></div>`;
  const proj = future || isNow ? A.projectTo(S.txs, SP(), t0, y + '-12-31') : null;
  const endBank = !future && !isNow ? A.monthEndBalance(S.txs, y + '-12') : null;
  const title = isNow ? 'Dit jaar' : y === cy + 1 ? 'Volgend jaar' : y === cy - 1 ? 'Vorig jaar' : String(y);
  return `<div class="top"><div><h1>${title}</h1><div class="sub">${future ? '<span class="tag">verwachting</span> ' : ''}${y}</div></div>
    <div class="chips"><button class="iconbtn" data-act="yr" data-d="-1" aria-label="Vorig jaar">‹</button><button class="iconbtn" data-act="yr" data-d="1" aria-label="Volgend jaar">›</button></div></div>
  ${intro(future ? 'Wat jullie dit jaar naar verwachting binnenkrijgen en uitgeven, op basis van jullie gemiddelden, vaste lasten en drukke maanden. Veeg naar rechts voor eerdere jaren.' : isNow ? 'Wat er dit jaar al is geweest, plus wat er tot 31 december nog verwacht wordt. Veeg naar links voor volgend jaar.' : 'Wat er dat jaar van de bankrekening ging en binnenkwam. Veeg naar links voor latere jaren.')}
  <div class="days ${future ? 'future' : ''}">
    <div class="stats three"><div class="stat"><span>Inkomsten</span><b class="n pos">${pre}${eur(inc)}</b></div><div class="stat"><span>Uitgaven</span><b class="n">${pre}${eur(out)}</b></div><div class="stat"><span>Over</span><b class="n ${inc - out < 0 ? 'neg' : 'acc'}">${pre}${eur(inc - out)}</b></div></div>
    <p class="small muted" style="margin:6px 0 12px">Sparen telt niet mee als uitgave.${firstBank > y + '-01-31' ? ` Bankgegevens vanaf ${fmtShort(firstBank)}.` : ''}</p>
    ${proj ? `<div class="stats"><div class="stat"><span>Saldo eind van het jaar</span><b class="n" ${balStyle(proj.amount)}>${eur(proj.amount)}</b><span>verwacht op 31 dec ${y}</span></div></div>`
      : endBank ? `<div class="stats"><div class="stat"><span>Saldo eind van het jaar</span><b class="n">${eur(endBank.amount)}</b><span>volgens ING, ${fmtShort(endBank.date)}</span></div></div>` : ''}
    <section class="daycard" style="margin-top:14px"><header><span>Per maand</span></header>${bars}<p class="small muted legend yl"><i class="o"></i> uitgaven <s></s> inkomsten${isNow || future ? ' <i class="exp"></i> verwacht' : ''}</p></section>
    <section class="daycard"><header><span>Dagelijkse uitgaven per categorie</span></header>${rows.map(row).join('')}<p class="small muted" style="margin:4px 0 12px">${future ? 'Gestreept = verwachting.' : isNow ? 'Balk = tot nu toe, streepje = verwacht voor het hele jaar.' : prevFull ? `Streepje = ${y - 1}.` : ''}</p></section>
    <section class="daycard"><header><span>Vaste lasten en inkomsten</span><span class="small muted">netto <span class="n">${signed(fIn + fOut)}</span></span></header><div class="list">${fixed.map(fixedRow).join('')}</div></section>
  </div>`;
}

// ---------- Scherm 5: Inzicht (meldingen, patronen, wie, bespaarkansen) ----------
const cardOf = t => { const m = /pasvolgnr:?\s*(\d{3})/i.exec(t.notes || ''); return m ? m[1] : null; };
function whoOf(t) {
  if (t.who === 0 || t.who === 1 || t.who === 'samen') return t.who;
  const c = cardOf(t); if (!c) return 'samen';
  const map = S.settings.cards || {};
  if (map[c] != null) return map[c];
  const all = [...new Set(S.txs.map(cardOf).filter(Boolean))].sort();
  return all.indexOf(c) === 1 ? 1 : 0; // eerste pas = eerste naam, tweede pas = tweede naam
}
function viewInsight() {
  if (!S.txs.length) return emptyState();
  const t0 = today(), ref = A.refDate(S.txs, t0);
  const al = activeAlerts();
  // laatste 3 volle maanden met gegevens
  const months = A.monthsBack(ref, 4).slice(0, 3);
  const from = months[0] + '-01', to = A.addDays(A.addMonths(months[2], 1) + '-01', -1);
  const spend = A.effective(S.txs).filter(t => A.isBank(t) && t.amount < 0 && t.date >= from && t.date <= to && !['sparen', 'intern'].includes(catById(t.category).type));
  // waar gaat het geld heen: per categorie, gemiddeld per maand
  const byCat = {};
  for (const t of spend) byCat[t.category] = (byCat[t.category] || 0) - t.amount;
  const top = Object.entries(byCat).map(([id, v]) => ({ id, v: Math.round(v / 3) })).sort((a, b) => b.v - a.v).slice(0, 7);
  const tot = Object.values(byCat).reduce((a, b) => a + b, 0) / 3, tmax = Math.max(...top.map(x => x.v), 1);
  // wie gaf het uit: pinbetalingen per pas, de rest (incasso's, overboekingen) is samen
  const who = { 0: 0, 1: 0, samen: 0 };
  for (const t of spend) who[whoOf(t)] -= t.amount;
  const cards = [...new Set(S.txs.map(cardOf).filter(Boolean))].sort();
  const wtot = who[0] + who[1] + who.samen || 1;
  const whoRow = (k, label) => `<div class="catrow"><div class="ct"><span>${esc(label)}</span><span class="n"><b>${eur(who[k] / 3)}</b> <span class="muted">${Math.round(who[k] / wtot * 100)}%</span></span></div><div class="cbar"><i style="width:${who[k] / wtot * 100}%;background:${k === 'samen' ? 'var(--bar2,#6b7d92)' : k === 0 ? 'var(--info)' : 'var(--acc)'}"></i></div></div>`;
  // weekritme
  const pat = A.weekdayPattern(S.txs, t0, 26);
  const wkPct = pat.workday ? Math.round((pat.weekend / pat.workday - 1) * 100) : 0;
  // bespaarkansen: grootste variabele posten en vaste contracten om te vergelijken
  const varTop = top.filter(x => ['variabel', 'genieten'].includes(catById(x.id).type) && !['overig', 'contant'].includes(x.id)).slice(0, 3);
  const vast = ['verzekering', 'energie', 'abonnement'].map(id => ({ id, v: Math.round((byCat[id] || 0) / 3) })).filter(x => x.v > 0);
  const chance = x => { const tip = (A.TIPS[x.id] || [])[0]; return `<div class="row"><span class="l"><span class="t">${esc(catById(x.id).name)}</span><em>${tip ? esc(tip) : ''}</em></span><span class="n small" style="text-align:right">10% minder<br><b class="pos">${eur(x.v * 12 * 0.1)}</b> per jaar</span></div>`; };
  return `<div class="top"><div><h1>Inzicht</h1><div class="sub">Wat opvalt en waar het slimmer kan.</div></div></div>
  ${intro(`Op basis van ${monthName(months[0]).split(' ')[0]} t/m ${monthName(months[2])}.`)}
  <section class="daycard"><header><span>Meldingen</span>${al.length ? `<span class="small muted">${al.length} open</span>` : ''}</header>${al.slice(0, 4).map(alertHtml).join('') || '<p class="small muted" style="margin:8px 0 10px">Niets bijzonders. Alles loopt zoals normaal.</p>'}${al.length > 4 ? `<button class="link" data-act="sub" data-sub="meldingen" style="margin:4px 0 10px">Alle ${al.length} meldingen ›</button>` : ''}</section>
  <section class="daycard"><header><span>Waar gaat het geld heen</span><span class="small muted">± ${eur(tot)} per maand</span></header>${top.map(x => `<div class="catrow"><div class="ct"><span>${esc(catById(x.id).name)}</span><span class="n"><b>${eur(x.v)}</b> <span class="muted">${Math.round(x.v / tot * 100)}%</span></span></div><div class="cbar"><i style="width:${x.v / tmax * 100}%;background:${catById(x.id).type === 'vast' ? 'var(--bar2,#6b7d92)' : 'var(--in)'}"></i></div></div>`).join('')}<p class="small muted legend"><i></i> dagelijks <i style="background:#6b7d92"></i> vaste lasten · gemiddeld per maand, zonder sparen</p></section>
  <section class="daycard"><header><span>Weekpatroon</span></header><div class="chart" data-chart="pattern"></div><p class="small" style="margin:6px 0 12px">Doordeweeks geven jullie gemiddeld <b class="n">${eur(pat.workday)}</b> per dag uit, in het weekend <b class="n acc">${eur(pat.weekend)}</b>${wkPct > 10 ? `. Dat is ${wkPct}% meer.` : '.'} <span class="muted">Vrijdag tot en met zondag in geel, laatste half jaar.</span></p></section>
  <section class="daycard"><header><span>Wie gaf het uit</span></header>${cards.length ? whoRow(0, people()[0] + (cards[0] ? ` · pas ${cards[0]}` : '')) + (cards.length > 1 ? whoRow(1, people()[1] + ` · pas ${cards[1]}`) : '') + whoRow('samen', 'Samen') + `<p class="small muted" style="margin:4px 0 12px">Per maand. Pinbetalingen herkent de app aan het pasnummer; incasso's en overboekingen tellen als samen. Klopt het niet? <button class="link" data-act="cardswap">Wissel de passen om</button></p>` : '<p class="small muted" style="margin:8px 0 10px">Nog geen pinbetalingen gevonden.</p>'}</section>
  <section class="daycard"><header><span>Bespaarkansen</span></header><div class="list">${varTop.map(chance).join('')}</div>
    ${vast.length ? `<p class="small muted" style="margin:10px 0 6px">Vaste contracten om eens per jaar te vergelijken:</p><div class="chips" style="margin-bottom:12px">${vast.map(x => `<button class="chip" data-act="tip" data-tip="${x.id}">${esc(catById(x.id).name)} · ${eur(x.v * 12)} per jaar</button>`).join('')}</div>` : ''}</section>
  <button class="btn ghost wide" data-act="sub" data-sub="ai" style="margin-top:4px">Vraag Claude om advies (maandoverzicht zonder namen)</button>`;
}

// binnen een dag: nieuwste pushmeldingen bovenaan (op tijd), daarna de bankboekingen in ING-volgorde
const within = (x, y) => (x.source === 'melding') !== (y.source === 'melding') ? (x.source === 'melding' ? -1 : 1) : x.source === 'melding' ? ((y.at || '') < (x.at || '') ? -1 : (y.at || '') > (x.at || '') ? 1 : 0) : (x.seq ?? 0) - (y.seq ?? 0);

// ---------- geplande uitgaven ----------
function planSection(from, to, lastBank, canAdd, defDate, cyc = []) {
  const list = (S.plans || []).filter(p => p.date >= from && p.date <= to).sort((a, b) => a.date < b.date ? -1 : 1);
  if (!list.length && !canAdd && !cyc.length) return '';
  const every = n => n % 7 === 0 ? `elke ${n / 7} weken` : `elke ${n} dagen`;
  const rowC = x => `<div class="row"><span class="l"><span class="t"><span class="dot auto"></span>${esc(nice(x.name).replace(/\s+(PLAATS|NLD).*$/i, ''))}</span><em>${fmtDay(x.date)} · ${x.replacedBy ? `telt niet: zelf gepland` : every(x.every)}</em></span><span class="n muted">${x.replacedBy ? '' : '± ' + eur(x.amount)}</span></div>`;
  const rowP = p => {
    const done = p.date <= lastBank, tx = done ? A.matchPlan(p, S.txs) : null;
    const st = tx ? `${p.amount > 0 ? 'ontvangen' : 'betaald'}: ${esc(tx.name.slice(0, 22))} ${signed(tx.amount)}` : done ? 'geweest, telt niet meer mee' : 'gepland';
    return `<button class="row" data-act="planEdit" data-id="${esc(p.id)}"><span class="l"><span class="t"><span class="dot pl"></span>${esc(p.name)}</span><em>${fmtDay(p.date)} · ${esc(catById(p.category).name)}${p.who === 0 || p.who === 1 ? ' · ' + esc(whoLabel(p.who)) : ''}${done ? ' · ' + st : ''}</em></span><span class="n ${done ? 'muted' : p.amount > 0 ? 'pos' : ''}">${signed(p.amount)}</span></button>`;
  };
  return `<section class="daycard"><header><span>Gepland</span>${canAdd ? `<button class="btn small" data-act="planAdd" data-d="${defDate}">+ Gepland</button>` : ''}</header>
    ${list.length || cyc.length ? `<div class="list">${list.map(rowP).join('')}${cyc.map(rowC).join('')}</div>${cyc.length ? '<p class="small muted legend">' + (list.length ? '<span class="dot pl"></span>zelf gepland ' : '') + '<span class="dot auto"></span>automatisch, herkend uit jullie geschiedenis</p>' : ''}` : '<p class="small muted" style="margin:8px 0 10px">Iets op de planning, zoals een etentje, of juist geld dat binnenkomt? Zet het hier alvast neer, dan rekent de prognose ermee.</p>'}</section>`;
}
function planSheet(id, defDate) {
  const p = id ? (S.plans || []).find(x => x.id === id) : null;
  let inc = p ? p.amount > 0 : false;
  const catsFor = i => i ? CATEGORIES.filter(c => c.type === 'inkomen') : CATEGORIES.filter(c => ['variabel', 'genieten', 'onvoorzien', 'vast'].includes(c.type) && c.id !== 'contant').sort((a, b) => a.name.localeCompare(b.name, 'nl'));
  const cat = p?.category || 'genieten';
  const chipsHtml = (i, sel) => catsFor(i).map(c => `<button type="button" class="chip ${c.id === sel ? 'on' : ''}" data-cat="${c.id}">${esc(c.name)}</button>`).join('');
  openSheet(`<div class="hd"><h2 style="margin:0" id="p_title">${p ? (inc ? 'Verwachte inkomsten' : 'Geplande uitgave') : 'Plannen'}</h2><button class="iconbtn" data-act="close" aria-label="Sluiten">×</button></div>
  <form id="planF"><div class="chips" id="p_dir" style="margin-bottom:10px"><button type="button" class="chip ${inc ? '' : 'on'}" data-dir="out">Uitgave</button><button type="button" class="chip ${inc ? 'on' : ''}" data-dir="in">Inkomsten</button></div>
  <input class="amount" id="p_amount" inputmode="decimal" placeholder="€ 0" value="${p ? (Math.abs(p.amount) / 100).toString().replace('.', ',') : ''}" required>
  <div class="field"><label for="p_name">Wat</label><input id="p_name" placeholder="${inc ? 'Bijv. terugbetaling, bonus, verkoop' : "Bijv. etentje met z'n tweeën"}" value="${esc(p?.name || '')}" required></div>
  <div class="field"><label for="p_date">Wanneer</label><input id="p_date" type="date" value="${p?.date || defDate || today()}" min="${today()}" required></div>
  <div class="field"><label>Categorie</label><div class="chips" id="p_cats">${chipsHtml(inc, cat)}</div></div>
  <div class="field"><label for="p_who">Wie</label><select id="p_who">${['samen', 0, 1].map(w => `<option value="${w}" ${String(w) === String(p?.who ?? 'samen') ? 'selected' : ''}>${esc(whoLabel(w))}</option>`).join('')}</select></div>
  <p class="small muted">Dit komt bovenop wat jullie normaal uitgeven en ontvangen, en telt mee in de prognoses. Komt de echte boeking binnen via de bank, dan telt de app hem niet dubbel.</p>
  <button class="btn wide">${p ? 'Opslaan' : 'Plannen'}</button>${p ? '<button type="button" class="link neg" data-act="planDel" style="display:block;margin:12px auto 0">Verwijderen</button>' : ''}</form>`);
  let chosen = cat;
  $('#p_dir').onclick = e => { const b = e.target.closest('[data-dir]'); if (!b) return; inc = b.dataset.dir === 'in'; $('#p_dir').querySelectorAll('.chip').forEach(x => x.classList.toggle('on', x === b));
    if (!catsFor(inc).some(c => c.id === chosen)) chosen = inc ? 'inkomen' : 'genieten';
    $('#p_cats').innerHTML = chipsHtml(inc, chosen); $('#p_name').placeholder = inc ? 'Bijv. terugbetaling, bonus, verkoop' : "Bijv. etentje met z'n tweeën"; };
  $('#p_cats').onclick = e => { const b = e.target.closest('[data-cat]'); if (!b) return; chosen = b.dataset.cat; $('#p_cats').querySelectorAll('.chip').forEach(x => x.classList.toggle('on', x === b)); };
  $('#planF').onsubmit = async e => {
    e.preventDefault();
    const v = parseEuro($('#p_amount').value);
    if (!Number.isFinite(v) || !v) return toast('Vul een bedrag in');
    const w = $('#p_who').value;
    const doc = { ...(p || { id: 'plan_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), source: 'plan', createdAt: new Date().toISOString() }), name: $('#p_name').value.trim(), amount: inc ? Math.abs(v) : -Math.abs(v), date: $('#p_date').value, category: chosen, who: w === 'samen' ? 'samen' : Number(w) };
    await store.put(doc); closeSheet(); toast(p ? 'Opgeslagen' : inc ? 'Inkomsten gepland' : 'Gepland');
  };
  const del = $('#sheet [data-act=planDel]');
  if (del) del.onclick = async () => { await store.put({ ...p, deleted: true }); closeSheet(); toast('Verwijderd'); };
}

// Boekingen van één categorie in een periode (tik op een categorie in Week, Maand of Jaar)
function catSheet(cat, from, to, ws, auto) {
  const list = A.effective(S.txs).filter(t => t.category === cat && t.date >= from && t.date <= to && t.amount < 0)
    .sort((a, b) => a.date < b.date ? 1 : a.date > b.date ? -1 : 0);
  const tot = list.reduce((a, t) => a - t.amount, 0);
  const period = from.slice(5) === '01-01' && to.slice(5) === '12-31' ? from.slice(0, 4) : from.slice(8) === '01' && A.addDays(to, 1).slice(8) === '01' ? MONTHS_LONG[Number(from.slice(5, 7)) - 1] + ' ' + from.slice(0, 4) : `week ${A.isoWeek(from)} · ${fmtShort(from)} – ${fmtShort(to)}`;
  openSheet(`<div class="hd"><h2 style="margin:0">${esc(catById(cat).name)}</h2><button class="iconbtn" data-act="close" aria-label="Sluiten">×</button></div>
  <p class="muted" style="margin-top:0">${esc(period)} · ${list.length} ${list.length === 1 ? 'boeking' : 'boekingen'} · <b class="n">${eur(tot)}</b></p>
  ${list.length ? `<div class="list catlist">${list.map(txRow).join('')}</div><p class="small muted">Tik op een boeking om de naam of categorie te wijzigen.</p>` : '<p class="muted">Geen boekingen in deze periode.</p>'}
  ${ws ? `<button class="btn ghost wide" data-act="ovEdit" data-cat="${cat}" data-ws="${ws}" data-auto="${auto}" style="margin-top:10px">Verwachting voor deze week aanpassen</button>` : ''}`);
  S.catArgs = [cat, from, to, ws, auto];
}

const newCatId = () => 'c_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);

// Categoriekeuze: typ een paar letters, de app vult aan. Alfabetisch; nieuwe categorie kan meteen.
const catsAZ = (skip) => CATEGORIES.filter(c => c.id !== skip).sort((a, b) => a.name.localeCompare(b.name, 'nl'));
function catPicker(id, label, cur, { allowNew = true, skip = '' } = {}) {
  const c = cur ? catById(cur) : null;
  return `<div class="field cp"><label for="${id}q">${label}</label><input id="${id}q" autocomplete="off" autocapitalize="sentences" placeholder="Typ om te zoeken" value="${esc(c ? c.name : '')}" data-new="${allowNew ? 1 : ''}" data-skip="${skip}"><input type="hidden" id="${id}" value="${c ? c.id : ''}"><div class="cplist" id="${id}l" hidden></div></div>`;
}
function wireCatPicker(id) {
  const q = $('#' + id + 'q'), val = $('#' + id), box = $('#' + id + 'l');
  const nameOf = v => v === '__new' ? val.dataset.name : (CATEGORIES.find(c => c.id === v)?.name || '');
  const pick = (v, name) => { val.value = v; if (v === '__new') val.dataset.name = name; q.value = name; box.hidden = true; q.blur(); };
  const show = () => {
    const s = q.value.trim().toLowerCase(), all = catsAZ(q.dataset.skip);
    const starts = c => c.name.toLowerCase().startsWith(s), word = c => c.name.toLowerCase().split(/[\s,]+/).some(w => w.startsWith(s));
    const list = s ? [...all.filter(starts), ...all.filter(c => !starts(c) && word(c))] : all;
    const exact = all.some(c => c.name.toLowerCase() === s);
    box.innerHTML = list.map(c => `<button type="button" data-v="${c.id}" class="${c.id === val.value ? 'on' : ''}">${esc(c.name)}</button>`).join('')
      + (q.dataset.new && s && !exact ? `<button type="button" data-v="__new" class="nw">+ Nieuwe categorie “${esc(q.value.trim())}”</button>` : '')
      + (!list.length && !(q.dataset.new && s) ? '<p class="small muted" style="margin:8px 12px">Niets gevonden</p>' : '');
    box.hidden = false;
  };
  box.addEventListener('pointerdown', e => e.preventDefault());
  box.addEventListener('click', e => { const b = e.target.closest('button[data-v]'); if (b) pick(b.dataset.v, b.dataset.v === '__new' ? q.value.trim() : b.textContent); });
  q.addEventListener('focus', () => { q.value = ''; show(); setTimeout(() => q.scrollIntoView({ block: 'start', behavior: 'smooth' }), 300); });
  q.addEventListener('input', show);
  q.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); box.querySelector('button[data-v]')?.click(); } });
  q.addEventListener('blur', () => { box.hidden = true; const hit = CATEGORIES.find(c => c.name.toLowerCase() === q.value.trim().toLowerCase()); if (hit) val.value = hit.id; q.value = nameOf(val.value); });
}
function catEditSheet(id) {
  const c = id ? CATEGORIES.find(x => x.id === id) : null;
  const custom = !c || c.custom;
  const used = c ? S.txs.filter(t => !t.deleted && t.category === c.id).length : 0;
  openSheet(`<div class="hd"><h2 style="margin:0">${c ? 'Categorie aanpassen' : 'Nieuwe categorie'}</h2><button class="iconbtn" data-act="close" aria-label="Sluiten">×</button></div>
  <form id="catF"><div class="field"><label for="k_name">Naam</label><input id="k_name" value="${esc(c ? c.name : '')}" placeholder="bijvoorbeeld Huisdieren" required></div>
  ${custom ? `<div class="field"><label for="k_type">Soort</label><select id="k_type">${CAT_TYPES.map(([v, l]) => `<option value="${v}" ${(c ? c.type : 'variabel') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
  <p class="small muted" style="margin-top:-4px">Dagelijkse uitgaven en Genieten zie je terug in Week, Maand en Jaar, met een gemiddelde en verwachting.</p>` : `<p class="small muted">Standaardnaam: ${esc(builtinName(c.id))}.</p>`}
  <div style="display:flex;gap:10px;flex-wrap:wrap"><button class="btn">Opslaan</button>${c && !KEEP_CATS.includes(c.id) ? `<button type="button" class="btn danger" id="k_del">Verwijderen…</button>` : ''}${c && !custom && builtinName(c.id) !== c.name ? '<button type="button" class="btn ghost" id="k_reset">Standaardnaam</button>' : ''}</div></form>
  ${c && !KEEP_CATS.includes(c.id) ? `<div class="card" id="k_ask" hidden style="margin-top:14px;border-color:var(--out)">
    <p style="margin-top:0"><b>Weet je zeker dat je “${esc(c.name)}” wilt verwijderen?</b></p>
    <p class="small muted">${used ? `${used} ${used === 1 ? 'boeking staat' : 'boekingen staan'} in deze categorie. Kies waar ${used === 1 ? 'die' : 'die'} heen ${used === 1 ? 'moet' : 'moeten'}. Indeelregels en nieuwe boekingen gaan ook daarheen.` : 'Er staan geen boekingen in. Indeelregels en nieuwe boekingen gaan naar de categorie die je hier kiest.'}</p>
    ${catPicker('k_to', 'Boekingen gaan naar', 'overig', { allowNew: false, skip: c.id })}
    <div style="display:flex;gap:10px;flex-wrap:wrap"><button type="button" class="btn danger" id="k_yes">Ja, verwijderen</button><button type="button" class="btn ghost" id="k_no">Toch niet</button></div></div>` : ''}`);
  $('#catF').onsubmit = async e => {
    e.preventDefault();
    const name = $('#k_name').value.trim(); if (!name) return;
    if (custom) {
      const list = [...(S.settings.customCats || [])];
      const i = c ? list.findIndex(x => x.id === c.id) : -1;
      const item = { id: c ? c.id : newCatId(), name, type: $('#k_type').value };
      if (i >= 0) list[i] = item; else list.push(item);
      await saveSettings({ customCats: list });
    } else {
      const catNames = { ...(S.settings.catNames || {}) };
      if (name === builtinName(c.id)) delete catNames[c.id]; else catNames[c.id] = name;
      await saveSettings({ catNames });
    }
    closeSheet(); toast(c ? 'Opgeslagen' : 'Categorie toegevoegd');
  };
  const del = $('#k_del');
  if (del) {
    wireCatPicker('k_to');
    del.onclick = () => { $('#k_ask').hidden = false; $('#k_ask').scrollIntoView({ behavior: 'smooth', block: 'center' }); };
    $('#k_no').onclick = () => { $('#k_ask').hidden = true; };
    $('#k_yes').onclick = async () => {
      const to = resolveCat($('#k_to').value || 'overig'); if (to === c.id) return toast('Kies een andere categorie');
      const moved = S.txs.filter(t => !t.deleted && resolveCat(t.category) === c.id).map(t => ({ ...t, category: to }));
      const catMoved = { ...(S.settings.catMoved || {}), [c.id]: to };
      for (const k of Object.keys(catMoved)) if (catMoved[k] === c.id) catMoved[k] = to;
      S.settings = { ...S.settings, catMoved, customCats: (S.settings.customCats || []).map(x => x.id === c.id ? { ...x, deleted: true } : x), rules: (S.settings.rules || []).map(r => r.category === c.id ? { ...r, category: to } : r) };
      applyCategories(S.settings);
      await store.put([...moved, S.settings]); closeSheet(); toast(moved.length ? `Verwijderd, ${moved.length} ${moved.length === 1 ? 'boeking' : 'boekingen'} naar ${catById(to).name}` : 'Categorie verwijderd');
    };
  }
  const rs = $('#k_reset');
  if (rs) rs.onclick = async () => { const catNames = { ...(S.settings.catNames || {}) }; delete catNames[c.id]; await saveSettings({ catNames }); closeSheet(); };
}

function ovrSheet(cat, ws, auto) {
  const o = ovrOf(ws, cat);
  openSheet(`<div class="hd"><h2 style="margin:0">${esc(catById(cat).name)}</h2><button class="iconbtn" data-act="close" aria-label="Sluiten">×</button></div>
  <p class="muted" style="margin-top:0">Week ${A.isoWeek(ws)} · ${fmtShort(ws)} – ${fmtShort(A.addDays(ws, 6))}. De app verwacht <b class="n">± ${eur(auto)}</b>, op basis van jullie gemiddelde. Willen jullie het deze week met meer of minder doen? Vul je eigen bedrag in.</p>
  <form id="ovrF"><input class="amount" id="o_amount" inputmode="decimal" placeholder="€ ${Math.round(auto / 100)}" value="${o ? (o.amount / 100).toString().replace('.', ',') : ''}" required>
  <button class="btn wide">Gebruik dit bedrag</button>${o ? '<button type="button" class="link" data-act="ovrDel" style="display:block;margin:12px auto 0">Terug naar automatisch (± ' + eur(auto) + ')</button>' : ''}</form>`);
  $('#ovrF').onsubmit = async e => {
    e.preventDefault();
    const v = parseEuro($('#o_amount').value);
    if (!Number.isFinite(v) || v < 0) return toast('Vul een bedrag in');
    await store.put({ ...(o || { id: 'ovr_' + ws + '_' + cat, source: 'override', week: ws, category: cat }), amount: Math.abs(v), deleted: false });
    closeSheet(); toast('Aangepast voor deze week');
  };
  const del = $('#sheet [data-act=ovrDel]');
  if (del) del.onclick = async () => { await store.put({ ...o, deleted: true }); closeSheet(); toast('Weer automatisch'); };
}

// ---------- eerste keer: start in 3 stappen ----------
function viewStart() {
  const st = S.start || 1;
  const dots = `<div class="steps">${[1, 2, 3].map(i => `<i class="${i <= st ? 'on' : ''}"></i>`).join('')}<span>Stap ${st} van 3</span></div>`;
  if (st === 1) return `<div class="start">${dots}<h1>Wie zijn jullie?</h1><p class="muted">Dan zie je later wie wat heeft uitgegeven.</p>
    <form id="startNames"><div class="field"><label for="s0">Jouw naam</label><input id="s0" value="${S.settings.people[0] === 'Ik' ? '' : esc(S.settings.people[0])}" placeholder="Bijv. Rainer" required></div>
    <div class="field"><label for="s1">Naam van je partner</label><input id="s1" value="${S.settings.people[1] === 'Partner' ? '' : esc(S.settings.people[1])}" placeholder="Bijv. Anna"></div>
    <button class="btn wide">Volgende</button></form></div>`;
  if (st === 2) return `<div class="start">${dots}<h1>Haal je bankgegevens binnen</h1>
    <ol class="muted simple"><li>Log in op <b>Mijn ING</b> in de browser.</li><li>Kies bij je rekening <b>Af- en bijschrijvingen downloaden</b>, een periode en <b>CSV</b>.</li><li>Kies dat bestand hieronder.</li></ol>
    <label class="drop" id="drop"><b>ING-bestand kiezen</b><br><span class="muted small">of hierheen slepen</span><input id="file" type="file" accept=".csv,text/csv" multiple hidden></label>
    <div id="importResult">${S.importResult || ''}</div>
    ${S.txs.length ? '<button class="btn wide" data-act="startNext">Volgende</button>' : `<div class="chips" style="margin-top:14px"><button class="btn ghost" data-act="demo">Eerst proberen met voorbeelddata</button><button class="link" data-act="startNext">Later doen</button></div>`}</div>`;
  const g = A.weeklyAverage(S.txs, today(), 'genieten'), bo = A.weeklyAverage(S.txs, today(), 'boodschappen');
  const r5 = c => Math.max(500, Math.round(c / 500) * 500);
  return `<div class="start">${dots}<h1>Weekbudget</h1><p class="muted">Hoeveel mag er per week naar boodschappen en naar lekkere dingen? Je kunt dit later altijd aanpassen.</p>
    <form id="startPots"><div class="field"><label for="sb">Boodschappen per week${bo ? ` <span class="small">(nu gemiddeld ${eur(bo)})</span>` : ''}</label><input id="sb" inputmode="decimal" value="${bo ? r5(bo) / 100 : 200}"></div>
    <div class="field"><label for="sg">Genietpotje per week${g ? ` <span class="small">(nu gemiddeld ${eur(g)})</span>` : ''}</label><input id="sg" inputmode="decimal" value="${g ? r5(g) / 100 : 100}"></div>
    <button class="btn wide">Klaar, naar de app</button></form></div>`;
}

function viewList() {
  if (!S.txs.length) return emptyState();
  const months = [...new Set(visible().map(t => t.date.slice(0, 7)))].sort().reverse();
  if (!S.month || !months.includes(S.month)) S.month = months[0] || '';
  const q = S.q.toLowerCase();
  let txs = visible();
  if (S.filter === 'indelen') {
    // groeperen per naam: één keer indelen voor allemaal
    const g = new Map();
    for (const t of txs.filter(t => !t.sure && A.isBank(t))) { const k = payeeKey(t.name) || t.name; if (!g.has(k)) g.set(k, []); g.get(k).push(t); }
    for (const l of g.values()) l.sort((a, b) => a.date < b.date ? 1 : -1);
    const groups = [...g.entries()].sort((a, b) => b[1].length - a[1].length);
    return listHead(months) + `<div class="card"><p class="small muted" style="margin-top:0">${groups.length === 1 ? '1 naam' : groups.length + ' namen'} nog niet ingedeeld. Kies een categorie, dan gaan alle boekingen van die naam (ook toekomstige) vanzelf.</p>
      ${groups.slice(0, 80).map(([k, l]) => `<button class="row" data-act="group" data-key="${esc(k)}"><span class="l"><span class="t">${esc(nice(l[0].name))}</span><em>${l.length}× · laatst ${fmtShort(l[0].date)}</em></span><span class="n">${eur(l.reduce((a, t) => a + t.amount, 0))}</span></button>`).join('') || '<p class="muted">Alles is ingedeeld.</p>'}</div>`;
  }
  if (S.filter === 'zelf') txs = txs.filter(t => t.source === 'manual');
  if (q) txs = txs.filter(t => (t.name + ' ' + nice(t.name) + ' ' + (t.label || '') + ' ' + (t.post || '') + ' ' + (t.note || '') + ' ' + catById(t.category).name).toLowerCase().includes(q));
  else txs = txs.filter(t => t.date.slice(0, 7) === S.month);
  txs.sort((a, b) => a.date < b.date ? 1 : a.date > b.date ? -1 : within(a, b));
  const sum = txs.reduce((a, t) => a + t.amount, 0);
  const html = dayCards(txs.slice(0, 400));
  return listHead(months) + `<div class="days"><p class="small muted" style="margin:0 0 10px">${txs.length} ${txs.length === 1 ? 'boeking' : 'boekingen'} · saldo <span class="n">${signed(sum)}</span></p>${html || '<p class="muted">Niets gevonden.</p>'}</div>`;
}
// ---------- Zoeken ----------
// Eén zoekveld: woorden zoeken in naam (ook de originele banknaam), omschrijving en categorie;
// bedragen: "29,98" precies, ">100", "<20" of "50-100" als bereik.
const num = x => Math.round(parseFloat(x.replace(',', '.')) * 100);
function parseQuery(q) {
  const words = [], amounts = [];
  for (const w of q.toLowerCase().split(/\s+/).filter(Boolean)) {
    let m;
    if ((m = /^([<>])=?€?(\d+(?:[.,]\d{1,2})?)$/.exec(w))) amounts.push(m[1] === '>' ? [num(m[2]), Infinity] : [0, num(m[2])]);
    else if ((m = /^€?(\d+(?:[.,]\d{1,2})?)-€?(\d+(?:[.,]\d{1,2})?)$/.exec(w))) amounts.push([num(m[1]), num(m[2])]);
    else if ((m = /^€?(\d+[.,]\d{1,2})$/.exec(w))) amounts.push([num(m[1]), num(m[1])]);
    else if ((m = /^€?(\d+)$/.exec(w))) amounts.push([num(m[1]), num(m[1]) + 99, w]);
    else words.push(w);
  }
  return { words, amounts };
}
function searchPeriod(sq) {
  const t0 = today(), y = t0.slice(0, 4), m = t0.slice(0, 7);
  switch (sq.per) {
    case 'maand': return [m + '-01', t0];
    case 'vorigemaand': { const pm = A.addMonths(m, -1); return [pm + '-01', A.addDays(m + '-01', -1)]; }
    case '3mnd': return [A.addDays(t0, -91), t0];
    case 'jaar': return [y + '-01-01', t0];
    case 'vorigjaar': return [(y - 1) + '-01-01', (y - 1) + '-12-31'];
    case 'zelf': return [sq.from || '0000', sq.to || '9999'];
    default: return ['0000', '9999'];
  }
}
function viewSearch() {
  const sq = S.sq || (S.sq = { q: '', cat: '', per: '', dir: '', who: '' });
  const { words, amounts } = parseQuery(sq.q);
  const [from, to] = searchPeriod(sq);
  const any = sq.q.trim() || sq.cat || sq.per || sq.dir || sq.who !== '';
  let res = !any ? [] : visible().filter(t => {
    if (t.date < from || t.date > to) return false;
    if (sq.cat && t.category !== sq.cat) return false;
    if (sq.dir === 'af' && t.amount >= 0) return false;
    if (sq.dir === 'bij' && t.amount <= 0) return false;
    if (sq.who !== '' && String(whoOf(t)) !== sq.who) return false;
    const a = Math.abs(t.amount);
    for (const [lo, hi, raw] of amounts) if (!(a >= lo && a <= hi) && !(raw && (t.name || '').toLowerCase().includes(raw))) return false;
    if (words.length) {
      const hay = [t.name, nice(t.name), t.label, t.notes, t.note, t.post, t.kind, catById(t.category).name].filter(Boolean).join(' ').toLowerCase();
      if (!words.every(w => hay.includes(w))) return false;
    }
    return true;
  });
  res.sort((a, b) => a.date < b.date ? 1 : a.date > b.date ? -1 : within(a, b));
  const out = res.filter(t => t.amount < 0).reduce((a, t) => a - t.amount, 0), inn = res.filter(t => t.amount > 0).reduce((a, t) => a + t.amount, 0);
  const sel = (id, opts, v) => `<select id="${id}" class="fsel ${v !== '' && v != null ? 'on' : ''}">${opts.map(([k, l]) => `<option value="${k}" ${String(k) === String(v) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  const p = people();
  return `<div class="top"><div style="display:flex;gap:10px;align-items:center"><button class="iconbtn" data-act="searchBack" aria-label="Terug">‹</button><h1>Zoeken</h1></div></div>
  <div class="field" style="margin-bottom:10px"><input id="sq" type="search" autocomplete="off" placeholder="Naam, omschrijving of bedrag (29,98 · >100 · 50-100)" value="${esc(sq.q)}"></div>
  <div class="filters">
    ${sel('sq_cat', [['', 'Categorie'], ...CATEGORIES.map(c => [c.id, c.name])], sq.cat)}
    ${sel('sq_per', [['', 'Periode'], ['maand', 'Deze maand'], ['vorigemaand', 'Vorige maand'], ['3mnd', 'Laatste 3 maanden'], ['jaar', 'Dit jaar'], ['vorigjaar', 'Vorig jaar'], ['zelf', 'Zelf kiezen…']], sq.per)}
    ${sel('sq_dir', [['', 'Af en bij'], ['af', 'Alleen af'], ['bij', 'Alleen bij']], sq.dir)}
    ${sel('sq_who', [['', 'Wie'], ['0', p[0]], ['1', p[1]], ['samen', 'Samen of automatisch']], sq.who)}
  </div>
  ${sq.per === 'zelf' ? `<div class="filters"><input type="date" id="sq_from" value="${esc(sq.from || '')}"><input type="date" id="sq_to" value="${esc(sq.to || '')}"></div>` : ''}
  ${any ? `<div class="stats three" style="margin:12px 0"><div class="stat"><span>Gevonden</span><b class="n">${res.length}</b><span>${res.length === 1 ? 'boeking' : 'boekingen'}</span></div><div class="stat"><span>Af</span><b class="n">${eur(out)}</b><span>totaal</span></div><div class="stat"><span>Bij</span><b class="n pos">${eur(inn)}</b><span>totaal</span></div></div>
    ${any && res.length ? '' : ''}<div class="days">${dayCards(res.slice(0, 300)) || '<p class="muted">Niets gevonden.</p>'}${res.length > 300 ? '<p class="small muted">De eerste 300 worden getoond. Maak de zoekopdracht kleiner.</p>' : ''}</div>`
    : `<div class="card"><p class="muted" style="margin:0">Zoek op een naam ("appie" vindt ook Albert Heijn als je die zo noemt), een woord uit de omschrijving, een categorie of een bedrag. Bedragen: <b>29,98</b> precies, <b>&gt;100</b> meer dan € 100, <b>50-100</b> daartussen. Woorden en filters kun je combineren, bijvoorbeeld "bol &gt;50" bij Vorig jaar.</p></div>`}`;
}

function listHead(months) {
  const unsure = visible().filter(t => !t.sure && A.isBank(t)).length;
  return `<div class="top"><h1>Lijst</h1><div class="chips"><button class="iconbtn" data-act="search" aria-label="Zoeken">${SEARCH_SVG}</button><select id="month" style="width:auto">${months.map(m => `<option value="${m}" ${m === S.month ? 'selected' : ''}>${monthName(m)}</option>`).join('')}</select></div></div>
  ${intro('Alle boekingen per maand. Tik op een boeking om de categorie of persoon te veranderen.')}
  <div class="field"><input id="q" type="search" placeholder="Zoeken op naam, post of categorie" value="${esc(S.q)}"></div>
  <div class="chips" style="margin-bottom:12px">${[['alles', 'Alles'], ['indelen', `Nog indelen (${unsure})`]].map(([k, l]) => `<button class="chip ${S.filter === k ? 'on' : ''}" data-act="filter" data-f="${k}">${l}</button>`).join('')}</div>`;
}

function viewForecast() {
  if (!S.txs.length) return emptyState();
  const f = A.forecast(S.txs, S.settings, today(), S.fmonths || 6);
  const p = f.parts, last = f.points[f.points.length - 1];
  const goals = S.settings.goals || [];
  const rows = [
    ['Inkomen', 'gemiddeld per maand', p.income],
    ['Vaste lasten', `${f.recurring.monthly.filter(r => r.active && r.amount < 0 && !['sparen', 'intern'].includes(catById(r.category).type)).length} terugkerende afschrijvingen`, -p.fixedOut],
    ['Boodschappen, genieten en dagelijks', 'weekgemiddelde × 4,3', -p.variable],
    ['Onvoorzien en overig', 'gemiddelde laatste 6 maanden', -p.unforeseen],
    ['Sparen (netto)', 'naar spaarrekening min opnames', -(p.savingOut + p.roundups)],
  ];
  const peaks = f.points.filter(x => x.peaks > 0 || x.yearly);
  return `<div class="top"><div><h1>Vooruitzicht</h1><div class="sub">Wat jullie de komende maanden naar verwachting overhouden.</div></div></div>
    <div class="chips ctrl">${[3, 6, 12].map(n => `<button class="chip ${(S.fmonths || 6) === n ? 'on' : ''}" data-act="fm" data-n="${n}">${n} mnd</button>`).join('')}</div>
  <div class="grid two">
    <div class="grid">
      <div class="card"><div class="stats" style="margin-bottom:10px"><div class="stat"><span>Saldo nu</span><b class="n">${eur(f.start.balance)}</b></div><div class="stat"><span>Verwacht ${monthName(last.month)}</span><b class="n acc">${eur(last.balance)}</b></div><div class="stat"><span>Per maand over</span><b class="n ${last.net < 0 ? 'neg' : 'pos'}">${eur((last.balance - f.start.balance) / f.points.length)}</b></div></div>
        <div class="chart tall" data-chart="forecast"></div><p class="small muted" style="margin:6px 0 0">De gele band is de onzekerheid, op basis van hoe sterk jullie maanden verschillen.</p></div>
      <div class="card"><h2>Zo is het berekend (per maand)</h2><div class="list">${rows.map(r => `<div class="row"><span class="l"><span class="t">${r[0]}</span><em>${r[1]}</em></span><span class="n ${r[2] > 0 ? 'pos' : ''}">${signed(r[2])}</span></div>`).join('')}</div></div>
    </div>
    <div class="grid">
      <div class="card"><h2>Pieken en jaarkosten</h2>${peaks.length ? peaks.map(x => `<div class="row"><span class="l"><span class="t">${monthName(x.month)}</span><em>${[x.peaks ? 'meer uitgaven dan normaal (seizoen)' : '', x.yearly ? 'jaarlijkse kosten' : ''].filter(Boolean).join(' + ')}</em></span><span class="n">${signed(-x.peaks + x.yearly)}</span></div>`).join('') : '<p class="muted small">Geen bijzondere maanden gevonden.</p>'}
        <button class="btn small ghost" data-act="sub" data-sub="jaarkosten" style="margin-top:8px">Jaarkosten beheren</button></div>
      <div class="card"><h2>Spaardoelen</h2>${goals.length ? goals.map(g => { const s = A.goalStatus(g, today()); return `<div class="pot"><span>${esc(g.name)}</span><span class="n ${s.onTrack ? 'pos' : 'acc'}">${s.onTrack ? 'op schema' : 'loopt achter'}</span><div class="track"><i style="width:${s.progress * 100}%"></i></div><span class="small muted">${eur(g.saved || 0)} van ${eur(g.target)} · ${fmtShort(g.date)} ${A.toDate(g.date).getFullYear()} · ${eur(s.perMonth)} per maand nodig</span></div>`; }).join('') : '<p class="muted small">Nog geen spaardoelen.</p>'}
        <button class="btn small ghost" data-act="sub" data-sub="doelen" style="margin-top:8px">Spaardoelen beheren</button></div>
      <div class="card"><h2>Vaste lasten</h2><div class="list">${f.recurring.monthly.filter(r => r.active && r.amount < 0 && !['sparen', 'intern'].includes(catById(r.category).type)).sort((a, b) => a.amount - b.amount).slice(0, 30).map(r => `<div class="row"><span class="l"><span class="t">${esc(nice(r.name))}</span><em>rond de ${r.day}e · ${esc(catById(r.category).name)}</em></span><span class="n">${eur(r.amount, true)}</span></div>`).join('') || '<p class="muted small">Nog niet genoeg maanden om vaste lasten te herkennen.</p>'}</div></div>
    </div>
  </div>`;
}

function viewHistory() {
  if (!S.txs.length) return emptyState();
  const ms = A.monthsBack(today(), S.range);
  const sums = ms.map(m => A.monthSummary(S.txs, m)).filter(s => s.income || s.expense);
  // vergelijk de laatste volle maand met de maanden daarvoor
  const full = sums.filter(s => s.month < today().slice(0, 7));
  const cur = full[full.length - 1] || { cats: {}, month: today().slice(0, 7) };
  const prev = full.slice(0, -1);
  const avg = id => prev.length ? prev.reduce((a, s) => a + (s.cats[id] || 0), 0) / prev.length : 0;
  const cats = Object.keys({ ...cur.cats, ...Object.assign({}, ...prev.map(s => s.cats)) }).filter(id => !['sparen', 'intern'].includes(catById(id).type));
  cats.sort((a, b) => avg(b) - avg(a));
  const tot = k => sums.reduce((a, s) => a + s[k], 0);
  const pat = A.weekdayPattern(S.txs, today(), 26);
  return `<div class="top"><div><h1>Terugblik</h1><div class="sub">Hoe de afgelopen maanden gingen.</div></div></div><div class="chips ctrl">${[[6, '6 mnd'], [12, '12 mnd'], [36, '3 jaar']].map(([n, l]) => `<button class="chip ${S.range === n ? 'on' : ''}" data-act="range" data-n="${n}">${l}</button>`).join('')}</div>
  <div class="grid two">
    <div class="grid">
      <div class="card"><div class="stats" style="margin-bottom:10px"><div class="stat"><span>Inkomsten</span><b class="n pos">${eur(tot('income'))}</b></div><div class="stat"><span>Uitgaven</span><b class="n neg">${eur(tot('expense'))}</b></div><div class="stat"><span>Gespaard (netto)</span><b class="n">${eur(tot('saved'))}</b></div></div>
        <div class="chart tall" data-chart="months"></div><p class="small muted" style="margin:6px 0 0">Groen erin, rood eruit, per maand.</p></div>
      <div class="card"><h2>Weekpatroon, laatste half jaar</h2><div class="chart" data-chart="pattern"></div><p class="small muted" style="margin:6px 0 0">Gemiddeld per dag: doordeweeks ${eur(pat.workday)}, weekend ${eur(pat.weekend)}.</p></div>
    </div>
    <div class="card"><h2>${monthName(cur.month)} tegen het gemiddelde</h2><div class="scroll"><table><thead><tr><th>Categorie</th><th class="r">Deze maand</th><th class="r">Gemiddeld</th><th class="r">Verschil</th></tr></thead><tbody>
      ${cats.map(id => { const a = avg(id), n = cur.cats[id] || 0, d = a ? (n - a) / a : 0; return `<tr><td>${esc(catById(id).name)}</td><td class="r n">${eur(n)}</td><td class="r n">${eur(a)}</td><td class="r n ${d > .15 ? 'neg' : d < -.15 ? 'pos' : 'muted'}">${a ? (d > 0 ? '+' : '') + Math.round(d * 100) + '%' : ''}</td></tr>`; }).join('')}
    </tbody></table></div><p class="small muted">Laatste volle maand tegen het gemiddelde van de maanden ervoor.</p></div>
  </div>`;
}

function viewMore() {
  if (S.sub) return SUBS[S.sub]();
  const li = S.settings.lastImport;
  const unsure = visible().filter(t => !t.sure && A.isBank(t)).length;
  const goals = (S.settings.goals || []).length, pots = Object.values(S.settings.budgets || {}).filter(v => v > 0).length;
  const demo = S.txs.some(t => t.demo && !t.deleted);
  const groups = [
    ['Bankgegevens', [
      ['import', 'ING-bestand importeren', li ? `laatst ${fmtShort(li.at.slice(0, 10))}, boekingen t/m ${fmtShort(li.until)}` : 'nog niets ingelezen'],
      ['lijst', 'Alle boekingen', unsure ? `zoeken · ${unsure} nog in te delen` : 'zoeken en categorie aanpassen'],
      ...(demo ? [['demoweg', 'Voorbeelddata verwijderen', 'de verzonnen boekingen weghalen']] : []),
    ]],
    ['Plannen en sparen', [
      ['potjes', 'Potjes per week', pots ? `${pots} ${pots === 1 ? 'potje' : 'potjes'}, zoals boodschappen en genieten` : 'een weekbedrag per categorie'],
      ['doelen', 'Spaardoelen', goals ? `${goals} ${goals === 1 ? 'doel' : 'doelen'}` : 'bijvoorbeeld de zomervakantie'],
      ['jaarkosten', 'Jaarkosten', 'wat één keer per jaar komt, zoals wegenbelasting'],
      ['vooruit', 'Vooruitzicht 6 tot 12 maanden', 'het saldo op de lange termijn'],
    ]],
    ['Terugkijken en advies', [
      ['terug', 'Terugblik en patronen', 'maanden naast elkaar'],
      ['ai', 'Maandoverzicht voor Claude', 'zonder namen, om advies te vragen'],
    ]],
    ['Samen en instellingen', [
      ['tasker', 'Automatisch via ING-meldingen', S.settings.pushLog?.length ? `laatste melding ${fmtShort(S.settings.pushLog[0].at.slice(0, 10))}` : 'met Tasker op Android'],
      ['samen', 'Samen gebruiken', S.sync === 'lokaal' || !S.sync ? 'nog niet ingesteld, alleen op dit apparaat' : S.sync],
      ['categorieen', 'Categorieën', `${CATEGORIES.filter(c => c.custom).length ? CATEGORIES.filter(c => c.custom).length + ' eigen, ' : ''}toevoegen, hernoemen, verwijderen`],
      ['namen', 'Namen', people().join(' en ')],
      ['backup', 'Back-up', 'opslaan of terugzetten'],
      ['wissen', 'Alles wissen op dit apparaat', '', 'neg'],
    ]],
  ];
  return `<div class="top"><div><h1>Meer</h1><div class="sub">Gegevens, plannen en instellingen.</div></div></div>
  ${groups.map(([h, items]) => `<p class="grp">${h}</p><div class="card menu">${items.map(([k, t, sub, cls]) => `<button class="row" data-act="sub" data-sub="${k}"><span class="l"><span class="t ${cls || ''}">${t}</span>${sub ? `<em>${esc(sub)}</em>` : ''}</span><span class="muted">›</span></button>`).join('')}</div>`).join('')}
  <p class="small muted" style="text-align:center;margin-top:18px">Finances · gratis, zonder reclame</p>`;
}
const back = title => `<div class="top"><div style="display:flex;gap:10px;align-items:center"><button class="iconbtn" data-act="sub" data-sub="" aria-label="Terug">‹</button><h1>${title}</h1></div></div>`;

const SUBS = {
  import() {
    return back('Importeren') + `<div class="grid two"><div class="card">
      <label class="drop" id="drop"><b>Kies of sleep ING-bestanden</b><br><span class="muted small">CSV met komma of puntkomma. Dubbele boekingen worden overgeslagen.</span><input id="file" type="file" accept=".csv,text/csv" multiple hidden></label>
      <div id="importResult">${S.importResult || ''}</div></div>
      <div class="card"><h2>Zo download je bij ING</h2><ol class="muted" style="padding-left:18px;margin:0">
      <li>Log in op Mijn ING in de browser (niet de app).</li><li>Open je betaalrekening en kies <b>Af- en bijschrijvingen downloaden</b>.</li><li>Kies de periode, bijvoorbeeld een heel jaar.</li><li>Kies als formaat <b>CSV</b> en download.</li><li>Zet het bestand hier in. Overlappende periodes zijn geen probleem.</li></ol>
      <p class="small muted">Het bestand wordt alleen op dit apparaat gelezen.${S.sync.startsWith('live') ? ' Daarna gaan de boekingen versleuteld naar jullie gedeelde opslag.' : ''}</p></div></div>`;
  },
  meldingen() {
    const al = activeAlerts();
    const cats = Object.keys(A.TIPS);
    return back('Meldingen en tips') + `<div class="grid two"><div class="card"><h2>Meldingen</h2>${al.map(alertHtml).join('') || '<p class="muted">Geen nieuwe meldingen.</p>'}${(S.settings.dismissed || []).length ? '<button class="btn small ghost" data-act="undismiss">Gelezen meldingen terugzetten</button>' : ''}</div>
      <div class="card"><h2>Bespaartips</h2><div class="chips">${cats.map(c => `<button class="chip" data-act="tip" data-tip="${c}">${esc(catById(c).name)}</button>`).join('')}</div></div></div>`;
  },
  potjes() {
    const b = S.settings.budgets || {};
    const cands = CATEGORIES.filter(c => ['variabel', 'genieten', 'onvoorzien'].includes(c.type) && !['contant', 'overig', 'reizen'].includes(c.id));
    return back('Potjes per week') + `<div class="card"><p class="muted small" style="margin-top:0">Een weekbedrag per categorie. Op het Week-scherm zie je wat er nog in zit. Het voorstel is jullie gemiddelde van de laatste 12 weken.</p>
      <form id="potForm">${cands.map(c => { const avg = A.weeklyAverage(S.txs, today(), c.id); return `<div class="field"><label for="pot_${c.id}">${esc(c.name)} <span class="small">· gemiddeld ${eur(avg)} per week</span></label><input id="pot_${c.id}" name="${c.id}" inputmode="decimal" placeholder="geen potje" value="${b[c.id] ? (b[c.id] / 100).toString().replace('.', ',') : ''}"></div>`; }).join('')}
      <button class="btn" type="submit">Opslaan</button></form></div>`;
  },
  doelen() {
    const goals = S.settings.goals || [];
    return back('Spaardoelen') + `<div class="grid two"><div class="card"><h2>Doelen</h2>${goals.map(g => { const s = A.goalStatus(g, today()); return `<div class="pot"><span>${esc(g.name)}</span><span class="n">${eur(g.saved || 0)} / ${eur(g.target)}</span><div class="track"><i style="width:${s.progress * 100}%"></i></div><span class="small muted">${s.onTrack ? 'op schema' : 'loopt achter'} · ${eur(s.perMonth)} per maand tot ${fmtShort(g.date)}</span><span><button class="btn small ghost" data-act="goalAdd" data-id="${g.id}">+ bedrag</button> <button class="btn small ghost" data-act="goalDel" data-id="${g.id}">Verwijder</button></span></div>`; }).join('') || '<p class="muted">Nog geen spaardoelen.</p>'}</div>
      <div class="card"><h2>Nieuw doel</h2><form id="goalForm"><div class="field"><label for="g_name">Naam</label><input id="g_name" required placeholder="Zomervakantie"></div><div class="field"><label for="g_target">Bedrag</label><input id="g_target" inputmode="decimal" required placeholder="3000"></div><div class="field"><label for="g_saved">Al gespaard</label><input id="g_saved" inputmode="decimal" placeholder="0"></div><div class="field"><label for="g_date">Wanneer</label><input id="g_date" type="date" required></div><button class="btn">Toevoegen</button></form></div></div>`;
  },
  jaarkosten() {
    const rec = A.recurring(S.txs, today()).yearly;
    const y = S.settings.yearly || [];
    return back('Jaarkosten') + `<div class="grid two"><div class="card"><h2>Bekend</h2>${[...rec.map(r => `<div class="row"><span class="l"><span class="t">${esc(r.name)}</span><em>herkend · volgende rond ${fmtShort(r.next)}</em></span><span class="n">${eur(r.amount, true)}</span></div>`), ...y.map((r, i) => `<div class="row"><span class="l"><span class="t">${esc(r.name)}</span><em>zelf toegevoegd · ${fmtShort(r.next)}</em></span><span class="n">${eur(-r.amount, true)} <button class="btn small ghost" data-act="yearDel" data-i="${i}">×</button></span></div>`)].join('') || '<p class="muted">Nog niets. Met meer dan een jaar historie herkent de app jaarlijkse afschrijvingen vanzelf.</p>'}
      <p class="small muted">De app reserveert hier in het vooruitzicht rekening mee in de juiste maand.</p></div>
      <div class="card"><h2>Toevoegen</h2><form id="yearForm"><div class="field"><label for="y_name">Wat</label><input id="y_name" required placeholder="Autoverzekering, wegenbelasting, vakantie"></div><div class="field"><label for="y_amt">Bedrag per jaar</label><input id="y_amt" inputmode="decimal" required></div><div class="field"><label for="y_next">Volgende keer</label><input id="y_next" type="date" required></div><button class="btn">Toevoegen</button></form></div></div>`;
  },
  ai() {
    const m = S.aiMonth || A.monthsBack(today(), 2)[0];
    return back('Overzicht voor Claude') + `<div class="card"><p class="muted" style="margin-top:0">Dit overzicht bevat alleen totalen per categorie, geen namen of rekeningnummers. Kopieer het en plak het in een gesprek met Claude met de vraag waar jullie op kunnen besparen.</p>
      <div class="field"><label for="aiMonth">Maand</label><select id="aiMonth">${A.monthsBack(today(), 12).reverse().map(x => `<option value="${x}" ${x === m ? 'selected' : ''}>${monthName(x)}</option>`).join('')}</select></div>
      <pre class="box" id="aiText">${esc(aiSummary(m))}</pre><button class="btn" data-act="copyAi">Kopieer</button></div>`;
  },
  tasker() {
    const log = S.settings.pushLog || [];
    return back('Automatisch via ING-meldingen') + `<div class="card"><p class="muted" style="margin-top:0">Met de app Tasker op Android komt elke ING-pushmelding vanzelf in Finances, zonder dat de app openspringt. Tasker zet de melding in jullie eigen postvak; de app haalt hem daar op, versleutelt hem en gooit het postvak leeg. Bij het volgende ING-bestand koppelt de app de melding aan de echte boeking, zodat niets dubbel telt.</p></div>
      <div class="card" id="taskerBox"><p class="muted">Bezig…</p></div>
      <div class="card"><h3 style="margin-top:0">Welke rekening</h3><p class="small muted">Alleen meldingen van de rekening die eindigt op deze cijfers komen in de app. Staat er in een melding geen rekeningnummer, dan telt hij wel mee. Leeg laten = alle rekeningen.</p>
      <form id="accF" style="display:flex;gap:8px"><input id="accE" inputmode="numeric" maxlength="6" value="${esc(S.settings.pushAccount || '')}" placeholder="bijv. 918" style="flex:1"><button class="btn small">Opslaan</button></form>
      ${(S.settings.jointNames || []).length ? `<p class="small muted" style="margin:10px 0 0">Overboekingen van een andere rekening naar <b>${S.settings.jointNames.map(esc).join('</b>, <b>')}</b> tellen mee als bijschrijving. <button class="link" data-act="jointClear" style="padding:0;min-height:0;font-size:13px">vergeten</button></p>` : '<p class="small muted" style="margin:10px 0 0">Geld van een andere eigen rekening naar deze rekening? Tik in "Laatst ontvangen" bij die melding op "Ging naar onze gezamenlijke rekening". Daarna telt zo\'n overboeking voortaan als bijschrijving.</p>'}</div>
      <div class="card"><h3 style="margin-top:0">Melding testen</h3><p class="small muted">Plak hier de tekst van een ING-melding om te zien wat de app ervan maakt. Er wordt niets opgeslagen.</p>
      <div class="field"><input id="ptest" placeholder="Bijv. € 12,34 betaald bij Albert Heijn"></div><div id="presult" class="small"></div></div>
      ${log.length ? `<div class="card"><h3 style="margin-top:0">Laatst ontvangen</h3><div class="list">${log.map((l, i) => `<div class="row"><span class="l"><span class="t">${esc((l.t + ' · ' + l.m).trim().slice(0, 120))}</span><em>${fmtAt(l.at)} · ${l.ok ? 'verwerkt' : l.skip ? 'overgeslagen, andere rekening' : '<span class="neg">niet herkend</span>'}</em>${l.skip && skipName(l) ? `<button class="btn small ghost" style="margin-top:6px" data-act="jointAdd" data-i="${i}">Ging naar onze gezamenlijke rekening</button>` : ''}</span></div>`).join('')}</div></div>` : ''}`;
  },
  samen() {
    return back('Samen gebruiken') + `<div class="card" id="syncBox"><p class="muted">Bezig…</p></div>`;
  },
  categorieen() {
    const grp = CAT_TYPES.map(([type, label]) => [label, CATEGORIES.filter(c => (c.type === type || (type === 'variabel' && ['onvoorzien'].includes(c.type)) || (type === 'sparen' && c.type === 'intern')))]);
    return back('Categorieën') + `<button class="btn wide" data-act="catNew" style="margin-bottom:6px">+ Nieuwe categorie</button>
    ${grp.map(([h, list]) => `<p class="grp">${h}</p><div class="card menu">${list.map(c => `<button class="row" data-act="catEdit" data-id="${c.id}"><span class="l"><span class="t">${esc(c.name)}${c.custom ? ' <span class="tag acc">eigen</span>' : ''}</span>${!c.custom && builtinName(c.id) !== c.name ? `<em>was: ${esc(builtinName(c.id))}</em>` : ''}</span><span class="muted">›</span></button>`).join('')}</div>`).join('')}
    ${Object.keys(S.settings.catMoved || {}).filter(k => builtinName(k)).length ? `<p class="grp">Verwijderde standaardcategorieën</p><div class="card menu">${Object.entries(S.settings.catMoved).filter(([k]) => builtinName(k)).map(([k, v]) => `<div class="row"><span class="l"><span class="t">${esc(builtinName(k))}</span><em>boekingen gingen naar ${esc(catById(v).name)}</em></span><button class="btn small ghost" data-act="catBack" data-id="${k}">Terugzetten</button></div>`).join('')}</div>` : ''}
    ${(S.settings.rules || []).length ? `<p class="grp">Indeelregels</p><div class="card menu">${S.settings.rules.map((r, i) => `<div class="row"><span class="l"><span class="t">${esc(r.match || 'alles')}</span><em>${r.text ? `omschrijving bevat “${esc(r.text)}” · ` : ''}→ ${esc(catById(r.category).name)}</em></span><button class="btn small ghost" data-act="ruleDel" data-i="${i}">Weg</button></div>`).join('')}</div>` : ''}
    <p class="small muted">Eigen categorieën en andere namen gelden voor jullie allebei. Een boeking zet je in een categorie via de boeking zelf; vink daar "Alles van … zo indelen" aan, dan onthoudt de app het voor die winkel.</p>`;
  },
  namen() {
    return back('Namen') + `<div class="card"><form id="nameForm"><div class="field"><label for="p0">Persoon 1</label><input id="p0" value="${esc(people()[0])}"></div><div class="field"><label for="p1">Persoon 2</label><input id="p1" value="${esc(people()[1])}"></div>
      <div class="field"><span class="lbl">Wie gebruikt dit apparaat?</span><div class="chips">${[0, 1].map(i => `<label class="chip ${S.me === i ? 'on' : ''}"><input type="radio" name="me" value="${i}" ${S.me === i ? 'checked' : ''} hidden>${esc(people()[i])}</label>`).join('')}</div></div><button class="btn">Opslaan</button></form></div>`;
  },
  backup() {
    return back('Back-up') + `<div class="grid two"><div class="card"><h2>Opslaan</h2><p class="muted">Eén bestand met al jullie gegevens. Bewaar het in iCloud Drive, OneDrive of Google Drive.</p><button class="btn" data-act="backup">Back-up maken</button></div>
      <div class="card"><h2>Terugzetten</h2><p class="muted">Voegt de gegevens uit een back-up toe aan dit apparaat.</p><label class="btn ghost" style="display:inline-block">Back-up kiezen<input id="restore" type="file" accept=".json,application/json" hidden></label></div></div>`;
  },
  wissen() {
    return back('Alles wissen') + `<div class="card"><p>Dit wist alle gegevens op <b>dit apparaat</b>. Maak eerst een back-up. Gegevens in de gedeelde opslag blijven bestaan.</p><button class="btn danger" data-act="wipe">Ja, wis alles op dit apparaat</button></div>`;
  },
};

function aiSummary(m) {
  const s = A.monthSummary(S.txs, m);
  const prev = A.monthsBack(m + '-15', 4).slice(0, 3).map(x => A.monthSummary(S.txs, x));
  const avg = id => prev.reduce((a, p) => a + (p.cats[id] || 0), 0) / (prev.length || 1);
  const pat = A.weekdayPattern(S.txs, today(), 12);
  const lines = Object.entries(s.cats).sort((a, b) => b[1] - a[1]).map(([id, v]) => `- ${catById(id).name}: ${eur(v)} (gemiddeld vorige 3 maanden ${eur(avg(id))})`);
  const rec = A.recurring(S.txs, today()).monthly.filter(r => r.active && r.amount < 0 && catById(r.category).type === 'vast').map(r => `- ${catById(r.category).name}: ${eur(r.amount, true)} per maand${r.previous !== r.amount ? ` (was ${eur(r.previous, true)})` : ''}`);
  return `Financieel overzicht van ons huishouden, ${monthName(m)} (zonder namen):
Inkomsten: ${eur(s.income)}
Uitgaven: ${eur(s.expense)}
Netto gespaard: ${eur(s.saved)}

Uitgaven per categorie:
${lines.join('\n')}

Vaste lasten per maand:
${rec.join('\n') || '- (nog niet herkend)'}

Weekpatroon: doordeweeks gemiddeld ${eur(pat.workday)} per dag, in het weekend ${eur(pat.weekend)} per dag.

Vraag: waar zouden wij op kunnen besparen zonder dat het leven minder leuk wordt? Wij houden van lekker eten. Denk ook mee over verzekeringen, energie en abonnementen.`;
}

// ---------- vellen (invoer en bewerken) ----------
function openSheet(html) { if (!$('#sheet').innerHTML) S.sheetY = window.scrollY; $('#sheet').innerHTML = `<div class="sheet" data-act="closeBg"><div role="dialog" aria-modal="true">${html}</div></div>`; const f = $('#sheet input:not([type=hidden]):not([hidden])'); if (f && !matchMedia('(pointer:coarse)').matches) f.focus(); }
function closeSheet() { if (!$('#sheet').innerHTML) return; const y = S.sheetY ?? window.scrollY; S.sheetY = null; $('#sheet').innerHTML = ''; if (!(history.state && history.state.fin)) guard(); render(); window.scrollTo(0, y); requestAnimationFrame(() => window.scrollTo(0, y)); if (S.reopen) { const f = S.reopen; S.reopen = null; f(); } }

function recentCats() {
  const n = {}; for (const t of S.txs.filter(t => t.source === 'manual').slice(-60)) n[t.category] = (n[t.category] || 0) + 1;
  const base = ['boodschappen', 'genieten', 'onvoorzien', 'vervoer', 'verzorging', 'winkelen', 'huis', 'sport', 'overig'];
  return [...new Set([...Object.keys(n).sort((a, b) => n[b] - n[a]), ...base])];
}
function recentPosts() {
  const from = A.addDays(today(), -21);
  return [...new Set(S.txs.filter(t => t.post && t.date >= from).sort((a, b) => a.date < b.date ? 1 : -1).map(t => t.post))].slice(0, 8);
}

function editSheet(id) {
  const t = S.txs.find(x => x.id === id); if (!t) return;
  const linked = t.fromManual ? S.txs.find(x => x.id === t.fromManual) : null;
  openSheet(`<div class="hd"><h2 style="margin:0">${esc(t.label || nice(t.name))}</h2><button class="iconbtn" data-act="close" aria-label="Sluiten">×</button></div>
  <p class="muted" style="margin-top:0"><span class="n ${t.amount > 0 ? 'pos' : ''}" style="font-size:22px;color:var(--ink)">${signed(t.amount)}</span><br>${fmtDay(t.date)}${t.time ? ' · ' + esc(t.time) : ''} · ${t.source === 'ing' ? 'ING' + (t.kind ? ' · ' + esc(t.kind) : '') : t.source === 'melding' ? (t.added ? 'zelf toegevoegd' : 'pushmelding') : 'zelf ingevoerd'}${linked ? ' · gekoppeld aan jullie eigen invoer' : ''}</p>
  ${t.notes ? `<details style="margin-bottom:12px"><summary class="small muted">Mededelingen van de bank</summary><p class="small muted" style="overflow-wrap:anywhere">${esc(t.notes)}</p></details>` : ''}
  <form id="editF">
    <div class="field"><label for="x_name">Naam</label><input id="x_name" value="${esc(t.label || nice(t.name))}" placeholder="${esc(t.name)}"></div>
    ${A.isGenericName(t.name) ? '<p class="small muted" style="margin:-4px 0 12px">De ING-melding noemde geen winkel. Een naam hier geldt alleen voor deze boeking; de echte naam komt met het ING-bestand.</p>' : `<label class="small" style="display:flex;gap:8px;align-items:center;margin:-4px 0 12px"><input type="checkbox" id="x_alias" style="width:auto" checked> Altijd zo noemen, ook eerdere en nieuwe boekingen van “${esc(nameKey(t.name))}”</label>`}
    ${catPicker('x_cat', 'Categorie', t.category)}
    ${A.isBank(t) && !A.isGenericName(t.name) ? `<label class="small" style="display:flex;gap:8px;align-items:center;margin:-4px 0 12px"><input type="checkbox" id="x_rule" style="width:auto" checked> Alles van “${esc(payeeKey(t.name) || t.name)}” zo indelen</label>` : ''}
    ${A.isBank(t) && t.notes ? `<div class="field" style="margin-top:-6px"><label for="x_text" class="small">Alleen als de omschrijving dit woord bevat (mag leeg)</label><input id="x_text" placeholder="bijvoorbeeld creditcard" value="${esc(S.settings.rules?.find(r => r.text && r.match === (payeeKey(t.name) || t.name.toLowerCase()) && r.category === t.category && (t.notes || '').toLowerCase().includes(r.text))?.text || '')}"></div>` : ''}
    <div class="field"><label for="x_who">Wie</label><select id="x_who"><option value="">onbekend</option>${[0, 1, 'samen'].map(w => `<option value="${w}" ${String(w) === String(t.who) ? 'selected' : ''}>${esc(whoLabel(w))}</option>`).join('')}</select></div>
    <div class="field"><label for="x_count">Meetellen in voorspellingen</label><select id="x_count">
      <option value="">Normaal</option>
      <option value="once" ${t.oneOff && !t.passThrough ? 'selected' : ''}>Eenmalig: niet in gemiddelden, wel gespreid in de verwachting</option>
      <option value="pass" ${t.passThrough ? 'selected' : ''}>Doorgeboekt: telt nergens mee in voorspellingen</option></select></div>
    <div class="field"><label for="x_note">Notitie</label><input id="x_note" value="${esc(t.note || '')}"></div>
    <div style="display:flex;gap:10px;flex-wrap:wrap"><button class="btn">Opslaan</button>${t.source === 'manual' || t.added ? '<button type="button" class="btn danger" data-act="delTx">Verwijderen</button>' : ''}</div>
  </form>`);
  wireCatPicker('x_cat');
  $('#editF').addEventListener('submit', async e => {
    e.preventDefault();
    const w = $('#x_who').value; const who = w === '' ? '' : w === 'samen' ? 'samen' : Number(w);
    let cat = $('#x_cat').value || t.category;
    const isNew = cat === '__new';
    if (isNew) {
      const nm = ($('#x_cat').dataset.name || '').trim(); if (!nm) return toast('Geef de nieuwe categorie een naam');
      cat = newCatId();
      S.settings = { ...S.settings, customCats: [...(S.settings.customCats || []), { id: cat, name: nm, type: t.amount > 0 ? 'inkomen' : 'variabel' }] };
      applyCategories(S.settings);
    }
    const upd = [{ ...t, category: cat, who, note: $('#x_note').value.trim(), sure: true, oneOff: $('#x_count').value === 'once', passThrough: $('#x_count').value === 'pass' }];
    // naam: als afspraak voor iedereen met dezelfde naam (gedeeld via de instellingen), of alleen deze boeking
    const nm = $('#x_name').value.trim(), cur = t.label || nice(t.name);
    let aliasChanged = false;
    if (nm !== cur) {
      if ($('#x_alias')?.checked) {
        const aliases = { ...(S.settings.aliases || {}) }, k = nameKey(t.name);
        if (!nm || nm === t.name) delete aliases[k]; else aliases[k] = nm;
        S.settings = { ...S.settings, aliases }; aliasChanged = true; upd[0].label = '';
      } else upd[0].label = nm && nm !== t.name ? nm : '';
    }
    if ($('#x_rule')?.checked) {
      const key = payeeKey(t.name) || t.name.toLowerCase();
      const text = ($('#x_text')?.value || '').trim().toLowerCase();
      const rules = [{ match: key, category: cat, ...(text ? { text } : {}) }, ...(S.settings.rules || []).filter(r => !(r.match === key && (r.text || '') === text))];
      // alle boekingen van deze naam opnieuw indelen volgens de regels (omschrijving gaat voor)
      for (const o of S.txs) {
        if (o.id === t.id || !A.isBank(o) || o.deleted || (payeeKey(o.name) || o.name.toLowerCase()) !== key) continue;
        const r = ruleFor(o, rules);
        if (r && r.category !== o.category && (!o.manualCat || r === rules[0])) upd.push({ ...o, category: r.category, sure: true, manualCat: false });
      }
      S.settings = { ...S.settings, rules };
    }
    if (aliasChanged || $('#x_rule')?.checked || isNew) upd.push(S.settings);
    upd[0].manualCat = true;
    const nTx = upd.filter(d => d.id !== 'settings').length;
    await store.put(upd); closeSheet(); toast(aliasChanged ? 'Naam onthouden, ook voor de andere boekingen' : nTx > 1 ? `${nTx} boekingen ingedeeld` : 'Opgeslagen');
  });
  $('#sheet').querySelector('[data-act=delTx]')?.addEventListener('click', async () => { await store.put({ ...t, deleted: true }); closeSheet(); toast('Verwijderd'); });
}

function groupSheet(key) {
  const list = visible().filter(t => !t.sure && A.isBank(t) && (payeeKey(t.name) || t.name) === key);
  if (!list.length) return;
  openSheet(`<div class="hd"><h2 style="margin:0">${esc(list[0].name)}</h2><button class="iconbtn" data-act="close" aria-label="Sluiten">×</button></div>
  <p class="muted" style="margin-top:0">${list.length} boekingen, samen <span class="n">${signed(list.reduce((a, t) => a + t.amount, 0))}</span>. Kies een categorie voor allemaal, ook voor toekomstige.</p>
  <div class="chips">${CATEGORIES.map(c => `<button class="chip" data-act="groupSet" data-key="${esc(key)}" data-cat="${c.id}">${esc(c.name)}</button>`).join('')}</div>`);
}

function saldoSheet() {
  const o = S.settings.balanceOverride;
  openSheet(`<div class="hd"><h2 style="margin:0">Saldo van vandaag</h2><button class="iconbtn" data-act="close" aria-label="Sluiten">×</button></div>
  <p class="muted" style="margin-top:0">Kijk in de ING-app wat er nu op de betaalrekening staat en vul dat hier in. Rood staan? Zet er een min voor, bijvoorbeeld −1331,79.</p>
  <form id="saldoF"><input class="amount" id="sv" inputmode="text" placeholder="€ 0,00" value="${o ? (o.amount / 100).toFixed(2).replace('.', ',') : ''}" required>
  <div class="sep"></div><button class="btn wide">Opslaan</button>${o ? '<button type="button" class="link" data-act="saldoDel" style="display:block;margin:10px auto 0">Zelf ingevuld saldo weghalen</button>' : ''}</form>`);
  $('#saldoF').onsubmit = async e => {
    e.preventDefault();
    const v = parseEuro($('#sv').value);
    if (!Number.isFinite(v)) return toast('Vul een bedrag in');
    S.settings = { ...S.settings, balanceOverride: { amount: v, date: today(), at: new Date().toISOString() } };
    await store.put(S.settings); closeSheet(); toast('Saldo opgeslagen');
  };
}

// Pushmelding gemist (Niet storen, telefoon uit): de boeking zelf toevoegen zoals in de ING-app.
// Telt als bankboeking en in het saldo; bij een later ING-bestand wordt hij gekoppeld, dus nooit dubbel.
function missSheet() {
  openSheet(`<div class="hd"><h2 style="margin:0">Gemiste boeking toevoegen</h2><button class="iconbtn" data-act="close" aria-label="Sluiten">×</button></div>
  <p class="muted" style="margin-top:0">Staat er in de ING-app een boeking die hier ontbreekt? Neem hem over. Hij telt mee in het saldo en de overzichten, net als een pushmelding.</p>
  <form id="missF"><div class="chips" id="m_dir" style="margin-bottom:10px"><button type="button" class="chip on" data-dir="out">Afschrijving</button><button type="button" class="chip" data-dir="in">Bijschrijving</button></div>
  <input class="amount" id="m_amount" inputmode="decimal" placeholder="€ 0,00" required>
  <div class="field"><label for="m_name">Naam zoals in de ING-app</label><input id="m_name" placeholder="bijvoorbeeld Albert Heijn" required></div>
  <div class="field"><label for="m_date">Datum</label><input id="m_date" type="date" value="${today()}" max="${today()}" required></div>
  <button class="btn wide">Toevoegen</button></form>`);
  let inc = false;
  $('#m_dir').onclick = e => { const b = e.target.closest('[data-dir]'); if (!b) return; inc = b.dataset.dir === 'in'; $('#m_dir').querySelectorAll('.chip').forEach(x => x.classList.toggle('on', x === b)); };
  $('#missF').onsubmit = async e => {
    e.preventDefault();
    const v = parseEuro($('#m_amount').value), name = $('#m_name').value.trim(), date = $('#m_date').value;
    if (!Number.isFinite(v) || !v) return toast('Vul een bedrag in');
    if (!name || !date) return;
    const now = new Date();
    // vandaag: nu (telt mee bovenop het laatst bekende saldo); eerdere dag: midden op die dag
    const at = date === today() ? now.toISOString() : new Date(date + 'T12:00').toISOString();
    const doc = { id: 'tx_melding_' + uid(), source: 'melding', added: true, date, time: date === today() ? now.toTimeString().slice(0, 5) : '', at, name, notes: 'zelf toegevoegd ' + now.toISOString(), amount: inc ? Math.abs(v) : -Math.abs(v), balance: null, kind: 'Zelf toegevoegd', nameFixed: 4 };
    await store.put({ ...doc, ...categorize(doc, S.settings.rules) });
    closeSheet(); toast(`Toegevoegd: ${signed(doc.amount)} ${name}`);
  };
}

function tipSheet(cat) {
  const tips = A.TIPS[cat] || [];
  openSheet(`<div class="hd"><h2 style="margin:0">Bespaartips: ${esc(catById(cat).name)}</h2><button class="iconbtn" data-act="close" aria-label="Sluiten">×</button></div>
  <ul style="padding-left:18px">${tips.map(t => `<li style="margin-bottom:8px">${esc(t)}</li>`).join('')}</ul>
  ${['verzekering', 'energie', 'abonnement'].includes(cat) ? '<p class="small muted">Vergelijken kan op onafhankelijke vergelijkingssites, of plak het maandoverzicht (Meer › Maandoverzicht voor Claude) in een gesprek met Claude en vraag om actuele prijzen.</p>' : ''}`);
}

// ---------- import ----------
async function removeDemo() {
  const demo = S.txs.filter(t => t.demo && !t.deleted);
  if (!demo.length) return 0;
  await store.put([...demo.map(t => ({ ...t, deleted: true })), { ...S.settings, goals: (S.settings.goals || []).filter(g => !g.demo) }]);
  const { settings, txs, plans, ovr } = await store.all(); S.settings = settings; S.txs = txs; S.plans = plans; S.ovr = ovr;
  return demo.length;
}

async function importFiles(files) {
  const box = { set innerHTML(v) { S.importResult = v; }, get innerHTML() { return S.importResult || ''; } };
  S.importResult = '<p class="muted">Bezig met inlezen…</p>'; render();
  // echte gegevens: de verzonnen voorbeelddata gaat eruit
  const removed = await removeDemo();
  let added = 0, skipped = 0, unsure = 0, errors = [];
  const known = new Set(S.txs.map(t => t.id));
  const docs = [];
  for (const f of files) {
    const text = await f.text();
    const r = parseIng(text);
    errors.push(...r.errors.slice(0, 3).map(e => `${f.name}: ${e}`));
    for (const t of r.transactions) {
      if (known.has(t.id)) { skipped++; continue; }
      known.add(t.id);
      const c = categorize(t, S.settings.rules);
      if (!c.sure) unsure++;
      docs.push({ ...t, ...c });
    }
  }
  if (docs.length) {
    for (let i = 0; i < docs.length; i += 500) await store.put(docs.slice(i, i + 500));
    added = docs.length;
    const until = docs.map(d => d.bookDate || d.date).sort().pop();
    S.settings = { ...S.settings, lastImport: { at: new Date().toISOString(), until: until > (S.settings.lastImport?.until || '') ? until : S.settings.lastImport.until } };
    await store.put(S.settings);
    const { txs } = await store.all();
    const links = A.matchManual(txs);
    if (links.length) await store.put(links);
    const dates = docs.map(d => d.date).sort();
    if (box) box.innerHTML = `<h2 style="margin-top:14px">Klaar</h2><div class="list">
      <div class="row"><span>Nieuwe boekingen</span><b class="n">${added}</b></div>${removed ? '<div class="row"><span>Voorbeelddata verwijderd</span><span class="n">✓</span></div>' : ''}
      <div class="row"><span>Periode</span><span class="n">${fmtShort(dates[0])} ${dates[0].slice(0, 4)} – ${fmtShort(dates[dates.length - 1])} ${dates[dates.length - 1].slice(0, 4)}</span></div>
      <div class="row"><span>Al eerder ingelezen</span><span class="n">${skipped}</span></div>
      <div class="row"><span>Gekoppeld aan eigen invoer</span><span class="n">${links.length / 2}</span></div>
      <div class="row"><span>Nog in te delen</span><span class="n acc">${unsure}</span></div></div>
      ${unsure && S.settings.onboarded ? '<button class="btn" data-act="toIndelen" style="margin-top:10px">Nu indelen</button>' : ''}${unsure && !S.settings.onboarded ? `<p class="small muted">${unsure} boekingen kon de app niet zelf indelen. Dat doe je later via Lijst › Nog indelen.</p>` : ''}`;
    S.ws = A.weekStart(dates[dates.length - 1] < today() ? dates[dates.length - 1] : today());
  } else if (box) box.innerHTML = `<p class="muted">Geen nieuwe boekingen. ${skipped ? `${skipped} waren al ingelezen.` : ''}</p>`;
  if (errors.length && box) box.innerHTML += `<p class="neg small">${errors.map(esc).join('<br>')}</p>`;
  render();
}

// ---------- samen gebruiken (Firebase) ----------
async function renderSync() {
  const box = $('#syncBox'); if (!box) return;
  let F;
  try { F = await import('./sync-firebase.js'); } catch { F = null; }
  if (!F || !F.configured()) {
    box.innerHTML = `<h2>Nog niet ingesteld</h2><p class="muted">Voor live samen gebruiken moet eenmalig een gratis Firebase-project worden gekoppeld. Tot die tijd staan de gegevens alleen op dit apparaat.</p>`;
    return;
  }
  try {
    const user = await F.currentUser();
    const hh = await store.meta('household');
    if (!user) { box.innerHTML = `<h2>Inloggen</h2><p class="muted">Ieder logt in met een eigen Google-account.</p><button class="btn" id="sIn">Doorgaan met Google</button>`; $('#sIn').onclick = async () => { try { await F.signIn(); renderSync(); } catch (e) { toast(e.message); } }; return; }
    if (hh) {
      box.innerHTML = `<h2>Live verbonden</h2><p class="muted">Ingelogd als ${esc(user.email)}. Status: <b class="acc">${esc(S.sync)}</b>.</p><p>Uitnodigingscode voor je partner:</p><pre class="box" style="font-size:18px;letter-spacing:.05em">${esc(hh.hid)}</pre><p class="small muted">Je partner kiest op het eigen apparaat “Aansluiten”, vult deze code en het gezinswachtwoord in.</p><button class="btn ghost" id="sOut">Uitloggen op dit apparaat</button>`;
      $('#sOut').onclick = async () => { await F.signOut(); S.sync = 'lokaal'; renderSync(); };
      return;
    }
    box.innerHTML = `<h2>Gezinswachtwoord</h2><p class="muted">Alles wordt op jullie apparaten versleuteld met een wachtwoord dat alleen jullie kennen. Vergeet het niet: zonder dit wachtwoord is de gedeelde opslag onleesbaar, ook voor ons.</p>
      <div class="grid two"><form id="sNew"><h3>Nieuw beginnen</h3><div class="field"><label for="pw1">Kies een gezinswachtwoord</label><input id="pw1" type="password" minlength="10" required autocomplete="new-password"></div><button class="btn">Starten</button></form>
      <form id="sJoin"><h3>Aansluiten bij partner</h3><div class="field"><label for="code">Uitnodigingscode</label><input id="code" required autocapitalize="off"></div><div class="field"><label for="pw2">Gezinswachtwoord</label><input id="pw2" type="password" required autocomplete="current-password"></div><button class="btn ghost">Aansluiten</button></form></div>`;
    $('#sNew').onsubmit = async e => { e.preventDefault(); try { await F.createHousehold($('#pw1').value); await startSync(); renderSync(); } catch (x) { toast(x.message); } };
    $('#sJoin').onsubmit = async e => { e.preventDefault(); try { await F.joinHousehold($('#code').value, $('#pw2').value); await startSync(); renderSync(); } catch (x) { toast(x.message); } };
  } catch (e) { box.innerHTML = `<p class="neg">Synchronisatie niet bereikbaar: ${esc(e.message)}</p>`; }
}

// Eén JavaScriptlet-actie voor Tasker: leest titel en tekst van de melding en zet ze in het postvak
function taskerJs(url) {
  return `var t = '', m = '';
try { t = local('evtprm2') || ''; m = local('evtprm3') || ''; } catch (e) {}
if (!t && typeof evtprm2 !== 'undefined') t = evtprm2;
if (!m && typeof evtprm3 !== 'undefined') m = evtprm3;
var x = new XMLHttpRequest();
x.open('POST', '${url}', false);
x.setRequestHeader('Content-Type', 'application/json');
x.send(JSON.stringify({ fields: { t: { stringValue: String(t) }, m: { stringValue: String(m) }, at: { stringValue: String(Date.now()) } } }));
if (x.status == 200) flash('Toegevoegd aan Finances: ' + m);
else flash('Finances: fout ' + x.status + ' ' + String(x.responseText).slice(0, 120));`;
}
function taskerXml(js) {
  const ms = Date.now();
  const x = v => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return `<TaskerData sr="" dvi="1" tv="6.3.13">
	<Task sr="task901">
		<cdate>${ms}</cdate>
		<edate>${ms}</edate>
		<id>901</id>
		<nme>Finances ING-melding</nme>
		<pri>100</pri>
		<Action sr="act0" ve="7">
			<code>129</code>
			<Str sr="arg0" ve="3">${x(js)}</Str>
			<Str sr="arg1" ve="3"/>
			<Int sr="arg2" val="1"/>
			<Int sr="arg3" val="45"/>
		</Action>
	</Task>
</TaskerData>
`;
}

async function renderTasker() {
  const box = $('#taskerBox'); if (!box) return;
  let info = null;
  try { const F = await import('./sync-firebase.js'); if (F.configured()) info = await F.inboxInfo(); } catch (e) { console.warn(e); }
  if (!info) { box.innerHTML = `<h3 style="margin-top:0">Eerst Samen gebruiken instellen</h3><p class="muted">Het postvak hoort bij jullie gedeelde opslag. Stel eerst Meer › Samen gebruiken in, dan verschijnt hier wat je in Tasker zet.</p><button class="btn small" data-act="sub" data-sub="samen">Naar Samen gebruiken</button>`; return; }
  const url = `https://firestore.googleapis.com/v1/projects/${info.projectId}/databases/(default)/documents/households/${info.hid}/inbox/${info.inboxKey}/items?key=${info.apiKey}`;
  S.taskerJs = taskerJs(url); S.inboxUrl = url;
  box.innerHTML = `<h3 style="margin-top:0">Zo stel je Tasker in</h3>
    <ol class="small" style="padding-left:18px;margin:0 0 10px">
      <li>Tik hieronder op <b>Code kopiëren</b>.</li>
      <li>Open in Tasker de taak die bij je ING-profiel hoort en verwijder alle acties.</li>
      <li>Tik op <b>+</b> › <b>Code</b> › <b>JavaScriptlet</b>, plak de code bij Code en ga terug.</li>
      <li>Druk op ▶ om te testen. Je ziet "Toegevoegd aan Finances" of een foutcode.</li>
    </ol>
    <button class="btn" data-act="copyJs">Code kopiëren</button> <button class="btn ghost" data-act="dlTask">Of: taak downloaden</button>
    <div style="margin-top:12px"><button class="btn small ghost" data-act="inboxTest">Verbinding testen</button> <span class="small muted" id="inboxTestRes">Stuurt een testbericht langs dezelfde weg als Tasker.</span></div>
    <p class="small muted">De code stuurt de ING-melding naar jullie eigen postvak. Er zit een geheime sleutel in: deel hem niet.</p>
    <details><summary class="small muted">Code bekijken</summary><pre class="box" style="white-space:pre-wrap;word-break:break-all;font-size:12px">${esc(S.taskerJs)}</pre></details>`;
}

async function startSync() {
  try {
    const F = await import('./sync-firebase.js');
    if (!F.configured()) return;
    const user = await F.currentUser(); if (!user) return;
    const s = await F.makeSyncer(st => { S.sync = st; if (S.sub === 'samen') renderSync(); }, async it => { const ms = Number(it.at); await addPush(String(it.t || ''), String(it.m || ''), new Date(ms > 1e12 ? ms : Date.now()), it.id); });
    if (s) { S.sync = 'verbinden…'; await store.setSyncer(s); }
  } catch (e) { console.warn('sync niet gestart', e); }
}

// ---------- render en events ----------
function render() {
  const onboarding = !S.settings.onboarded;
  document.body.classList.toggle('onboarding', onboarding);
  $('#tabs').innerHTML = TABS.map(([k, l]) => `<button class="${S.tab === k ? 'on' : ''}" data-act="tab" data-tab="${k}">${ICON[k]}<span>${l}</span></button>`).join('');
  const v = onboarding ? viewStart() : { week: viewWeek, cat: viewCat, maand: viewMonth, jaar: viewYear, inzicht: viewInsight, lijst: viewList, zoek: viewSearch, vooruit: viewForecast, terug: viewHistory, meer: viewMore }[S.tab]();
  $('#main').innerHTML = v;
  drawAll();
  if (S.sub === 'samen') renderSync();
  if (S.sub === 'tasker') renderTasker();
  const drop = $('#drop');
  if (drop) {
    $('#file').onchange = e => importFiles([...e.target.files]);
    drop.ondragover = e => { e.preventDefault(); drop.classList.add('hot'); };
    drop.ondragleave = () => drop.classList.remove('hot');
    drop.ondrop = e => { e.preventDefault(); drop.classList.remove('hot'); importFiles([...e.dataTransfer.files]); };
  }
  const sqi = $('#sq'); if (sqi) sqi.oninput = () => { S.sq.q = sqi.value; const pos = sqi.selectionStart; render(); const n = $('#sq'); n.focus(); n.setSelectionRange(pos, pos); };
  for (const [id, k] of [['sq_cat', 'cat'], ['sq_per', 'per'], ['sq_dir', 'dir'], ['sq_who', 'who'], ['sq_from', 'from'], ['sq_to', 'to']]) { const el = $('#' + id); if (el) el.onchange = () => { S.sq[k] = el.value; render(); }; }
  const q = $('#q'); if (q) q.oninput = () => { S.q = q.value; const pos = q.selectionStart; render(); const n = $('#q'); n.focus(); n.setSelectionRange(pos, pos); };
  const m = $('#month'); if (m) m.onchange = () => { S.month = m.value; S.q = ''; render(); };
  const am = $('#aiMonth'); if (am) am.onchange = () => { S.aiMonth = am.value; render(); };
  const r = $('#restore'); if (r) r.onchange = async e => { try { await store.restore(JSON.parse(await e.target.files[0].text())); toast('Back-up teruggezet'); } catch (x) { toast(x.message); } };
  forms();
}

function forms() {
  const sn = $('#startNames'); if (sn) sn.onsubmit = async e => { e.preventDefault(); S.start = 2; S.importResult = ''; await saveSettings({ people: [$('#s0').value.trim() || 'Ik', $('#s1').value.trim() || 'Partner'] }); await store.meta('me', 0); S.me = 0; };
  const af = $('#accF'); if (af) af.onsubmit = async e => { e.preventDefault(); await saveSettings({ pushAccount: $('#accE').value.replace(/\D/g, '') }); toast('Opgeslagen'); };
  const pt = $('#ptest'); if (pt) pt.oninput = () => { const v = pt.value.trim(); const p = v ? A.parsePush('', v) : null; $('#presult').innerHTML = !v ? '' : !A.pushFromAccount(v, S.settings.pushAccount) ? 'Wordt overgeslagen: andere rekening.' : !p ? '<span class="neg">Geen bedrag gevonden. Stuur deze tekst naar Claude, dan past hij de app aan.</span>' : p.onlyBalance ? `Saldo: <b class="n">${eur(p.balance, true)}</b>` : `<b class="n ${p.amount > 0 ? 'pos' : ''}">${signed(p.amount)}</b> · ${esc(p.name)} · ${esc(catById(categorize({ name: p.name, notes: v, amount: p.amount }, S.settings.rules).category).name)}${p.balance != null ? ` · saldo ${eur(p.balance, true)}` : ''}`; };
  const sp = $('#startPots'); if (sp) sp.onsubmit = async e => { e.preventDefault(); const bud = { ...(S.settings.budgets || {}) }; const vb = parseEuro($('#sb').value), vg = parseEuro($('#sg').value); if (vb > 0) bud.boodschappen = vb; else delete bud.boodschappen; if (vg > 0) bud.genieten = vg; else delete bud.genieten; S.tab = 'week'; S.ws = A.weekStart(today()); await saveSettings({ budgets: bud, onboarded: true }); toast('Klaar!'); };
  const pf = $('#potForm'); if (pf) pf.onsubmit = async e => { e.preventDefault(); const b = {}; for (const i of pf.querySelectorAll('input')) { const v = parseEuro(i.value); if (v > 0) b[i.name] = v; } await saveSettings({ budgets: b }); toast('Potjes opgeslagen'); };
  const gf = $('#goalForm'); if (gf) gf.onsubmit = async e => { e.preventDefault(); const g = { id: uid(), name: $('#g_name').value.trim(), target: parseEuro($('#g_target').value), saved: parseEuro($('#g_saved').value || '0') || 0, date: $('#g_date').value, created: today() }; if (!(g.target > 0)) return toast('Vul een bedrag in'); await saveSettings({ goals: [...(S.settings.goals || []), g] }); };
  const yf = $('#yearForm'); if (yf) yf.onsubmit = async e => { e.preventDefault(); const y = { name: $('#y_name').value.trim(), amount: parseEuro($('#y_amt').value), next: $('#y_next').value }; if (!(y.amount > 0)) return toast('Vul een bedrag in'); await saveSettings({ yearly: [...(S.settings.yearly || []), y] }); };
  const nf = $('#nameForm'); if (nf) {
    nf.onchange = e => { if (e.target.name === 'me') nf.querySelectorAll('label.chip').forEach(l => l.classList.toggle('on', l.querySelector('input').checked)); };
    nf.onsubmit = async e => { e.preventDefault(); const me = Number(nf.querySelector('input[name=me]:checked')?.value ?? 0); S.me = me; await store.meta('me', me); await saveSettings({ people: [$('#p0').value.trim() || 'Persoon 1', $('#p1').value.trim() || 'Persoon 2'] }); toast('Opgeslagen'); };
  }
}

document.addEventListener('click', async e => {
  const el = e.target.closest('[data-act]'); if (!el) return;
  const a = el.dataset.act;
  if (a === 'closeBg') { if (e.target === el) closeSheet(); return; }
  if (a === 'close') return closeSheet();
  if (a === 'more') { S.limit = (S.limit || 60) + 100; return render(); }
  if (a === 'saldo') return saldoSheet();
  if (a === 'miss') return missSheet();
  if (a === 'saldoDel') { const { balanceOverride, ...rest } = S.settings; void balanceOverride; S.settings = { ...rest, balanceOverride: null }; await store.put(S.settings); closeSheet(); return; }
  if (a === 'details') { S.details = !S.details; try { localStorage.setItem('details', S.details ? '1' : ''); } catch {} return render(); }
  if (a === 'startNext') { S.start = (S.start || 1) + 1; S.importResult = ''; return render(); }
  if (a === 'tab') { if (el.dataset.tab === 'cat' && S.tab !== 'cat') S.ws = A.weekStart(today()); if (el.dataset.tab === 'maand' && S.tab !== 'maand') S.mo = today().slice(0, 7); if (el.dataset.tab === 'jaar' && S.tab !== 'jaar') S.yr = Number(today().slice(0, 4)); S.tab = el.dataset.tab; S.sub = null; window.scrollTo(0, 0); return render(); }
  if (a === 'sub' && el.dataset.sub === 'demoweg') { const n = await removeDemo(); toast(`${n} voorbeeldboekingen verwijderd`); return render(); }
  if (a === 'sub' && (el.dataset.sub === 'vooruit' || el.dataset.sub === 'terug')) { S.tab = el.dataset.sub; S.sub = null; window.scrollTo(0, 0); return render(); }
  if (a === 'sub') S.scroll[S.tab + (S.sub || '')] = window.scrollY;
  if (a === 'sub' && el.dataset.sub === 'lijst') { S.tab = 'lijst'; S.sub = null; window.scrollTo(0, 0); return render(); }
  if (a === 'sub') { S.tab = 'meer'; S.sub = el.dataset.sub || null; S.importResult = ''; window.scrollTo(0, 0); return render(); }
  if (a === 'cardswap') { const cs = [...new Set(S.txs.map(cardOf).filter(Boolean))].sort(); const cur = cs.map(c => whoOf({ notes: 'Pasvolgnr: ' + c })); const map = {}; cs.forEach((c, i) => { map[c] = cur[i] === 0 ? 1 : 0; }); await saveSettings({ cards: map }); toast('Passen omgewisseld'); return render(); }
  if (a === 'catNew') return catEditSheet(null);
  if (a === 'dupKeep' || a === 'dupDrop') {
    const t = S.txs.find(x => x.id === el.dataset.id); if (!t) return;
    await store.put(a === 'dupKeep' ? { ...t, maybeDup: false, dupOk: true } : { ...t, maybeDup: false, deleted: true });
    toast(a === 'dupKeep' ? 'Telt nu twee keer' : 'Telt één keer'); return;
  }
  if (a === 'pairMark') {
    const ids = el.dataset.ids.split(',');
    const upd = S.txs.filter(t => ids.includes(t.id)).map(t => ({ ...t, passThrough: true, oneOff: false }));
    await store.put(upd); toast('Telt niet meer mee in de voorspelling'); return;
  }
  if (a === 'search') { S.scroll[S.tab + (S.sub || '')] = window.scrollY; if (S.tab !== 'zoek') S.prevTab = S.tab; S.tab = 'zoek'; window.scrollTo(0, 0); render(); const i = $('#sq'); if (i) i.focus(); return; }
  if (a === 'searchBack') { S.tab = S.prevTab || 'week'; render(); const y = S.scroll[S.tab + (S.sub || '')] || 0; requestAnimationFrame(() => window.scrollTo(0, y)); return; }
  if (a === 'jointClear') return saveSettings({ jointNames: [] });
  if (a === 'jointAdd') {
    const l = (S.settings.pushLog || [])[Number(el.dataset.i)]; const n = l && skipName(l); if (!n) return;
    await saveSettings({ jointNames: [...new Set([...(S.settings.jointNames || []), n])], pushLog: S.settings.pushLog.filter(x => x !== l) });
    const msg = await addPush(l.t, l.m, new Date(l.at));
    toast(msg || 'Onthouden'); return render();
  }
  if (a === 'inboxTest') {
    const res = $('#inboxTestRes'); if (!S.inboxUrl) return;
    res.textContent = 'Versturen…';
    try {
      const r = await fetch(S.inboxUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fields: { t: { stringValue: 'Finances-test' }, m: { stringValue: 'test' }, at: { stringValue: String(Date.now()) } } }) });
      res.innerHTML = r.ok ? 'Verstuurd. Binnen een paar seconden hoort onderaan "Verbindingstest" te verschijnen.' : `<span class="neg">Fout ${r.status}: ${esc((await r.text()).slice(0, 120))}</span>`;
    } catch (e) { res.innerHTML = `<span class="neg">Versturen mislukt: ${esc(e.message)}</span>`; }
    return;
  }
  if (a === 'incEdit') return incSheet();
  if (a === 'fixEdit') return fixSheet(el.dataset.key, el.dataset.date, Number(el.dataset.auto), el.dataset.name, el.dataset.m, el.dataset.def);
  if (a === 'ruleDel') return saveSettings({ rules: (S.settings.rules || []).filter((_, i) => i !== Number(el.dataset.i)) });
  if (a === 'catEdit') return catEditSheet(el.dataset.id);
  if (a === 'catBack') { const catMoved = { ...(S.settings.catMoved || {}) }; delete catMoved[el.dataset.id]; await saveSettings({ catMoved }); toast('Teruggezet. Nieuwe boekingen komen er weer in.'); return; }
  if (a === 'catList') return catSheet(el.dataset.cat, el.dataset.from, el.dataset.to, el.dataset.ws || '', Number(el.dataset.auto || 0));
  if (a === 'ovEdit') return ovrSheet(el.dataset.cat, el.dataset.ws, Number(el.dataset.auto));
  if (a === 'copyJs') { try { await navigator.clipboard.writeText(S.taskerJs); toast('Code gekopieerd'); } catch { toast('Kopiëren lukte niet, open "Code bekijken"'); } return; }
  if (a === 'dlTask') { const blob = new Blob([taskerXml(S.taskerJs)], { type: 'text/xml' }); const l = document.createElement('a'); l.href = URL.createObjectURL(blob); l.download = 'Finances_ING_melding.tsk.xml'; document.body.appendChild(l); l.click(); l.remove(); toast('Taak gedownload'); return; }
  if (a === 'copyEl') { try { await navigator.clipboard.writeText($('#' + el.dataset.el).textContent); toast('Gekopieerd'); } catch { toast('Kopiëren lukte niet, selecteer de tekst zelf'); } return; }
  if (a === 'copyUrl') { try { await navigator.clipboard.writeText($('#tUrl').textContent); toast('Link gekopieerd'); } catch { toast('Kopiëren lukte niet, selecteer de link zelf'); } return; }
  if (a === 'planAdd') return planSheet(null, el.dataset.d);
  if (a === 'planEdit') return planSheet(el.dataset.id);
  if (a === 'yr') { S.yr = (S.yr || Number(today().slice(0, 4))) + Number(el.dataset.d); window.scrollTo(0, 0); return render(); }
  if (a === 'mo') { S.mo = A.addMonths(S.mo || today().slice(0, 7), Number(el.dataset.d)); window.scrollTo(0, 0); return render(); }
  if (a === 'wk') { S.ws = A.addDays(S.ws, Number(el.dataset.d)); return render(); }
  if (a === 'filter') { S.filter = el.dataset.f; return render(); }
  if (a === 'fm') { S.fmonths = Number(el.dataset.n); return render(); }
  if (a === 'range') { S.range = Number(el.dataset.n); return render(); }
  if (a === 'edit') { if (el.closest('.catlist') && S.catArgs) { const args = S.catArgs; S.reopen = () => catSheet(...args); } return editSheet(el.dataset.id); }
  if (a === 'group') return groupSheet(el.dataset.key);
  if (a === 'tip') return tipSheet(el.dataset.tip);
  if (a === 'toIndelen') { S.tab = 'lijst'; S.sub = null; S.filter = 'indelen'; return render(); }
  if (a === 'dismiss') return saveSettings({ dismissed: [...(S.settings.dismissed || []), el.dataset.id] });
  if (a === 'undismiss') return saveSettings({ dismissed: [] });
  if (a === 'groupSet') {
    const key = el.dataset.key, cat = el.dataset.cat;
    const upd = visible().filter(t => A.isBank(t) && (payeeKey(t.name) || t.name) === key).map(t => ({ ...t, category: cat, sure: true }));
    const rules = [{ match: key, category: cat }, ...(S.settings.rules || []).filter(r => r.match !== key)];
    S.settings = { ...S.settings, rules };
    await store.put([...upd, S.settings]); closeSheet(); toast(`${upd.length} boekingen ingedeeld`); return;
  }
  if (a === 'goalDel') return saveSettings({ goals: S.settings.goals.filter(g => g.id !== el.dataset.id) });
  if (a === 'goalAdd') {
    const g = S.settings.goals.find(x => x.id === el.dataset.id);
    openSheet(`<div class="hd"><h2 style="margin:0">${esc(g.name)}</h2><button class="iconbtn" data-act="close">×</button></div><form id="gAdd"><div class="field"><label for="ga">Bedrag erbij</label><input id="ga" inputmode="decimal" required></div><button class="btn">Toevoegen</button></form>`);
    $('#gAdd').onsubmit = async ev => { ev.preventDefault(); const v = parseEuro($('#ga').value); if (!(v > 0)) return; await saveSettings({ goals: S.settings.goals.map(x => x.id === g.id ? { ...x, saved: (x.saved || 0) + v } : x) }); closeSheet(); };
    return;
  }
  if (a === 'yearDel') { const y = [...S.settings.yearly]; y.splice(Number(el.dataset.i), 1); return saveSettings({ yearly: y }); }
  if (a === 'copyAi') { try { await navigator.clipboard.writeText($('#aiText').textContent); toast('Gekopieerd'); } catch { const r = document.createRange(); r.selectNodeContents($('#aiText')); getSelection().removeAllRanges(); getSelection().addRange(r); toast('Selecteer en kopieer de tekst'); } return; }
  if (a === 'backup') {
    const data = await store.backup();
    const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
    const url = URL.createObjectURL(blob); const l = document.createElement('a');
    l.href = url; l.download = `finances-backup-${today()}.json`; document.body.appendChild(l); l.click(); l.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    await store.meta('lastBackup', today()); toast('Back-up gemaakt'); return;
  }
  if (a === 'wipe') { await store.wipe(); S.sub = null; S.tab = 'week'; toast('Gewist'); return; }
  if (a === 'demo') {
    const { sampleCsv } = await import('./sample.js');
    const end = today();
    const from = A.addDays(end, -330);
    const csv = sampleCsv({ from, to: A.addDays(end, -1) });
    const r = parseIng(csv);
    const docs = r.transactions.map(t => ({ ...t, ...categorize(t, S.settings.rules), demo: true }));
    const wk = A.weekStart(end);
    await store.put([...docs, { ...S.settings, lastImport: { at: new Date().toISOString(), until: A.addDays(end, -1) }, goals: [{ id: 'g1', demo: true, name: 'Zomervakantie', target: 300000, saved: 145000, date: A.addDays(end, 210), created: A.addDays(end, -120) }] }]);
    S.ws = wk; if (!S.settings.onboarded) S.start = 3; toast('Voorbeelddata geladen (verzonnen)'); return;
  }
});

// vegen op Week en Maand: links = volgende, rechts = vorige
const step = n => { if (S.tab === 'jaar') S.yr = (S.yr || Number(today().slice(0, 4))) + n; else if (S.tab === 'maand') S.mo = A.addMonths(S.mo || today().slice(0, 7), n); else S.ws = A.addDays(S.ws, 7 * n); render(); };
const swipeTab = () => (S.tab === 'cat' || S.tab === 'maand' || S.tab === 'jaar') && !$('#sheet').innerHTML;
let touch = null;
document.addEventListener('touchstart', e => { if (swipeTab() && e.touches.length === 1) touch = { x: e.touches[0].clientX, y: e.touches[0].clientY }; }, { passive: true });
document.addEventListener('touchend', e => {
  if (!touch) return; const t = e.changedTouches[0]; const dx = t.clientX - touch.x, dy = t.clientY - touch.y; touch = null;
  if (Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 1.5) step(dx < 0 ? 1 : -1);
}, { passive: true });
document.addEventListener('keydown', e => {
  if (swipeTab() && (e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !/input|select|textarea/i.test(document.activeElement?.tagName || '')) { step(e.key === 'ArrowRight' ? 1 : -1); return; } if (e.key === 'Escape') closeSheet(); });

let pending = false;
// nieuwe boeking via een ING-melding terwijl de app open staat: alleen een korte melding, je blijft waar je was
var seenPush = null;
function announcePushes(txs) {
  const ids = txs.filter(t => t.source === 'melding' && !t.deleted).map(t => t.id);
  if (seenPush) {
    const fresh = txs.filter(t => t.source === 'melding' && !t.deleted && !seenPush.has(t.id) && t.at && Date.now() - Date.parse(t.at) < 15 * 60000 && t.amount);
    if (fresh.length) toast(fresh.length === 1 ? `Nieuwe boeking: ${signed(fresh[0].amount)} ${nice(fresh[0].name)}` : `${fresh.length} nieuwe boekingen`);
  }
  seenPush = new Set(ids);
}
store.onChange(() => { if (pending) return; pending = true; requestAnimationFrame(async () => { pending = false; const { settings, txs, plans, ovr } = await store.all(); S.settings = settings; announcePushes(txs); S.txs = txs; S.plans = plans; S.ovr = ovr; if (!$('#sheet').innerHTML) render(); else if ($('#sheet .catlist') && S.catArgs) { render(); catSheet(...S.catArgs); } }); });

if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => {});
if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});

// ---------- terug-knop/gebaar van Android ----------
// De app houdt altijd één extra stap in de geschiedenis. Terug sluit eerst een venster,
// gaat dan terug naar het vorige scherm (zoekopdracht en plek in de lijst blijven bewaard),
// en vraagt op het hoofdscherm of je de app wilt afsluiten.
S.scroll = {};
function guard() { history.pushState({ fin: 1 }, ''); }
function backTarget() {
  if (S.tab === 'zoek') return { tab: S.prevTab || 'week' };
  if (S.tab === 'meer' && S.sub) return { tab: 'meer', sub: null };
  if (['lijst', 'vooruit', 'terug'].includes(S.tab)) return { tab: 'meer', sub: null };
  if (S.tab !== 'week') return { tab: 'week' };
  return null;
}
function exitSheet() {
  openSheet(`<div class="hd"><h2 style="margin:0">App afsluiten?</h2><button class="iconbtn" data-act="close" aria-label="Sluiten">×</button></div>
  <p class="muted" style="margin-top:0">Wil je Finances afsluiten?</p>
  <div style="display:flex;gap:10px"><button class="btn" id="exitYes">Afsluiten</button><button class="btn ghost" data-act="close">Blijven</button></div>`);
  // nog een keer terug sluit de app (er staat nu geen extra stap meer in de geschiedenis)
  $('#exitYes').onclick = () => { try { window.close(); } catch {} setTimeout(() => toast('Veeg of druk nog één keer terug om af te sluiten'), 200); };
}
window.addEventListener('popstate', () => {
  if ($('#sheet').innerHTML) { guard(); return closeSheet(); }
  const t = backTarget();
  if (!t) return exitSheet();
  guard();
  S.scroll[S.tab + (S.sub || '')] = window.scrollY;
  S.tab = t.tab; if ('sub' in t) S.sub = t.sub;
  render();
  const y = S.scroll[S.tab + (S.sub || '')] || 0;
  requestAnimationFrame(() => window.scrollTo(0, y));
});
guard();

load().then(startSync);
