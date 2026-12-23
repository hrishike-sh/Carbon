const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const { ids, prefix } = require('../../config');
const Presents = require('../../database/models/presents');
const games = require('../../utils/christmasGames');
const { successEmbed } = require('../../utils/embeds');
const logger = require('../../utils/logger');

const active = new Set();
const report = error => logger.error('Christmas minigame failed', error);

function controls(game, ready) {
  const rows = [];
  const width = 5;
  game.labels.forEach((label, i) => {
    if (i % width === 0) rows.push(new ActionRowBuilder());
    rows.at(-1).addComponents(new ButtonBuilder()
      .setCustomId(`mg:${ready ? 'go' : 'wait'}:${i}`)
      .setLabel(label)
      .setStyle(ready ? ButtonStyle.Primary : ButtonStyle.Secondary)
      .setDisabled(!ready && !game.allowEarly));
  });
  return rows;
}

async function runRound(message, entry) {
  const { title, prize } = entry;
  const game = entry.create();
  const players = new Map();
  const card = (description, components = [], footer) => ({
    embeds: [successEmbed({ title, description, footer })],
    components,
    allowedMentions: { parse: [], repliedUser: false }
  });
  const duration = game.duration || 60;
  const board = ready => card(
    ready && game.reveal ? game.reveal : game.prompt,
    controls(game, ready),
    `First to win earns ${prize} presents • ${duration}s • Anyone can play`
  );
  const post = await message.reply(board(!game.delay));
  const collector = post.createMessageComponentCollector({ time: duration * 1000 + (game.delay || 0) });
  let winner;
  let reveal;
  if (game.delay) {
    reveal = setTimeout(() => {
      post.edit(board(true)).catch(error => {
        report(error);
        collector.stop('error');
      });
    }, game.delay);
  }

  collector.on('collect', click => {
    if (winner || collector.ended || click.user.bot) return;
    const [, phase, index] = click.customId.split(':');
    const id = click.user.id;
    const player = players.get(id) || {};
    players.set(id, player);
    const reply = content => click.reply({ content, flags: 64 }).catch(report);
    if (player.out) return reply('You’re out for this round. Watch for the next one!');
    if (phase === 'wait' && !game.allowEarly) return reply('Wait for the bells to disappear!');
    const result = game.play(player, Number(index), phase === 'go');
    if (result.out) player.out = true;
    if (!result.won) return reply(result.detail + (result.out ? ' You’re out this round.' : ''));

    // Claim the round synchronously before any Discord or database calls.
    winner = { id, detail: result.detail };
    click.deferUpdate().catch(report);
    collector.stop('won');
  });

  const reason = await new Promise(resolve => collector.once('end', (_, reason) => resolve(reason)));
  clearTimeout(reveal);
  if (reason !== 'won') {
    if (reason === 'time' || reason === 'error') {
      const answer = game.answer ? '\nAnswer: ' + game.answer : '';
      await post.edit(card((reason === 'time' ? 'Time’s up! No winner.' : 'Round cancelled.') + answer));
    }
    return;
  }

  let result;
  try {
    await Presents.updateOne({ userId: winner.id }, { $inc: { amount: prize } }, { upsert: true });
    result = `🎁 <@${winner.id}> won **${prize} presents**!\n${winner.detail}`;
  } catch (error) {
    report(error);
    result = `<@${winner.id}> won, but I couldn’t confirm the ${prize}-present payout. Please contact staff.`;
  }
  await post.edit(card(result));
}

module.exports = {
  name: 'mg',
  async execute(message, args) {
    if (message.guild?.id !== ids.guildId || !ids.devUserIds.includes(message.author.id)) return;
    if (!/^(?:[1-9]|10)$/.test(args[0])) {
      const menu = games.map(({ title, prize }, i) => `**${i + 1}**  ${title} · ${prize} 🎁`).join('\n');
      return message.reply({ embeds: [successEmbed({
        title: '🎄 North Pole Arcade',
        description: menu + `\n\nLaunch with \`${prefix}mg <number>\`. Anyone here can play for real presents.`,
        footer: 'Developer preview • Random spawns off'
      })] });
    }
    const id = message.channel.id;
    if (active.has(id)) return message.reply('Finish the current minigame in this channel first!');
    active.add(id);
    try {
      await runRound(message, games[Number(args[0]) - 1]);
    } finally {
      active.delete(id);
    }
  }
};
