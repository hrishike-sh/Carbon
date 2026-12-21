const { EmbedBuilder } = require('discord.js');
const config = require('../config');
const { Theme } = require('../utils/embeds');

function snapshot(client) {
  return {
    messagesRead: client.state.counts.messagesRead,
    commandsRan: client.state.counts.commandsRan,
    slashCommandsRan: client.state.counts.slashCommandsRan,
    coinEventsTriggered: client.state.counts.coinEventsTriggered,
    heistsTriggered: client.state.counts.heistsTriggered,
    mathEventsTriggered: client.state.counts.mathEventsTriggered,
    heistsClosed: client.state.counts.heistsClosed,
    heistsJoined: client.state.counts.heistsJoined,
    heistEntries: client.state.counts.heistEntries,
    mathSolved: client.state.counts.mathSolved,
    mathExpired: client.state.counts.mathExpired
  };
}

module.exports = {
  name: 'hourlyStats',
  once: true,

  execute(client) {
    let last = snapshot(client);

    const interval = setInterval(() => {
      try {
        const now = snapshot(client);
        const previous = last;
        const activeUsers = client.state.counts.activeUsers.size;
        last = now;
        client.state.counts.activeUsers.clear();

        const channel = client.channels.cache.get(config.ids.channels.stats);
        if (!channel?.isTextBased()) return;

        const messagesRead = now.messagesRead - previous.messagesRead;
        const prefixCmds = now.commandsRan - previous.commandsRan;
        const slashCmds = now.slashCommandsRan - previous.slashCommandsRan;
        const coinEvents = now.coinEventsTriggered - previous.coinEventsTriggered;
        const heists = now.heistsTriggered - previous.heistsTriggered;
        const mathEvents = now.mathEventsTriggered - previous.mathEventsTriggered;
        const totalCmds = prefixCmds + slashCmds;
        const closed = now.heistsClosed - previous.heistsClosed;
        const joined = now.heistsJoined - previous.heistsJoined;
        const entries = now.heistEntries - previous.heistEntries;
        const solved = now.mathSolved - previous.mathSolved;
        const quizzes = solved + now.mathExpired - previous.mathExpired;

        const embed = new EmbedBuilder()
          .setTitle('Hourly Stats Report')
          .setColor(Theme.info)
          .setTimestamp()
          .addFields(
            {
              name: 'Messages',
              value: `${messagesRead.toLocaleString()}`,
              inline: true
            },
            {
              name: 'Active Users',
              value: `${activeUsers.toLocaleString()}`,
              inline: true
            },
            {
              name: 'Msg/User',
              value: activeUsers > 0
                ? (messagesRead / activeUsers).toFixed(1)
                : '0',
              inline: true
            },
            {
              name: 'Prefix Commands',
              value: `${prefixCmds.toLocaleString()}`,
              inline: true
            },
            {
              name: 'Slash Commands',
              value: `${slashCmds.toLocaleString()}`,
              inline: true
            },
            {
              name: 'Total Commands',
              value: `${totalCmds.toLocaleString()}`,
              inline: true
            },
            {
              name: 'Coin Events',
              value: `${coinEvents.toLocaleString()}`,
              inline: true
            },
            {
              name: 'Heists',
              value: `${heists.toLocaleString()}`,
              inline: true
            },
            {
              name: 'Math Events',
              value: `${mathEvents.toLocaleString()}`,
              inline: true
            }
          )
          .setFooter({ text: `Since restart · ${now.messagesRead.toLocaleString()} messages · ${(now.commandsRan + now.slashCommandsRan).toLocaleString()} commands` });

        const outcomes = [];
        if (closed) outcomes.push(`Heists with players · ${joined}/${closed} · ${(entries / closed).toFixed(1)} players per heist`);
        if (quizzes) outcomes.push(`Math quizzes solved · ${solved}/${quizzes} (${Math.round(100 * solved / quizzes)}%)`);
        if (outcomes.length) embed.addFields({ name: 'Events finished this hour', value: outcomes.join('\n') });

        channel.send({ embeds: [embed] }).catch(() => {});
      } catch (err) {
        console.error('Hourly stats error:', err);
      }
    }, 1000 * 60 * 60);
    interval.unref();
  }
};
