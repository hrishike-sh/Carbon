const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { ids } = require('../src/config');
const command = require('../src/commands/presents24/mg');
const games = require('../src/utils/christmasGames');
const Presents = require('../src/database/models/presents');
const addPresents = require('../src/commands/presents24/addpresents');

test('only server administrators can award positive whole presents to members', async t => {
  const { PermissionFlagsBits } = require('discord.js');
  const { message, posts } = fixture();
  const id = '123456789012345678';
  const update = t.mock.method(Presents, 'findOneAndUpdate', async () => ({ amount: 125 }));
  message.member = { permissions: { has: () => false } };
  await addPresents.execute(message, [id, '100']);
  assert.match(posts.pop(), /Administrator/);
  message.member.permissions.has = bit => bit === PermissionFlagsBits.Administrator;
  await addPresents.execute({ ...message, guild: { id: 'other' } }, [id, '100']);
  message.guild.members = { fetch: async () => ({ id, user: { bot: true } }) };
  await addPresents.execute(message, [id, '100']);
  message.guild.members.fetch = async userId => ({ id: userId, user: { bot: false } });
  for (const amount of ['0', '-1', '1.5', '1e3', '9007199254740992']) {
    await addPresents.execute(message, [id, amount]);
  }
  assert.equal(update.mock.callCount(), 0);
  for (const target of [id, `<@${id}>`]) {
    await addPresents.execute(message, [target, '100']);
    assert.match(posts.pop().content, /125/);
    assert.deepEqual(update.mock.calls.at(-1).arguments, [
      { userId: id }, { $inc: { amount: 100 } }, { upsert: true, returnDocument: 'after' }
    ]);
  }
});

function solve(game, keys) {
  const player = {};
  for (const key of keys) {
    const result = game.play(player, key, true);
    if (result.won || result.out) return !!result.won;
  }
  return false;
}

function fixture() {
  const collector = new EventEmitter();
  collector.stop = reason => collector.emit('end', [], reason);
  const posts = [];
  const post = {
    edit: async payload => posts.push(payload),
    createMessageComponentCollector: ({ time }) => { collector.time = time; return collector; }
  };
  const message = {
    author: { id: ids.devUserIds[0] }, guild: { id: ids.guildId }, channel: { id: 'arcade', createMessageCollector({ filter, time }) { collector.filter = filter; collector.time = time; return collector; } },
    reply: async payload => { posts.push(payload); return post; }
  };
  const replies = [];
  const click = (id, customId, overrides = {}) => collector.emit('collect', {
    user: { id }, customId, deferUpdate: async () => {},
    reply: async payload => { assert.equal(payload.flags, 64); replies.push(['first', id, payload.content]); },
    editReply: async payload => replies.push(['edit', id, payload.content]),
    ...overrides
  });
  return { collector, posts, message, click, replies };
}

test('developer menu, valid Discord components, one game per channel and timeout cleanup', async t => {
  const update = t.mock.method(Presents, 'updateOne', async () => {});
  const { message, collector, posts } = fixture();
  await command.execute({ ...message, author: { id: 'other' } }, ['2']);
  assert.equal(posts.length, 0);
  await command.execute(message, []);
  assert.match(posts.pop().embeds[0].toJSON().description, /Sleigh Slalom/);
  assert.deepEqual(games.map(game => game.id), [1, 2, 3, 4, 5, 6, 8]);
  for (const i of [1, 2, 3, 4, 5, 6, 8]) {
    const running = command.execute(message, [String(i)]);
    await Promise.resolve();
    const rows = posts.pop().components.map(row => row.toJSON());
    assert.ok(collector.time >= 12000 && collector.time <= 20000);
    assert.ok(rows.length <= 5 && rows.every(row => row.components.length <= 5));
    await command.execute(message, ['1']);
    assert.match(posts.pop(), /Finish/);
    collector.stop('time');
    await running;
    assert.deepEqual(posts.pop().components, []);
  }
  assert.equal(update.mock.callCount(), 0);
});

test('replace missing feedback and reuse the replacement without spending another guess on restore', async t => {
  const { message, collector, click } = fixture();
  const game = games[2].create();
  t.mock.method(games[2], 'create', () => game);
  const keys = game.labels.filter(label => 'Door ' + label !== game.answer).map(label => 'mg:go:' + (Number(label) - 1));
  const running = command.execute(message, ['3']);
  await Promise.resolve();
  const events = [];
  const replacement = {
    followUp: async ({ content, flags }) => {
      assert.equal(flags, 64);
      events.push(['new', content]);
      return { id: 'replacement' };
    },
    webhook: { editMessage: async (id, { content }) => events.push([id, content]) }
  };
  click('a', keys[0], { editReply: async () => { throw Object.assign(new Error(), { code: 10008 }); } });
  click('a', keys[1], replacement);
  click('a', keys[2]);
  click('a', keys[2], replacement);
  click('a', keys[3]);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(events.map(([kind]) => kind), ['new', 'replacement', 'new', 'replacement']);
  assert.equal(events[1][1], events[2][1]);
  assert.match(events[3][1], /1 left/);
  collector.stop('time');
  await running;
});

test('early launches eliminate only that player and two winning clicks pay once', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const update = t.mock.method(Presents, 'updateOne', async () => {});
  const { message, posts, click } = fixture();
  const running = command.execute(message, ['1']);
  await Promise.resolve();
  click('early', 'mg:wait:0');
  t.mock.timers.tick(5001);
  assert.match(posts.at(-1).embeds[0].toJSON().description, /GO/);
  for (const id of ['early', 'winner', 'late']) click(id, 'mg:go:0');
  await running;
  assert.equal(update.mock.callCount(), 1);
  assert.deepEqual(update.mock.calls[0].arguments, [{ userId: 'winner' }, { $inc: { amount: 25 } }, { upsert: true }]);
  assert.deepEqual(posts.at(-1).components, []);
});

test('bells eliminate on the first mistake and reuse the first private response', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const update = t.mock.method(Presents, 'updateOne', async () => {});
  const { message, posts, click, replies } = fixture();
  const running = command.execute(message, ['2']);
  await Promise.resolve();
  const notes = posts[0].embeds[0].data.description.split('\n').at(-1).split(' ');
  const keys = notes.map(note => games[1].create().labels.indexOf(note));
  t.mock.timers.tick(4000);
  click('a', 'mg:go:' + keys[0]);
  click('a', 'mg:go:' + ((keys[1] + 1) % 4));
  for (const id of ['a', 'b']) for (const key of keys) click(id, 'mg:go:' + key);
  await running;
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(update.mock.calls[0].arguments[0].userId, 'b');
  for (const id of ['a', 'b']) assert.equal(replies.filter(([kind, who]) => kind === 'first' && who === id).length, 1);
  assert.equal(replies.filter(([, id]) => id === 'a').length, 2);
  assert.match(replies.at(-1)[2], /You won/);
});

test('chat scramble only accepts a human typing the complete answer', async t => {
  const game = games[3].create();
  assert.notEqual(game.prompt.split('## ')[1].replaceAll(' ', ''), game.answer);
  t.mock.method(games[3], 'create', () => game);
  const update = t.mock.method(Presents, 'updateOne', async () => {});
  const { message, collector, posts } = fixture();
  const running = command.execute(message, ['4']);
  await Promise.resolve();
  assert.deepEqual(posts[0].components, []);
  const answer = { author: { id: 'human' }, content: '  ' + game.answer.toLowerCase() };
  assert.equal(collector.filter({ ...answer, author: { bot: true } }), false);
  assert.equal(collector.filter({ ...answer, content: 'maybe ' + game.answer }), false);
  assert.equal(collector.filter(answer), true);
  collector.emit('collect', answer);
  await running;
  assert.equal(update.mock.calls[0].arguments[0].userId, 'human');
});

test('moving snowman ignores old frames and double throws and stops on a win', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const update = t.mock.method(Presents, 'updateOne', async () => {});
  const { message, posts, click, replies, collector } = fixture();
  collector.once('end', () => { collector.ended = true; });
  const running = command.execute(message, ['5']);
  await Promise.resolve();
  let previous;
  for (let turn = 0; turn < 3; turn++) {
    const buttons = posts.at(-1).components.flatMap(row => row.toJSON().components);
    const target = buttons.find(b => b.label === '⛄').custom_id;
    if (previous) click('a', previous);
    click('a', target);
    click('a', target);
    previous = target;
    await new Promise(resolve => setImmediate(resolve));
    t.mock.timers.tick(1500);
  }
  await running;
  assert.equal(replies.length, 3);
  assert.equal(update.mock.callCount(), 1);
  assert.equal(posts.length, 4);
});

test('moving puzzles can be solved from the displayed clues', () => {
  for (let round = 0; round < 30; round++) {
    const [launch, bells, doors, , , belt, race] = games.map(g => g.create());
    assert.ok(solve(launch, [0]));
    assert.ok(solve(bells, bells.answer.split(' ').map(note => bells.labels.indexOf(note))));
    assert.ok(solve(doors, [Number(doors.answer.split(' ')[1]) - 1]));
    const order = belt.prompt.split('\n').at(-1).split(' → ');
    const player = {};
    for (const [turn, toy] of order.entries()) {
      const frame = belt.frame(turn);
      assert.equal(!!frame.play(player, frame.labels.indexOf(toy)).won, turn === 3);
    }
    const rider = {};
    for (let turn = 0; turn < 5; turn++) {
      const frame = race.frame(turn);
      const [from, to] = frame.text.split('\n').map(line => line.split(' '));
      assert.equal(!!frame.play(rider, to.indexOf('🟦') - from.indexOf('🛷') + 1).won, turn === 4);
    }
  }
});

test('random games require active chat, share the manual lock and cool down per channel', async t => {
  const handler = require('../src/events/messageCreate/christmasGames');
  const { ChannelType } = require('discord.js');
  const { message, collector, posts } = fixture();
  let now = 100000;
  t.mock.method(Date, 'now', () => now);
  t.mock.method(Math, 'random', () => 0);
  message.content = 'hello';
  message.client = { user: {} };
  Object.assign(message.channel, {
    type: ChannelType.GuildText,
    permissionsFor: () => ({ has: () => true }),
    send: message.reply
  });
  const chat = () => handler.execute(message);
  await handler.execute({ ...message, author: { bot: true } });
  await handler.execute({ ...message, content: 'fh presents' });
  await chat();
  now += 61000;
  for (let i = 0; i < 4; i++) await chat();
  assert.equal(posts.length, 0);
  const running = chat();
  await Promise.resolve();
  assert.match(posts[0].embeds[0].data.title, /Sleigh Launch/);
  await command.execute(message, ['2']);
  assert.match(posts.pop(), /Finish/);
  collector.stop('time');
  await running;
  now += 599999;
  for (let i = 0; i < 6; i++) await chat();
  assert.equal(posts.length, 2);
  now++;
  for (let i = 0; i < 4; i++) await chat();
  const next = chat();
  await Promise.resolve();
  assert.equal(posts.length, 3);
  collector.stop('time');
  await next;
});
