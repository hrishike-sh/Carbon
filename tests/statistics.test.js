const test = require('node:test');
const assert = require('node:assert/strict');
const CommandStats = require('../src/database/models/commandStats');
const { CommandStatsService } = require('../src/database/services/commandStatsService');
const statistics = require('../src/commands/info/statistics');
const hourly = require('../src/events/hourlyStats');

const now = new Date('2026-01-10T18:00:00Z');

function stubHistory(t, days, recent = []) {
  t.mock.method(CommandStats, 'aggregate', async () => days);
  t.mock.method(CommandStats, 'find', () => ({
    select: () => ({ lean: async () => recent })
  }));
}

test('insights combine command types, compare full UTC weeks and carry yesterday’s streak', async t => {
  stubHistory(t, [
    { _id: '2025-12-27', uses: 8 },
    { _id: '2026-01-02', uses: 1 },
    { _id: '2026-01-03', uses: 4 },
    { _id: '2026-01-08', uses: 2 },
    { _id: '2026-01-09', uses: 3 }
  ], [
    { commandName: 'one', dateKey: '2025-12-27', uses: 8 },
    { commandName: 'two', dateKey: '2026-01-02', uses: 1 },
    { commandName: 'two', dateKey: '2026-01-03', uses: 2 },
    { commandName: 'two', dateKey: '2026-01-03', uses: 2 },
    { commandName: 'two', dateKey: '2026-01-08', uses: 2 },
    { commandName: 'two', dateKey: '2026-01-09', uses: 3 }
  ]);
  const result = await CommandStatsService.getInsights({ guildId: 'g', now });
  assert.deepEqual(CommandStats.find.mock.calls[0].arguments[0], {
    guildId: 'g', dateKey: { $gte: '2025-12-27', $lt: '2026-01-10' }
  });
  assert.equal(result.total, 18);
  assert.deepEqual(result.record, { date: '2025-12-27', uses: 8 });
  assert.equal(result.streak, 2);
  assert.equal(result.longest, 2);
  assert.deepEqual(result.weeks, { current: 9, previous: 9 });
  assert.equal(result.gain.delta, 8);
  assert.equal(result.drop.delta, -8);
});

test('empty and lapsed histories have no current streak and filters apply to both queries', async t => {
  const days = [];
  stubHistory(t, days);
  const query = { guildId: 'g', now, commandName: 'PING' };
  const empty = await CommandStatsService.getInsights(query);
  assert.equal(empty.record, null);
  assert.equal(empty.streak, 0);
  days.push({ _id: '2025-11-30', uses: 5 }, { _id: '2025-12-01', uses: 5 });
  const result = await CommandStatsService.getInsights(query);
  assert.equal(result.streak, 0);
  assert.equal(result.longest, 2);
  assert.equal(CommandStats.aggregate.mock.calls[0].arguments[0][0].$match.commandName, 'ping');
  assert.equal(CommandStats.find.mock.calls[0].arguments[0].commandName, 'ping');
});

test('alias filter survives switching from daily to insights', async t => {
  stubHistory(t, [{ _id: '2025-01-01', uses: 2 }]);
  t.mock.method(CommandStatsService, 'getUsage', async ({ commandName }) => {
    assert.equal(commandName, 'statistics');
    return { buckets: [], total: 0, prefixTotal: 0, slashTotal: 0, period: 'daily' };
  });
  const handlers = {};
  const message = {
    guild: { id: 'g' },
    reply: async () => ({
      createMessageComponentCollector: () => ({ on: (key, fn) => { handlers[key] = fn; } })
    })
  };
  const commands = new Map([['stats', statistics]]);
  await statistics.execute(message, ['stats'], { state: { commands } });
  let payload;
  await handlers.collect({
    customId: 'stats_insights', deferUpdate: async () => {},
    editReply: async data => { payload = data; }
  });
  assert.match(payload.embeds[0].toJSON().title, /statistics/);
  assert.equal(CommandStats.find.mock.calls[0].arguments[0].commandName, 'statistics');
});

test('hourly outcomes use completions, including events started last hour, and reset', t => {
  let tick;
  t.mock.method(global, 'setInterval', fn => {
    tick = fn;
    return { unref() {} };
  });
  let report;
  const channel = {
    isTextBased: () => true,
    send: async payload => { report = payload.embeds[0].toJSON(); }
  };
  const counts = {
    activeUsers: new Set(), messagesRead: 0, commandsRan: 0, slashCommandsRan: 0,
    coinEventsTriggered: 4, heistsTriggered: 2, mathEventsTriggered: 2,
    heistsClosed: 0, heistsJoined: 0, heistEntries: 0, mathSolved: 0, mathExpired: 0
  };
  hourly.execute({ state: { counts }, channels: { cache: { get: () => channel } } });
  Object.assign(counts, { heistsClosed: 2, heistsJoined: 1, heistEntries: 3, mathSolved: 1, mathExpired: 1 });
  tick();
  assert.match(report.fields.at(-1).value, /1\/2 · 1\.5 players/);
  assert.match(report.fields.at(-1).value, /1\/2 \(50%\)/);
  tick();
  assert.ok(!report.fields.some(field => field.name.includes('finished')));
});
