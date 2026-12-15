const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PACK_DIR = path.join(__dirname, '..', 'data', 'packs');
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const COMMUNITY_FILE = path.join(DATA_DIR, 'community.json');
const CUSTOM_FILE = path.join(DATA_DIR, 'custom-packs.json');
const EDITS_FILE = path.join(DATA_DIR, 'pack-edits.json');
const LANGS = ['en', 'fr'];
const MAX_TEXT = 160;
const MAX_AUTHOR = 24;
const MAX_PACK_NAME = 40;
const MAX_PACK_CARDS = 3000;
const MAX_PACKS_PER_OWNER = 50;

// The card manager (/cards.html) opened by an admin acts as this owner: it may change every custom
// pack and community card. Never taken from a client header (see deviceOf in index.js).
const ADMIN_OWNER = 'admin:all';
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
// Writes are debounced and atomic (a temp file renamed over the old one). flush() writes any
// pending change at once, for when the server is stopped.
const pending = [];
function saver(file, data) {
  let timer = null;
  const write = () => {
    timer = null;
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(data()));
    fs.renameSync(`${file}.tmp`, file);
  };
  pending.push(() => { if (timer) { clearTimeout(timer); write(); } });
  return () => { clearTimeout(timer); timer = setTimeout(write, 300); };
}
const flush = () => pending.forEach((f) => f());
const stats = require('./stats');
const history = require('./history');

// After a card's text changed: its play history follows it, unless the old text is still on a card
// in some pack (then the history stays with that text).
function moveStats(type, oldText, newText) {
  if (oldText.toLowerCase() === newText.toLowerCase()) return;
  const k = oldText.toLowerCase();
  const has = (list) => list.some((c) => (c.type || type) === type && String(c.text).toLowerCase() === k);
  for (const id of packs.keys()) if (has(builtinCards(id))) return;
  for (const p of customPacks) if (has(p.cards)) return;
  if (has(community)) return;
  stats.rename(type, oldText, newText);
  history.rename(type, oldText, newText);
}

const community = readStore(COMMUNITY_FILE, 'cards', 'community cards');
const scheduleSave = saver(COMMUNITY_FILE, () => ({ cards: community }));

// Custom packs: made in the Card Workshop (or imported), owned by the device that made them,
// and selectable in every room's lobby.
// { id, name, lang, author, ownerId, createdAt, cards: [{ id, type, text, pick?, author }],
//   editAll?, editors?: [deviceId], invite?: token }
// Its maker can let others change the cards: everyone (editAll), or the devices that opened its invite link
// (editors). Renaming, deleting and sharing stay with the maker (and the admin).
let customPacks = readStore(CUSTOM_FILE, 'packs', 'custom packs');
const saveCustom = saver(CUSTOM_FILE, () => ({ packs: customPacks }));

// Changes to built-in packs (admin only, from the card manager). The files in data/packs are never
// written: the changes live in $DATA_DIR/pack-edits.json, so they survive updates of the app.
// { [packId]: { add: [{ id, type, text, pick? }], remove: [cardKey], edit: { [cardKey]: newText } } }
// A card key is "type:text in lower case" of the card as shipped, so it still points at the right card
// when an update reorders the pack file.
const packEdits = (() => {
  try { return JSON.parse(fs.readFileSync(EDITS_FILE, 'utf8')).packs || {}; } catch (e) {
    if (e.code !== 'ENOENT') console.error('Could not read pack edits:', e.message);
    return {};
  }
})();
const saveEdits = saver(EDITS_FILE, () => ({ packs: packEdits }));
const cardKey = (type, text) => `${type}:${text.toLowerCase()}`;
const pickOf = (text) => Math.min(3, Math.max(1, blanksIn(text)));
const isAdmin = (who) => who === ADMIN_OWNER;
// The cards as shipped, with ids o0, o1… (their place in the file, black cards first).
function builtinOriginals(p) {
  return [
    ...p.black.map((b) => ({ type: 'black', text: b.text, pick: b.pick || 1 })),
    ...p.white.map((w) => ({ type: 'white', text: typeof w === 'string' ? w : w.text })),
  ].map((c, i) => ({ id: `o${i}`, ...c }));
}
// The cards as they are now: shipped cards minus removed ones, with new texts, plus added cards.
function builtinCards(id) {
  const p = packs.get(id);
  const e = packEdits[id];
  const orig = builtinOriginals(p);
  if (!e) return orig;
  const removed = new Set(e.remove || []);
  const out = [];
  for (const c of orig) {
    const k = cardKey(c.type, c.text);
    if (removed.has(k)) continue;
    const text = e.edit?.[k];
    out.push(text ? { ...c, text, ...(c.type === 'black' ? { pick: pickOf(text) } : {}) } : c);
  }
  return out.concat((e.add || []).map((c) => ({ ...c })));
}
const builtinEdited = (id) => !!packEdits[id];
function editsFor(id, who) {
  if (!packs.has(id)) throw new Error('not_found');
  if (!isAdmin(who)) throw new Error('forbidden');
  packEdits[id] ||= {};
  const e = packEdits[id];
  e.add ||= []; e.remove ||= []; e.edit ||= {};
  return e;
}
function tidyEdits(id) {
  const e = packEdits[id];
  if (e && !e.add.length && !e.remove.length && !Object.keys(e.edit).length) delete packEdits[id];
  saveEdits();
}
// Puts a built-in pack back as shipped.
function resetBuiltin(id, who) {
  editsFor(id, who);
  delete packEdits[id];
  saveEdits();
}

const communityPackId = (lang) => `community-${lang}`;

const isOwner = (p, who) => !!who && (p.ownerId === who || who === ADMIN_OWNER);
const canEditPack = (p, who) => isOwner(p, who) || (!!who && (!!p.editAll || (p.editors || []).includes(who)));
const customSummary = (p, viewerId) => {
  const mine = isOwner(p, viewerId);
  return {
    id: p.id, name: p.name, lang: p.lang, custom: true, author: p.author, mine, canEdit: canEditPack(p, viewerId),
    editAll: !!p.editAll, editors: (p.editors || []).length, ...(mine ? { invite: p.invite || '' } : {}),
    black: p.cards.filter((c) => c.type === 'black').length, white: p.cards.filter((c) => c.type === 'white').length,
  };
};

function listPacks(viewerId) {
  const list = [...packs.values()].map((p) => {
    const cards = builtinEdited(p.id) ? builtinCards(p.id) : null;
    return {
      id: p.id, name: p.name, lang: p.lang, official: p.official, builtin: true, edited: !!cards, mine: isAdmin(viewerId),
      black: cards ? cards.filter((c) => c.type === 'black').length : p.black.length,
      white: cards ? cards.filter((c) => c.type === 'white').length : p.white.length,
    };
  });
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
  if (!packs.has(id)) return { black: [], white: [] };
  const cards = builtinCards(id);
  return {
    black: cards.filter((c) => c.type === 'black').map((c) => ({ text: c.text, pick: c.pick || 1, author: c.author })),
    white: cards.filter((c) => c.type === 'white').map((c) => ({ text: c.text, author: c.author })),
  };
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
  if (type === 'black' && blanksIn(text) < 1) throw new Error('needs_blank');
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
  if (community[i].authorId !== authorId && authorId !== ADMIN_OWNER) throw new Error('forbidden');
  community.splice(i, 1);
  scheduleSave();
}

// New text for a community card (its author, or the admin's card manager).
function editCommunityCard(id, text, authorId, newType) {
  const c = community.find((x) => x.id === id);
  if (!c) throw new Error('not_found');
  if (c.authorId !== authorId && authorId !== ADMIN_OWNER) throw new Error('forbidden');
  const { type, clean } = cleanEdit(c, text, newType);
  if (community.some((x) => x !== c && x.type === type && x.lang === c.lang && x.text.toLowerCase() === clean.text.toLowerCase())) throw new Error('duplicate');
  const old = c.text;
  const turned = type !== c.type;
  Object.assign(c, { type }, clean);
  if (c.pick === undefined) delete c.pick;
  scheduleSave();
  if (!turned) moveStats(c.type, old, c.text);
  return publicCard(c, authorId);
}

// Several community cards at once (your own, or any of them from the admin's card manager).
function deleteCommunityCards(ids, authorId) {
  const set = new Set(Array.isArray(ids) ? ids.map(String) : []);
  const before = community.length;
  for (let i = community.length - 1; i >= 0; i--) {
    const c = community[i];
    if (set.has(c.id) && (c.authorId === authorId || authorId === ADMIN_OWNER)) community.splice(i, 1);
  }
  scheduleSave();
  return { removed: before - community.length };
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
  if (!ownerId || (p.ownerId !== ownerId && ownerId !== ADMIN_OWNER)) throw new Error('forbidden');
  return p;
}
// A pack whose cards `who` may change (its maker, its editors, everyone when shared with all, the admin).
function editPack(id, who) {
  const p = findCustom(id);
  if (!p) throw new Error('not_found');
  if (!canEditPack(p, who)) throw new Error('forbidden');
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

function updatePack(id, { name, lang, editAll }, ownerId) {
  const p = ownPack(id, ownerId);
  if (lang !== undefined && !LANGS.includes(lang)) throw new Error('invalid_lang');
  if (name !== undefined) p.name = cleanPackName(name);
  if (lang !== undefined) p.lang = lang;
  if (editAll !== undefined) p.editAll = !!editAll;
  saveCustom();
  return customSummary(p, ownerId);
}

// Sharing (the maker only): a new invite link (the old one stops working), opening one, and taking
// every right back.
function makeInvite(id, ownerId) {
  const p = ownPack(id, ownerId);
  p.invite = crypto.randomBytes(9).toString('base64url');
  saveCustom();
  return customSummary(p, ownerId);
}
function joinInvite(id, token, who) {
  checkOwner(who);
  const p = findCustom(id);
  if (!p) throw new Error('not_found');
  if (!isOwner(p, who)) {
    if (!p.invite || typeof token !== 'string' || token !== p.invite) throw new Error('bad_invite');
    p.editors ||= [];
    if (!p.editors.includes(who)) p.editors.push(who);
    saveCustom();
  }
  return customSummary(p, who);
}
function stopSharing(id, ownerId) {
  const p = ownPack(id, ownerId);
  p.editAll = false;
  p.editors = [];
  p.invite = '';
  saveCustom();
  return customSummary(p, ownerId);
}

function deletePack(id, ownerId) {
  const p = ownPack(id, ownerId);
  customPacks = customPacks.filter((x) => x !== p);
  saveCustom();
}

// ---------- cards in a pack you may change ----------
// Custom packs: their owner (or the admin). Built-in packs: the admin only (see packEdits above).
// Community cards are changed with the community functions; they can only be a source here.
const summaryOf = (id, viewerId) => listPacks(viewerId).find((p) => p.id === id) || null;
function checkWritable(id, who) {
  if (packs.has(id)) editsFor(id, who);
  else editPack(id, who);
}

// Adds cards ({ id?, type, text, author? }) to a custom or built-in pack. Repeats and invalid cards
// are skipped. taken: the ids of the given cards that are now in the pack (added, or already there).
function addCards(id, list, who, { needBlank = true } = {}) {
  const builtin = packs.has(id);
  const e = builtin ? editsFor(id, who) : null;
  const p = builtin ? null : editPack(id, who);
  const keys = new Set((builtin ? builtinCards(id) : p.cards).map((c) => cardKey(c.type, c.text)));
  const added = [];
  const taken = new Set();
  let skipped = 0;
  let full = false;
  for (const c of list) {
    const type = c.type === 'black' ? 'black' : 'white';
    let clean;
    try { clean = cleanCardText(type, c.text); } catch { skipped++; continue; }
    if (needBlank && type === 'black' && blanksIn(clean.text) < 1) { skipped++; continue; }
    const k = cardKey(type, clean.text);
    if (keys.has(k)) { skipped++; if (c.id !== undefined) taken.add(String(c.id)); continue; }
    if (keys.size >= MAX_PACK_CARDS) { skipped++; full = true; continue; }
    const author = cleanAuthor(c.author) || (builtin ? '' : p.author);
    const card = { id: crypto.randomUUID(), type, ...clean, ...(author ? { author } : {}) };
    (builtin ? e.add : p.cards).push(card);
    keys.add(k);
    added.push(card);
    if (c.id !== undefined) taken.add(String(c.id));
  }
  if (builtin) tidyEdits(id); else saveCustom();
  return { added, skipped, taken, full };
}

// Removes cards by id from a custom or built-in pack, or (admin, or their author) from the community.
function removeCards(id, ids, who) {
  const set = new Set((Array.isArray(ids) ? ids : []).map(String));
  if (/^community-/.test(id)) return deleteCommunityCards([...set], who).removed;
  if (packs.has(id)) {
    const e = editsFor(id, who);
    const orig = builtinOriginals(packs.get(id));
    let n = 0;
    for (const c of builtinCards(id)) {
      if (!set.has(String(c.id))) continue;
      n++;
      if (c.id.startsWith('o')) {
        const o = orig[Number(c.id.slice(1))];
        const k = cardKey(o.type, o.text);
        if (!e.remove.includes(k)) e.remove.push(k);
        delete e.edit[k];
      } else e.add = e.add.filter((x) => x.id !== c.id);
    }
    tidyEdits(id);
    return n;
  }
  const p = editPack(id, who);
  const before = p.cards.length;
  p.cards = p.cards.filter((c) => !set.has(String(c.id)));
  saveCustom();
  return before - p.cards.length;
}

function addPackCard(id, { type, text, author }, ownerId) {
  checkWritable(id, ownerId);
  type = type === 'black' ? 'black' : 'white';
  const clean = cleanCardText(type, text);
  // Cards written in the Workshop need a blank to fill (imports keep the packs' question cards).
  if (type === 'black' && blanksIn(clean.text) < 1) throw new Error('needs_blank');
  const r = addCards(id, [{ type, text: clean.text, author }], ownerId);
  if (!r.added.length) throw new Error(r.full ? 'pack_full' : 'duplicate');
  return r.added[0];
}

// Many cards at once (one per line in the card manager). Invalid and repeated lines are skipped.
function addPackCards(id, { type, lines, author }, ownerId) {
  const list = (Array.isArray(lines) ? lines : []).slice(0, MAX_PACK_CARDS).map((text) => ({ type, text: String(text ?? ''), author }));
  const r = addCards(id, list, ownerId);
  return { added: r.added, skipped: r.skipped, pack: summaryOf(id, ownerId) };
}

function removePackCard(id, cardId, ownerId) {
  if (!removeCards(id, [cardId], ownerId)) throw new Error('not_found');
}

// Several cards out of a pack at once. Returns how many were removed.
function removePackCards(id, cardIds, ownerId) {
  const removed = removeCards(id, cardIds, ownerId);
  return { removed, pack: summaryOf(id, ownerId) };
}

// New text for a card (same rules as writing one in the Workshop).
// The text (and type) a card is changed to. A prompt (black) needs a blank; an answer (white) may not
// have one when it is turned from a prompt into an answer.
function cleanEdit(card, text, newType) {
  const type = newType === 'black' || newType === 'white' ? newType : card.type;
  const clean = cleanCardText(type, text ?? card.text);
  if (type === 'black' && blanksIn(clean.text) < 1) throw new Error('needs_blank');
  if (type === 'white' && type !== card.type && blanksIn(clean.text) > 0) throw new Error('answer_blank');
  return { type, clean: type === 'white' ? { text: clean.text, pick: undefined } : clean };
}

// Changes a card's text, and its type when `type` is given (prompt <-> answer).
function editPackCard(id, cardId, text, ownerId, newType) {
  if (packs.has(id)) {
    const e = editsFor(id, ownerId);
    const cards = builtinCards(id);
    const card = cards.find((c) => String(c.id) === String(cardId));
    if (!card) throw new Error('not_found');
    const { type, clean } = cleanEdit(card, text, newType);
    if (cards.some((c) => c !== card && sameCard(c, type, clean.text))) throw new Error('duplicate');
    if (type !== card.type) {
      // A shipped card can't change type in the overlay: it is removed and added back as the new type.
      let out;
      if (card.id.startsWith('o')) {
        const o = builtinOriginals(packs.get(id))[Number(card.id.slice(1))];
        const k = cardKey(o.type, o.text);
        delete e.edit[k];
        if (!e.remove.includes(k)) e.remove.push(k);
        out = { id: crypto.randomUUID(), type, ...clean };
        if (out.pick === undefined) delete out.pick;
        e.add.push(out);
      } else {
        out = e.add.find((x) => x.id === card.id);
        Object.assign(out, { type }, clean);
        if (out.pick === undefined) delete out.pick;
      }
      tidyEdits(id);
      return { id: out.id, type, text: out.text, pick: out.pick, author: out.author };
    }
    if (card.id.startsWith('o')) {
      const o = builtinOriginals(packs.get(id))[Number(card.id.slice(1))];
      const k = cardKey(o.type, o.text);
      if (clean.text === o.text) delete e.edit[k]; else e.edit[k] = clean.text;
    } else Object.assign(e.add.find((x) => x.id === card.id), clean);
    tidyEdits(id);
    moveStats(card.type, card.text, clean.text);
    return { id: card.id, type: card.type, ...clean, author: card.author };
  }
  const p = editPack(id, ownerId);
  const card = p.cards.find((c) => c.id === cardId);
  if (!card) throw new Error('not_found');
  const { type, clean } = cleanEdit(card, text, newType);
  if (p.cards.some((c) => c !== card && sameCard(c, type, clean.text))) throw new Error('duplicate');
  const old = card.text;
  const turned = type !== card.type;
  Object.assign(card, { type }, clean);
  if (card.pick === undefined) delete card.pick;
  saveCustom();
  if (!turned) moveStats(card.type, old, card.text);
  return { id: card.id, type: card.type, text: card.text, pick: card.pick, author: card.author };
}

// Copies cards into a pack you may change from any pack (custom, community or built-in), or moves them
// out of a pack you may change. Cards are picked by the ids getPack gives them. Cards already in the
// target are skipped; when moving, they still leave the source.
function transferCards({ from, to, cardIds, move }, ownerId) {
  if (from === to) throw new Error('invalid');
  checkWritable(to, ownerId);
  if (move) {
    if (/^community-/.test(from)) { if (!isAdmin(ownerId)) throw new Error('forbidden'); } else checkWritable(from, ownerId);
  }
  const ids = new Set(Array.isArray(cardIds) ? cardIds.map(String) : []);
  const picked = getPack(from, ownerId).cards.filter((c) => ids.has(String(c.id)));
  const r = addCards(to, picked, ownerId, { needBlank: false });
  const moved = move ? removeCards(from, [...r.taken], ownerId) : 0;
  return { added: r.added.length, skipped: r.skipped, moved, target: summaryOf(to, ownerId), source: summaryOf(from, ownerId) };
}

// Any pack with its cards, for the pack viewer. Every card has an id: its own in a custom pack,
// its position otherwise (enough to pick cards to copy).
function getPack(id, viewerId) {
  const custom = findCustom(id);
  if (custom) {
    return { ...customSummary(custom, viewerId), cards: custom.cards.map((c) => ({ id: c.id, type: c.type, text: c.text, pick: c.pick, author: c.author })) };
  }
  const summary = summaryOf(id, viewerId);
  if (!summary) throw new Error('not_found');
  // Community cards keep their own ids, so the card manager can edit and remove them.
  const m = /^community-(\w+)$/.exec(id);
  if (m) {
    const mine = (c) => !!viewerId && (c.authorId === viewerId || viewerId === ADMIN_OWNER);
    return {
      ...summary,
      cards: community.filter((c) => c.lang === m[1]).map((c) => ({ id: c.id, type: c.type, text: c.text, pick: c.pick, author: c.author, mine: mine(c) })),
    };
  }
  // Built-in cards: o0, o1… as shipped, their own ids when the admin added them.
  return { ...summary, cards: builtinCards(id) };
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

// Blank cards written during a game end up in "Improvisation", one pack per language, once their round
// is judged. It is a custom pack owned by the admin that everyone with Workshop access may tidy up
// (editAll); it is made again with the next written card if it gets deleted. Repeats are skipped.
const IMPROV_NAME = 'Improvisation';
const improvPackId = (lang) => `custom-improv-${lang}`;
let onImprovised = () => {};
function saveImprovised(lang, list) {
  if (!LANGS.includes(lang) || !Array.isArray(list) || !list.length) return [];
  const id = improvPackId(lang);
  let p = findCustom(id);
  if (!p) {
    p = { id, name: IMPROV_NAME, lang, author: IMPROV_NAME, ownerId: ADMIN_OWNER, createdAt: Date.now(), editAll: true, cards: [] };
    customPacks.push(p);
  }
  const { added } = addCards(id, list.map((c) => ({ type: 'white', text: String(c.text ?? ''), author: c.author })), ADMIN_OWNER);
  if (added.length) onImprovised(id);
  return added;
}

const packName = (id) => packs.get(id)?.name || findCustom(id)?.name || (id === 'community-fr' ? 'Cartes de la communauté' : 'Community Cards');

module.exports = {
  LANGS, MAX_TEXT, ADMIN_OWNER, resetBuiltin, makeInvite, joinInvite, stopSharing, editCommunityCard, deleteCommunityCards, addPackCards, listPacks, getPackCards, communityPackId, addCommunityCard, listCommunity, deleteCommunityCard, toggleLike,
  cleanCardText, packName, flush, createPack, updatePack, deletePack, addPackCard, removePackCard, removePackCards, editPackCard,
  transferCards, getPack, exportPack, importPack, saveImprovised, improvPackId,
  setOnImprovised: (fn) => { onImprovised = fn; },
  hasPack: (id) => packs.has(id) || /^community-(en|fr)$/.test(id) || !!findCustom(id),
};
