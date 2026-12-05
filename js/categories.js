// Categorieën en indeelregels. Pure functies.
// type: vast | variabel | genieten | onvoorzien | sparen | inkomen | intern

export const CATEGORIES = [
  { id: 'wonen', name: 'Wonen', type: 'vast' },
  { id: 'energie', name: 'Energie en water', type: 'vast' },
  { id: 'verzekering', name: 'Verzekeringen', type: 'vast' },
  { id: 'abonnement', name: 'Telefoon en abonnementen', type: 'vast' },
  { id: 'kinderen', name: 'Kinderen en opvang', type: 'vast' },
  { id: 'belasting', name: 'Belastingen, rente en lening', type: 'vast' },
  { id: 'boodschappen', name: 'Boodschappen', type: 'variabel' },
  { id: 'verzorging', name: 'Drogist en verzorging', type: 'variabel' },
  { id: 'vervoer', name: 'Auto en vervoer', type: 'variabel' },
  { id: 'genieten', name: 'Genieten', type: 'genieten' },
  { id: 'winkelen', name: 'Winkelen', type: 'variabel' },
  { id: 'huis', name: 'Huis en tuin', type: 'variabel' },
  { id: 'sport', name: 'Sport en hobby', type: 'variabel' },
  { id: 'reizen', name: 'Vakantie', type: 'variabel' },
  { id: 'onvoorzien', name: 'Onvoorzien', type: 'onvoorzien' },
  { id: 'contant', name: 'Contant opnemen', type: 'variabel' },
  { id: 'overig', name: 'Overig', type: 'variabel' },
  { id: 'sparen', name: 'Sparen', type: 'sparen' },
  { id: 'inkomen', name: 'Inkomen', type: 'inkomen' },
  { id: 'toeslag', name: 'Toeslagen en teruggave', type: 'inkomen' },
  { id: 'intern', name: 'Eigen overboeking', type: 'intern' },
];

// Standaardlijst; eigen categorieën en andere namen komen uit de gedeelde instellingen
const BUILTIN = CATEGORIES.map(c => ({ ...c }));
export const CAT_TYPES = [['variabel', 'Dagelijkse uitgaven'], ['genieten', 'Genieten'], ['vast', 'Vaste lasten'], ['inkomen', 'Inkomsten'], ['sparen', 'Sparen']];
// Verwijderde categorieën: { oudeId: nieuweId }. Boekingen en regels gaan naar de nieuwe.
export const MOVED = {};
export const KEEP_CATS = ['overig', 'inkomen', 'intern'];
export const resolveCat = id => { for (let i = 0; i < 10 && MOVED[id] && MOVED[id] !== id; i++) id = MOVED[id]; return id; };
export function applyCategories(settings = {}) {
  const names = settings.catNames || {};
  for (const k of Object.keys(MOVED)) delete MOVED[k];
  for (const [k, v] of Object.entries(settings.catMoved || {})) if (!KEEP_CATS.includes(k)) MOVED[k] = v;
  const list = BUILTIN.filter(c => !MOVED[c.id]).map(c => ({ ...c, name: names[c.id] || c.name }));
  const custom = (settings.customCats || []).filter(c => !c.deleted && !MOVED[c.id] && c.id && c.name).map(c => ({ id: c.id, name: c.name, type: c.type || 'variabel', custom: true }));
  list.splice(list.findIndex(c => c.id === 'overig'), 0, ...custom);
  CATEGORIES.length = 0; CATEGORIES.push(...list);
}
export const builtinName = id => BUILTIN.find(c => c.id === id)?.name;

export const catById = id => CATEGORIES.find(c => c.id === resolveCat(id)) || CATEGORIES.find(c => c.id === 'overig');

// Standaardregels: [categorie, patroon op naam + mededelingen]
const DEFAULT_RULES = [
  ['sparen', /spaarrekening|groei groter|oranje spaar|afronding/],
  ['wonen', /hypothe|termijnbetaling hy|huur|vve |woonlasten/],
  ['energie', /energie|eneco|vattenfall|essent|greenchoice|budget energie|water n\.?v|brabant water|vitens|evides|dunea/],
  ['verzekering', /verzeker|fbto|allianz|centraal beheer|nationale.nederlanden|interpolis|ohra|zilveren kruis|cz |menzis|vgz|asr |anwb|independer|unive|aegon/],
  ['abonnement', /odido|kpn|t-mobile|vodafone|ziggo|netflix|spotify|disney|videoland|hbo|apple\.com|google play|youtube/],
  ['kinderen', /bso|kinderopvang|kdv|school|flekss/],
  ['belasting', /rente ing|rood staan|kosten betaalpakket|belastingdienst.*apeldoorn|gemeente|waterschap|gemeenschappelijke regeling|duo|cjib/],
  ['toeslag', /belastingdienst|toeslag|svb|sociale verzekeringsbank/],
  ['boodschappen', /albert heijn|\bah |lidl|jumbo|aldi|plus |dirk|picnic|coop |spar |vomar|hoogvliet|ekoplaza|isoma|slager|bakker|kaas|groente|markt/],
  ['verzorging', /kruidvat|etos|trekpleister|da drogist|apotheek|haarmode|kapper/],
  ['vervoer', /shell|esso|\bbp\b|tango|tinq|total|\bok |ixxi|ns |ov-chipkaart|q-park|parkeer|kwikfit|garage|lease|anwb wegenwacht/],
  ['genieten', /restaurant|cafe|café|brasserie|bistro|thuisbezorgd|uber.?eats|deliveroo|mcdonald|burger|pizza|gall ?& ?gall|gall gall|wijn|ijs|lunch|bar /],
  ['reizen', /airlines|klm|transavia|airbnb|booking\.com|hotel|camping|tui|corendon/],
  ['winkelen', /bol\.com|amazon|zalando|coolblue|klarna|wehkamp|hema|action|primark|h&m|mediamarkt/],
  ['huis', /ikea|hornbach|gamma|praxis|karwei|intratuin|quooker|leen bakker/],
  ['sport', /sport|fitness|basic.?fit|zwembad|vereniging/],
  ['contant', /geldautomaat|geldmaat/],
  ['inkomen', /salaris|loon|uwv|pensioen/],
];

export function textOf(t) {
  return (t.name + ' ' + (t.notes || '')).toLowerCase();
}

// userRules: [{ match: 'albert heijn', category: 'boodschappen' }], gaan voor standaardregels
// Eigen regels: { match: naam, text?: woord in de omschrijving, category }.
// Regels met een woord uit de omschrijving gaan voor regels op alleen de naam.
export function ruleFor(t, userRules = []) {
  const name = (t.name || '').toLowerCase(), notes = (t.notes || '').toLowerCase();
  const hit = r => r.category && (!r.match || name.includes(r.match.toLowerCase()) || (payeeKey(t.name) || name) === r.match);
  return userRules.find(r => r.text && notes.includes(r.text.toLowerCase()) && hit(r)) || userRules.find(r => !r.text && r.match && hit(r)) || null;
}

export function categorize(t, userRules = []) {
  const name = (t.name || '').toLowerCase();
  const r = ruleFor(t, userRules);
  if (r) return { category: resolveCat(r.category), sure: true };
  if (t.roundup) return { category: resolveCat('sparen'), sure: true };
  if (t.kind === 'Geldautomaat') return { category: resolveCat('contant'), sure: true };
  const txt = textOf(t);
  for (const [cat, re] of DEFAULT_RULES) {
    if (re.test(txt)) {
      const c = BUILTIN.find(x => x.id === cat);
      // inkomen-regels alleen voor bijschrijvingen, uitgavenregels alleen voor afschrijvingen
      if (c.type === 'inkomen' && t.amount < 0) continue;
      if (c.type !== 'inkomen' && c.type !== 'sparen' && t.amount > 0) continue;
      return { category: resolveCat(cat), sure: true };
    }
  }
  if (t.amount > 0) return { category: 'inkomen', sure: false };
  return { category: 'overig', sure: false };
}

// Sleutel om een tegenpartij te herkennen (zonder filiaalnummers en plaatsnaam)
export function payeeKey(name) {
  return (name || '').toLowerCase()
    .replace(/\b(nld|nl|bv|b\.v\.?|n\.v\.?|nv)\b/g, '')
    .replace(/\d+/g, '')
    .replace(/[^a-z& ]/g, ' ')
    .split(/\s+/).filter(Boolean).slice(0, 2).join(' ');
}
