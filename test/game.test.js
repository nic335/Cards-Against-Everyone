const { test, before, after, afterEach } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { io } = require('socket.io-client');

// Most tests move on from the winner screen right away; the minimum reveal has its own test.
process.env.MIN_REVEAL_MS = '0';
const PORT = 3999;
const URL = `http://localhost:${PORT}`;
let server;
let dataDir;

before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cae-'));
  server = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'index.js')], {
    env: { ...process.env, PORT, DATA_DIR: dataDir, ADMIN_KEY: '', CARD_POSTS_PER_MINUTE: '1000' }, stdio: ['ignore', 'pipe', 'inherit'],
  });
  await new Promise((resolve) => server.stdout.on('data', (d) => { if (String(d).includes('running')) resolve(); }));
});

const sockets = [];
afterEach(() => { sockets.splice(0).forEach((s) => s.disconnect()); });
// The server saves pending changes when it stops, so wait for it before removing its data folder.
after(async () => {
  const exited = new Promise((r) => server.once('exit', r));
  server.kill();
  await exited;
  fs.rmSync(dataDir, { recursive: true, force: true });
});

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
  const noBlank = await fetch(`${URL}/api/community`, { method: 'POST', headers, body: JSON.stringify({ type: 'black', text: 'What is love?', lang: 'en' }) });
  assert.strictEqual((await noBlank.json()).error, 'needs_blank');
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

test('custom packs: create, add cards, export, import, use in a game, owner-only changes', async () => {
  const me = { 'content-type': 'application/json', 'x-device-id': 'device-pack-owner1' };
  const other = { 'content-type': 'application/json', 'x-device-id': 'device-pack-other1' };
  const post = (url, body, headers = me) => fetch(`${URL}${url}`, { method: 'POST', headers, body: JSON.stringify(body) });
  const created = await post('/api/custom-packs', { name: 'Road trip', lang: 'en', author: 'Tom' });
  assert.strictEqual(created.status, 201);
  const pack = await created.json();
  assert.ok(pack.id.startsWith('custom-') && pack.mine);
  assert.strictEqual((await post(`/api/custom-packs/${pack.id}/cards`, { type: 'black', text: 'Are we there yet? _' })).status, 201);
  for (const text of ['Gas station sushi.', 'The wrong exit.', 'Singing loudly.']) await post(`/api/custom-packs/${pack.id}/cards`, { type: 'white', text });
  assert.strictEqual((await post(`/api/custom-packs/${pack.id}/cards`, { type: 'white', text: 'the WRONG exit.' })).status, 400, 'duplicate');
  const noBlank = await post(`/api/custom-packs/${pack.id}/cards`, { type: 'black', text: 'Why is the sky blue?' });
  assert.deepStrictEqual([noBlank.status, (await noBlank.json()).error], [400, 'needs_blank']);
  assert.strictEqual((await post(`/api/custom-packs/${pack.id}/cards`, { type: 'white', text: 'Not mine.' }, other)).status, 403);

  const listed = (await (await fetch(`${URL}/api/packs`, { headers: me })).json()).find((p) => p.id === pack.id);
  assert.deepStrictEqual([listed.black, listed.white, listed.mine], [1, 3, true]);
  const full = await (await fetch(`${URL}/api/packs/${pack.id}`, { headers: other })).json();
  assert.strictEqual(full.mine, false);
  const card = full.cards.find((c) => c.text === 'Singing loudly.');
  assert.strictEqual((await fetch(`${URL}/api/custom-packs/${pack.id}/cards/${card.id}`, { method: 'DELETE', headers: me })).status, 204);

  const exp = await fetch(`${URL}/api/packs/${pack.id}/export`);
  assert.match(exp.headers.get('content-disposition'), /road-trip\.json/);
  const file = await exp.json();
  assert.deepStrictEqual(file.white, ['Gas station sushi.', 'The wrong exit.']);
  assert.deepStrictEqual(file.black, [{ text: 'Are we there yet? _', pick: 1 }]);

  // Someone else imports it (plus junk): a new pack they own.
  const imp = await post('/api/custom-packs/import', { author: 'Sam', pack: { ...file, white: [...file.white, '', 42, 'gas STATION sushi.'] } }, other);
  assert.strictEqual(imp.status, 201);
  const result = await imp.json();
  assert.deepStrictEqual([result.added, result.skipped, result.pack.mine, result.pack.name], [3, 3, true, 'Road trip']);
  assert.notStrictEqual(result.pack.id, pack.id);
  assert.strictEqual((await post('/api/custom-packs/import', { pack: { black: [], white: [] } })).status, 400);
  // The built-in packs export too.
  assert.strictEqual((await (await fetch(`${URL}/api/packs/fr-quebec/export`)).json()).black.length, 100);

  // A room can pick the pack.
  const host = client();
  await host.call('room:create', { name: 'Packer', lang: 'en' });
  await until(() => host.state);
  assert.ok((await host.call('settings:update', { ...host.state.settings, packs: [pack.id] })).ok);
  await until(() => host.state?.settings.packs.includes(pack.id));

  const ren = await fetch(`${URL}/api/custom-packs/${pack.id}`, { method: 'PATCH', headers: me, body: JSON.stringify({ name: 'Long drive' }) });
  assert.strictEqual((await ren.json()).name, 'Long drive');
  assert.strictEqual((await fetch(`${URL}/api/custom-packs/${pack.id}`, { method: 'DELETE', headers: other })).status, 403);
  assert.strictEqual((await fetch(`${URL}/api/custom-packs/${pack.id}`, { method: 'DELETE', headers: me })).status, 204);
  await wait(400);
  assert.ok(fs.existsSync(path.join(dataDir, 'custom-packs.json')));
});

test('outside visitors: Workshop code, site password, watch-only TV pass; the LAN needs neither', async () => {
  const outside = { 'content-type': 'application/json', 'x-device-id': 'device-outsider-1', 'cf-connecting-ip': '203.0.113.7' };
  const lanJson = { 'content-type': 'application/json' };
  const admin = (body) => fetch(`${URL}/api/admin/access`, { method: 'POST', headers: lanJson, body: JSON.stringify(body) }).then((r) => r.json());
  const settings = await (await fetch(`${URL}/api/admin/access`)).json();
  assert.match(settings.workshop.code, /^[A-Z]{4}$/);
  assert.strictEqual((await fetch(`${URL}/api/admin/access`, { headers: outside })).status, 401, 'admin is LAN only');

  // Workshop: outsiders need the code; the LAN does not.
  const card = (headers) => fetch(`${URL}/api/community`, { method: 'POST', headers, body: JSON.stringify({ type: 'white', text: `Card ${Math.random()}`, lang: 'en' }) });
  assert.strictEqual((await card(outside)).status, 401);
  assert.strictEqual((await card({ ...outside, 'x-workshop-code': 'ZZZZ' })).status, 401);
  assert.strictEqual((await card({ ...outside, 'x-workshop-code': settings.workshop.code.toLowerCase() })).status, 201);
  assert.strictEqual((await card({ ...lanJson, 'x-device-id': 'device-lan-12345' })).status, 201);
  assert.deepStrictEqual(await (await fetch(`${URL}/api/access`, { headers: outside })).json(), { local: false, passwordRequired: false, workshop: false });
  const rotated = await admin({ newWorkshopCode: true });
  assert.notStrictEqual(rotated.workshop.code, settings.workshop.code);
  assert.strictEqual((await card({ ...outside, 'x-workshop-code': settings.workshop.code })).status, 401, 'old code stops working');

  // Site password.
  assert.strictEqual((await fetch(`${URL}/api/admin/access`, { method: 'POST', headers: lanJson, body: JSON.stringify({ passwordEnabled: true }) })).status, 400, 'needs a password first');
  assert.deepStrictEqual((await admin({ password: 'hunter22', passwordEnabled: true })).password, { enabled: true, set: true });
  try {
    assert.strictEqual((await fetch(`${URL}/api/packs`, { headers: outside })).status, 401);
    assert.strictEqual((await fetch(`${URL}/api/packs`)).status, 200, 'LAN is never asked');
    assert.strictEqual((await fetch(`${URL}/api/access/login`, { method: 'POST', headers: outside, body: JSON.stringify({ password: 'nope' }) })).status, 403);
    const ok = await fetch(`${URL}/api/access/login`, { method: 'POST', headers: outside, body: JSON.stringify({ password: 'hunter22' }) });
    const cookie = ok.headers.get('set-cookie').split(';')[0];
    assert.strictEqual((await fetch(`${URL}/api/packs`, { headers: { ...outside, cookie } })).status, 200);

    const connect = (opts) => new Promise((resolve) => {
      const s = io(URL, { transports: ['websocket'], forceNew: true, ...opts });
      sockets.push(s);
      s.on('connect', () => resolve({ s, ok: true }));
      s.on('connect_error', (e) => resolve({ s, ok: false, error: e.message }));
    });
    assert.strictEqual((await connect({ extraHeaders: { 'cf-connecting-ip': '203.0.113.7' } })).error, 'password_required');
    assert.ok((await connect({ extraHeaders: { 'cf-connecting-ip': '203.0.113.7', cookie } })).ok);

    // A Chromecast gets a pass for one room's TV screen, and nothing else.
    const host = client();
    const room = await host.call('room:create', { name: 'Caster', lang: 'en' });
    const { token } = await (await fetch(`${URL}/api/access/screen-token?code=${room.code}`)).json();
    const tv = await connect({ extraHeaders: { 'cf-connecting-ip': '198.51.100.9' }, auth: { watch: room.code, screenToken: token } });
    assert.ok(tv.ok);
    const call = (ev, p) => new Promise((res) => tv.s.timeout(1000).emit(ev, p, (err, r) => res(err ? 'refused' : r)));
    assert.ok((await call('room:watch', { code: room.code })).ok);
    assert.strictEqual(await call('room:create', { name: 'Sneaky', lang: 'en' }), 'refused');
    assert.strictEqual((await connect({ extraHeaders: { 'cf-connecting-ip': '198.51.100.9' }, auth: { watch: 'ABCD', screenToken: token } })).ok, false);

    // A new password logs everyone out.
    await admin({ password: 'second-pass' });
    assert.strictEqual((await fetch(`${URL}/api/packs`, { headers: { ...outside, cookie } })).status, 401);
  } finally {
    await admin({ passwordEnabled: false });
  }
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

test('admin status: open on the LAN only, shows every game', async () => {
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
    assert.deepStrictEqual(await blocked.json(), { error: 'admin_key_required', keyConfigured: false, setup: true });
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

test('played blank cards are kept in the Improvisation pack', async () => {
  const [a, b, c] = [client(), client(), client()];
  const { code } = await a.call('room:create', { name: 'Ann', lang: 'en' });
  await b.call('room:join', { code, name: 'Ben' });
  await c.call('room:join', { code, name: 'Cat' });
  await a.call('settings:update', { ...a.state.settings, blanks: 50, scoreToWin: 10, packs: ['en-dad', 'en-food', 'en-www'] });
  assert.ok((await a.call('game:start')).ok);
  const written = new Set();
  for (let round = 0; round < 6 && !written.size; round++) {
    await until(() => [a, b, c].every((s) => s.state?.phase === 'playing'));
    const czar = [a, b, c].find((s) => s.state.czarId === s.state.me.id);
    for (const s of [a, b, c].filter((x) => x !== czar)) {
      const chosen = [...s.state.me.hand].sort((x, y) => y.blank - x.blank).slice(0, s.state.black.pick);
      // Both players write the same text: it is saved once.
      const blanks = Object.fromEntries(chosen.filter((x) => x.blank).map((x, i) => [x.id, `Improvised ${round}-${i}`]));
      Object.values(blanks).forEach((t) => written.add(t));
      assert.ok((await s.call('game:submit', { cardIds: chosen.map((x) => x.id), blanks })).ok);
    }
    await until(() => czar.state.phase === 'judging');
    for (const sub of czar.state.submissions) await czar.call('game:reveal', { submissionId: sub.id });
    if (written.size) {
      const before = await (await fetch(`${URL}/api/packs`)).json();
      assert.ok(!before.some((p) => p.id === 'custom-improv-en' && p.white >= written.size), 'not saved before judging');
    }
    assert.ok((await czar.call('game:pick', { submissionId: czar.state.submissions[0].id })).ok);
    await until(() => czar.state.phase === 'roundEnd');
    await czar.call('game:next');
  }
  assert.ok(written.size, 'someone played a blank card');
  const list = await (await fetch(`${URL}/api/packs`)).json();
  const summary = list.find((p) => p.id === 'custom-improv-en');
  assert.ok(summary && summary.custom && summary.name === 'Improvisation' && summary.lang === 'en');
  const pack = await (await fetch(`${URL}/api/packs/custom-improv-en`)).json();
  assert.deepStrictEqual(new Set(pack.cards.map((x) => x.text)), written);
  assert.ok(pack.cards.every((x) => x.type === 'white' && ['Ben', 'Cat', 'Ann'].includes(x.author)));
  // Selectable in a lobby like any other pack.
  const d = client();
  await d.call('room:create', { name: 'Dee', lang: 'en' });
  await until(() => d.state);
  assert.ok((await d.call('settings:update', { ...d.state.settings, packs: ['custom-improv-en'] })).ok);
  await until(() => d.state.settings.packs.includes('custom-improv-en'));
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

test('when time runs out, the cards a player picked (and written blanks) are played', () => {
  const { Room } = require('../server/game');
  const room = new Room('TIME', 'en', () => {});
  const host = room.addPlayer('Host');
  room.addPlayer('P2');
  room.addPlayer('P3');
  room.updateSettings(host.id, { ...room.settings, blanks: 50, packs: ['en-dad', 'en-food', 'en-www'] });
  room.start(host.id);
  const [p, q] = [...room.players.values()].filter((x) => x.id !== room.czarId);
  const pick = room.black.pick;
  const blank = p.hand.find((c) => c.blank);
  const others = p.hand.filter((c) => !c.blank).slice(0, pick - 1);
  assert.ok(blank && others.length === pick - 1);
  const ids = [blank.id, ...others.map((c) => c.id)];
  room.setDraft(p.id, [...ids, 999], { [blank.id]: '  Half   written ' });
  // A blank picked but not written yet is never played empty.
  const qBlank = q.hand.find((c) => c.blank);
  if (qBlank) room.setDraft(q.id, [qBlank.id], {});
  room.timeUp();
  assert.strictEqual(room.phase, 'judging');
  const mine = room.submissions.find((x) => x.playerId === p.id);
  assert.deepStrictEqual(mine.cards.map((c) => c.id), ids);
  assert.strictEqual(mine.cards[0].text, 'Half written');
  assert.ok(mine.cards[0].written);
  assert.ok(ids.every((id) => !p.hand.some((c) => c.id === id)));
  const theirs = room.submissions.find((x) => x.playerId === q.id);
  assert.strictEqual(theirs.cards.length, pick);
  assert.ok(theirs.cards.every((c) => !c.blank));
  room.destroy();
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

test('judge selection: rotate in order by default, or the last winner judges next', () => {
  const { Room, RANDO_ID } = require('../server/game');
  const playRound = (room, winnerId) => {
    for (const p of room.players.values()) {
      if (p.isBot || p.id === room.czarId || p.submitted) continue;
      room.submit(p.id, p.hand.slice(0, room.black.pick).map((c) => c.id), Object.fromEntries(p.hand.slice(0, room.black.pick).filter((c) => c.blank).map((c) => [c.id, 'x'])));
    }
    for (const s of room.submissions) room.reveal(room.czarId, s.id);
    room.pickWinner(room.czarId, room.submissions.find((s) => s.playerId === winnerId).id);
    room.next(room.czarId);
  };
  const setup = (code, settings) => {
    const room = new Room(code, 'en', () => {});
    const ps = ['A', 'B', 'C', 'D'].map((n) => room.addPlayer(n));
    room.updateSettings(ps[0].id, { ...room.settings, packs: ['en-base'], blanks: 0, scoreToWin: 30, ...settings });
    return { room, ps };
  };

  // Default: around the table in order.
  const r1 = setup('ROT', {});
  assert.strictEqual(r1.room.settings.czarMode, 'rotate');
  r1.room.start(r1.ps[0].id);
  assert.strictEqual(r1.room.czarId, r1.ps[0].id);
  playRound(r1.room, r1.ps[3].id);
  assert.strictEqual(r1.room.czarId, r1.ps[1].id, 'the winner does not matter in rotate mode');
  r1.room.destroy();

  // An unknown value is ignored.
  const r0 = setup('BAD', { czarMode: 'nonsense' });
  assert.strictEqual(r0.room.settings.czarMode, 'rotate');
  r0.room.destroy();

  // Winner mode: the first judge is random (every player gets picked over enough games).
  const firsts = new Set();
  const r2 = setup('WIN', { czarMode: 'winner' });
  for (let i = 0; i < 60; i++) { r2.room.start(r2.ps[0].id); firsts.add(r2.room.czarId); r2.room.endGame(null); }
  assert.strictEqual(firsts.size, 4, 'any player can be the first judge');

  r2.room.start(r2.ps[0].id);
  const others = () => r2.ps.filter((p) => p.id !== r2.room.czarId);
  let w = others()[1];
  playRound(r2.room, w.id);
  assert.strictEqual(r2.room.czarId, w.id, 'the last winner judges');
  w = others()[2];
  playRound(r2.room, w.id);
  assert.strictEqual(r2.room.czarId, w.id);

  // A cancelled round (the judge left): the role moves to the next player in order.
  const order = () => r2.room.order.filter((id) => !r2.room.players.get(id).isBot);
  r2.room.addPlayer('E');
  const before = order();
  const leaving = r2.room.czarId;
  const expected = before[(before.indexOf(leaving) + 1) % before.length];
  r2.room.removePlayer(leaving);
  assert.strictEqual(r2.room.phase, 'playing');
  assert.strictEqual(r2.room.czarId, expected, 'cancelled round: next in order');

  // The winner left during the round-end pause: next in order instead.
  w = r2.ps.find((p) => r2.room.players.has(p.id) && p.id !== r2.room.czarId);
  const judge = r2.room.czarId;
  for (const p of r2.room.players.values()) {
    if (p.id === judge) continue;
    r2.room.submit(p.id, p.hand.slice(0, r2.room.black.pick).map((c) => c.id));
  }
  for (const s of r2.room.submissions) r2.room.reveal(judge, s.id);
  r2.room.pickWinner(judge, r2.room.submissions.find((s) => s.playerId === w.id).id);
  r2.room.removePlayer(w.id);
  assert.strictEqual(r2.room.phase, 'roundEnd');
  r2.room.next(judge);
  const ord2 = order();
  assert.strictEqual(r2.room.czarId, ord2[(ord2.indexOf(judge) + 1) % ord2.length], 'winner gone: next in order');
  r2.room.destroy();

  // Rando wins: a bot cannot judge, so it moves to the next player in order.
  const r3 = setup('RAN', { czarMode: 'winner', rando: true });
  r3.room.start(r3.ps[0].id);
  const judge3 = r3.room.czarId;
  const humans3 = r3.room.order.filter((id) => id !== RANDO_ID);
  playRound(r3.room, RANDO_ID);
  assert.strictEqual(r3.room.czarId, humans3[(humans3.indexOf(judge3) + 1) % humans3.length]);
  r3.room.destroy();
});

test('a player who lost their session gets their seat back by name, only while disconnected', async () => {
  const [a, b, c] = [client(), client(), client()];
  const created = await a.call('room:create', { name: 'Alice', lang: 'en' });
  const bob = await b.call('room:join', { code: created.code, name: 'Bob' });
  assert.ok((await c.call('room:join', { code: created.code, name: 'Cara' })).ok);
  assert.ok((await a.call('settings:update', { ...a.state.settings, blanks: 0, packs: ['en-base'] })).ok);
  assert.ok((await a.call('game:start')).ok);
  await until(() => b.state?.phase === 'playing');
  const hand = b.state.me.hand.map((x) => x.id);

  // While Bob is connected, nobody can take his name.
  const thief = client();
  assert.strictEqual((await thief.call('room:join', { code: created.code, name: 'bob' })).error, 'name_taken');

  // Bob closes every tab (session gone), then joins again with his name: same seat, same hand.
  b.disconnect();
  await until(() => a.state.players.find((p) => p.id === bob.playerId)?.connected === false);
  const again = client();
  const back = await again.call('room:join', { code: created.code, name: ' Bob ' });
  assert.ok(back.ok, back.error);
  assert.strictEqual(back.playerId, bob.playerId);
  await until(() => again.state?.me);
  assert.deepStrictEqual(again.state.me.hand.map((x) => x.id), hand);
  assert.strictEqual(a.state.players.length, 3);
});

test('a dropped player keeps their seat, and the host the role, for 2 minutes', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { Room } = require('../server/game');
  const room = new Room('GRCE', 'en', () => {});
  const host = room.addPlayer('Host');
  const bob = room.addPlayer('Bob');
  const cara = room.addPlayer('Cara');

  // The host drops out and comes back within the grace period: still host, nobody took it.
  room.setConnected(host.id, false);
  t.mock.timers.tick(60000);
  room.setConnected(bob.id, false);
  room.setConnected(bob.id, true);
  assert.strictEqual(room.hostId, host.id, 'a reconnecting player does not grab the host role');
  assert.ok(room.players.has(host.id), 'lobby seat kept past the old 60 s');
  room.setConnected(host.id, true);
  t.mock.timers.tick(120000);
  assert.strictEqual(room.hostId, host.id);

  // Gone for longer: the role moves to the next connected player, and the lobby seat goes.
  room.setConnected(host.id, false);
  t.mock.timers.tick(119000);
  assert.strictEqual(room.hostId, host.id);
  t.mock.timers.tick(2000);
  assert.strictEqual(room.hostId, bob.id);
  assert.ok(!room.players.has(host.id));

  // Leaving on purpose hands the role over at once.
  room.removePlayer(bob.id);
  assert.strictEqual(room.hostId, cara.id);
  room.destroy();
});

test('refreshing the packs mid-game deals in cards added since the start, once', () => {
  const { Room } = require('../server/game');
  const room = new Room('RFSH', 'en', () => {});
  const host = room.addPlayer('Host');
  const p2 = room.addPlayer('P2');
  room.addPlayer('P3');
  room.updateSettings(host.id, { ...room.settings, packs: ['en-base'], blanks: 0 });
  room.start(host.id);
  assert.deepStrictEqual(room.refreshDecks(host.id), { black: 0, white: 0 }, 'nothing new yet');
  assert.throws(() => room.refreshDecks(p2.id), /not_host/);

  // Cards added to the room's packs after the start (stands in for a Workshop or community card).
  const before = room.library.deckCards();
  const inHand = room.players.get(p2.id).hand[0];
  room.library.deckCards = () => ({
    black: [...before.black, { key: 'late|b|1', text: 'Added later: _', pick: 1 }],
    white: [...before.white, { key: 'late|w|1', text: 'A late answer.' }, { key: 'late|w|2', text: inHand.text.toUpperCase() }],
  });
  assert.deepStrictEqual(room.refreshDecks(host.id), { black: 1, white: 1 }, 'a card already in a hand is skipped');
  assert.ok(room.blackDeck.draw.some((c) => c.text === 'Added later: _'));
  assert.ok(room.whiteDeck.draw.some((c) => c.text === 'A late answer.'));
  assert.deepStrictEqual(room.refreshDecks(host.id), { black: 0, white: 0 }, 'not added twice');
  room.destroy();
});

test('public games: listed on the home screen, joinable without typing a code', async () => {
  const [host, guest, browser] = [client(), client(), client()];
  const room = await host.call('room:create', { name: 'Opener', lang: 'fr' });
  await until(() => host.state);
  const listed = async () => (await browser.call('rooms:public')).rooms.find((r) => r.code === room.code);
  assert.strictEqual(await listed(), undefined, 'private by default');

  assert.ok((await guest.call('room:join', { code: room.code, name: 'Second' })).ok);
  assert.strictEqual((await guest.call('room:public', { on: true })).error, 'not_host');
  assert.ok((await host.call('room:public', { on: true })).ok);
  await until(() => host.state.settings.public === true);
  assert.deepStrictEqual(await listed(), { code: room.code, lang: 'fr', phase: 'lobby', round: 0, host: 'Opener', players: 2, max: 10 });

  // Joining from the list is a normal join with the listed code.
  assert.ok((await browser.call('room:join', { code: (await listed()).code, name: 'Third' })).ok);
  assert.strictEqual((await listed()).players, 3);

  // The host's player limit: a full room refuses joins and leaves the list.
  assert.ok((await host.call('settings:update', { ...host.state.settings, maxPlayers: 3 })).ok);
  assert.strictEqual(await listed(), undefined, 'full rooms are not listed');
  assert.strictEqual((await client().call('room:join', { code: room.code, name: 'Fourth' })).error, 'room_full');
  assert.ok((await host.call('settings:update', { ...host.state.settings, maxPlayers: 99 })).ok);
  await until(() => host.state.settings.maxPlayers === 16);
  assert.strictEqual((await listed()).max, 16, 'clamped to 16');

  // Settings changes keep it public; the host can make it private again, even mid-game.
  assert.ok((await host.call('settings:update', { ...host.state.settings, packs: ['en-base'], blanks: 0 })).ok);
  assert.ok(await listed());
  assert.ok((await host.call('game:start')).ok);
  assert.strictEqual((await listed())?.phase, 'playing');
  assert.ok((await host.call('room:public', { on: false })).ok);
  assert.strictEqual(await listed(), undefined);
});

test('card manager: copy, move, remove and edit cards across packs', async () => {
  const me = { 'content-type': 'application/json', 'x-device-id': 'device-manager-1' };
  const other = { 'content-type': 'application/json', 'x-device-id': 'device-manager-2' };
  const call = (method, url, body, headers = me) => fetch(`${URL}${url}`, { method, headers, body: body && JSON.stringify(body) });
  const json = async (...a) => (await call(...a)).json();
  const a = await json('POST', '/api/custom-packs', { name: 'Keep', lang: 'en' });
  const b = await json('POST', '/api/custom-packs', { name: 'Best of', lang: 'en' });
  for (const text of ['Alpha.', 'Beta.', 'Gamma.']) await call('POST', `/api/custom-packs/${a.id}/cards`, { type: 'white', text });
  await call('POST', `/api/custom-packs/${b.id}/cards`, { type: 'white', text: 'beta.' });
  const cardsOf = async (id) => (await json('GET', `/api/packs/${id}`)).cards;
  const idOf = async (id, text) => (await cardsOf(id)).find((c) => c.text === text).id;

  // Move two cards; the one already in the target is skipped but still leaves the source.
  const moved = await json('POST', '/api/custom-packs/transfer', { from: a.id, to: b.id, cardIds: [await idOf(a.id, 'Alpha.'), await idOf(a.id, 'Beta.')], move: true });
  assert.deepStrictEqual([moved.added, moved.skipped, moved.moved, moved.source.white, moved.target.white], [1, 1, 2, 1, 2]);
  assert.deepStrictEqual((await cardsOf(a.id)).map((c) => c.text), ['Gamma.']);

  // Copy from a built-in pack (question prompts included); moving out of it is refused.
  const base = await cardsOf('en-base');
  const question = base.find((c) => c.type === 'black' && !c.text.includes('_'));
  const copied = await json('POST', '/api/custom-packs/transfer', { from: 'en-base', to: a.id, cardIds: [question.id, base[500].id] });
  assert.strictEqual(copied.added, 2);
  assert.strictEqual((await call('POST', '/api/custom-packs/transfer', { from: 'en-base', to: a.id, cardIds: [question.id], move: true })).status, 403);
  // Only into your own pack, and only your own pack's cards can be moved.
  assert.strictEqual((await call('POST', '/api/custom-packs/transfer', { from: a.id, to: b.id, cardIds: [] }, other)).status, 403);

  // Edit a card (Workshop rules: black cards need a blank, no duplicates).
  const gamma = await idOf(a.id, 'Gamma.');
  assert.strictEqual((await json('PATCH', `/api/custom-packs/${a.id}/cards/${gamma}`, { text: 'Gamma ray.' })).text, 'Gamma ray.');
  const qid = await idOf(a.id, question.text);
  assert.strictEqual((await json('PATCH', `/api/custom-packs/${a.id}/cards/${qid}`, { text: 'Still no blank?' })).error, 'needs_blank');
  assert.strictEqual((await call('PATCH', `/api/custom-packs/${a.id}/cards/${gamma}`, { text: 'x' }, other)).status, 403);

  // Remove several at once.
  const all = (await cardsOf(a.id)).map((c) => c.id);
  const removed = await json('POST', `/api/custom-packs/${a.id}/cards/remove`, { cardIds: all.slice(0, 2) });
  assert.deepStrictEqual([removed.removed, removed.pack.black + removed.pack.white], [2, all.length - 2]);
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

test('emoji reactions reach every player and the TV, only known emoji, rate limited', async () => {
  const [a, b, tv, outsider] = [client(), client(), client(), client()];
  const created = await a.call('room:create', { name: 'Ann', lang: 'en' });
  await b.call('room:join', { code: created.code, name: 'Ben' });
  assert.ok((await tv.call('room:watch', { code: created.code })).ok);
  const seen = { a: [], b: [], tv: [], outsider: [] };
  for (const [k, s] of Object.entries({ a, b, tv, outsider })) s.on('game:reaction', (x) => seen[k].push(x));
  await until(() => b.state);

  b.emit('game:react', { emoji: '🔥' });
  await until(() => seen.a.length && seen.b.length && seen.tv.length);
  assert.deepStrictEqual(seen.a[0], { playerId: b.state.me.id, name: 'Ben', emoji: '🔥' });
  assert.deepStrictEqual(seen.tv[0], seen.a[0], 'the TV sees reactions too');

  b.emit('game:react', { emoji: '<img src=x>' });
  outsider.emit('game:react', { emoji: '😂' });
  await wait(200);
  assert.strictEqual(seen.a.length, 1, 'unknown emoji and people outside the room are ignored');

  for (let i = 0; i < 10; i++) a.emit('game:react', { emoji: '😂' });
  await wait(300);
  assert.strictEqual(seen.b.length, 1 + 6, 'at most 6 reactions per 3 seconds');
  assert.strictEqual(seen.outsider.length, 0);
});

test('first-run admin setup: the setup password works once, only to choose the admin password', async () => {
  const outside = { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.20' };
  const setup = (body) => fetch(`${URL}/api/admin/setup`, { method: 'POST', headers: outside, body: JSON.stringify(body) });
  const status = (key) => fetch(`${URL}/api/admin/status`, { headers: { ...outside, ...(key ? { 'x-admin-key': key } : {}) } });

  assert.strictEqual((await status('12341234')).status, 401, 'the setup password is not an admin key');
  assert.strictEqual((await setup({ pass: 'nope' })).status, 403);
  assert.strictEqual((await setup({ pass: '12341234' })).status, 200, 'checking it changes nothing');
  assert.strictEqual((await setup({ pass: '12341234', newKey: 'short' })).status, 400, 'needs 8+ characters');
  assert.strictEqual((await setup({ pass: '12341234', newKey: 'my-admin-pass' })).status, 200);

  assert.strictEqual((await status('my-admin-pass')).status, 200, 'the chosen password opens the panel from outside');
  assert.strictEqual((await status('wrong-one')).status, 401);
  const denied = await (await status()).json();
  assert.deepStrictEqual(denied, { error: 'admin_key_required', keyConfigured: true, setup: false });
  assert.strictEqual((await setup({ pass: '12341234', newKey: 'take-over-now' })).status, 409, 'the setup link is gone');

  // Changing it from the panel.
  const change = await fetch(`${URL}/api/admin/key`, { method: 'POST', headers: { ...outside, 'x-admin-key': 'my-admin-pass' }, body: JSON.stringify({ newKey: 'second-admin-pass' }) });
  assert.strictEqual(change.status, 200);
  assert.strictEqual((await status('second-admin-pass')).status, 200);
  assert.strictEqual((await status('my-admin-pass')).status, 401);
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dataDir, 'access.json'), 'utf8')).admin.hash.length, 64, 'saved hashed');
  assert.ok(!fs.readFileSync(path.join(dataDir, 'access.json'), 'utf8').includes('second-admin-pass'));
});

test('card manager page: bulk add, and the admin can change every pack and community card', async () => {
  const as = (device, extra = {}) => ({ 'content-type': 'application/json', 'x-device-id': device, ...extra });
  const call = (method, url, headers, body) => fetch(`${URL}${url}`, { method, headers, body: body && JSON.stringify(body) });
  const maker = 'maker-device-0001';
  const other = 'other-device-0002';
  const manager = { 'x-card-manager': '1' };

  const pack = await (await call('POST', '/api/custom-packs', as(maker), { name: 'Manager test', lang: 'en' })).json();
  const bulk = await (await call('POST', `/api/custom-packs/${pack.id}/cards/bulk`, as(maker), { type: 'white', lines: ['One.', 'one.', 'Two.', ''] })).json();
  assert.strictEqual(bulk.added.length, 2);
  assert.strictEqual(bulk.skipped, 2, 'repeats and empty lines are skipped');
  const blackBulk = await (await call('POST', `/api/custom-packs/${pack.id}/cards/bulk`, as(maker), { type: 'black', lines: ['No blank here.', 'A _ here.'] })).json();
  assert.strictEqual(blackBulk.added.length, 1, 'black cards need a blank');

  // On the LAN the card manager is the admin: it changes packs made on other devices.
  assert.strictEqual((await call('PATCH', `/api/custom-packs/${pack.id}`, as(other), { name: 'Nope' })).status, 403, 'not without the manager header');
  assert.strictEqual((await call('PATCH', `/api/custom-packs/${pack.id}`, as('admin:all'), { name: 'Nope' })).status, 403, 'the admin owner is never taken from the device id');
  assert.strictEqual((await call('PATCH', `/api/custom-packs/${pack.id}`, as(other, manager), { name: 'Renamed' })).status, 200);
  const listed = (await (await fetch(`${URL}/api/packs`, { headers: as(other, manager) })).json()).find((p) => p.id === pack.id);
  assert.strictEqual(listed.mine, true);
  assert.deepStrictEqual(await (await fetch(`${URL}/api/manager`)).json(), { admin: true, workshop: true });

  // From outside it takes the admin password.
  const outside = { 'cf-connecting-ip': '203.0.113.30' };
  assert.deepStrictEqual(await (await fetch(`${URL}/api/manager`, { headers: outside })).json(), { admin: false, workshop: false });
  assert.strictEqual((await call('PATCH', `/api/custom-packs/${pack.id}`, as(other, { ...manager, ...outside }), { name: 'Nope' })).status, 401);
  assert.strictEqual((await call('PATCH', `/api/custom-packs/${pack.id}`, as(other, { ...manager, ...outside, 'x-admin-key': 'second-admin-pass' }), { name: 'From outside' })).status, 200);

  // Community cards: edit and remove someone else's.
  const card = await (await call('POST', '/api/community', as(maker), { type: 'white', text: 'Manager community card.', lang: 'en', author: 'M' })).json();
  assert.strictEqual((await call('PATCH', `/api/community/${card.id}`, as(other), { text: 'Changed.' })).status, 403);
  const edited = await (await call('PATCH', `/api/community/${card.id}`, as(other, manager), { text: 'Changed by the admin.' })).json();
  assert.strictEqual(edited.text, 'Changed by the admin.');
  const community = await (await fetch(`${URL}/api/packs/community-en`, { headers: as(maker) })).json();
  assert.ok(community.cards.some((c) => c.id === card.id && c.mine), 'community cards keep their own ids');
  assert.deepStrictEqual(await (await call('POST', '/api/community/remove', as(other), { cardIds: [card.id] })).json(), { removed: 0 });
  assert.deepStrictEqual(await (await call('POST', '/api/community/remove', as(other, manager), { cardIds: [card.id] })).json(), { removed: 1 });

  await call('DELETE', `/api/custom-packs/${pack.id}`, as(maker));
});

test('built-in packs: the admin adds, edits and removes cards, saved apart from the pack files, and can reset', async () => {
  const headers = { 'content-type': 'application/json', 'x-device-id': 'builtin-test-0001' };
  const admin = { ...headers, 'x-card-manager': '1' };
  const call = (method, url, h, body) => fetch(`${URL}${url}`, { method, headers: h, body: body && JSON.stringify(body) });
  const shipped = fs.readFileSync(path.join(__dirname, '..', 'data', 'packs', 'en-90s.json'), 'utf8');
  const before = await (await fetch(`${URL}/api/packs/en-90s`, { headers: admin })).json();
  assert.strictEqual(before.builtin, true);
  assert.strictEqual(before.mine, true, 'the admin may change built-in packs');
  assert.strictEqual(before.edited, false);
  const first = before.cards.find((c) => c.type === 'white');

  assert.strictEqual((await call('POST', '/api/custom-packs/en-90s/cards/bulk', headers, { type: 'white', lines: ['Nope.'] })).status, 403, 'not without admin rights');
  const added = await (await call('POST', '/api/custom-packs/en-90s/cards/bulk', admin, { type: 'white', lines: ['A brand new 90s card.', first.text] })).json();
  assert.deepStrictEqual([added.added.length, added.skipped], [1, 1]);
  const edited = await (await call('PATCH', `/api/custom-packs/en-90s/cards/${first.id}`, admin, { text: 'An edited 90s card.' })).json();
  assert.strictEqual(edited.text, 'An edited 90s card.');
  const black = before.cards.find((c) => c.type === 'black');
  assert.deepStrictEqual(await (await call('POST', '/api/custom-packs/en-90s/cards/remove', admin, { cardIds: [black.id] })).json().then((r) => r.removed), 1);

  const after = await (await fetch(`${URL}/api/packs/en-90s`, { headers: admin })).json();
  assert.strictEqual(after.edited, true);
  assert.strictEqual(after.cards.length, before.cards.length, 'one added, one removed');
  assert.ok(after.cards.some((c) => c.text === 'An edited 90s card.'));
  assert.ok(!after.cards.some((c) => c.text === first.text || c.text === black.text));
  assert.strictEqual(fs.readFileSync(path.join(__dirname, '..', 'data', 'packs', 'en-90s.json'), 'utf8'), shipped, 'the pack file is never written');
  await until(() => fs.existsSync(path.join(dataDir, 'pack-edits.json')));
  const saved = JSON.parse(fs.readFileSync(path.join(dataDir, 'pack-edits.json'), 'utf8')).packs['en-90s'];
  assert.strictEqual(saved.add.length, 1);
  assert.strictEqual(saved.remove.length, 1);

  // Copy from a built-in pack into another one, then move it back out.
  const copied = await (await call('POST', '/api/custom-packs/transfer', admin, { from: 'en-90s', to: 'en-2000s', cardIds: [first.id], move: true })).json();
  assert.deepStrictEqual([copied.added, copied.moved], [1, 1]);
  assert.ok((await (await fetch(`${URL}/api/packs/en-2000s`, { headers: admin })).json()).cards.some((c) => c.text === 'An edited 90s card.'));

  assert.strictEqual((await call('POST', '/api/packs/en-90s/reset', headers)).status, 403);
  for (const id of ['en-90s', 'en-2000s']) assert.strictEqual((await call('POST', `/api/packs/${id}/reset`, admin)).status, 200);
  const reset = await (await fetch(`${URL}/api/packs/en-90s`, { headers: admin })).json();
  assert.deepStrictEqual(reset.cards.map((c) => c.text), before.cards.map((c) => c.text));
  assert.strictEqual(reset.edited, false);
});

test('card manager live: who is on which card, and which packs changed', async () => {
  const a = client();
  const b = client();
  await until(() => a.connected && b.connected);
  const people = [];
  const changes = [];
  b.on('mgr:people', (list) => people.push(list));
  b.on('mgr:changed', (c) => changes.push(c));
  b.emit('mgr:state', { name: 'Bea', view: 'all' });
  a.emit('mgr:state', { name: 'Al', view: 'en-base', focus: 'en-base|o3', editing: 'en-base|o3', draft: 'x'.repeat(500), sel: 1 });
  await until(() => people.at(-1)?.some((p) => p.name === 'Al'));
  const al = people.at(-1).find((p) => p.name === 'Al');
  assert.deepStrictEqual([al.view, al.focus, al.editing, al.draft.length], ['en-base', 'en-base|o3', 'en-base|o3', 160], 'drafts are capped');

  // A change made by Al's manager reaches Bea, named and with the pack it touched.
  const headers = { 'content-type': 'application/json', 'x-device-id': 'al-device-0001', 'x-mgr-sid': a.id, 'x-card-manager': '1' };
  const pack = await (await fetch(`${URL}/api/custom-packs`, { method: 'POST', headers, body: JSON.stringify({ name: 'Live test', lang: 'en' }) })).json();
  await until(() => changes.length >= 1);
  assert.strictEqual(changes[0].packs, null, 'a new pack: reload the list');
  await fetch(`${URL}/api/custom-packs/${pack.id}/cards`, { method: 'POST', headers, body: JSON.stringify({ type: 'white', text: 'Live card.' }) });
  await until(() => changes.length >= 2);
  assert.deepStrictEqual(changes[1], { packs: [pack.id], by: a.id, name: 'Al' });
  await fetch(`${URL}/api/custom-packs/${pack.id}/cards`, { method: 'POST', headers, body: JSON.stringify({ type: 'white', text: 'Live card.' }) });
  await wait(200);
  assert.strictEqual(changes.length, 2, 'refused changes are not announced');

  a.disconnect();
  await until(() => people.at(-1) && !people.at(-1).some((p) => p.name === 'Al'));
  await fetch(`${URL}/api/custom-packs/${pack.id}`, { method: 'DELETE', headers });
});

test('sharing a pack: everyone, or an invite link; only the maker renames, deletes and stops sharing', async () => {
  const as = (device) => ({ 'content-type': 'application/json', 'x-device-id': device });
  const call = (method, url, device, body) => fetch(`${URL}${url}`, { method, headers: as(device), body: body && JSON.stringify(body) });
  const maker = 'share-maker-0001';
  const friend = 'share-friend-0002';
  const stranger = 'share-strange-0003';
  const pack = await (await call('POST', '/api/custom-packs', maker, { name: 'Shared pack', lang: 'en' })).json();
  const add = (device, text) => call('POST', `/api/custom-packs/${pack.id}/cards`, device, { type: 'white', text });

  assert.strictEqual((await add(friend, 'Too early.')).status, 403, 'not shared yet');

  // Everyone can edit.
  assert.strictEqual((await call('PATCH', `/api/custom-packs/${pack.id}`, friend, { editAll: true })).status, 403, 'only the maker shares');
  await call('PATCH', `/api/custom-packs/${pack.id}`, maker, { editAll: true });
  assert.strictEqual((await add(stranger, 'Open to all.')).status, 201);
  await call('PATCH', `/api/custom-packs/${pack.id}`, maker, { editAll: false });
  assert.strictEqual((await add(stranger, 'Closed again.')).status, 403);

  // Invite link.
  assert.strictEqual((await call('POST', `/api/custom-packs/${pack.id}/invite`, friend)).status, 403);
  const { invite } = await (await call('POST', `/api/custom-packs/${pack.id}/invite`, maker)).json();
  assert.ok(invite && invite.length >= 10);
  assert.strictEqual((await call('POST', `/api/custom-packs/${pack.id}/join`, friend, { token: 'wrong' })).status, 403);
  const joined = await (await call('POST', `/api/custom-packs/${pack.id}/join`, friend, { token: invite })).json();
  assert.deepStrictEqual([joined.canEdit, joined.mine, joined.invite], [true, false, undefined], 'editors never see the link token');
  const card = await (await add(friend, 'From a friend.')).json();
  assert.strictEqual((await call('PATCH', `/api/custom-packs/${pack.id}/cards/${card.id}`, friend, { text: 'Edited by a friend.' })).status, 200);
  assert.strictEqual((await add(stranger, 'Still not me.')).status, 403, 'only people who opened the link');
  assert.strictEqual((await call('PATCH', `/api/custom-packs/${pack.id}`, friend, { name: 'Mine now' })).status, 403, 'editors cannot rename');
  assert.strictEqual((await call('DELETE', `/api/custom-packs/${pack.id}`, friend)).status, 403, 'editors cannot delete');
  const seen = (await (await fetch(`${URL}/api/packs`, { headers: as(maker) })).json()).find((p) => p.id === pack.id);
  assert.deepStrictEqual([seen.editors, seen.invite], [1, invite]);

  // A new link replaces the old one; stopping takes every right back.
  await call('POST', `/api/custom-packs/${pack.id}/invite`, maker);
  assert.strictEqual((await call('POST', `/api/custom-packs/${pack.id}/join`, stranger, { token: invite })).status, 403, 'the old link stops working');
  assert.strictEqual((await call('POST', `/api/custom-packs/${pack.id}/unshare`, friend)).status, 403);
  await call('POST', `/api/custom-packs/${pack.id}/unshare`, maker);
  assert.strictEqual((await add(friend, 'After stop.')).status, 403);
  await call('DELETE', `/api/custom-packs/${pack.id}`, maker);
});

test('card manager chat: messages reach everyone, newcomers get the recent ones, flooding is refused', async () => {
  const a = client();
  const b = client();
  await until(() => a.connected && b.connected);
  const got = [];
  const errors = [];
  b.on('mgr:chat', (m) => got.push(m));
  a.on('mgr:chaterror', (e) => errors.push(e));
  a.emit('mgr:chat', { text: 'Before joining.' });
  a.emit('mgr:state', { name: 'Ana', view: 'fr-quebec' });
  b.emit('mgr:state', { name: 'Ben', view: 'all' });
  await wait(150);
  a.emit('mgr:chat', { text: `  Hello   there ${'!'.repeat(400)}` });
  await until(() => got.length === 1);
  assert.deepStrictEqual([got[0].name, got[0].view, got[0].text.length, got[0].text.startsWith('Hello there !')], ['Ana', 'fr-quebec', 300, true], 'trimmed and capped; only after joining');

  for (let i = 0; i < 6; i++) a.emit('mgr:chat', { text: `Spam ${i}` });
  await until(() => errors.length >= 1);
  assert.strictEqual(errors[0], 'rate_limited');

  const c = client();
  const log = new Promise((resolve) => c.on('mgr:chatlog', resolve));
  c.emit('mgr:state', { name: 'Cleo', view: 'all' });
  const history = await log;
  assert.ok(history.some((m) => m.name === 'Ana' && m.text.startsWith('Hello there')), 'a new page sees the recent messages');
  assert.ok(!history.some((m) => m.text === 'Before joining.'));
});

test('all-pages summary: live numbers for everyone, the Workshop code only for the admin', async () => {
  const lan = await (await fetch(`${URL}/api/hub`)).json();
  assert.strictEqual(lan.admin, true);
  assert.match(lan.workshopCode, /^[A-Z]{4}$/);
  assert.ok(lan.packs > 10 && lan.cards > 1000);
  const outside = await (await fetch(`${URL}/api/hub`, { headers: { 'cf-connecting-ip': '203.0.113.40' } })).json();
  assert.deepStrictEqual([outside.admin, outside.local, outside.workshopCode, outside.uptime], [false, false, undefined, undefined]);
  assert.strictEqual(outside.packs, lan.packs);
  assert.strictEqual((await fetch(`${URL}/hub.html`)).status, 200);
});

test('control panel connections: each visitor with its requests, data and name', async () => {
  const ua = 'TestPhone/1.0 (iPhone)';
  const phone = io(URL, { transports: ['websocket'], forceNew: true, extraHeaders: { 'user-agent': ua } });
  sockets.push(phone);
  await until(() => phone.connected);
  const room = await new Promise((r) => phone.emit('room:create', { name: 'Zoe', lang: 'en' }, r));
  assert.ok(room.code);
  for (let i = 0; i < 3; i++) await fetch(`${URL}/api/packs`, { headers: { 'user-agent': ua } });
  const status = await (await fetch(`${URL}/api/admin/status`, { headers: { 'user-agent': 'AdminBrowser/1.0' } })).json();
  const zoe = status.connections.find((c) => c.ua === ua);
  assert.ok(zoe, 'the phone is listed');
  assert.deepStrictEqual(zoe.names, ['Zoe']);
  assert.deepStrictEqual(zoe.where, [`game ${room.code}`]);
  assert.strictEqual(zoe.api, 3);
  assert.ok(zoe.messages >= 1 && zoe.sockets === 1 && zoe.online);
  assert.ok(zoe.bytesOut > 1000 && zoe.bytesIn > 0, 'data both ways');
  assert.ok(zoe.topPaths.some((p) => p.path === 'GET /api/packs' && p.count === 3));
  const me = status.connections.find((c) => c.ua === 'AdminBrowser/1.0');
  assert.strictEqual(me.you, true);
  phone.disconnect();
  await until(async () => true);
  const after = await (await fetch(`${URL}/api/admin/status`)).json();
  assert.deepStrictEqual(after.connections.find((c) => c.ua === ua).names, ['Zoe'], 'the name stays after leaving');
  const outside = await fetch(`${URL}/api/admin/status`, { headers: { 'cf-connecting-ip': '203.0.113.41' } });
  assert.strictEqual(outside.status, 401, 'admin only');
});

test('control panel system monitor and address forms', async () => {
  await until(async () => (await (await fetch(`${URL}/api/admin/status`)).json()).monitor?.now, 5000);
  const status = await (await fetch(`${URL}/api/admin/status`, { headers: { 'cf-connecting-ip': '::ffff:203.0.113.50', 'x-admin-key': '' } })).json().catch(() => ({}));
  const lan = await (await fetch(`${URL}/api/admin/status`)).json();
  const m = lan.monitor;
  assert.ok(m.info.cores >= 1 && m.info.totalMem > 0 && m.info.node.startsWith('v'));
  for (const k of ['cpu', 'rss', 'heapUsed', 'lag', 'lagMax', 'rps', 'appIn', 'appOut', 'sockets']) assert.strictEqual(typeof m.now[k], 'number', k);
  assert.ok(m.history.length >= 1 && m.history.length <= 150);
  assert.ok(status.error, 'outside visitors get no monitor');
  const { addressInfo } = require('../server/visitors');
  assert.deepStrictEqual(addressInfo('::ffff:192.168.1.5'), { address: '192.168.1.5', family: 4, v4: '192.168.1.5', v6: '::ffff:192.168.1.5', scope: 'private network' });
  assert.deepStrictEqual(addressInfo('::1'), { address: '::1', family: 6, v4: '127.0.0.1', v6: '::1', scope: 'this computer' });
  assert.deepStrictEqual(addressInfo('2001:db8::5'), { address: '2001:db8::5', family: 6, v4: null, v6: '2001:db8::5', scope: 'internet' });
  const listed = lan.connections.find((c) => c.you);
  assert.ok(listed.family && listed.scope && listed.v6, 'connections carry both forms');
});

test('card usage: plays, wins and combinations are counted, and follow an edited card', async () => {
  const stats = require('../server/stats');
  const { Room } = require('../server/game');
  stats.reset();
  const room = new Room('STAT', 'en', () => {});
  const a = room.addPlayer('A');
  room.addPlayer('B');
  room.addPlayer('C');
  room.updateSettings(a.id, { ...room.settings, packs: ['en-base'], blanks: 0 });
  room.start(a.id);
  const playRound = () => {
    const czar = room.czarId;
    for (const p of room.players.values()) {
      if (p.id === czar) continue;
      room.submit(p.id, p.hand.slice(0, room.black.pick).map((c) => c.id));
    }
    for (const s of room.submissions) room.reveal(czar, s.id);
    const win = room.submissions[0];
    const played = { black: room.black.text, cards: win.cards.map((c) => c.text), all: room.submissions.map((s) => s.cards.map((c) => c.text)) };
    room.pickWinner(czar, win.id);
    return played;
  };
  const r1 = playRound();
  const b = stats.usage('black', r1.black);
  assert.strictEqual(b.shown, 1);
  assert.strictEqual(b.rounds, 1);
  assert.strictEqual(b.played, 2);
  assert.strictEqual(b.combos.length, 2);
  assert.ok(b.combos.some((x) => x.wins === 1 && x.whites.join('|') === r1.cards.join('|')));
  const w = stats.usage('white', r1.cards[0]);
  assert.strictEqual(w.played, 1);
  assert.strictEqual(w.wins, 1);
  assert.ok(w.dealt >= 1);
  assert.strictEqual(w.combos[0].black, r1.black);
  // The same combination again counts twice.
  stats.round({ text: r1.black }, [{ cards: r1.cards.map((text) => ({ text })), won: false }]);
  const again = stats.usage('black', r1.black).combos.find((x) => x.whites.join('|') === r1.cards.join('|'));
  assert.strictEqual(again.n, 2);
  assert.strictEqual(again.wins, 1);
  // An edited card keeps its history.
  stats.rename('white', r1.cards[0], 'A brand new answer.');
  assert.strictEqual(stats.usage('white', 'a brand new answer.').played, 2);
  assert.strictEqual(stats.usage('white', r1.cards[0]).played, 0);
  assert.ok(stats.usage('black', r1.black).combos.some((x) => x.whites.includes('A brand new answer.')));
  assert.ok(stats.summary().cards[stats.keyOf('black', r1.black)][0] >= 3);
  room.destroy();
  // Simulated players: nothing is counted.
  stats.reset();
  const sim = new Room('SIM', 'en', () => {});
  const h = sim.addPlayer('H');
  sim.addSimBot(); sim.addSimBot();
  sim.updateSettings(h.id, { ...sim.settings, packs: ['en-base'], blanks: 0 });
  sim.start(h.id);
  assert.deepStrictEqual(stats.summary().cards, {});
  sim.destroy();
  // Over HTTP.
  const res = await (await fetch(`${URL}/api/card-stats?type=black&text=${encodeURIComponent('Nothing _ here')}`)).json();
  assert.strictEqual(res.played, 0);
  assert.deepStrictEqual(res.combos, []);
  assert.ok((await (await fetch(`${URL}/api/card-stats/summary`)).json()).cards);
});
test('card manager: a card can be turned from an answer into a prompt and back', async () => {
  const admin = { 'content-type': 'application/json', 'x-device-id': 'type-test-0001', 'x-card-manager': '1' };
  const call = async (method, url, body) => { const r = await fetch(`${URL}${url}`, { method, headers: admin, body: body && JSON.stringify(body) }); return { status: r.status, body: await r.json().catch(() => ({})) }; };
  // Custom pack.
  const pack = (await call('POST', '/api/custom-packs', { name: 'Type switch', lang: 'en' })).body;
  const added = (await call('POST', `/api/custom-packs/${pack.id}/cards/bulk`, { type: 'white', lines: ['A lonely answer.'] })).body.added[0];
  const url = `/api/custom-packs/${pack.id}/cards/${added.id}`;
  assert.strictEqual((await call('PATCH', url, { text: 'A lonely answer.', type: 'black' })).body.error, 'needs_blank');
  const black = (await call('PATCH', url, { text: 'A lonely _.', type: 'black' })).body;
  assert.deepStrictEqual([black.type, black.pick, black.text], ['black', 1, 'A lonely _.']);
  assert.strictEqual((await call('PATCH', url, { text: 'A lonely _.', type: 'white' })).body.error, 'answer_blank');
  const white = (await call('PATCH', url, { text: 'A lonely answer again.', type: 'white' })).body;
  assert.deepStrictEqual([white.type, white.pick], ['white', undefined]);
  // Built-in pack: a shipped card becomes a new card of the other type; reset puts it back.
  const before = (await call('GET', '/api/packs/en-2000s')).body;
  const w = before.cards.find((c) => c.type === 'white');
  const turned = (await call('PATCH', `/api/custom-packs/en-2000s/cards/${w.id}`, { text: `${w.text.replace(/.$/, '')} and _.`, type: 'black' })).body;
  assert.strictEqual(turned.type, 'black');
  const after = (await call('GET', '/api/packs/en-2000s')).body;
  assert.strictEqual(after.cards.length, before.cards.length);
  assert.ok(after.cards.some((c) => c.id === turned.id && c.type === 'black'));
  assert.ok(!after.cards.some((c) => c.type === 'white' && c.text === w.text));
  assert.strictEqual((await call('POST', '/api/packs/en-2000s/reset', {})).status, 200);
  // Community card.
  const cc = (await call('POST', '/api/community', { type: 'white', text: 'A community answer to turn.', lang: 'en' })).body;
  const ct = (await call('PATCH', `/api/community/${cc.id}`, { text: 'A community _ to turn.', type: 'black' })).body;
  assert.deepStrictEqual([ct.type, ct.pick], ['black', 1]);
});

test('dump & trade: every N rounds, everyone votes, every hand is replaced', () => {
  const { Room } = require('../server/game');
  const room = new Room('DUMP', 'en', () => {});
  const a = room.addPlayer('A');
  const b = room.addPlayer('B');
  const c = room.addPlayer('C');
  room.updateSettings(a.id, { ...room.settings, packs: ['en-base'], blanks: 0, dumpTrade: 2 });
  assert.strictEqual(room.settings.dumpTrade, 2);
  room.start(a.id);
  assert.strictEqual(room.round, 1);
  assert.strictEqual(room.viewFor(a.id).dump.readyIn, 1);
  assert.throws(() => room.voteDump(a.id), /dump_not_yet/);

  room.newRound(); // round 2: the vote opens
  assert.strictEqual(room.viewFor(a.id).dump.readyIn, 0);
  const before = Object.fromEntries([a, b, c].map((p) => [p.id, p.hand.map((x) => x.text)]));
  assert.strictEqual(room.voteDump(a.id), false);
  room.voteDump(b.id);
  room.voteDump(b.id, false); // taking a vote back
  room.voteDump(b.id);
  assert.deepStrictEqual(room.viewFor(c.id).dump.votes.sort(), [a.id, b.id].sort());
  assert.strictEqual(room.viewFor(c.id).dump.needed, 3);
  assert.strictEqual(room.dumpCount, 0, 'not until everyone voted');

  assert.strictEqual(room.voteDump(c.id), true, 'the last vote reports the swap');
  const v = room.viewFor(a.id).dump;
  assert.strictEqual(v.count, 1);
  assert.deepStrictEqual(v.votes, []);
  assert.strictEqual(v.readyIn, 2, 'counts again from this round');
  for (const p of [a, b, c]) {
    assert.strictEqual(p.hand.length, before[p.id].length, 'same hand size');
    assert.ok(!p.hand.some((x) => before[p.id].includes(x.text)), 'all new cards');
  }

  // A holdout who drops out no longer blocks the vote.
  room.newRound(); room.newRound(); // round 4
  room.voteDump(a.id);
  room.voteDump(b.id);
  room.setConnected(c.id, false);
  assert.strictEqual(room.dumpCount, 2);

  // Off: refused, and not in the view.
  room.settings.dumpTrade = 0;
  assert.throws(() => room.voteDump(a.id), /not_allowed/);
  assert.strictEqual(room.viewFor(a.id).dump, null);
  room.destroy();
});

test('time limits: random cards are played for whoever ran out of time, then a random card wins', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const { Room } = require('../server/game');
  let changes = 0;
  const room = new Room('TIME', 'en', () => { changes += 1; });
  const a = room.addPlayer('A');
  const b = room.addPlayer('B');
  const c = room.addPlayer('C');
  room.updateSettings(a.id, { ...room.settings, packs: ['en-base'], blanks: 0, playTime: 30, judgeTime: 45 });
  assert.deepStrictEqual([room.settings.playTime, room.settings.judgeTime], [30, 45]);
  room.updateSettings(a.id, { ...room.settings, playTime: 17 }); // not one of the choices: unchanged
  assert.strictEqual(room.settings.playTime, 30);

  room.start(a.id);
  room.syncTurnTimer();
  assert.strictEqual(room.viewFor(a.id).turnEndsIn, 30000);
  const players = [a, b, c].filter((p) => p.id !== room.czarId);
  const pick = room.black.pick;
  room.submit(players[0].id, players[0].hand.slice(0, pick).map((x) => x.id));
  room.syncTurnTimer(); // same phase and round: the countdown keeps going
  t.mock.timers.tick(20000);
  assert.strictEqual(room.viewFor(a.id).turnEndsIn, 10000);
  const handBefore = players[1].hand.length;
  t.mock.timers.tick(10000);
  assert.strictEqual(room.phase, 'judging', 'judging starts when time runs out');
  assert.strictEqual(room.submissions.length, 2);
  assert.strictEqual(players[1].hand.length, handBefore - pick, 'the late player played random cards');
  assert.ok(changes >= 1, 'everyone is told');

  room.syncTurnTimer();
  assert.strictEqual(room.viewFor(a.id).turnEndsIn, 45000);
  t.mock.timers.tick(45000);
  assert.ok(['roundEnd', 'gameOver'].includes(room.phase));
  assert.strictEqual(room.winner.timedOut, true);
  room.syncTurnTimer();
  assert.strictEqual(room.viewFor(a.id).turnEndsIn, null, 'no countdown between rounds');

  // Off (the default): no countdown.
  room.settings.playTime = 0;
  room.newRound();
  room.syncTurnTimer();
  assert.strictEqual(room.viewFor(a.id).turnEndsIn, null);
  assert.strictEqual(room.timers.turn, undefined);
  room.destroy();
});

test('time limits: extra time to play for each blank beyond the first', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const { Room } = require('../server/game');
  const room = new Room('BLNK', 'en', () => {});
  const a = room.addPlayer('A');
  room.addPlayer('B');
  room.addPlayer('C');
  room.updateSettings(a.id, { ...room.settings, packs: ['en-base'], blanks: 0, playTime: 30, judgeTime: 45, blankTime: 15 });
  assert.strictEqual(room.settings.blankTime, 15);
  room.updateSettings(a.id, { ...room.settings, blankTime: 7 }); // not one of the choices: unchanged
  assert.strictEqual(room.settings.blankTime, 15);
  room.start(a.id);

  for (const [pick, ms] of [[1, 30000], [2, 45000], [3, 60000]]) {
    room.black = { ...room.black, pick };
    room.turnKey = null; // count down again for this prompt
    room.syncTurnTimer();
    assert.strictEqual(room.viewFor(a.id).turnEndsIn, ms, `pick ${pick}`);
  }
  // The judge's time does not change.
  for (const p of room.players.values()) {
    if (p.id !== room.czarId) room.submit(p.id, p.hand.slice(0, room.black.pick).map((x) => x.id));
  }
  room.syncTurnTimer();
  assert.strictEqual(room.phase, 'judging');
  assert.strictEqual(room.viewFor(a.id).turnEndsIn, 45000);

  // Without a time to play, the extra time does nothing.
  room.settings.playTime = 0;
  room.newRound();
  room.black = { ...room.black, pick: 3 };
  room.syncTurnTimer();
  assert.strictEqual(room.viewFor(a.id).turnEndsIn, null);
  room.destroy();
});

test('winner screen: "Next round" waits for the reveal, then the next round shows who won', () => {
  const { Room } = require('../server/game');
  const room = new Room('MINR', 'en', () => {});
  room.minReveal = 4000;
  const host = room.addPlayer('Host');
  room.addPlayer('P2');
  room.addPlayer('P3');
  room.start(host.id);
  const judge = room.czarId;
  for (const p of room.players.values()) {
    if (p.id !== judge) room.submit(p.id, p.hand.filter((c) => !c.blank).slice(0, room.black.pick).map((c) => c.id));
  }
  for (const s of room.submissions) room.reveal(judge, s.id);
  const win = room.submissions[0];
  room.pickWinner(judge, win.id);
  assert.strictEqual(room.phase, 'roundEnd');
  // A double tap on "Pick winner" lands on "Next round": refused while the winner is shown.
  assert.throws(() => room.next(judge), /too_soon/);
  assert.throws(() => room.next(room.hostId), /too_soon/);
  assert.ok(room.viewFor(judge).nextIn > 3000);
  assert.strictEqual(room.phase, 'roundEnd');
  room.roundEndedAt -= 4000;
  assert.strictEqual(room.viewFor(judge).nextIn, 0);
  room.next(judge);
  assert.strictEqual(room.phase, 'playing');
  const view = room.viewFor(host.id);
  assert.strictEqual(view.lastWinner.playerId, win.playerId);
  assert.strictEqual(view.lastWinner.round, room.round - 1);
  room.destroy();
});

test('dealing: cards from the last games come later in a new game', () => {
  const stats = require('../server/stats');
  const { Room } = require('../server/game');
  stats.reset();
  const room = new Room('FRSH', 'en', () => {});
  const a = room.addPlayer('A');
  room.addPlayer('B');
  room.addPlayer('C');
  room.updateSettings(a.id, { ...room.settings, packs: ['en-base'], blanks: 0 });
  room.start(a.id);
  const first = new Set([...room.players.values()].flatMap((p) => p.hand.map((c) => c.text)));
  assert.strictEqual(stats.gamesAgo('white', [...first][0]), 0);
  assert.strictEqual(stats.gamesAgo('white', 'never dealt'), null);
  stats.gameStarted();
  assert.strictEqual(stats.gamesAgo('white', [...first][0]), 1);
  // A new game (another room, so nothing is shared but the stats): few of the same answers are dealt.
  let repeats = 0;
  for (let i = 0; i < 5; i++) {
    const r = new Room(`FR${i}`, 'en', () => {});
    const h = r.addPlayer('A'); r.addPlayer('B'); r.addPlayer('C');
    r.updateSettings(h.id, { ...r.settings, packs: ['en-base'], blanks: 0 });
    r.start(h.id);
    repeats += [...r.players.values()].flatMap((p) => p.hand).filter((c) => first.has(c.text)).length;
    stats.reset(); stats.dealt([...first].map((text) => ({ text }))); stats.gameStarted();
  }
  assert.ok(repeats <= 5, `only ${repeats} of ${5 * first.size} answers repeated`);
  stats.reset();
});

test('hall of fame: judged rounds are recorded with names, and the pack view lists them', async () => {
  const history = require('../server/history');
  const stats = require('../server/stats');
  const { Room } = require('../server/game');
  history.reset();
  stats.reset();
  const room = new Room('HALL', 'fr', () => {});
  const a = room.addPlayer('Alice');
  room.addPlayer('Bob');
  room.addPlayer('Chloé');
  room.updateSettings(a.id, { ...room.settings, packs: ['en-base'], blanks: 0 });
  room.start(a.id);
  const czar = room.czarId;
  for (const p of room.players.values()) if (p.id !== czar) room.submit(p.id, p.hand.slice(0, room.black.pick).map((c) => c.id));
  for (const s of room.submissions) room.reveal(czar, s.id);
  const win = room.submissions[0];
  const winnerName = room.players.get(win.playerId).name;
  room.pickWinner(czar, win.id);
  const [r] = history.roundsFor(null);
  assert.strictEqual(r.room, 'HALL');
  assert.strictEqual(r.lang, 'fr');
  assert.strictEqual(r.czar, room.players.get(czar).name);
  assert.strictEqual(r.subs.length, 2);
  assert.ok(Number.isInteger(r.g) && r.g > 0, 'rounds carry the game number, so player profiles can tell games apart');
  assert.strictEqual(history.all().length, 1);
  const won = r.subs.find((s) => s.won);
  assert.strictEqual(won.name, winnerName);
  assert.deepStrictEqual(won.w, win.cards.map((c) => c.text));
  // Matching by card: the prompt's key finds it, an unknown card doesn't.
  assert.strictEqual(history.roundsFor(new Set([history.keyOf('black', r.b)])).length, 1);
  assert.strictEqual(history.roundsFor(new Set(['white:nothing like this'])).length, 0);
  // An edited card keeps its rounds.
  history.rename('white', won.w[0], 'A renamed answer.');
  assert.strictEqual(history.roundsFor(null)[0].subs.find((s) => s.won).w[0], 'A renamed answer.');
  room.destroy();
  // Simulated players: nothing is recorded.
  history.reset();
  const sim = new Room('SIMH', 'en', () => {});
  const hh = sim.addPlayer('H');
  sim.addSimBot(); sim.addSimBot();
  sim.updateSettings(hh.id, { ...sim.settings, packs: ['en-base'], blanks: 0 });
  sim.start(hh.id);
  assert.strictEqual(history.roundsFor(null).length, 0);
  sim.destroy();
  // Over HTTP.
  const list = await (await fetch(`${URL}/api/hall/packs`)).json();
  assert.ok(list.packs.some((p) => p.id === 'en-base' && p.black > 0 && typeof p.rounds === 'number'));
  const pack = await (await fetch(`${URL}/api/hall?pack=en-base`)).json();
  assert.strictEqual(pack.pack.id, 'en-base');
  assert.ok(pack.cards.length > 100 && pack.cards.every((c) => c.type && c.text));
  assert.ok(Array.isArray(pack.combos) && Array.isArray(pack.rounds));
  const all = await (await fetch(`${URL}/api/hall?pack=all`)).json();
  assert.strictEqual(all.pack.id, 'all');
  assert.strictEqual((await fetch(`${URL}/api/hall?pack=nope`)).status, 404);
  // Player profiles get every round.
  const players = await (await fetch(`${URL}/api/players`)).json();
  assert.ok(Array.isArray(players.rounds) && typeof players.since === 'number');
});

// A judge whose phone locks (or who loses signal) used to have the round thrown away 25 s later,
// even once every card was in: a new prompt appeared and nobody had judged.
test('judge drops out: the round waits for them, then another player judges the same cards', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const { Room } = require('../server/game');
  const room = new Room('AWAY', 'en', () => {});
  const ps = ['A', 'B', 'C', 'D'].map((n) => room.addPlayer(n));
  room.updateSettings(ps[0].id, { ...room.settings, packs: ['en-base'], blanks: 0 });
  room.start(ps[0].id);
  room.syncTurnTimer();
  const czar = room.czarId;
  const others = ps.filter((p) => p.id !== czar);
  room.setConnected(czar, false); // phone locked while the others pick
  room.syncTurnTimer();
  t.mock.timers.tick(60000); // a slow table: the judge being away costs nothing while cards are played
  assert.strictEqual(room.phase, 'playing');
  assert.strictEqual(room.round, 1);
  for (const p of others) room.submit(p.id, p.hand.slice(0, room.black.pick).map((c) => c.id));
  room.syncTurnTimer();
  assert.strictEqual(room.phase, 'judging');
  assert.strictEqual(room.viewFor(others[0].id).czarAwayEndsIn, 45000, 'everyone sees the room waiting for the judge');

  // Back in time: same judge, same round, nothing lost.
  t.mock.timers.tick(30000);
  room.setConnected(czar, true);
  room.syncTurnTimer();
  t.mock.timers.tick(60000);
  assert.deepStrictEqual([room.phase, room.round, room.czarId, room.submissions.length], ['judging', 1, czar, 3]);
  assert.strictEqual(room.viewFor(others[0].id).czarAwayEndsIn, null);

  // Gone for good: the next player judges the cards on the table; their own card goes back to their hand.
  room.setConnected(czar, false);
  room.syncTurnTimer();
  t.mock.timers.tick(44000);
  assert.strictEqual(room.czarId, czar);
  t.mock.timers.tick(1000);
  assert.strictEqual(room.phase, 'judging', 'judging is never skipped');
  assert.strictEqual(room.round, 1);
  const judge = room.players.get(room.czarId);
  assert.notStrictEqual(judge.id, czar);
  assert.ok(judge.connected);
  assert.strictEqual(room.submissions.length, 2);
  assert.ok(!room.submissions.some((s) => s.playerId === judge.id));
  assert.strictEqual(judge.hand.length, room.settings.handSize);
  const notice = room.viewFor(others[0].id).notice;
  assert.deepStrictEqual([notice.kind, notice.to], ['judgeHandoff', judge.name]);
  for (const s of room.submissions) room.reveal(judge.id, s.id);
  room.pickWinner(judge.id, room.submissions[0].id);
  assert.strictEqual(room.phase, 'roundEnd');
  assert.ok(room.winner);
  room.destroy();
});

test('judge drops out with too few cards left, or leaves: never a silent new round', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const { Room } = require('../server/game');
  // Three players: passing the role would leave one card, so the round is cancelled, and everyone is told.
  const room = new Room('AWA3', 'en', () => {});
  const ps = ['A', 'B', 'C'].map((n) => room.addPlayer(n));
  room.updateSettings(ps[0].id, { ...room.settings, packs: ['en-base'], blanks: 0 });
  room.start(ps[0].id);
  const czar = room.players.get(room.czarId);
  for (const p of ps.filter((p) => p !== czar)) room.submit(p.id, p.hand.slice(0, room.black.pick).map((c) => c.id));
  room.setConnected(czar.id, false);
  room.syncTurnTimer();
  t.mock.timers.tick(45000);
  assert.deepStrictEqual([room.phase, room.round], ['playing', 2]);
  const notice = room.viewFor(ps[0].id).notice;
  assert.deepStrictEqual([notice.kind, notice.name], ['judgeGone', czar.name]);
  assert.ok(ps.filter((p) => p !== czar).every((p) => p.hand.length === room.settings.handSize), 'cards came back');
  room.destroy();

  // Four players, the judge leaves the room while judging: the next player takes over.
  const r2 = new Room('AWA4', 'en', () => {});
  const qs = ['A', 'B', 'C', 'D'].map((n) => r2.addPlayer(n));
  r2.updateSettings(qs[0].id, { ...r2.settings, packs: ['en-base'], blanks: 0 });
  r2.start(qs[0].id);
  const leaving = r2.czarId;
  const seat = r2.order.indexOf(leaving);
  for (const p of qs.filter((p) => p.id !== leaving)) r2.submit(p.id, p.hand.slice(0, r2.black.pick).map((c) => c.id));
  r2.removePlayer(leaving);
  assert.deepStrictEqual([r2.phase, r2.round, r2.submissions.length], ['judging', 1, 2]);
  assert.strictEqual(r2.czarId, r2.order[seat % r2.order.length], 'the next seat judges');
  r2.destroy();
});

test('a player who dropped out in the lobby keeps their seat once the game started', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const { Room } = require('../server/game');
  const room = new Room('SEAT', 'en', () => {});
  const ps = ['A', 'B', 'C', 'D'].map((n) => room.addPlayer(n));
  room.updateSettings(ps[0].id, { ...room.settings, packs: ['en-base'], blanks: 0 });
  room.setConnected(ps[3].id, false);
  room.start(ps[0].id);
  t.mock.timers.tick(130000);
  assert.ok(room.players.has(ps[3].id));
  room.destroy();
});
