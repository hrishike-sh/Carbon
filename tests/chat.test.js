const test = require('node:test');
const assert = require('node:assert/strict');
const chat = require('../src/commands/utility/chat');
const planner = require('../src/utils/chatPlanner');
const admin = require('../src/utils/carbonAdminTools');
const { guildId, chatOwnerId } = require('../src/config');

test('chat and eval deny another developer and other guilds', async () => {
  for (const command of [chat, require('../src/commands/dev/eval')]) {
    for (const [id, server] of [['786150805773746197', guildId], [chatOwnerId, 'other']]) {
      await command.execute({ author: { id }, guild: { id: server } }, ['test'], {});
    }
  }
});

test('reject unknown tools, eval and malformed arguments', () => {
  for (const name of ['constructor', 'run_reviewed_eval', 'get_eval_context', 'unknown', 'list_roles']) {
    assert.throws(() => planner.parsePlan(JSON.stringify({ summary: 'test', actions: [{ name, input: name === 'list_roles' ? '[]' : '{}' }] })));
  }
});

for (const decision of ['approve', 'cancel', 'expired', 'failed update', 'failed action', 'oversize']) {
  test('chat approval flow - ' + decision, async t => {
    const calls = [];
    const plan = planner.parsePlan(JSON.stringify({
      summary: 'Review changes',
      actions: [
        { name: 'delete_channel', input: '{"channel":"testing"}' },
        { name: 'bash', input: decision === 'oversize' ? 'x'.repeat(4096) : 'ls src' }
      ]
    }));
    t.mock.method(planner, 'plan', async () => plan);
    t.mock.method(admin, 'executeTool', async (_, name, args) => {
      calls.push([name, args]);
      return { ok: decision !== 'failed action' };
    });
    t.mock.method(planner, 'runBash', async command => {
      calls.push(command);
      return { ok: true };
    });
    let preview;
    let filterResults;
    const dm = {
      async edit(payload) {
        if (payload.components?.length) preview = payload.embeds[0].description;
      },
      async awaitMessageComponent({ filter }) {
        const customId = decision === 'cancel' ? 'chat:cancel:123' : 'chat:approve:123';
        const user = { id: chatOwnerId };
        filterResults = [
          filter({ user, customId }),
          filter({ user: { id: 'other' }, customId }),
          filter({ user, customId: 'chat:approve:456' }),
          calls.length
        ];
        if (decision === 'expired') throw new Error('timeout');
        return { customId, async update() {
          if (decision === 'failed update') throw new Error('expired interaction');
          calls.push('ack');
        } };
      }
    };
    await chat.execute({
      id: '123', guild: { id: guildId, members: {} }, channel: { id: 'channel' },
      author: { id: chatOwnerId, send: async () => dm }
    }, ['test'], {});
    if (decision === 'oversize') assert.equal(preview, undefined);
    else {
      assert.match(preview, /delete_channel/);
      assert.match(preview, /testing/);
      assert.match(preview, /ls src/);
      assert.deepEqual(filterResults, [true, false, false, 0]);
    }
    const expected = [];
    if (['approve', 'cancel', 'failed action'].includes(decision)) expected.push('ack');
    if (['approve', 'failed action'].includes(decision)) expected.push(['delete_channel', { channel: 'testing' }]);
    if (decision === 'approve') expected.push('ls src');
    assert.deepEqual(calls, expected);
  });
}
