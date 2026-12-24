const { ids, prefix } = require('../../config');
const games = require('../../utils/christmasGames');
const { successEmbed } = require('../../utils/embeds');
const { startRound } = require('../../utils/christmasRound');

module.exports = {
  name: 'mg',
  async execute(message, args) {
    if (message.guild?.id !== ids.guildId || !ids.devUserIds.includes(message.author.id)) return;
    const entry = games.find(game => String(game.id) === args[0]);
    if (!entry) {
      const menu = games.map(({ id, title, prize, duration }) => `**${id}**  ${title} · ${duration}s · ${prize} 🎁`).join('\n');
      return message.reply({ embeds: [successEmbed({
        title: '🎄 North Pole Arcade',
        description: menu + `\n\nLaunch with \`${prefix}mg <number>\`. Anyone here can play for real presents.`,
        footer: 'Random games enabled in active channels'
      })] });
    }
    await startRound(message, entry);
  }
};
