// Explicit opt-in only. Uses the signed-in Codex CLI and consumes subscription quota.
const test = require('node:test');
const assert = require('node:assert/strict');
const ChatSession = require('../src/database/models/chatSession');
const chat = require('../src/commands/utility/chat');
const planner = require('../src/utils/chatPlanner');
const admin = require('../src/utils/carbonAdminTools');
const { guildId, chatOwnerId } = require('../src/config');

test('real Codex CLI summarizes a status check and isolates two threads', {
  skip: process.env.CARBON_LIVE_CODEX !== '1'
}, async t => {
  const records = new Map();
  t.mock.method(ChatSession.prototype, 'save', async function () {
    records.set(this.id, this.toObject());
    return this;
  });
  t.mock.method(ChatSession, 'create', data => new ChatSession(data).save());
  t.mock.method(ChatSession, 'findById', id => ChatSession.hydrate(records.get(id)));
  const bash = t.mock.method(planner, 'runBash', async () => assert.fail('Unexpected shell action'));
  const discord = t.mock.method(admin, 'executeTool', async () => assert.fail('Unexpected Discord action'));
  t.mock.method(planner, 'vpsStatus', async () => ({
    ok: true, rootDiskBytes: { total: 107374182400, used: 42949672960, available: 64424509440 }
  }));
  const client = { user: { id: 'bot' } };
  const owner = { author: { id: chatOwnerId }, guild: { id: guildId, members: {} } };
  function makeThread(id) {
    const edits = [];
    return {
      id, edits, isThread: () => true, ownerId: client.user.id,
      async send() {
        return {
          async edit(payload) { edits.push(payload); },
          async awaitMessageComponent({ filter }) {
            const click = { user: owner.author, customId: 'chat:cancel:' + id, update: this.edit };
            assert.ok(filter(click));
            return click;
          }
        };
      }
    };
  }
  const a = makeThread('111111111111111111');
  const b = makeThread('222222222222222222');
  async function start(thread, text) {
    await chat.execute({ ...owner, id: thread.id, channel: { isThread: () => false },
      startThread: async () => thread }, [text], client);
    assert.ok(records.get(thread.id).sessionId, thread.edits.at(-1).content);
  }
  async function reply(thread, text) {
    assert.ok(await chat.continueThread({ ...owner, id: thread.id, channel: thread, content: text }, client));
    const content = thread.edits.at(-1).content;
    t.diagnostic(content);
    return content;
  }
  await Promise.all([start(a, 'test'), start(b, 'Remember the word kumquat for this chat. Just acknowledge.')]);
  const first = records.get(a.id).sessionId;
  assert.notEqual(first, records.get(b.id).sessionId);
  const [answer, remembered] = await Promise.all([
    reply(a, 'how much storage is being used on the vps?'),
    reply(b, 'What word did I ask you to remember?')
  ]);
  assert.match(answer, /40|42[.,]9/);
  assert.doesNotMatch(answer, /rootDiskBytes|42949672960|Cancelled/);
  assert.equal(planner.vpsStatus.mock.callCount(), 1);
  assert.match(remembered, /kumquat/i);
  const followup = await reply(a, 'What was my previous question about? Answer from chat history only.');
  assert.match(followup, /disk|storage|space/i);
  assert.doesNotMatch(followup, /kumquat/i);
  assert.equal(first, records.get(a.id).sessionId);
  assert.equal(bash.mock.callCount() + discord.mock.callCount(), 0);
});
