const { ChannelType, PermissionFlagsBits } = require('discord.js');
const { ids, prefix } = require('../../config');
const games = require('../../utils/christmasGames');
const { startRound } = require('../../utils/christmasRound');

const excluded = new Set([
  ids.channels.modChat, ids.channels.fightAds, ...ids.restrictedCurrencyChannels
]);
const channels = new Map();

module.exports = {
  name: 'christmasGames',
  async execute(message) {
    const { channel } = message;
    if (message.guild?.id !== ids.guildId || message.author.bot || message.webhookId || message.system) return;
    if (channel.type !== ChannelType.GuildText || excluded.has(channel.id) || channel.parentId === ids.restrictedCategory) return;
    if (message.content.toLowerCase().startsWith(prefix)) return;

    // Keep only the last five chat timestamps per channel.
    const now = Date.now();
    const state = channels.get(channel.id) || { recent: [], next: 0 };
    if (now < state.next) return;
    channels.set(channel.id, state);
    state.recent.push(now);
    if (state.recent.length > 5) state.recent.shift();
    if (state.recent.length < 5 || now - state.recent[0] > 60_000 || Math.random() >= 0.03) return;
    const permissions = channel.permissionsFor(message.client.user);
    if (!permissions?.has([PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks])) return;

    state.next = now + 600_000;
    state.recent = [];
    try {
      const game = games[Math.floor(Math.random() * games.length)];
      if (!await startRound(message, game, true)) state.next = 0;
    } catch (error) {
      state.next = 0;
      throw error;
    }
  }
};
