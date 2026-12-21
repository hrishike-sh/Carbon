const { Events } = require('discord.js');
const logger = require('./logger');

const loading = new WeakMap();
const indexes = new WeakMap();

function usernameIndex(guild) {
  const cache = guild.members.cache;
  if (cache.size !== guild.memberCount) return null;
  const previous = indexes.get(guild);
  if (previous?.size === cache.size) return previous.names;
  const names = new Map();
  for (const member of cache.values()) {
    const name = member.user.username.toLowerCase();
    names.set(name, names.has(name) ? null : member.id);
  }
  indexes.set(guild, { size: cache.size, names });
  return names;
}

function installMemberCache(client, guildId) {
  // GuildMembers intent keeps discord.js's cache current after the initial fetch.
  function warm(guild) {
    if (!client.isReady() || !guild?.available || guild.id !== guildId || loading.has(guild)) return;
    indexes.delete(guild);
    const pending = guild.members.fetch()
      .then(() => logger.info(`Cached ${guild.members.cache.size}/${guild.memberCount} FightHub members`))
      .catch(error => logger.warn('FightHub member preload failed. Using on-demand lookups.', error))
      .finally(() => loading.delete(guild));
    loading.set(guild, pending);
  }

  client.once(Events.ClientReady, () => warm(client.guilds.cache.get(guildId)));
  client.on(Events.GuildAvailable, warm);
  client.on(Events.GuildCreate, warm);
  for (const event of [Events.GuildMemberAdd, Events.GuildMemberRemove]) {
    client.on(event, member => indexes.delete(member.guild));
  }
  client.on(Events.UserUpdate, (before, after) => {
    if (before.username === after.username) return;
    for (const guild of client.guilds.cache.values()) {
      if (guild.members.cache.has(after.id)) indexes.delete(guild);
    }
  });
}

async function waitForCache(guild, onProgress) {
  const pending = loading.get(guild);
  if (!pending) return;
  const update = () => onProgress(guild.members.cache.size, guild.memberCount);
  const interval = setInterval(update, 5000);
  try {
    update();
    await pending;
  } finally {
    clearInterval(interval);
  }
}

module.exports = { installMemberCache, waitForCache, usernameIndex };
