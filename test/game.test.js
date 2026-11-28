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
    for (const id of order) {
      assert.ok((await czar.call('game:reveal', { submissionId: id })).ok);
      // Everyone sees the card just flipped: it becomes the focus and moves to the top of the list.
      await until(() => nonCzar.state.focusSub === id);
      assert.strictEqual(nonCzar.state.submissions[0].id, id, 'last revealed card is listed first');
      assert.ok(nonCzar.state.submissions[0].cards, 'its text is visible to other players');
    }
    await until(() => czar.state.submissions.every((s) => s.revealed && s.cards));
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
