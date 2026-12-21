const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder
} = require('discord.js');
const { CommandStatsService } = require('../../database/services/commandStatsService');
const { Theme } = require('../../utils/embeds');

const PERIODS = ['daily', 'weekly', 'monthly', 'insights'];

function buildInsights(data, commandName) {
  const embed = new EmbedBuilder()
    .setTitle(commandName ? `Command insights · ${commandName}` : 'Carbon · Command insights')
    .setColor(Theme.info)
    .setTimestamp();
  if (!data.record) return embed.setDescription('No usage recorded yet.');

  const { weeks, gain, drop } = data;
  const change = weeks.current - weeks.previous;
  const percent = weeks.previous
    ? ` (${change > 0 ? '+' : ''}${(100 * change / weeks.previous).toFixed(1)}%)`
    : '';
  const comparison = [
    `${weeks.current.toLocaleString()} uses vs ${weeks.previous.toLocaleString()} the week before${percent}`
  ];
  if (!commandName) {
    for (const [label, cmd] of [['Biggest gain', gain], ['Biggest drop', drop]]) {
      if (cmd) comparison.push(`${label} · **${cmd.name}**  ${cmd.previous.toLocaleString()} → ${cmd.current.toLocaleString()}`);
    }
  }
  return embed
    .setDescription(`**${data.total.toLocaleString()}** uses across **${data.activeDays.toLocaleString()}** active days since ${data.firstDay}`)
    .addFields(
      { name: 'Busiest day', value: `${data.record.uses.toLocaleString()} uses · ${data.record.date}`, inline: true },
      { name: 'Daily streak', value: `${data.streak} current · ${data.longest} best`, inline: true },
      { name: `Last 7 full days · ${data.weekStart} to ${data.weekEnd}`, value: comparison.join('\n') }
    )
    .setFooter({ text: 'UTC · Days without recorded usage count as zero' });
}

function makeBarGraph(rows) {
  const max = Math.max(...rows.map((row) => row.value), 1);
  return rows
    .map((row) => {
      const width = row.value === 0 ? 0 : Math.max(1, Math.round((row.value / max) * 18));
      const bar = '#'.repeat(width).padEnd(18, '.');
      return `${row.label.padEnd(14, ' ')} | ${bar} ${row.value.toLocaleString()}`;
    })
    .join('\n');
}

function formatTopCommands(commands) {
  if (!commands.length) return 'No commands recorded yet.';
  return commands
    .map((command, index) => {
      return `${index + 1}. ${command.name} - ${command.uses.toLocaleString()}`;
    })
    .join('\n');
}

function buildButtons(activePeriod) {
  return new ActionRowBuilder().addComponents(
    PERIODS.map((period) =>
      new ButtonBuilder()
        .setCustomId(`stats_${period}`)
        .setLabel(period[0].toUpperCase() + period.slice(1))
        .setStyle(period === activePeriod ? ButtonStyle.Primary : ButtonStyle.Secondary)
        .setDisabled(period === activePeriod)
    )
  );
}

async function buildStatsPayload(message, period, commandName) {
  const query = { guildId: message.guild.id, commandName };
  const components = [buildButtons(period)];
  if (period === 'insights') {
    const data = await CommandStatsService.getInsights(query);
    return { embeds: [buildInsights(data, commandName)], components };
  }
  const usage = await CommandStatsService.getUsage({ ...query, period });

  const embed = new EmbedBuilder()
    .setTitle(commandName ? `Command Stats · ${commandName}` : 'Command Stats')
    .setColor(Theme.info)
    .setDescription(`\`\`\`\n${makeBarGraph(usage.buckets)}\n\`\`\``)
    .addFields(
      {
        name: 'Total',
        value: usage.total.toLocaleString(),
        inline: true
      },
      {
        name: 'Prefix',
        value: usage.prefixTotal.toLocaleString(),
        inline: true
      },
      {
        name: 'Slash',
        value: usage.slashTotal.toLocaleString(),
        inline: true
      }
    )
    .setFooter({ text: `${usage.period} · UTC · Includes the current partial period · fh stats <command>` })
    .setTimestamp();
  if (!commandName) embed.addFields({ name: 'Top Commands', value: formatTopCommands(usage.topCommands) });

  return {
    embeds: [embed],
    components
  };
}

module.exports = {
  name: 'statistics',
  aliases: ['stats', 'commandstats', 'cmdstats'],
  cooldown: 5,

  async execute(message, args = [], client) {
    let commandName;
    if (args.length) {
      const input = args[0].toLowerCase();
      commandName = client.state.commands.get(input)?.name ||
        client.state.slashCommands.get(input.replace(/^\//, ''))?.data.name;
      if (!commandName) return message.reply('Unknown command. Try `fh stats` or `fh stats ping`.');
    }
    let activePeriod = 'daily';
    const statsMessage = await message.reply(await buildStatsPayload(message, 'daily', commandName));

    const collector = statsMessage.createMessageComponentCollector({
      filter: (interaction) => {
        if (interaction.user.id === message.author.id) return true;
        interaction.reply({
          content: 'Run `fh stats` to use your own stats buttons.',
          flags: 64
        });
        return false;
      },
      idle: 120000
    });

    collector.on('collect', async (interaction) => {
      const period = interaction.customId.replace('stats_', '');
      if (!PERIODS.includes(period)) return interaction.deferUpdate();
      await interaction.deferUpdate();
      try {
        const payload = await buildStatsPayload(message, period, commandName);
        await interaction.editReply(payload);
        activePeriod = period;
      } catch (err) {
        console.error('Failed to load command stats', err);
        await interaction.followUp({ content: 'Could not load stats. Try again shortly.', flags: 64 }).catch(() => {});
      }
    });

    collector.on('end', () => {
      const row = buildButtons(activePeriod);
      row.components.forEach((button) => button.setDisabled(true));
      statsMessage.edit({ components: [row] }).catch(() => {});
    });
  }
};
