const test = require('node:test');
const assert = require('node:assert/strict');
const ChatSession = require('../src/database/models/chatSession');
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
    t.mock.method(ChatSession, 'create', async () => ({ save: async () => {} }));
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
    const summarize = t.mock.method(planner, 'summarize', async (_, report) =>
      report.skipped ? 'I stopped after the first step failed.' : 'I finished both steps.');
    let preview;
    let filterResults;
    const results = [];
    const sendDM = t.mock.fn();
    const review = {
      async edit(payload) {
        if (payload.components?.length) preview = payload.embeds[0].description;
        else results.push(payload.content);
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
      id: '123', guild: { id: guildId, members: {} }, channel: { id: 'channel', isThread: () => false },
      startThread: async () => ({
        id: '123',
        async send(payload) {
          if (payload.embeds.length) results.push(payload);
          return review;
        }
      }),
      author: { id: chatOwnerId, send: sendDM }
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
    assert.equal(sendDM.mock.callCount(), 0);
    assert.equal(summarize.mock.callCount(), expected.length > 1 ? 1 : 0);
    if (decision === 'approve') assert.deepEqual(results, ['I finished both steps.']);
    if (decision === 'failed action') assert.deepEqual(results, ['I stopped after the first step failed.']);
  });
}

test('Linux Bash starts at the real project root', { skip: process.platform !== 'linux' }, async () => {
  const result = await planner.runBash('pwd -P');
  assert.equal(result.ok, true);
  assert.equal(result.stdout.trim(), require('node:fs').realpathSync(require('node:path').resolve(__dirname, '..')));
});

test('Codex JSON events must identify the expected session', () => {
  const id = '12345678-1234-1234-1234-123456789abc';
  const events = JSON.stringify({ type: 'thread.started', thread_id: id }) + '\n{}\n';
  assert.equal(planner.sessionFromEvents(events), id);
  assert.equal(planner.sessionFromEvents(events, id), id);
  assert.throws(() => planner.sessionFromEvents(events, 'other'));
  assert.throws(() => planner.sessionFromEvents('{}'));
});

test('empty chat opens a thread, follow-ups resume in order and stay isolated', async t => {
  const sessions = new Map();
  const calls = [];
  const client = { user: { id: 'bot' } };
  const owner = { author: { id: chatOwnerId }, guild: { id: guildId } };
  t.mock.method(ChatSession, 'create', async ({ _id }) => {
    const session = { async save() { sessions.set(_id, { ...this }); } };
    await session.save();
    return session;
  });
  t.mock.method(ChatSession, 'findById', async id => sessions.has(id) ? { ...sessions.get(id) } : null);
  t.mock.method(planner, 'plan', async (text, id, session) => {
    calls.push([text, id, session.sessionId]);
    return { sessionId: 'codex-' + id, summary: 'Answer', actions: [] };
  });
  const threads = {};
  for (const id of ['a', 'b']) {
    threads[id] = { id, isThread: () => true, ownerId: 'bot', send: async () => ({ edit: async () => {} }) };
    await chat.execute({ ...owner, id, channel: { isThread: () => false }, startThread: async () => threads[id] }, [], client);
  }
  const reply = (id, content, author = owner.author) => chat.continueThread({ ...owner, author, channel: threads[id], content }, client);
  assert.equal(await reply('a', 'intruder', { id: 'other' }), false);
  assert.equal(calls.length, 0);
  await Promise.all([reply('a', 'first'), reply('a', 'second')]);
  await reply('b', 'unrelated');
  await reply('a', 'fh chat third');
  assert.deepEqual(calls, [
    ['first', 'a', undefined], ['second', 'a', 'codex-a'],
    ['unrelated', 'b', undefined], ['third', 'a', 'codex-a']
  ]);
});

test('follow-up plans resume the original Codex session without fresh-only flags', async t => {
  const id = '12345678-1234-1234-1234-123456789abc';
  const calls = [];
  t.mock.method(require('node:child_process'), 'execFile', (file, args, options, done) => {
    assert.equal(file, 'codex');
    calls.push(args);
    const stdin = new (require('node:stream').PassThrough)();
    const plan = calls.length === 1
      ? { summary: 'What would you like to test?', actions: [] }
      : { summary: 'Check disk space', actions: [{ name: 'bash', input: 'df -h' }] };
    require('node:fs').writeFileSync(args[args.indexOf('-o') + 1], JSON.stringify(plan));
    done(null, JSON.stringify({ type: 'thread.started', thread_id: id }));
    return { stdin };
  });
  const first = await planner.plan('test', '123');
  const second = await planner.plan('How much storage is being used on the VPS?', '123', first);
  assert.ok(calls[0].includes('--no-subagents'));
  assert.ok(!calls[0].includes('resume'));
  assert.ok(calls[1].includes('resume'));
  assert.ok(!calls[1].includes('--no-subagents'));
  assert.deepEqual(calls[1].slice(-2), [id, '-']);
  assert.equal(second.sessionId, first.sessionId);
  assert.deepEqual(second.actions, [{ name: 'bash', command: 'df -h' }]);
});

test('failed resume keeps the session retryable and excludes raw errors from Discord and logs', async t => {
  const logger = require('../src/utils/logger');
  const errorLog = t.mock.method(logger, 'error', () => {});
  const session = { sessionId: 'original', save: async () => {} };
  t.mock.method(ChatSession, 'findById', async () => session);
  let attempts = 0;
  t.mock.method(planner, 'plan', async (_, __, saved) => {
    assert.equal(saved.sessionId, 'original');
    if (++attempts === 1) throw Object.assign(new Error('sensitive diagnostic'), { code: 1 });
    return { sessionId: saved.sessionId, summary: 'Recovered', actions: [] };
  });
  const replies = [];
  const channel = {
    id: 'thread', ownerId: 'bot', isThread: () => true,
    send: async () => ({ edit: async payload => replies.push(payload.content) })
  };
  const message = { channel, guild: { id: guildId }, author: { id: chatOwnerId }, content: 'test' };
  for (let i = 0; i < 2; i++) await chat.continueThread(message, { user: { id: 'bot' } });
  assert.deepEqual(replies, ['Could not resume the Codex session. Nothing ran.', 'Recovered']);
  assert.equal(errorLog.mock.callCount(), 1);
  assert.doesNotMatch(JSON.stringify(errorLog.mock.calls[0].arguments), /sensitive diagnostic/);
});

for (const fail of [false, true]) {
  test('automatic Discord and status checks never post raw data, summary failure=' + fail, async t => {
    const edits = [];
    const session = { save: async () => {} };
    t.mock.method(ChatSession, 'create', async () => session);
    t.mock.method(planner, 'plan', async () => ({
      sessionId: 'test',
      actions: [{ name: 'list_roles', args: {} }, { name: 'vps_status', args: {} }]
    }));
    t.mock.method(admin, 'executeTool', async () => ({ ok: true, data: 'raw result' }));
    t.mock.method(planner, 'vpsStatus', async () => ({ ok: true, used: 42 }));
    t.mock.method(planner, 'summarize', async (_, results) => {
      if (fail) throw new Error('private data');
      return 'I checked both. Disk usage is ' + JSON.parse(results.steps[1].data).used + ' GB.';
    });
    const review = { edit: async payload => edits.push(payload) };
    await chat.execute({
      id: '123', guild: { id: guildId, members: {} }, channel: { isThread: () => false },
      startThread: async () => ({ id: '123', send: async () => review }),
      author: { id: chatOwnerId }
    }, ['check'], {});
    assert.equal(edits.length, 1);
    assert.equal(edits[0].content, session.outcome);
    assert.match(session.outcome, fail ? /could not summarize/ : /42 GB/);
    assert.doesNotMatch(JSON.stringify(edits), /private data|raw result|Approve/);
  });
}
