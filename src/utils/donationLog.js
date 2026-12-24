const { ids } = require('../config');
const { createEmbed } = require('./embeds');
const logger = require('./logger');

async function logDonation(message, {
  donorId, amount, total, command, item, sourceId = message.id
}) {
  const channelId = ids.channels.donationLog;
  try {
    const channel = await message.guild.channels.fetch(channelId);
    const source = `https://discord.com/channels/${message.guildId}/${message.channelId}/${sourceId}`;
    const currency = command === 'fh k' ? '🎟️' : '⏣';
    const format = value => `${currency} ${value.toLocaleString('en-US')}`;
    const type = { 'fh k': 'Karuta', 'fh g': 'Grinder' }[command] ?? 'Main';
    const fields = [
      { name: 'Donor', value: `<@${donorId}> (${donorId})` },
      { name: 'Source', value: command ? `Manual (\`${command}\`) by <@${message.author.id}>` : 'Automatic (Dank Memer)' }
    ];
    if (item) {
      fields.push(
        { name: 'Item', value: item.name, inline: true },
        { name: 'Quantity', value: item.quantity.toLocaleString('en-US'), inline: true },
        { name: 'Market price each', value: format(item.price), inline: true }
      );
    }
    fields.push(
      { name: amount < 0 ? 'Amount removed' : 'Amount added', value: format(Math.abs(amount)), inline: true },
      { name: 'Total donated', value: format(total), inline: true },
      { name: 'Channel', value: `<#${message.channelId}>`, inline: true },
      { name: 'Messages', value: `[Jump to message](${source})` + (item ? ` · [Price lookup](${message.url})` : '') }
    );
    const embed = createEmbed({
      title: `${type} donation`, fields, timestamp: true, color: amount < 0 ? 'error' : 'success'
    });
    await channel.send({ embeds: [embed], allowedMentions: { parse: [] } });
  } catch (error) {
    logger.error(`Failed to log donation ${sourceId} in ${channelId}`, error);
  }
}

module.exports = logDonation;
