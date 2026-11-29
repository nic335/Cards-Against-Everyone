const { test, before, after, afterEach } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { io } = require('socket.io-client');

const PORT = 3999;
const URL = `http://localhost:${PORT}`;
let server;
let dataDir;

before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cae-'));
  server = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'index.js')], {
    env: { ...process.env, PORT, DATA_DIR: dataDir }, stdio: ['ignore', 'pipe', 'inherit'],
  });
  await new Promise((resolve) => server.stdout.on('data', (d) => { if (String(d).includes('running')) resolve(); }));
});

const sockets = [];
afterEach(() => { sockets.splice(0).forEach((s) => s.disconnect()); });
after(() => { server.kill(); fs.rmSync(dataDir, { recursive: true, force: true }); });

function client() {
  const s = io(URL, { transports: ['websocket'], forceNew: true });
  sockets.push(s);
  s.state = null;
  s.on('state', (st) => { s.state = st; });
  s.call = (ev, payload = {}) => new Promise((res) => s.emit(ev, payload, res));
  return s;
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 3000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (fn()) return; await wait(20); }
  throw new Error('timeout');
}

test('community cards API: create, list, like, delete', async () => {
  const headers = { 'content-type': 'application/json', 'x-device-id': 'device-abcdef123' };
  const res = await fetch(`${URL}/api/community`, { method: 'POST', headers, body: JSON.stringify({ type: 'black', text: 'Test _ and __.', lang: 'en', author: 'Tester' }) });
  assert.strictEqual(res.status, 201);
  const card = await res.json();
  assert.strictEqual(card.pick, 2);
  assert.strictEqual(card.text, 'Test _ and _.');
  const dup = await fetch(`${URL}/api/community`, { method: 'POST', headers, body: JSON.stringify({ type: 'black', text: 'test _ and _.', lang: 'en' }) });
  assert.strictEqual(dup.status, 400);
  const liked = await (await fetch(`${URL}/api/community/${card.id}/like`, { method: 'POST', headers })).json();
  assert.strictEqual(liked.likes, 1);
  const list = await (await fetch(`${URL}/api/community?lang=en`, { headers })).json();
  assert.ok(list.some((c) => c.id === card.id && c.mine && c.liked));
  const packs = await (await fetch(`${URL}/api/packs`)).json();
  assert.strictEqual(packs.find((p) => p.id === 'community-en').black, 1);
  const forbidden = await fetch(`${URL}/api/community/${card.id}`, { method: 'DELETE', headers: { 'x-device-id': 'someone-else-123' } });
  assert.strictEqual(forbidden.status, 403);
  const del = await fetch(`${URL}/api/community/${card.id}`, { method: 'DELETE', headers });
  assert.strictEqual(del.status, 204);
  await wait(400);
  assert.ok(fs.existsSync(path.join(dataDir, 'community.json')));
});

test('slideshow card sample: default packs per language, chosen packs, no pick 3', async () => {
  const fr = await (await fetch(`${URL}/api/showcase?lang=fr`)).json();
  assert.deepStrictEqual(fr.packs, ['fr-base', 'fr-quebec']);
  assert.ok(fr.black.length > 10 && fr.white.length > 100);
  assert.ok(fr.black.every((b) => b.pick <= 2 && b.text), 'only pick 1 and pick 2 prompts');
  const en = await (await fetch(`${URL}/api/showcase?packs=en-family,not-a-pack`)).json();
  assert.deepStrictEqual(en.packs, ['en-family'], 'unknown packs are ignored');
  assert.strictEqual(new Set(en.white).size, en.white.length, 'no duplicate white cards');
  assert.strictEqual((await fetch(`${URL}/slideshow.html`)).status, 200);
});

test('admin status: open on this computer only, shows every game', async () => {
  const [a, b] = [client(), client()];
  const created = await a.call('room:create', { name: 'Adminna', lang: 'fr' });
  await b.call('room:join', { code: created.code, name: 'Bob' });

  const res = await fetch(`${URL}/api/admin/status`);
  assert.strictEqual(res.status, 200, 'a browser on this computer gets in without a key');
  const data = await res.json();
  assert.ok(data.server.rooms >= 1 && data.server.connections >= 2);
  const r = data.rooms.find((x) => x.code === created.code);
  assert.ok(r, 'the new room is listed');
  assert.strictEqual(r.phase, 'lobby');
  assert.strictEqual(r.host, 'Adminna');
  assert.deepStrictEqual(r.players.map((p) => [p.name, p.host, p.connected]), [['Adminna', true, true], ['Bob', false, true]]);
  assert.ok(Array.isArray(r.settings.packs) && r.settings.musicStyle);
  assert.ok(!JSON.stringify(r).includes('token'), 'no session tokens in the summary');

  // Through a tunnel or reverse proxy (which also connects from localhost) a key is required.
  for (const header of [{ 'x-forwarded-for': '203.0.113.9' }, { 'cf-connecting-ip': '203.0.113.9' }]) {
    const blocked = await fetch(`${URL}/api/admin/status`, { headers: header });
    assert.strictEqual(blocked.status, 401);
    assert.deepStrictEqual(await blocked.json(), { error: 'admin_key_required', keyConfigured: false });
  }
  assert.strictEqual((await fetch(`${URL}/api/admin/status`, { headers: { 'x-admin-key': 'guess' } })).status, 200, 'a key is ignored when none is configured; local access still works');
});

test('full game flow with 3 players', async () => {
  const [a, b, c] = [client(), client(), client()];
  const created = await a.call('room:create', { name: 'Alice', lang: 'en' });
  assert.ok(created.ok, created.error);
  assert.strictEqual((await b.call('room:join', { code: created.code, name: 'alice' })).error, 'name_taken');
  assert.ok((await b.call('room:join', { code: created.code.toLowerCase(), name: 'Bob' })).ok);
  assert.strictEqual((await b.call('game:start')).error, 'not_host');
  assert.strictEqual((await a.call('game:start')).error, 'need_players');
  assert.ok((await c.call('room:join', { code: created.code, name: 'Cara' })).ok);
  assert.ok((await a.call('settings:update', { ...a.state.settings, scoreToWin: 2, blanks: 0, packs: ['en-base'] })).ok);
  assert.ok((await a.call('game:start')).ok);

  const all = [a, b, c];
  await until(() => all.every((s) => s.state?.phase === 'playing'));
  assert.ok(all.every((s) => s.state.me.hand.length >= 10));

  for (let round = 0; round < 10 && a.state.phase !== 'gameOver'; round++) {
    await until(() => all.every((s) => s.state.phase === 'playing'));
    const czar = all.find((s) => s.state.czarId === s.state.me.id);
    const pick = czar.state.black.pick;
    assert.strictEqual((await czar.call('game:submit', { cardIds: [czar.state.me.hand[0].id] })).error, 'czar_cannot_play');
    for (const p of all.filter((s) => s !== czar)) {
      const r = await p.call('game:submit', { cardIds: p.state.me.hand.slice(0, pick).map((x) => x.id) });
      assert.ok(r.ok, r.error);
    }
    await until(() => czar.state.phase === 'judging');
    assert.ok(czar.state.submissions.every((s) => s.cards === null), 'cards hidden until revealed');
    assert.strictEqual((await czar.call('game:pick', { submissionId: czar.state.submissions[0].id })).error, 'reveal_all_first');
    const order = czar.state.submissions.map((s) => s.id);
    const nonCzar = all.find((s) => s !== czar);
    for (const id of [...order].reverse()) {
      assert.ok((await czar.call('game:reveal', { submissionId: id })).ok);
      // Everyone sees the card just flipped (it becomes the focus), and the order never changes.
      await until(() => nonCzar.state.focusSub === id);
      assert.deepStrictEqual(nonCzar.state.submissions.map((s) => s.id), order, 'order stays the same while revealing');
      assert.ok(nonCzar.state.submissions.find((s) => s.id === id).cards, 'its text is visible to other players');
    }
    await until(() => czar.state.submissions.every((s) => s.revealed && s.cards));
    // The czar's choice before confirming is private: nobody else's view changes.
    const lastRevealed = nonCzar.state.focusSub;
    const other = order.find((id) => id !== lastRevealed);
    assert.ok((await czar.call('game:focus', { submissionId: other })).ok);
    await wait(150);
    assert.strictEqual(nonCzar.state.focusSub, lastRevealed, 'czar choice is not broadcast');
    assert.strictEqual(czar.state.focusSub, lastRevealed, 'not even echoed in the czar view');
    assert.strictEqual((await nonCzar.call('game:pick', { submissionId: czar.state.submissions[0].id })).error, 'not_czar');
    assert.ok((await czar.call('game:pick', { submissionId: czar.state.submissions[0].id })).ok);
    await until(() => ['roundEnd', 'gameOver'].includes(a.state.phase));
    if (a.state.phase === 'roundEnd') assert.ok((await czar.call('game:next')).ok);
  }
  await until(() => all.every((s) => s.state.phase === 'gameOver'));
  assert.ok(a.state.gameWinnerId);
  assert.ok(a.state.history.length >= 2);

  // reconnect with token restores the seat
  const token = created.token;
  a.disconnect();
  await until(() => b.state.players.find((p) => p.name === 'Alice')?.connected === false);
  const a2 = client();
  const resumed = await a2.call('room:resume', { code: created.code, token });
  assert.ok(resumed.ok);
  await until(() => a2.state?.me);
  const host = [a2, b, c].find((s) => s.state.hostId === s.state.me.id);
  const back = await host.call('game:lobby');
  assert.ok(back.ok, back.error);
  await until(() => b.state.phase === 'lobby' && b.state.players.every((p) => p.score === 0));
  [a2, b, c].forEach((s) => s.disconnect());
});

test('solo dev with simulated bots plays a full game; stream screen gets public state', async () => {
  const dev = client();
  const { code } = await dev.call('room:create', { name: 'Dev', lang: 'en' });
  assert.strictEqual((await dev.call('dev:addBots', { count: 2 })).error, 'dev_denied');
  assert.ok((await dev.call('dev:auth', {})).ok);
  assert.ok((await dev.call('dev:addBots', { count: 3 })).ok);
  assert.ok((await dev.call('dev:speed', { speed: 'fast' })).ok);
  const screen = client();
  assert.ok((await screen.call('room:watch', { code })).ok);
  await until(() => screen.state && dev.state.screens === 1);
  assert.strictEqual(screen.state.me, null);
  assert.strictEqual(dev.state.players.filter((p) => p.sim).length, 3);
  await dev.call('settings:update', { ...dev.state.settings, scoreToWin: 2 });
  assert.ok((await dev.call('game:start')).ok);

  const seenFocus = new Set();
  screen.on('state', (s) => { if (s.focusSub) seenFocus.add(s.focusSub); });
  for (let i = 0; i < 40 && dev.state.phase !== 'gameOver'; i++) {
    await until(() => ['playing', 'judging', 'roundEnd', 'gameOver'].includes(dev.state.phase), 8000);
    const s = dev.state;
    if (s.phase === 'playing' && s.czarId !== s.me.id && !s.me.submitted) {
      const ids = s.me.hand.filter((c) => !c.blank).slice(0, s.black.pick).map((c) => c.id);
      await dev.call('game:submit', { cardIds: ids });
    } else if (s.phase === 'judging' && s.czarId === s.me.id) {
      const hidden = s.submissions.find((x) => !x.revealed);
      if (hidden) await dev.call('game:reveal', { submissionId: hidden.id });
      else await dev.call('game:pick', { submissionId: s.submissions[0].id });
    } else if (s.phase === 'roundEnd') {
      await dev.call('game:next');
    }
    await wait(250);
  }
  await until(() => screen.state.phase === 'gameOver', 8000);
  assert.ok(screen.state.history.length >= 2);
  assert.ok(seenFocus.size >= 1, 'bot czar focus is broadcast to the stream');
  assert.ok(screen.state.players.every((p) => !('hand' in p)));
});

test('blank cards, rando and czar leaving', async () => {
  const [a, b] = [client(), client()];
  const { code } = await a.call('room:create', { name: 'Ann', lang: 'fr' });
  await b.call('room:join', { code, name: 'Ben' });
  await a.call('settings:update', { ...a.state.settings, rando: true, blanks: 50, packs: ['fr-base'] });
  assert.ok((await a.call('game:start')).ok);
  await until(() => a.state?.phase === 'playing' && b.state?.phase === 'playing');
  assert.ok(a.state.players.some((p) => p.isBot));
  const czar = [a, b].find((s) => s.state.czarId === s.state.me.id);
  const player = czar === a ? b : a;
  const pick = player.state.black.pick;
  const blank = player.state.me.hand.find((x) => x.blank);
  if (blank && pick === 1) {
    assert.strictEqual((await player.call('game:submit', { cardIds: [blank.id] })).error, 'blank_empty');
    assert.ok((await player.call('game:submit', { cardIds: [blank.id], blanks: { [blank.id]: 'Mon texte' } })).ok);
  } else {
    const chosen = player.state.me.hand.slice(0, pick);
    const blanks = Object.fromEntries(chosen.filter((x) => x.blank).map((x) => [x.id, 'Écrit à la main']));
    const r = await player.call('game:submit', { cardIds: chosen.map((x) => x.id), blanks });
    assert.ok(r.ok, r.error);
  }
  await until(() => czar.state.phase === 'judging');
  assert.strictEqual(czar.state.submissions.length, 2, 'player + rando');
  const round = player.state.round;
  await czar.call('room:leave');
  await until(() => player.state.phase === 'gameOver' || player.state.round > round);
  [a, b].forEach((s) => s.disconnect());
});

test('card library: setting, live presence, edit locks, create and remove', async () => {
  const [a, b, c] = [client(), client(), client()];
  const events = { b: [], c: [] };
  const created = await a.call('room:create', { name: 'Alice', lang: 'en' });
  await b.call('room:join', { code: created.code, name: 'Bob' });
  await c.call('room:join', { code: created.code, name: 'Cara' });
  for (const [s, k] of [[b, 'b'], [c, 'c']]) {
    s.presence = [];
    s.on('lib:presence', (p) => { s.presence = p; });
    s.on('lib:card', (card) => events[k].push(card));
  }
  a.presence = [];
  a.on('lib:presence', (p) => { a.presence = p; });

  // Off by default, and only the host can turn it on.
  assert.strictEqual((await b.call('lib:list')).error, 'editing_off');
  assert.strictEqual((await b.call('settings:update', { cardEditing: true })).error, 'not_host');
  assert.ok((await a.call('settings:update', { ...a.state.settings, packs: ['en-base'], cardEditing: true })).ok);
  await until(() => b.state?.settings.cardEditing);

  const list = await b.call('lib:list');
  assert.ok(list.ok, list.error);
  const black = list.cards.find((x) => x.type === 'black' && x.pick === 1);
  const white = list.cards.find((x) => x.type === 'white');
  assert.ok(black && white && list.cards.length > 1000, 'library lists the selected packs');

  // Presence: everyone sees who is looking at what.
  assert.ok((await b.call('lib:presence', { mode: 'view', key: black.key })).ok);
  await until(() => a.presence.some((p) => p.name === 'Bob' && p.mode === 'view' && p.key === black.key));

  // Editing locks the card; the draft is visible live.
  assert.ok((await b.call('lib:edit', { key: black.key })).ok);
  assert.strictEqual((await c.call('lib:edit', { key: black.key })).error, 'card_locked');
  assert.strictEqual((await c.call('lib:save', { key: black.key, text: 'Hijack _' })).error, 'card_locked');
  await b.call('lib:presence', { mode: 'edit', key: black.key, draft: 'Bob was here: _.' });
  await until(() => a.presence.some((p) => p.name === 'Bob' && p.mode === 'edit' && p.draft === 'Bob was here: _.'));
  // Without the lock, a player can only be shown as looking, not editing.
  await c.call('lib:presence', { mode: 'edit', key: black.key, draft: 'nope' });
  await until(() => a.presence.some((p) => p.name === 'Cara' && p.mode === 'view'));

  const saved = await b.call('lib:save', { key: black.key, text: 'Bob was  here: __.' });
  assert.ok(saved.ok, saved.error);
  assert.strictEqual(saved.card.text, 'Bob was here: _.');
  assert.strictEqual(saved.card.editedBy, 'Bob');
  assert.strictEqual(saved.card.original, black.text);
  await until(() => events.c.some((x) => x.key === black.key && x.text === 'Bob was here: _.'));
  assert.ok((await c.call('lib:edit', { key: black.key })).ok, 'lock released after saving');
  await c.call('lib:presence', { mode: 'browse' });

  // Creating: others see the draft as a ghost card, then the new card.
  await c.call('lib:presence', { mode: 'create', type: 'white', draft: 'A brand new' });
  await until(() => a.presence.some((p) => p.name === 'Cara' && p.mode === 'create' && p.type === 'white' && p.draft === 'A brand new'));
  const made = await c.call('lib:create', { type: 'white', text: 'A brand new card.' });
  assert.ok(made.ok && made.card.custom && made.card.author === 'Cara');
  await until(() => events.b.some((x) => x.key === made.card.key));
  assert.ok((await a.call('lib:list')).cards.some((x) => x.key === made.card.key));

  // Remove / put back a pack card; delete a room-made card.
  assert.ok((await a.call('lib:remove', { key: white.key })).ok);
  await until(() => events.b.some((x) => x.key === white.key && x.removed));
  assert.ok((await a.call('lib:restore', { key: white.key })).ok);
  assert.ok((await a.call('lib:remove', { key: made.card.key })).ok);
  await until(() => events.b.some((x) => x.key === made.card.key && x.deleted));

  // Leaving clears presence and releases locks.
  assert.ok((await b.call('lib:edit', { key: white.key })).ok);
  b.disconnect();
  await until(() => !a.presence.some((p) => p.name === 'Bob'));
  assert.ok((await a.call('lib:edit', { key: white.key })).ok, 'lock released when the editor disconnects');

  // The setting is locked once the game starts.
  assert.ok((await a.call('game:start')).ok);
  assert.strictEqual((await a.call('settings:update', { cardEditing: false })).error, 'game_in_progress');
});

test('card library changes reach the decks (before and during a game)', () => {
  const { Room } = require('../server/game');
  const room = new Room('TEST', 'en', () => {});
  const host = room.addPlayer('Host');
  room.addPlayer('P2');
  room.addPlayer('P3');
  room.updateSettings(host.id, { ...room.settings, packs: ['en-base'], cardEditing: true, blanks: 0 });
  const lib = room.library;
  const all = lib.list();
  const blacks = all.filter((x) => x.type === 'black');
  const whites = all.filter((x) => x.type === 'white');

  lib.startEdit(host.id, blacks[0].key);
  lib.save(host.id, blacks[0].key, 'Edited prompt with _ and _.');
  lib.remove(host.id, whites[0].key);
  const made = lib.create(host.id, { type: 'white', text: 'Made in the lobby.' });
  room.start(host.id);

  const pool = (deck) => [...deck.draw, ...deck.discard, ...[...room.players.values()].flatMap((p) => p.hand || [])];
  const edited = [...room.blackDeck.draw, room.black].find((x) => x.key === blacks[0].key);
  assert.strictEqual(edited.text, 'Edited prompt with _ and _.');
  assert.strictEqual(edited.pick, 2);
  assert.ok(!pool(room.whiteDeck).some((x) => x.key === whites[0].key), 'removed card is not dealt');
  assert.ok(pool(room.whiteDeck).some((x) => x.key === made.key), 'room-made card is in the deck');

  // Mid-game: edits, new cards and removals apply to cards still in the deck.
  const target = room.whiteDeck.draw[0];
  lib.save(host.id, target.key, 'Changed mid-game.');
  assert.strictEqual(room.whiteDeck.draw.find((x) => x.key === target.key).text, 'Changed mid-game.');
  const late = lib.create(host.id, { type: 'black', text: 'Added mid-game: _.' });
  assert.ok(room.blackDeck.draw.some((x) => x.key === late.key));
  lib.remove(host.id, target.key);
  assert.ok(!room.whiteDeck.draw.some((x) => x.key === target.key));
  lib.restore(host.id, target.key);
  assert.ok(room.whiteDeck.draw.some((x) => x.key === target.key), 'put back into the deck');
  room.destroy();

  // With editing off, the library is closed and decks use the packs as they are.
  const plain = new Room('PLAIN', 'en', () => {});
  const h2 = plain.addPlayer('H');
  assert.throws(() => plain.library.list(), /editing_off/);
  plain.updateSettings(h2.id, { ...plain.settings, packs: ['en-base'] });
  assert.strictEqual(plain.library.deckCards().black.length, blacks.length);
  plain.destroy();
});

test('black cards: no duplicates, and no repeats across games until the whole deck was seen', () => {
  const { Room } = require('../server/game');
  const room = new Room('DECK', 'fr', () => {});
  const host = room.addPlayer('Host');
  room.addPlayer('P2');
  room.addPlayer('P3');
  room.updateSettings(host.id, { ...room.settings, packs: ['fr-base'] });
  const total = new Set(room.library.deckCards().black.map((b) => b.text.toLowerCase())).size;
  assert.ok(total > 40, 'pack is big enough for the test');

  // Three games of 20 rounds each, back to back in the same room (like "play again").
  const drawn = [];
  for (let game = 0; game < 3; game++) {
    room.start(host.id);
    drawn.push(room.black.text.toLowerCase());
    for (let r = 1; r < 20; r++) { room.newRound(); drawn.push(room.black.text.toLowerCase()); }
    room.endGame(host.id);
  }
  assert.strictEqual(new Set(drawn.slice(0, total)).size, total, 'every prompt shows once before any repeats');
  assert.strictEqual(new Set(drawn.slice(total)).size, drawn.length - total, 'the next cycle has no repeats either');
  room.destroy();
});

test('room music style: host picks it, everyone gets it, it can change mid-game', async () => {
  const [a, b, c] = [client(), client(), client()];
  const created = await a.call('room:create', { name: 'Host', lang: 'en' });
  await b.call('room:join', { code: created.code, name: 'Guest' });
  await c.call('room:join', { code: created.code, name: 'Third' });
  await until(() => b.state);
  assert.strictEqual(b.state.settings.musicStyle, 'classic', 'classic by default');

  assert.ok((await a.call('settings:update', { ...a.state.settings, musicStyle: 'arcade' })).ok);
  await until(() => b.state.settings.musicStyle === 'arcade');
  assert.strictEqual((await a.call('settings:update', { ...a.state.settings, musicStyle: 'polka-metal' })).ok, true);
  assert.strictEqual(a.state.settings.musicStyle, 'arcade', 'unknown styles are ignored');

  assert.strictEqual((await b.call('music:style', { style: 'edm' })).error, 'not_host');
  assert.strictEqual((await a.call('music:style', { style: 'nope' })).error, 'invalid');

  assert.ok((await a.call('game:start')).ok);
  assert.ok((await a.call('music:style', { style: 'vibes' })).ok, 'music can change during a game');
  await until(() => c.state.settings.musicStyle === 'vibes' && c.state.phase === 'playing');
});

test('hand activity reaches the TV only, and never from the czar', async () => {
  const [a, b, c, tv] = [client(), client(), client(), client()];
  const created = await a.call('room:create', { name: 'Ann', lang: 'en' });
  await b.call('room:join', { code: created.code, name: 'Ben' });
  await c.call('room:join', { code: created.code, name: 'Cat' });
  assert.ok((await tv.call('room:watch', { code: created.code })).ok);
  const seen = { tv: [], players: [] };
  tv.on('hand:activity', (x) => seen.tv.push(x));
  for (const s of [a, b, c]) s.on('hand:activity', (x) => seen.players.push(x));
  assert.ok((await a.call('game:start')).ok);
  await until(() => [a, b, c].every((s) => s.state?.phase === 'playing'));
  const czar = [a, b, c].find((s) => s.state.czarId === s.state.me.id);
  const player = [a, b, c].find((s) => s !== czar);

  player.emit('hand:activity', { kind: 'select', selected: 9, card: 'secret' });
  czar.emit('hand:activity', { kind: 'scroll' });
  await until(() => seen.tv.length >= 1);
  await wait(200);
  assert.deepStrictEqual(seen.tv, [{ playerId: player.state.me.id, kind: 'select', selected: 3 }], 'only kind and a capped count are relayed');
  assert.strictEqual(seen.players.length, 0, 'players never receive hand activity');

  player.emit('hand:activity', { kind: 'hack' });
  await wait(200);
  assert.strictEqual(seen.tv.length, 1, 'unknown kinds are ignored');

  player.emit('hand:activity', { kind: 'swap', selected: 1 });
  await until(() => seen.tv.length === 2);
  assert.deepStrictEqual(seen.tv[1], { playerId: player.state.me.id, kind: 'swap', selected: 1 }, 'changing a pick is relayed');
});
