const { ActionRowBuilder, ButtonBuilder, ButtonStyle, RESTJSONErrorCodes } = require('discord.js');
const { ids, prefix } = require('../../config');
const Presents = require('../../database/models/presents');
const games = require('../../utils/christmasGames');
const { successEmbed } = require('../../utils/embeds');
const logger = require('../../utils/logger');

const active = new Set();
const turnMs = 1500;
const report = error => logger.error('Christmas minigame failed', error);

function controls(frame, phase) {
  const rows = [];
  const width = frame.width || 5;
  frame.labels.forEach((label, i) => {
    if (i % width === 0) rows.push(new ActionRowBuilder());
    rows.at(-1).addComponents(new ButtonBuilder()
      .setCustomId(`mg:${phase}:${i}`)
      .setLabel(label)
      .setStyle(phase === 'wait' ? ButtonStyle.Secondary : ButtonStyle.Primary)
      .setDisabled(Boolean(frame.disabled || (phase === 'wait' && !frame.allowEarly))));
  });
  if (rows.length < 5) {
    rows.push(new ActionRowBuilder().addComponents(new ButtonBuilder()
      .setCustomId('mg:restore').setLabel('Restore feedback').setStyle(ButtonStyle.Secondary)));
  }
  return rows;
}

// Acknowledge each click immediately, but serialize edits on the first reply.
function feedback(player, click, content, restore = false) {
  player.content = content;
  if (!player.first) {
    player.first = click;
    player.edit = text => click.editReply({ content: text });
    player.pending = click.reply({ content, flags: 64 }).catch(report);
    return;
  }
  const ack = click.deferUpdate().catch(report);
  player.pending = player.pending.then(async () => {
    if (!restore) {
      try {
        return await player.edit(content);
      } catch (error) {
        if (![RESTJSONErrorCodes.UnknownMessage, RESTJSONErrorCodes.UnknownWebhook].includes(error.code)) throw error;
      }
    }
    await ack;
    const replacement = await click.followUp({ content, flags: 64 });
    player.edit = text => click.webhook.editMessage(replacement.id, { content: text });
  }).catch(report);
}

async function runRound(message, entry) {
  const { title, prize, duration } = entry;
  const game = entry.create();
  const players = new Map();
  const card = (description, components = [], footer) => ({
    embeds: [successEmbed({ title, description, footer })],
    components,
    allowedMentions: { parse: [], repliedUser: false }
  });
  let turn = 0;
  let frame = game.frame?.(turn) || game;
  let phase = game.delay ? 'wait' : game.frame ? '0' : 'go';
  const board = () => card(
    [phase === 'go' && game.reveal ? game.reveal : game.prompt, frame.text].filter(Boolean).join('\n\n'),
    game.accepts ? [] : controls(frame, phase),
    `First to win earns ${prize} presents • ${duration}s` +
      (game.frame ? ` • Turn ${turn + 1} • One move per turn` : '')
  );
  const post = await message.reply(board());
  const time = duration * 1000;
  const collector = game.accepts
    ? message.channel.createMessageCollector({
        time, filter: m => !m.author.bot && !m.webhookId && game.accepts(m.content)
      })
    : post.createMessageComponentCollector({ time });
  let winner;
  let timer;
  let editing;
  function schedule(delay) {
    timer = setTimeout(() => {
      if (collector.ended) return;
      if (game.frame) {
        frame = game.frame(++turn);
        phase = String(turn);
      } else phase = 'go';
      editing = post.edit(board()).then(() => {
        if (game.frame && !collector.ended) schedule(turnMs);
      }).catch(error => {
        report(error);
        collector.stop('error');
      });
    }, delay);
  }
  if (game.delay || game.frame) schedule(game.delay || turnMs);

  collector.on('collect', click => {
    if (winner || collector.ended) return;
    if (game.accepts) {
      winner = { id: click.author.id, detail: game.answer };
      collector.stop('won');
      return;
    }
    if (click.user.bot) return;
    const [, clickedPhase, index] = click.customId.split(':');
    const id = click.user.id;
    const player = players.get(id) || {};
    players.set(id, player);
    // The 25-door board fills all five rows, so its last guess doubles as restore.
    if (clickedPhase === 'restore' || (game.labels?.length === 25 && player.lastDoor === index)) {
      return feedback(player, click, player.content || 'Make your first move to see your progress.', true);
    }
    if (player.out || (game.frame && (clickedPhase !== phase || player.last === turn))) {
      return click.deferUpdate().catch(report);
    }
    if (clickedPhase === 'wait' && !game.allowEarly) return click.deferUpdate().catch(report);
    player.last = turn;
    player.lastDoor = index;
    const result = frame.play(player, Number(index), clickedPhase === 'go');
    if (result.out) player.out = true;
    if (!result.won) {
      return feedback(player, click, result.detail + (result.out ? ' You’re out this round.' : ''));
    }

    winner = { id, detail: result.detail };
    if (player.first) feedback(player, click, '🏆 You won! ' + result.detail);
    else click.deferUpdate().catch(report);
    collector.stop('won');
  });

  const reason = await new Promise(resolve => collector.once('end', (_, reason) => resolve(reason)));
  clearTimeout(timer);
  await editing;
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
    const entry = games.find(game => String(game.id) === args[0]);
    if (!entry) {
      const menu = games.map(({ id, title, prize, duration }) => `**${id}**  ${title} · ${duration}s · ${prize} 🎁`).join('\n');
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
      await runRound(message, entry);
    } finally {
      active.delete(id);
    }
  }
};
