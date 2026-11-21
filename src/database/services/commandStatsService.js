const CommandStats = require('../models/commandStats');
const logger = require('../../utils/logger');

const DAY_MS = 24 * 60 * 60 * 1000;

function toDateKey(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

function addDays(date, days) {
  return new Date(date.getTime() + days * DAY_MS);
}

function startOfUtcDay(date = new Date()) {
  return new Date(Date.UTC(
    date.getUTCFullYear(),
    date.getUTCMonth(),
    date.getUTCDate()
  ));
}

function startOfUtcWeek(date = new Date()) {
  const day = startOfUtcDay(date);
  const weekday = day.getUTCDay() || 7;
  return addDays(day, 1 - weekday);
}

function startOfUtcMonth(date = new Date()) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
}

function addMonths(date, months) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, 1));
}

function monthKey(date) {
  return date.toISOString().slice(0, 7);
}

function formatWeekKey(date) {
  return `Week of ${toDateKey(date)}`;
}

function getBuckets(period, now = new Date()) {
  if (period === 'monthly') {
    const end = startOfUtcMonth(now);
    return Array.from({ length: 12 }, (_, index) => {
      const start = addMonths(end, index - 11);
      return {
        key: monthKey(start),
        label: monthKey(start),
        start,
        end: addMonths(start, 1)
      };
    });
  }

  if (period === 'weekly') {
    const end = startOfUtcWeek(now);
    return Array.from({ length: 8 }, (_, index) => {
      const start = addDays(end, (index - 7) * 7);
      return {
        key: toDateKey(start),
        label: formatWeekKey(start),
        start,
        end: addDays(start, 7)
      };
    });
  }

  const end = startOfUtcDay(now);
  return Array.from({ length: 14 }, (_, index) => {
    const start = addDays(end, index - 13);
    return {
      key: toDateKey(start),
      label: toDateKey(start).slice(5),
      start,
      end: addDays(start, 1)
    };
  });
}

function normaliseCommandName(commandName) {
  return String(commandName || '').trim().toLowerCase();
}

class CommandStatsService {
  async track({ guildId, commandName, commandType }) {
    const name = normaliseCommandName(commandName);
    if (!guildId || !name || !commandType) return;

    await CommandStats.updateOne(
      {
        guildId,
        commandName: name,
        commandType,
        dateKey: toDateKey()
      },
      { $inc: { uses: 1 } },
      { upsert: true }
    ).catch((err) => {
      logger.error(`Failed to track command stat for ${name}`, err);
    });
  }

  async getUsage({ guildId, period = 'daily', commandName = null }) {
    const buckets = getBuckets(period);
    const query = {
      guildId,
      dateKey: {
        $gte: toDateKey(buckets[0].start),
        $lt: toDateKey(buckets[buckets.length - 1].end)
      }
    };

    const normalisedCommand = normaliseCommandName(commandName);
    if (normalisedCommand) query.commandName = normalisedCommand;

    const bucketByDate = new Map();
    for (const bucket of buckets) {
      bucket.uses = 0;
      for (let day = bucket.start; day < bucket.end; day = addDays(day, 1)) {
        bucketByDate.set(toDateKey(day), bucket);
      }
    }

    const totalsByCommand = new Map();
    let prefixTotal = 0;
    let slashTotal = 0;

    const docs = CommandStats.find(query)
      .select({ dateKey: 1, commandName: 1, commandType: 1, uses: 1, _id: 0 })
      .lean()
      .cursor({ batchSize: 500 });

    for await (const doc of docs) {
      const bucket = bucketByDate.get(doc.dateKey);
      if (!bucket) continue;

      bucket.uses += doc.uses;
      totalsByCommand.set(
        doc.commandName,
        (totalsByCommand.get(doc.commandName) || 0) + doc.uses
      );

      if (doc.commandType === 'slash') slashTotal += doc.uses;
      else prefixTotal += doc.uses;
    }

    return {
      period,
      commandName: normalisedCommand,
      buckets: buckets.map((bucket) => ({
        label: bucket.label,
        value: bucket.uses || 0
      })),
      total: prefixTotal + slashTotal,
      prefixTotal,
      slashTotal,
      topCommands: [...totalsByCommand.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 8)
        .map(([name, uses]) => ({ name, uses }))
    };
  }
}

module.exports = {
  CommandStatsService: new CommandStatsService(),
  getBuckets,
  toDateKey
};
