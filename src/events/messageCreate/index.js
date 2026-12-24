const config = require('../../config');
const logger = require('../../utils/logger');
const settingsService = require('../../database/services/settingsService');
const privacy = require('../../database/services/privacyService');
const dankDonations = require('./dankDonations');
const trackedHandlers = new Set(['highlight', 'autoreact', 'afk', 'lastping', 'mafia']);

const handlers = [
  { name: 'dankDonations', execute: (message) => dankDonations.execute(message), acceptsBotMessages: true },
  { name: 'highlight', execute: require('./highlight').execute },
  { name: 'autoreact', execute: require('./autoreact').execute },
  { name: 'afk', execute: require('./afk').execute },
  { name: 'coins', execute: require('./coins').execute },
  { name: 'coinevents', execute: require('./coinevents').execute },
  { name: 'calc', execute: require('./calc').execute },
  { name: 'carlModlogs', execute: require('./carlModlogs').execute, acceptsBotMessages: true },
  { name: 'lastping', execute: require('./lastping').execute },
  { name: 'mafia', execute: require('./mafia').execute, acceptsBotMessages: true },
  { name: 'presents', execute: require('./presents').execute },
  { name: 'christmasGames', execute: require('./christmasGames').execute },
  { name: 'tot', execute: require('./tot').execute }
];

module.exports = {
  name: 'messageCreate',
  handlers,

  async execute(message, client) {
    if (!message.guild) return;

    for (const handler of handlers) {
      if (trackedHandlers.has(handler.name) && !privacy.canTrack(message)) continue;
      if (message.author?.bot && !handler.acceptsBotMessages) continue;

      try {
        await handler.execute(message, client);
      } catch (err) {
        logger.error(`messageCreate handler "${handler.name}" error`, err);
      }
    }
  },

  async load(client) {
    const settings = await settingsService.load();
    client.state.afkIgnore = new Set(settings.afkIgnore);
    await require('./highlight').load(client);
  }
};
