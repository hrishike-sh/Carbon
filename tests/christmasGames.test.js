const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { ids } = require('../src/config');
const command = require('../src/commands/presents24/mg');
const games = require('../src/utils/christmasGames');
const Presents = require('../src/database/models/presents');

function solve(game, keys) {
  const player = {};
  for (const key of keys) {
    const result = game.play(player, key, true);
    if (result.won || result.out) return !!result.won;
  }
  return false;
}

test('all ten games have playable winning paths', t => {
  assert.equal(games.length, 10);
  for (let round = 0; round < 30; round++) {
    const [launch, bells, doors, word, route, , lights, bag, vault] = games.map(g => g.create());
    assert.ok(launch.play({}, 0, false).out);
    assert.ok(solve(launch, [0]));
    for (const game of [bells, word, vault]) {
      assert.ok(solve(game, [...game.answer.replaceAll(' ', '')].map(label => game.labels.indexOf(label))));
    }
    assert.ok(solve(doors, [Number(doors.answer.split(' ')[1]) - 1]));
    assert.ok(Array.from({ length: 64 }, (_, path) =>
      Array.from({ length: 6 }, (_, i) => 1 + ((path >> i) & 1))
    ).some(keys => solve(route, keys)));
    assert.ok(Array.from({ length: 25 }, (_, i) => [i % 5, Math.floor(i / 5)]).some(keys => solve(lights, keys)));
    assert.ok(solve(bag, bag.answer.split(' + ').map(w => bag.labels.indexOf(parseInt(w) + ' kg'))));
  }
  t.mock.method(require('node:crypto'), 'randomInt', min => min === 2 ? 6 : 0);
  assert.ok(solve(games[5].create(), [0, 0, 0, 1]));
  assert.ok(!solve(games[5].create(), [0, 0, 0, 0, 1]));
  assert.ok(solve(games[9].create(), [1, 1, 1]));
  assert.ok(!solve(games[9].create(), [2, 2, 2]));
});

function fixture() {
  const collector = new EventEmitter();
  collector.stop = reason => collector.emit('end', [], reason);
  const posts = [];
  const post = {
    edit: async payload => posts.push(payload),
    createMessageComponentCollector: () => collector
  };
  const message = {
    author: { id: ids.devUserIds[0] }, guild: { id: ids.guildId }, channel: { id: 'arcade' },
    reply: async payload => { posts.push(payload); return post; }
  };
  const click = (id, customId) => collector.emit('collect', {
    user: { id }, customId, deferUpdate: async () => {},
    reply: async payload => assert.equal(payload.flags, 64)
  });
  return { collector, posts, message, click };
}

test('developer menu, valid Discord components, one game per channel and timeout cleanup', async t => {
  const update = t.mock.method(Presents, 'updateOne', async () => {});
  const { message, collector, posts } = fixture();
  await command.execute({ ...message, author: { id: 'other' } }, ['2']);
  assert.equal(posts.length, 0);
  await command.execute(message, []);
  assert.match(posts.pop().embeds[0].toJSON().description, /Snowball Showdown/);
  for (let i = 1; i <= 10; i++) {
    const running = command.execute(message, [String(i)]);
    await Promise.resolve();
    const rows = posts.pop().components.map(row => row.toJSON());
    assert.ok(rows.length <= 5 && rows.every(row => row.components.length <= 5));
    await command.execute(message, ['1']);
    assert.match(posts.pop(), /Finish/);
    collector.stop('time');
    await running;
    assert.deepEqual(posts.pop().components, []);
  }
  assert.equal(update.mock.callCount(), 0);
});

test('early launches eliminate only that player and two winning clicks pay once', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const update = t.mock.method(Presents, 'updateOne', async () => {});
  const { message, posts, click } = fixture();
  const running = command.execute(message, ['1']);
  await Promise.resolve();
  click('early', 'mg:wait:0');
  t.mock.timers.tick(8001);
  assert.match(posts.at(-1).embeds[0].toJSON().description, /GO/);
  for (const id of ['early', 'winner', 'late']) click(id, 'mg:go:0');
  await running;
  assert.equal(update.mock.callCount(), 1);
  assert.deepEqual(update.mock.calls[0].arguments, [{ userId: 'winner' }, { $inc: { amount: 25 } }, { upsert: true }]);
  assert.deepEqual(posts.at(-1).components, []);
});
