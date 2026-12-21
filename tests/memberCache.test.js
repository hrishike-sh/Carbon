const { EventEmitter } = require('node:events');
const test = require('node:test');
const assert = require('node:assert/strict');
const { Events } = require('discord.js');
const { installMemberCache, waitForCache, usernameIndex } = require('../src/utils/memberCache');
const { resolveNames } = require('../src/utils/roleTargets');
const { runChanges } = require('../src/utils/roleProgress');

test('preloads only FightHub and shares an in-flight fetch with commands', async () => {
  const client = new EventEmitter();
  client.isReady = () => true;
  const cache = new Map();
  let requests = 0;
  let finish;
  const guild = { id: 'fh', available: true, memberCount: 1, members: {
    cache, fetch() {
      requests++;
      return new Promise(resolve => { finish = resolve; });
    }
  } };
  client.guilds = { cache: new Map([['fh', guild]]) };
  installMemberCache(client, guild.id);
  client.emit(Events.GuildCreate, { ...guild, id: 'other' });
  client.emit(Events.ClientReady);
  client.emit(Events.GuildAvailable, guild);
  const updates = [];
  const waiting = waitForCache(guild, (count, total) => updates.push([count, total]));
  const user = { id: '1', username: 'One' };
  cache.set('1', { id: '1', user, guild });
  finish();
  await waiting;
  assert.equal(requests, 1);
  assert.deepEqual(updates, [[0, 1]]);
  assert.equal(usernameIndex(guild).get('one'), '1');
  const before = { ...user };
  user.username = 'Two';
  client.emit(Events.UserUpdate, before, user);
  assert.equal(usernameIndex(guild).get('two'), '1');
  const old = cache.get('1');
  cache.delete('1');
  client.emit(Events.GuildMemberRemove, old);
  const joined = { id: '2', user: { username: 'New' }, guild };
  cache.set('2', joined);
  client.emit(Events.GuildMemberAdd, joined);
  assert.deepEqual([...usernameIndex(guild)], [['new', '2']]);
});

test('partial caches use targeted searches and reject prefix-only matches', async () => {
  const guild = { memberCount: 10, members: {
    cache: new Map(),
    async search() {
      return new Map([['1', { id: '1', user: { username: 'Example' } }]]);
    }
  } };
  const ids = new Set();
  assert.equal(await resolveNames(guild, new Set(['exam', 'example']), ids), 1);
  assert.deepEqual([...ids], ['1']);
});

test('role queue limits concurrency and records individual errors', async () => {
  let active = 0;
  let peak = 0;
  const state = { done: 0, failed: 0 };
  await runChanges({ async edit() {} }, [1, 2, 3, 4, 5], async id => {
    peak = Math.max(peak, ++active);
    await new Promise(resolve => setImmediate(resolve));
    active--;
    if (id === 2) throw new Error('Unknown member');
  }, state);
  assert.equal(peak, 3);
  assert.deepEqual(state, { done: 5, failed: 1 });
});
