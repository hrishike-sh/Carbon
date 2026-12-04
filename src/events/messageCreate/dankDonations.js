const { ComponentType, InteractionType } = require('discord.js');
const config = require('../../config');
const PendingItem = require('../../database/models/pendingDankItemDonation');
const donationService = require('../../database/services/donationService');
const { infoEmbed, successEmbed, warningEmbed } = require('../../utils/embeds');

const pendingDonors = new Map();
const MAX_PENDING_DONATIONS = 256;
const coinDonation = /^Successfully donated \*\*⏣\s+([\d,]+)\*\*$/;
const itemDonation = /^Successfully donated \*\*([\d,]+)\s+<a?:\w+:\d+>\s+([^\n`*]+)\*\*$/;
const averageValue = /^Average Value: ⏣\s+([\d,]+)$/m;

function numberFrom(text) {
  if (!/^(?:[1-9]\d*|[1-9]\d{0,2}(?:,\d{3})+)$/.test(text)) return NaN;
  return Number(text.replaceAll(',', ''));
}

function itemKey(name) {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

function formatCoins(amount) {
  return `⏣ ${amount.toLocaleString('en-US')}`;
}

function replyOptions(donorId, nonce) {
  return {
    allowedMentions: { users: [donorId], repliedUser: false },
    nonce,
    enforceNonce: true
  };
}

function* textDisplays(components) {
  for (const component of components) {
    if (component.type === ComponentType.TextDisplay) yield component.content;
    if (component.components) yield* textDisplays(component.components);
  }
}

function isDankMessage(message) {
  return message?.guildId === config.guildId &&
    message.author?.id === config.ids.dankMemerBotId;
}

function getDonorId(message) {
  if (!isDankMessage(message)) return;
  const name = message.interaction?.commandName;
  if (name && name !== 'serverevents donate') return;

  // A button update can carry component metadata alongside the original slash command.
  for (const interaction of [message.interaction, message.interactionMetadata]) {
    if (interaction?.type === InteractionType.ApplicationCommand &&
        interaction.user && !interaction.user.bot) return interaction.user.id;
  }
}

async function promptForItemPrice(message, donorId, name, quantity) {
  const pending = await PendingItem.findOneAndUpdate(
    { _id: message.id },
    { $setOnInsert: {
      guildId: message.guildId,
      channelId: message.channelId,
      donorId,
      itemKey: itemKey(name),
      quantity,
      confirmedAt: new Date(message.editedTimestamp ?? message.createdTimestamp)
    } },
    { upsert: true, returnDocument: 'after' }
  );
  if (pending.prompted || pending.credited) return;

  await message.reply({
    embeds: [infoEmbed({
      title: 'Item Donation Pending',
      description: `<@${donorId}>, run \`pls item ${name}\` in this channel so I can add your donation using Dank Memer’s market average.`
    })],
    ...replyOptions(donorId, message.id)
  });
  await PendingItem.updateOne({ _id: message.id }, { $set: { prompted: true } });
}

async function creditItemPrice(message) {
  const item = message.embeds.find((embed) => embed.url === 'https://dankmemer.lol/items' && embed.title);
  if (!item) return;

  const command = await message.fetchReference();
  if (command.author.bot || !/^pls\s+item\s+\S/i.test(command.content.trim())) return;

  const donorId = command.author.id;
  const donations = await PendingItem.find({
    guildId: message.guildId,
    channelId: message.channelId,
    donorId,
    itemKey: itemKey(item.title),
    credited: false,
    confirmedAt: { $lte: command.createdAt }
  }).sort({ confirmedAt: 1 });
  if (!donations.length) return;

  const market = item.fields.find((field) => field.name === 'Market');
  const average = averageValue.exec(market?.value ?? '');
  const price = average && numberFrom(average[1]);
  for (const donation of donations) {
    const amount = price * donation.quantity;
    if (!Number.isSafeInteger(amount) || amount <= 0) {
      await message.reply({
        embeds: [warningEmbed({
          title: 'Item Donation Pending',
          description: `<@${donorId}>, this lookup didn’t provide a market average I can use.`
        })],
        ...replyOptions(donorId, message.id)
      });
      return;
    }

    const balance = await donationService.adjustMainDonation(donorId, message.guildId, amount, donation.id);
    await PendingItem.updateOne({ _id: donation.id }, { $set: { credited: true } });
    if (!balance) continue;
    await message.channel.send({
      embeds: [successEmbed({
        title: 'Donation Logged',
        description: `<@${donorId}>, added **${formatCoins(amount)}** for **${donation.quantity.toLocaleString('en-US')} × ${item.title}** at **${formatCoins(price)} each**.\n` +
          `**Total donated** · ${formatCoins(balance.messages)}`
      })],
      reply: { messageReference: donation.id, failIfNotExists: false },
      ...replyOptions(donorId, `item:${donation.id}`)
    });
  }
}

async function execute(message, previousMessage) {
  if (!isDankMessage(message)) return;
  if (message.reference?.messageId && message.embeds?.length) return creditItemPrice(message);

  const text = [message.content, ...textDisplays(message.components)]
    .filter(Boolean).map((content) => content.trim());
  const previousDonorId = previousMessage?.id === message.id ? getDonorId(previousMessage) : undefined;
  const donorId = pendingDonors.get(message.id) ?? previousDonorId ?? getDonorId(message);
  if (!donorId) return;

  const confirmation = text.find((content) => /^Successfully donated\s+\S/.test(content));
  if (!confirmation) {
    if (text.some((content) => /pending confirmation|\bprocessing\b/i.test(content))) {
      pendingDonors.set(message.id, donorId);
      if (pendingDonors.size > MAX_PENDING_DONATIONS) {
        pendingDonors.delete(pendingDonors.keys().next().value);
      }
    }
    return;
  }

  const coins = coinDonation.exec(confirmation);
  const amount = coins && numberFrom(coins[1]);
  if (Number.isSafeInteger(amount)) {
    const donation = await donationService.adjustMainDonation(
      donorId, message.guildId, amount, message.id
    );
    if (!donation) {
      pendingDonors.delete(message.id);
      return;
    }
    await message.reply({
      embeds: [successEmbed({
        title: 'Donation Logged',
        description: `Added **${formatCoins(amount)}** to <@${donorId}>'s donations.\n` +
          `**Total donated** · ${formatCoins(donation.messages)}`
      })],
      ...replyOptions(donorId, message.id)
    });
  } else {
    const item = itemDonation.exec(confirmation);
    const quantity = item && numberFrom(item[1]);
    if (Number.isSafeInteger(quantity)) {
      await promptForItemPrice(message, donorId, item[2].trim(), quantity);
    } else {
      await message.reply({
        embeds: [warningEmbed({
          title: 'Manual Logging Needed',
          description: `<@${donorId}>, please ping a staff member to log this donation.`
        })],
        ...replyOptions(donorId, message.id)
      });
    }
  }

  pendingDonors.delete(message.id);
}

module.exports = { execute };
