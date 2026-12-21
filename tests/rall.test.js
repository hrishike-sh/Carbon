const test = require('node:test');
const assert = require('node:assert/strict');
const { Collection, PermissionFlagsBits } = require('discord.js');
const command = require('../src/commands/moderation/rall');

function fixture(ids = ['1']) {
  const role = { members: new Collection(), id: '42', editable: true, comparePositionTo: () => -1 };
  const holders = new Set(ids);
  const output = [];
  const calls = [];
  const pages = [];
  const members = {
    async list({ after, limit }) {
      pages.push(after);
      return new Collection(ids.filter(id => Number(id) > Number(after || 0)).slice(0, limit).map(id => [
        id, { roles: {
          cache: new Set(holders.has(id) ? ['42'] : []),
          async remove(roleId) {
            calls.push([id, roleId]);
            holders.delete(id);
          }
        } }
      ]));
    }
  };
  const message = {
    guild: { id: '123', memberCount: ids.length, members, roles: {
      cache: new Map([['42', role]]),
      async fetchMemberCounts() { return new Map([['42', holders.size]]); }
    } },
    author: { id: '99' },
    member: {
      permissions: { has: bit => bit === PermissionFlagsBits.Administrator },
      roles: { highest: {} }
    },
    async reply(value) {
      output.push(value.embeds?.[0].description || value);
      return { async edit(edit) { output.push(edit.embeds[0].description); } };
    }
  };
  const run = (args = ['<@&42>']) => command.execute(message, args);
  return { run, message, role, holders, output, calls, pages };
}

test('rejects ambiguous targets, non-admins, managed roles and hierarchy violations before scanning', async () => {
  const { run, message, role, pages } = fixture();
  await run(['<@&42>', '<@&42>']);
  role.managed = true;
  await run();
  role.managed = false;
  role.editable = false;
  await run();
  role.editable = true;
  for (const position of [0, 1]) {
    role.comparePositionTo = () => position;
    await run();
  }
  role.comparePositionTo = () => -1;
  message.member.permissions.has = () => false;
  await run();
  assert.deepEqual(pages, []);
});

test('scans all pages, removes only the target role, reports progress and verifies zero', async () => {
  const { run, holders, calls, output, pages } = fixture(Array.from({ length: 1001 }, (_, i) => String(i + 1)));
  holders.clear();
  holders.add('1');
  holders.add('1001');
  await run();
  assert.deepEqual(pages, [undefined, '1000']);
  assert.deepEqual(calls, [['1', '42'], ['1001', '42']]);
  assert.match(output[1], /Scanning/);
  assert.match(output[2], /^▱{10} 0\/2 · 2 left\n<t:\d+:R>$/);
  assert.match(output.at(-1), /^▰{10} 2\/2 · 0 left\n2 removed · Took (under 1s|\d+s)$/);
});

test('does not claim success when the role is reassigned', async () => {
  const { run, holders, output } = fixture();
  holders.delete = () => false;
  await run();
  assert.match(output.at(-1), /^▱{10} 0\/1 · 1 left\n1 removed · Took /);
});

test('blocks overlapping runs and releases the lock after a permission failure', async () => {
  const { run, holders, output } = fixture();
  holders.delete = () => { throw Object.assign(new Error(), { status: 403 }); };
  await Promise.all([run(), run()]);
  assert.match(output[1], /already running/);
  assert.match(output.at(-1), /0\/1 · 1 left\n0 removed · 1 failed · Took /);
  holders.clear();
  await run();
  assert.match(output.at(-1), /0\/0 · 0 left\n0 removed · Took /);
});

test('matching role counts use cached holders without listing members', async () => {
  const { message, role, holders, pages, run, output } = fixture();
  let checks = 0;
  message.guild.roles.fetchMemberCounts = async () => {
    checks++;
    return new Map([['42', holders.size]]);
  };
  role.members.set('1', { roles: { async remove() { holders.clear(); } } });
  await run();
  assert.equal(checks, 2);
  assert.deepEqual(pages, []);
  assert.match(output.at(-1), /1 removed/);
});

test('count endpoint outage falls back to scans for removal and verification', async () => {
  const { message, pages, run, output } = fixture();
  message.guild.roles.fetchMemberCounts = async () => { throw new Error('Unavailable'); };
  await run();
  assert.deepEqual(pages, [undefined, undefined]);
  assert.match(output.at(-1), /0 left/);
});
