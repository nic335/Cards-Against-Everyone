const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PACK_DIR = path.join(__dirname, '..', 'data', 'packs');
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const COMMUNITY_FILE = path.join(DATA_DIR, 'community.json');
const LANGS = ['en', 'fr'];
const MAX_TEXT = 160;
const MAX_AUTHOR = 24;

const packs = new Map();
for (const file of fs.readdirSync(PACK_DIR).filter((f) => f.endsWith('.json')).sort()) {
  const p = JSON.parse(fs.readFileSync(path.join(PACK_DIR, file), 'utf8'));
  packs.set(p.id, p);
}

let community = [];
try {
  community = JSON.parse(fs.readFileSync(COMMUNITY_FILE, 'utf8')).cards || [];
} catch (e) {
  if (e.code !== 'ENOENT') console.error('Could not read community cards:', e.message);
}

let saveTimer = null;
function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = `${COMMUNITY_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ cards: community }));
    fs.renameSync(tmp, COMMUNITY_FILE);
  }, 300);
}

const communityPackId = (lang) => `community-${lang}`;

function listPacks() {
  const list = [...packs.values()].map((p) => ({
    id: p.id, name: p.name, lang: p.lang, official: p.official, black: p.black.length, white: p.white.length,
  }));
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
  const m = /^community-(\w+)$/.exec(id);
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

const packName = (id) => (packs.get(id)?.name) || (id === 'community-fr' ? 'Cartes de la communauté' : 'Community Cards');

module.exports = {
  LANGS, MAX_TEXT, listPacks, getPackCards, communityPackId, addCommunityCard, listCommunity, deleteCommunityCard, toggleLike,
  cleanCardText, packName,
  hasPack: (id) => packs.has(id) || /^community-(en|fr)$/.test(id),
};
