const { editMessageSafely } = require('../../utils/messages');
const {
  Message,
  Client,
  EmbedBuilder,
  ButtonBuilder,
  ButtonStyle,
  ActionRowBuilder
} = require('discord.js');
const Main = require('../../database/models/main_dono');
const Grinder = require('../../database/models/grinder_dono');
const Karuta = require('../../database/models/tickets');
const { Theme } = require('../../utils/embeds');

const DISPLAY_LIMIT = 10;
const EXACT_RANK_LIMIT = 49;

async function loadLeaderboard(model, userField, scoreField, authorId) {
  const sort = { [scoreField]: -1 };
  const profiles = await model.find({})
    .sort(sort)
    .select({ [userField]: 1, [scoreField]: 1, _id: 0 })
    .limit(EXACT_RANK_LIMIT)
    .lean();

  const index = profiles.findIndex((profile) => profile[userField] === authorId);
  let author = profiles[index];
  if (!author && profiles.length === EXACT_RANK_LIMIT) {
    author = await model.findOne({ [userField]: authorId })
      .sort(sort)
      .select({ [scoreField]: 1, _id: 0 })
      .lean();
  }

  return {
    leaders: profiles.slice(0, DISPLAY_LIMIT),
    author,
    rank: index < 0 ? '50+' : index + 1,
    userField,
    scoreField
  };
}

async function leaderboardDescription(leaderboard, authorTag, icon, getTag) {
  const { leaders, author, rank, userField, scoreField } = leaderboard;
  const lines = [];
  for (const [index, profile] of leaders.entries()) {
    const tag = await getTag(profile[userField]);
    const score = profile[scoreField]?.toLocaleString() || '0';
    lines.push(`${index + 1}. **${tag}**: ${icon} ${score}`);
  }

  let authorLine = '';
  if (author) {
    const score = author[scoreField] === undefined ? 0 : author[scoreField];
    authorLine = `**${rank}. ${authorTag}: ${icon} ${score?.toLocaleString() || 'None'}**`;
  }
  return `${lines.join('\n')}\n\n${authorLine}`;
}

module.exports = {
  name: 'leaderboard',
  aliases: ['lb'],
  cooldown: 60,
  /**
   *
   * @param {Message} message
   * @param {String[]} args
   * @param {Client} client
   */
  async execute(message, args, client) {
    const waitMessage = await message.reply('Fetching databases...');
    const { id: authorId, tag: authorTag } = message.author;
    const [mainLeaderboard, grinderLeaderboard, karutaLeaderboard] = await Promise.all([
      loadLeaderboard(Main, 'userID', 'messages', authorId),
      loadLeaderboard(Grinder, 'userID', 'amount', authorId),
      loadLeaderboard(Karuta, 'userId', 'amount', authorId)
    ]);

    await waitMessage.edit('Making fancy leaderboards...');
    const tags = new Map([[authorId, authorTag]]);
    const getTag = async (userId) => {
      if (!tags.has(userId)) {
        const user = await client.users.fetch(userId, { cache: false }).catch(() => null);
        tags.set(userId, user?.tag || 'Unknown#00000');
      }
      return tags.get(userId);
    };
    const mainDescription = await leaderboardDescription(mainLeaderboard, authorTag, '⏣', getTag);
    const grinderDescription = await leaderboardDescription(grinderLeaderboard, authorTag, '⏣', getTag);
    const karutaDescription = await leaderboardDescription(karutaLeaderboard, authorTag, ':tickets:', getTag);
    waitMessage.delete();

    const MainEmbed = new EmbedBuilder()
      .setColor(Theme.info)
      .setTitle('Main Donations Leaderboard')
      .setTimestamp()
      .setDescription(mainDescription);
    const GrinderEmbed = new EmbedBuilder()
      .setColor(Theme.success)
      .setTitle('Grinder Donations Leaderboard')
      .setTimestamp()
      .setDescription(grinderDescription);
    const KarutaEmbed = new EmbedBuilder()
      .setColor(Theme.info)
      .setTitle('Karuta Donations Leaderboard')
      .setTimestamp()
      .setDescription(karutaDescription);
    const mainButton = new ButtonBuilder()
      .setLabel('Main')
      .setStyle(ButtonStyle.Success)
      .setDisabled()
      .setCustomId('main;lb');
    const grinderButton = new ButtonBuilder()
      .setLabel('Grinder')
      .setStyle(ButtonStyle.Primary)
      .setCustomId('grinder;lb');
    const karutaButton = new ButtonBuilder()
      .setLabel('Karuta')
      .setStyle(ButtonStyle.Primary)
      .setCustomId('karuta;lb');
    const row = new ActionRowBuilder().addComponents([
      mainButton,
      grinderButton,
      karutaButton
    ]);
    const mainMessage = await message.channel.send({
      embeds: [MainEmbed],
      components: [row]
    });
    const collector = mainMessage.createMessageComponentCollector({
      idle: 30_000
    });

    collector.on('collect', async (button) => {
      if (button.user.id != message.author.id) {
        return button.reply({
          content: 'Not your command.',
          flags: 64
        });
      }
      await button.deferUpdate();
      if (button.customId == 'main;lb') {
        mainButton.setDisabled(true).setStyle(ButtonStyle.Success);
        grinderButton.setDisabled(false).setStyle(ButtonStyle.Primary);
        karutaButton.setDisabled(false).setStyle(ButtonStyle.Primary);

        return mainMessage.edit({
          embeds: [MainEmbed],
          components: [row]
        });
      } else if (button.customId == 'grinder;lb') {
        mainButton.setDisabled(false).setStyle(ButtonStyle.Primary);
        grinderButton.setDisabled(true).setStyle(ButtonStyle.Success);
        karutaButton.setDisabled(false).setStyle(ButtonStyle.Primary);

        return mainMessage.edit({
          embeds: [GrinderEmbed],
          components: [row]
        });
      } else {
        mainButton.setDisabled(false).setStyle(ButtonStyle.Primary);
        grinderButton.setDisabled(false).setStyle(ButtonStyle.Primary);
        karutaButton.setDisabled(true).setStyle(ButtonStyle.Success);

        return mainMessage.edit({
          embeds: [KarutaEmbed],
          components: [row]
        });
      }
    });

    collector.on('end', () => {
      mainButton.setDisabled(true);
      grinderButton.setDisabled(true);
      karutaButton.setDisabled(true);

      return editMessageSafely(mainMessage, {
        components: [row]
      });
    });
  }
};
