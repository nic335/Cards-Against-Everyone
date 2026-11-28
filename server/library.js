// A room's shared card library: every card in the selected packs plus cards made in the room.
// Edits, removals and new cards apply to this room only (packs and community cards are never changed).
// Also tracks who is browsing, viewing, editing or creating, so everyone can watch it live.
const crypto = require('crypto');
const cards = require('./cards');

const MODES = ['browse', 'view', 'edit', 'create'];
const hashText = (s) => crypto.createHash('sha1').update(s).digest('base64url').slice(0, 10);
// Pack cards are keyed by their original text, so keys stay stable if a pack's order changes.
const packKey = (packId, type, text) => `${packId}|${type[0]}|${hashText(text)}`;

class RoomLibrary {
  constructor(room, ErrorClass) {
    this.room = room;
    this.Err = ErrorClass;
    this.edits = new Map(); // key -> { text, pick, by }
    this.removed = new Set(); // pack card keys left out of this room's deck
    this.custom = new Map(); // key -> { key, type, text, pick, by }
    this.locks = new Map(); // key -> playerId currently editing it
    this.presence = new Map(); // playerId -> { mode, key, draft, type }
  }

  requireOn() {
    if (!this.room.settings.cardEditing) throw new this.Err('editing_off');
  }

  nameOf(pid) { return this.room.players.get(pid)?.name || '?'; }

  // ---------- reading ----------
  packCards() {
    const out = [];
    for (const packId of this.room.settings.packs) {
      const c = cards.getPackCards(packId);
      const pack = cards.packName(packId);
      for (const b of c.black) out.push({ key: packKey(packId, 'black', b.text), type: 'black', text: b.text, pick: b.pick || 1, author: b.author, pack, packId });
      for (const w of c.white) out.push({ key: packKey(packId, 'white', w.text), type: 'white', text: w.text, author: w.author, pack, packId });
    }
    return [...new Map(out.map((c) => [c.key, c])).values()];
  }

  view(c) {
    const edit = this.edits.get(c.key);
    return {
      key: c.key, type: c.type, pack: c.pack, author: c.author,
      text: edit ? edit.text : c.text,
      pick: c.type === 'black' ? (edit ? edit.pick : c.pick) : undefined,
      original: edit ? c.text : undefined,
      editedBy: edit ? edit.by : undefined,
      removed: this.removed.has(c.key),
    };
  }

  customView(c) {
    return { key: c.key, type: c.type, text: c.text, pick: c.pick, pack: null, custom: true, author: c.by, editedBy: c.editedBy };
  }

  list() {
    this.requireOn();
    return [...[...this.custom.values()].reverse().map((c) => this.customView(c)), ...this.packCards().map((c) => this.view(c))];
  }

  find(key) {
    if (this.custom.has(key)) return { custom: this.custom.get(key) };
    const base = typeof key === 'string' && this.packCards().find((c) => c.key === key);
    if (!base) throw new this.Err('not_found');
    return { base };
  }

  cardView(key) {
    const f = this.find(key);
    return f.custom ? this.customView(f.custom) : this.view(f.base);
  }

  // Cards for a new game's decks: edits applied, removed cards left out, room-made cards added.
  deckCards() {
    const black = [];
    const white = [];
    const all = this.room.settings.cardEditing
      ? [...this.packCards().filter((c) => !this.removed.has(c.key)).map((c) => this.view(c)), ...[...this.custom.values()].map((c) => this.customView(c))]
      : this.packCards();
    for (const c of all) {
      if (c.type === 'black') black.push({ key: c.key, text: c.text, pick: c.pick || 1, author: c.author });
      else white.push({ key: c.key, text: c.text, author: c.author });
    }
    return { black, white };
  }

  // ---------- presence & locks ----------
  presenceList() {
    return [...this.presence.entries()]
      .filter(([pid]) => this.room.players.has(pid))
      .map(([pid, p]) => ({ playerId: pid, name: this.nameOf(pid), ...p }));
  }

  setPresence(pid, { mode, key, draft, type } = {}) {
    this.requireOn();
    if (!mode) { this.leave(pid); return; }
    if (!MODES.includes(mode)) throw new this.Err('invalid');
    const entry = { mode, key: null, draft: undefined, type: undefined };
    if (mode === 'view' || mode === 'edit') {
      this.find(key);
      entry.key = key;
    }
    if (mode === 'edit' && this.locks.get(key) !== pid) entry.mode = 'view';
    if (entry.mode === 'edit' || mode === 'create') entry.draft = String(draft ?? '').slice(0, cards.MAX_TEXT);
    if (mode === 'create') entry.type = type === 'black' ? 'black' : 'white';
    // Moving away from a card releases its lock.
    for (const [k, owner] of this.locks) if (owner === pid && !(entry.mode === 'edit' && entry.key === k)) this.locks.delete(k);
    this.presence.set(pid, entry);
  }

  startEdit(pid, key) {
    this.requireOn();
    this.find(key);
    const owner = this.locks.get(key);
    if (owner && owner !== pid && this.room.players.get(owner)?.connected) throw new this.Err('card_locked');
    for (const [k, o] of this.locks) if (o === pid) this.locks.delete(k);
    this.locks.set(key, pid);
    const text = this.cardView(key).text;
    this.presence.set(pid, { mode: 'edit', key, draft: text });
  }

  leave(pid) {
    this.presence.delete(pid);
    for (const [k, o] of this.locks) if (o === pid) this.locks.delete(k);
  }

  // ---------- changes ----------
  save(pid, key, raw) {
    this.requireOn();
    const owner = this.locks.get(key);
    if (owner && owner !== pid) throw new this.Err('card_locked');
    const f = this.find(key);
    const type = f.custom ? f.custom.type : f.base.type;
    const { text, pick } = cards.cleanCardText(type, raw);
    const by = this.nameOf(pid);
    if (f.custom) Object.assign(f.custom, { text, pick, editedBy: by });
    else if (text === f.base.text) this.edits.delete(key);
    else this.edits.set(key, { text, pick, by });
    this.locks.delete(key);
    this.presence.set(pid, { mode: 'view', key });
    const card = this.cardView(key);
    this.room.syncDeckCard(card);
    return card;
  }

  create(pid, { type, text: raw }) {
    this.requireOn();
    type = type === 'black' ? 'black' : 'white';
    const { text, pick } = cards.cleanCardText(type, raw);
    if (this.custom.size >= 500) throw new this.Err('too_many_cards');
    const key = `custom|${crypto.randomUUID()}`;
    const c = { key, type, text, pick, by: this.nameOf(pid) };
    this.custom.set(key, c);
    this.presence.set(pid, { mode: 'view', key });
    const card = this.customView(c);
    this.room.syncDeckCard(card);
    return card;
  }

  // Pack cards are left out of the deck (and can be put back); room-made cards are deleted.
  remove(pid, key) {
    this.requireOn();
    const owner = this.locks.get(key);
    if (owner && owner !== pid) throw new this.Err('card_locked');
    const f = this.find(key);
    this.locks.delete(key);
    if (f.custom) {
      this.custom.delete(key);
      for (const [p, e] of this.presence) if (e.key === key) this.presence.set(p, { mode: 'browse', key: null });
      this.room.syncDeckCard({ key, type: f.custom.type, deleted: true });
      return { key, deleted: true };
    }
    this.removed.add(key);
    const card = this.cardView(key);
    this.room.syncDeckCard(card);
    return card;
  }

  restore(pid, key) {
    this.requireOn();
    const f = this.find(key);
    if (f.custom) throw new this.Err('not_found');
    this.removed.delete(key);
    const card = this.cardView(key);
    this.room.syncDeckCard(card);
    return card;
  }
}

module.exports = { RoomLibrary, packKey };
