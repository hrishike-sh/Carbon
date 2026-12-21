const { Client, Events, GatewayIntentBits, Partials, Collection, Options } = require('discord.js');
const logger = require('../utils/logger');

function createClient() {
  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
      GatewayIntentBits.GuildMembers,
      GatewayIntentBits.GuildMessageReactions
    ],
    partials: [Partials.Reaction, Partials.Message],
    makeCache: Options.cacheWithLimits({
      ...Options.DefaultMakeCacheSettings,
      ReactionUserManager: 0
    })
  });

  client.state = {
    commands: new Collection(),
    slashCommands: new Collection(),
    snipes: {
      snipes: new Collection(),
      esnipes: new Collection()
    },
    afks: new Map(),
    afkIgnore: new Set(),
    highlights: null,
    lastHighlightPing: null,
    counts: {
      commandsRan: 0,
      messagesRead: 0,
      slashCommandsRan: 0,
      coinEventsTriggered: 0,
      heistsTriggered: 0,
      mathEventsTriggered: 0,
      heistsClosed: 0,
      heistsJoined: 0,
      heistEntries: 0,
      mathSolved: 0,
      mathExpired: 0,
      activeUsers: new Set()
    }
  };

  function clearSnipeHistory(channel) {
    for (const cache of Object.values(client.state.snipes)) {
      const history = cache.get(channel.id);
      if (!history) continue;
      history.length = 0;
      cache.delete(channel.id);
    }
  }
  client.on(Events.ChannelDelete, clearSnipeHistory);
  client.on(Events.ThreadDelete, clearSnipeHistory);

  client.on('error', (err) => {
    logger.error('Discord client error', err);
  });

  return client;
}

module.exports = { createClient };
