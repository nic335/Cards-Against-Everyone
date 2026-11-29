const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PACK_DIR = path.join(__dirname, '..', 'data', 'packs');
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const COMMUNITY_FILE = path.join(DATA_DIR, 'community.json');
const CUSTOM_FILE = path.join(DATA_DIR, 'custom-packs.json');
const LANGS = ['en', 'fr'];
const MAX_TEXT = 160;
const MAX_AUTHOR = 24;
const MAX_PACK_NAME = 40;
const MAX_PACK_CARDS = 3000;
const MAX_PACKS_PER_OWNER = 50;

const packs = new Map();
for (const file of fs.readdirSync(PACK_DIR).filter((f) => f.endsWith('.json')).sort()) {
  const p = JSON.parse(fs.readFileSync(path.join(PACK_DIR, file), 'utf8'));
  packs.set(p.id, p);
}

function readStore(file, key, label) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))[key] || [];
  } catch (e) {
    if (e.code !== 'ENOENT') console.error(`Could not read ${label}:`, e.message);
    return [];
  }
}
// Writes are debounced and atomic (a temp file renamed over the old one).
function saver(file, data) {
  let timer = null;
  return () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.writeFileSync(`${file}.tmp`, JSON.stringify(data()));
      fs.renameSync(`${file}.tmp`, file);
    }, 300);
  };
}

const community = readStore(COMMUNITY_FILE, 'cards', 'community cards');
const scheduleSave = saver(COMMUNITY_FILE, () => ({ cards: community }));

// Custom packs: made in the Card Workshop (or imported), owned by the device that made them,
// and selectable in every room's lobby.
// { id, name, lang, author, ownerId, createdAt, cards: [{ id, type, text, pick?, author }] }
let customPacks = readStore(CUSTOM_FILE, 'packs', 'custom packs');
const saveCustom = saver(CUSTOM_FILE, () => ({ packs: customPacks }));

const communityPackId = (lang) => `community-${lang}`;

const customSummary = (p, viewerId) => ({
  id: p.id, name: p.name, lang: p.lang, custom: true, author: p.author, mine: !!viewerId && p.ownerId === viewerId,
  black: p.cards.filter((c) => c.type === 'black').length, white: p.cards.filter((c) => c.type === 'white').length,
});

function listPacks(viewerId) {
  const list = [...packs.values()].map((p) => ({
    id: p.id, name: p.name, lang: p.lang, official: p.official, black: p.black.length, white: p.white.length,
  }));
  list.unshift(...[...customPacks].sort((a, b) => a.name.localeCompare(b.name)).map((p) => customSummary(p, viewerId)));
  for (const lang of LANGS) {
    const cards = community.filter((c) => c.lang === lang);
    list.unshift({
      id: communityPackId(lang), name: lang === 'fr' ? 'Cartes de la communauté' : 'Community Cards', lang,
      community: true, black: cards.filter((c) => c.type === 'black').length, white: cards.filter((c) => c.type === 'white').length,
    });
  }
  return list;
}

function getPackCards(id) {
  const custom = findCustom(id);
  if (custom) {
    return {
      black: custom.cards.filter((c) => c.type === 'black').map((c) => ({ text: c.text, pick: c.pick, author: c.author })),
      white: custom.cards.filter((c) => c.type === 'white').map((c) => ({ text: c.text, author: c.author })),
    };
  }
  const m =/^community-(\w+)$/.exec(id);
  if (m) {
    const cards = community.filter((c) => c.lang === m[1]);
    return {
      black: cards.filter((c) => c.type === 'black').map((c) => ({ text: c.text, pick: c.pick, author: c.author })),
      white: cards.filter((c) => c.type === 'white').map((c) => ({ text: c.text, author: c.author })),
    };
  }
  const p = packs.get(id);
  if (!p) return { black: [], white: [] };
  return { black: p.black, white: p.white.map((text) => ({ text })) };
}

const normalize = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const blanksIn = (text) => (text.match(/_+/g) || []).length;

function addCommunityCard({ type, text, lang, author, authorId }) {
  type = type === 'black' ? 'black' : 'white';
  text = normalize(text).replace(/_{2,}/g, '_');
  author = normalize(author).slice(0, MAX_AUTHOR) || 'Anonymous';
  if (!LANGS.includes(lang)) throw new Error('invalid_lang');
  if (!text || text.length > MAX_TEXT) throw new Error('invalid_text');
  if (typeof authorId !== 'string' || authorId.length < 8 || authorId.length > 64) throw new Error('invalid_author');
  const pick = type === 'black' ? Math.min(3, Math.max(1, blanksIn(text))) : undefined;
  if (type === 'black' && blanksIn(text) > 3) throw new Error('too_many_blanks');
  const key = text.toLowerCase();
  if (community.some((c) => c.type === type && c.lang === lang && c.text.toLowerCase() === key)) throw new Error('duplicate');
  const card = { id: crypto.randomUUID(), type, text, pick, lang, author, authorId, likes: [], createdAt: Date.now() };
  community.push(card);
  scheduleSave();
  return publicCard(card);
}

function publicCard(c, viewerId) {
  return {
    id: c.id, type: c.type, text: c.text, pick: c.pick, lang: c.lang, author: c.author, createdAt: c.createdAt,
    likes: c.likes.length, liked: viewerId ? c.likes.includes(viewerId) : false, mine: viewerId ? c.authorId === viewerId : false,
  };
}

function listCommunity({ lang, type, viewerId }) {
  return community
    .filter((c) => (!lang || c.lang === lang) && (!type || c.type === type))
    .map((c) => publicCard(c, viewerId))
    .sort((a, b) => b.createdAt - a.createdAt);
}

function deleteCommunityCard(id, authorId) {
  const i = community.findIndex((c) => c.id === id);
  if (i < 0) throw new Error('not_found');
  if (community[i].authorId !== authorId) throw new Error('forbidden');
  community.splice(i, 1);
  scheduleSave();
}

function toggleLike(id, viewerId) {
  const c = community.find((x) => x.id === id);
  if (!c) throw new Error('not_found');
  if (typeof viewerId !== 'string' || viewerId.length < 8) throw new Error('invalid_author');
  const i = c.likes.indexOf(viewerId);
  if (i < 0) c.likes.push(viewerId); else c.likes.splice(i, 1);
  scheduleSave();
  return publicCard(c, viewerId);
}

// Validates card text the same way the Workshop does. Returns { text, pick } (pick only for black cards).
function cleanCardText(type, raw) {
  const text = normalize(raw).replace(/_{2,}/g, '_');
  if (!text || text.length > MAX_TEXT) throw new Error('invalid_text');
  if (type !== 'black') return { text };
  if (blanksIn(text) > 3) throw new Error('too_many_blanks');
  return { text, pick: Math.min(3, Math.max(1, blanksIn(text))) };
}

// ---------- custom packs ----------
const findCustom = (id) => (typeof id === 'string' && id.startsWith('custom-') ? customPacks.find((p) => p.id === id) : undefined);
function ownPack(id, ownerId) {
  const p = findCustom(id);
  if (!p) throw new Error('not_found');
  if (!ownerId || p.ownerId !== ownerId) throw new Error('forbidden');
  return p;
}
function checkOwner(ownerId) {
  if (typeof ownerId !== 'string' || ownerId.length < 8 || ownerId.length > 64) throw new Error('invalid_author');
}
function cleanPackName(raw) {
  const name = normalize(raw).slice(0, MAX_PACK_NAME);
  if (!name) throw new Error('invalid_name');
  return name;
}
const cleanAuthor = (raw) => normalize(raw).slice(0, MAX_AUTHOR);
const sameCard = (a, type, text) => a.type === type && a.text.toLowerCase() === text.toLowerCase();

function createPack({ name, lang, author, ownerId }) {
  checkOwner(ownerId);
  if (!LANGS.includes(lang)) throw new Error('invalid_lang');
  if (customPacks.filter((p) => p.ownerId === ownerId).length >= MAX_PACKS_PER_OWNER) throw new Error('too_many_packs');
  const pack = {
    id: `custom-${crypto.randomBytes(5).toString('hex')}`, name: cleanPackName(name), lang,
    author: cleanAuthor(author) || 'Anonymous', ownerId, createdAt: Date.now(), cards: [],
  };
  customPacks.push(pack);
  saveCustom();
  return customSummary(pack, ownerId);
}

function updatePack(id, { name, lang }, ownerId) {
  const p = ownPack(id, ownerId);
  if (lang !== undefined && !LANGS.includes(lang)) throw new Error('invalid_lang');
  if (name !== undefined) p.name = cleanPackName(name);
  if (lang !== undefined) p.lang = lang;
  saveCustom();
  return customSummary(p, ownerId);
}

function deletePack(id, ownerId) {
  const p = ownPack(id, ownerId);
  customPacks = customPacks.filter((x) => x !== p);
  saveCustom();
}

function addPackCard(id, { type, text, author }, ownerId) {
  const p = ownPack(id, ownerId);
  type = type === 'black' ? 'black' : 'white';
  const clean = cleanCardText(type, text);
  if (p.cards.some((c) => sameCard(c, type, clean.text))) throw new Error('duplicate');
  if (p.cards.length >= MAX_PACK_CARDS) throw new Error('pack_full');
  const card = { id: crypto.randomUUID(), type, ...clean, author: cleanAuthor(author) || p.author };
  p.cards.push(card);
  saveCustom();
  return card;
}

function removePackCard(id, cardId, ownerId) {
  const p = ownPack(id, ownerId);
  const i = p.cards.findIndex((c) => c.id === cardId);
  if (i < 0) throw new Error('not_found');
  p.cards.splice(i, 1);
  saveCustom();
}

// Any pack with its cards, for the pack viewer. Custom pack cards carry their id (to remove them).
function getPack(id, viewerId) {
  const custom = findCustom(id);
  if (custom) {
    return { ...customSummary(custom, viewerId), cards: custom.cards.map((c) => ({ id: c.id, type: c.type, text: c.text, pick: c.pick, author: c.author })) };
  }
  const summary = listPacks().find((p) => p.id === id);
  if (!summary) throw new Error('not_found');
  const c = getPackCards(id);
  return {
    ...summary,
    cards: [
      ...c.black.map((b) => ({ type: 'black', text: b.text, pick: b.pick || 1, author: b.author })),
      ...c.white.map((w) => ({ type: 'white', text: w.text, author: w.author })),
    ],
  };
}

// Exports use the same layout as data/packs/*.json, so a file can be imported here
// or dropped straight into data/packs.
function exportPack(id) {
  const p = getPack(id);
  return {
    id: p.id, name: p.name, lang: p.lang, official: false, source: 'Cards Against Everyone',
    black: p.cards.filter((c) => c.type === 'black').map((c) => ({ text: c.text, pick: c.pick || 1 })),
    white: p.cards.filter((c) => c.type === 'white').map((c) => c.text),
  };
}

// Makes a new pack, owned by ownerId, from an exported file. Invalid and repeated cards are skipped.
function importPack(data, { author, ownerId }) {
  if (!data || typeof data !== 'object' || (!Array.isArray(data.black) && !Array.isArray(data.white))) throw new Error('invalid_pack');
  checkOwner(ownerId);
  const cards = [];
  let skipped = 0;
  const take = (type, item) => {
    const raw = typeof item === 'string' ? item : item?.text;
    if (typeof raw !== 'string' || cards.length >= MAX_PACK_CARDS) { skipped++; return; }
    let clean;
    try { clean = cleanCardText(type, raw); } catch { skipped++; return; }
    if (cards.some((c) => sameCard(c, type, clean.text))) { skipped++; return; }
    const by = item && typeof item === 'object' ? cleanAuthor(item.author) : '';
    cards.push({ id: crypto.randomUUID(), type, ...clean, author: by });
  };
  (Array.isArray(data.black) ? data.black : []).forEach((b) => take('black', b));
  (Array.isArray(data.white) ? data.white : []).forEach((w) => take('white', w));
  if (!cards.length) throw new Error('invalid_pack');
  const lang = LANGS.includes(data.lang) ? data.lang : 'en';
  const { id } = createPack({ name: normalize(data.name) || 'Imported pack', lang, author, ownerId });
  const pack = findCustom(id);
  pack.cards = cards.map((c) => ({ ...c, author: c.author || pack.author }));
  saveCustom();
  return { pack: customSummary(pack, ownerId), added: cards.length, skipped };
}

const packName = (id) => packs.get(id)?.name || findCustom(id)?.name || (id === 'community-fr' ? 'Cartes de la communauté' : 'Community Cards');

module.exports = {
  LANGS, MAX_TEXT, listPacks, getPackCards, communityPackId, addCommunityCard, listCommunity, deleteCommunityCard, toggleLike,
  cleanCardText, packName, createPack, updatePack, deletePack, addPackCard, removePackCard, getPack, exportPack, importPack,
  hasPack: (id) => packs.has(id) || /^community-(en|fr)$/.test(id) || !!findCustom(id),
};
