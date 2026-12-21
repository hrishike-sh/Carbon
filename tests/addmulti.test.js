const test = require('node:test');
const assert = require('node:assert/strict');
const { PermissionFlagsBits } = require('discord.js');
const command = require('../src/commands/moderation/addmulti');
const { parseTargets } = require('../src/utils/roleTargets');

test('pasted labels are not extra targets, even when numeric or formatted', () => {
  const { ids, names } = parseTargets(`.silly.soul (856854628771561492)
9123280113969412059952 (814636237788282921)
Carbon (855652438919872552)
*scammy* (1465095106263515460)
123456789012345678 (855652438919872552)
<@!856854628771561492>, 814636237788282921`);
  assert.deepEqual([...ids], ['856854628771561492', '814636237788282921',
    '855652438919872552', '1465095106263515460']);
  assert.equal(names.size, 0);
});

test('moderator role alone cannot use addmulti', async () => {
  const reply = await command.execute({
    member: { roles: { cache: { has: () => true } }, permissions: { has: () => false } },
    reply: text => text
  }, []);
  assert.match(reply, /Administrator/);
});

test('admin sees progress, a relative ETA and final results in one embed', async () => {
  const role = { id: '42', editable: true, comparePositionTo: () => 0 };
  const added = [];
  const output = [];
  const message = {
    member: {
      permissions: { has: bit => bit === PermissionFlagsBits.Administrator },
      roles: { highest: role }
    },
    guild: { id: '123', roles: { cache: new Map([['42', role]]) } },
    author: { id: '9' },
    client: { rest: { async put(path) {
      if (path.includes('814636237788282921')) throw new Error('Unknown member');
      added.push(path);
    } } },
    async reply(value) {
      output.push(value.embeds[0].description);
      return { async edit(edit) { output.push(edit.embeds[0].description); } };
    }
  };
  await command.execute(message, ['<@&42>\n.silly.soul', '(856854628771561492)\n814636237788282921']);
  assert.deepEqual(added, ['/guilds/123/members/856854628771561492/roles/42']);
  assert.match(output[0], /^▱{10} 0\/2 · 2 left\n<t:\d+:R>$/);
  assert.match(output.at(-1), /^▰{5}▱{5} 1\/2 · 1 left\n1 added · 1 failed · Took /);
});

test('mixed input resolves exact usernames and deduplicates before progress', async () => {
  const id = '856854628771561492';
  const role = { id: '42', editable: true, comparePositionTo: () => -1 };
  const calls = [];
  const output = [];
  const members = {
    cache: new Map([[id, '.Silly.Soul'], ['2', 'Carbon'], ['3', 'carbon']].map(
        ([key, username]) => [key, { id: key, user: { username } }]
      )),
    async search({ query }) {
      assert.equal(query, 'missing');
      return new Map();
    }
  };
  await command.execute({
    member: { permissions: { has: () => true }, roles: { highest: role } },
    author: { id: '9' },
    client: { rest: { async put(path) { calls.push(path); } } },
    guild: { id: '123', memberCount: 3, roles: { cache: new Map([['42', role]]) }, members },
    async reply() {
      return { async edit(value) { output.push(value.embeds[0].description); } };
    }
  }, ['42', '.silly.soul,', '@.SILLY.SOUL', id, '<@' + id + '>', 'Carbon', 'missing']);
  assert.deepEqual(calls, ['/guilds/123/members/' + id + '/roles/42']);
  assert.match(output[0], /0\/1 · 1 left/);
  assert.match(output.at(-1), /1 added[\s\S]+ambiguous usernames: 2/);
});
