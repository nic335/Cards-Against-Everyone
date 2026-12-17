// The generic game results hook: BaseRoom.recordGame() -> server/results.js (GET /api/players `games`).
const test = require('node:test');
const assert = require('node:assert');
const results = require('../server/results');
const { BaseRoom } = require('../server/games/base');

class Toy extends BaseRoom { get game() { return 'toy'; } }

test('recordGame ranks players, shares tied places and runs once per game', () => {
  const room = new Toy('ABCD', 'en', () => {});
  const a = room.addPlayer('Ann'); const b = room.addPlayer('Bob'); const c = room.addPlayer('Cy', { isBot: true });
  const pts = { [a.id]: 3, [b.id]: 7, [c.id]: 7 };
  room.gameWinnerId = b.id;
  const before = results.all().length;
  const e = room.recordGame({ score: (p) => pts[p.id] });
  assert.equal(results.all().length, before + 1);
  assert.deepEqual(e.players.map((p) => [p.name, p.place, !!p.won, !!p.bot]), [['Bob', 1, true, false], ['Cy', 2, false, true], ['Ann', 3, false, false]]);
  assert.equal(room.recordGame({ score: (p) => pts[p.id] }), null); // once per game
  room.recorded = false;
  const low = room.recordGame({ score: (p) => pts[p.id], low: true, winners: [a.id], variant: 'train' });
  assert.deepEqual(low.players.map((p) => p.place), [1, 2, 2]);
  assert.equal(low.variant, 'train');
});

test('recordGame skips rooms with sim players or no humans', () => {
  const room = new Toy('EFGH', 'en', () => {});
  room.addPlayer('Bot1', { isBot: true }); room.addPlayer('Bot2', { isBot: true });
  assert.equal(room.recordGame(), null);
  room.recorded = false;
  room.addPlayer('Dev', { sim: true });
  assert.equal(room.recordGame(), null);
});
