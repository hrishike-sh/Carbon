const { ComponentType, InteractionType, SnowflakeUtil } = require('discord.js');
const config = require('../../config');
const PendingItem = require('../../database/models/pendingDankItemDonation');
const donationService = require('../../database/services/donationService');
const { infoEmbed, successEmbed, warningEmbed } = require('../../utils/embeds');
const logger = require('../../utils/logger');
const logDonation = require('../../utils/donationLog');

const pendingDonors = new Map();
const milestoneUpdates = new Map();
const MAX_PENDING_DONATIONS = 256;
const dankItemCommand = '</item:1011560371171102762>';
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

async function grantMilestoneRoles(guild, donorId, total) {
  const eligible = config.roles.donationMilestones.filter((milestone) => milestone.total <= total);
  if (!guild || !eligible.length) return [];

  const previous = milestoneUpdates.get(donorId) ?? Promise.resolve();
  const current = previous.then(async () => {
    const member = await guild.members.fetch({ user: donorId, force: true }).catch((error) => {
      logger.warn(`Could not fetch donor ${donorId} for milestone roles`, error);
    });
    if (!member) return [];

    const added = [];
    for (const { roleId } of eligible) {
      if (member.roles.cache.has(roleId)) continue;
      try {
        await member.roles.add(roleId, 'Reached a donation milestone');
        added.push(roleId);
      } catch (error) {
        logger.warn(`Could not grant donation role ${roleId} to donor ${donorId}`, error);
      }
    }
    return added;
  });
  milestoneUpdates.set(donorId, current);
  try {
    return await current;
  } finally {
    if (milestoneUpdates.get(donorId) === current) milestoneUpdates.delete(donorId);
  }
}

async function donationReceipt(guild, donorId, total, summary) {
  const roles = await grantMilestoneRoles(guild, donorId, total);
  return successEmbed({
    title: 'Donation Logged',
    description: `${summary}\n**Total donated** · ${formatCoins(total)}`,
    fields: roles.length ? [{
      name: roles.length === 1 ? 'Milestone Role Added' : 'Milestone Roles Added',
      value: roles.map((roleId) => `<@&${roleId}>`).join('\n')
    }] : undefined
  });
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

function getCommandInteraction(message, commandName) {
  const name = message.interaction?.commandName;
  if (name && name !== commandName) return;

  // A button update can carry component metadata alongside the original slash command.
  return [message.interaction, message.interactionMetadata].find(
    (interaction) => interaction?.type === InteractionType.ApplicationCommand &&
      interaction.user && !interaction.user.bot
  );
}

function getDonorId(message) {
  if (isDankMessage(message)) return getCommandInteraction(message, 'serverevents donate')?.user.id;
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

  const lookupName = name.toLowerCase().replace(/\s+/g, '');
  await message.reply({
    embeds: [infoEmbed({
      title: 'Item Donation Pending',
      description: `<@${donorId}>, anyone in this channel can use ${dankItemCommand} and select **${name}**, or paste \`pls item ${lookupName}\` here. I’ll log your donation at Dank Memer’s market average.`
    })],
    ...replyOptions(donorId, message.id)
  });
  await PendingItem.updateOne({ _id: message.id }, { $set: { prompted: true } });
}

async function getItemLookupTime(message) {
  if (message.reference?.messageId) {
    const command = await message.fetchReference();
    if (!command.author.bot && /^pls\s+item\s+\S/i.test(command.content.trim())) {
      return command.createdAt;
    }
    return;
  }

  const interaction = getCommandInteraction(message, 'item');
  if (!interaction?.id) return;
  // Modern interaction metadata omits the command name. The item card's button identifies its owner.
  const hasMarketView = message.components?.some((row) => row.components?.some(
    (button) => button.customId?.startsWith(`item-marketview:${interaction.user.id}:`)
  ));
  if (message.interaction?.commandName === 'item' || hasMarketView) {
    return new Date(SnowflakeUtil.timestampFrom(interaction.id));
  }
}

async function creditItemPrice(message, item) {
  const requestedAt = await getItemLookupTime(message);
  if (!requestedAt) return;

  const donations = await PendingItem.find({
    guildId: message.guildId,
    channelId: message.channelId,
    itemKey: itemKey(item.title),
    credited: false,
    confirmedAt: { $lte: requestedAt }
  }).sort({ confirmedAt: 1 });
  if (!donations.length) return;

  const market = item.fields.find((field) => field.name === 'Market');
  const average = averageValue.exec(market?.value ?? '');
  const price = average && numberFrom(average[1]);
  for (const donation of donations) {
    const { donorId } = donation;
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
    if (balance) {
      await logDonation(message, {
        donorId, amount, total: balance.messages, sourceId: donation.id,
        item: { name: item.title, quantity: donation.quantity, price }
      });
    }
    await PendingItem.updateOne({ _id: donation.id }, { $set: { credited: true } });
    if (!balance) continue;
    const receipt = await donationReceipt(
      message.guild, donorId, balance.messages,
      `<@${donorId}>, added **${formatCoins(amount)}** for **${donation.quantity.toLocaleString('en-US')} × ${item.title}** at **${formatCoins(price)} each**.`
    );
    await message.channel.send({
      embeds: [receipt],
      reply: { messageReference: donation.id, failIfNotExists: false },
      ...replyOptions(donorId, `item:${donation.id}`)
    });
  }
}

async function execute(message, previousMessage) {
  if (!isDankMessage(message)) return;
  const itemCard = message.embeds?.find((embed) => embed.url === 'https://dankmemer.lol/items' && embed.title);
  if (itemCard) return creditItemPrice(message, itemCard);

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
    await logDonation(message, { donorId, amount, total: donation.messages });
    const receipt = await donationReceipt(
      message.guild, donorId, donation.messages,
      `Added **${formatCoins(amount)}** to <@${donorId}>'s donations.`
    );
    await message.reply({
      embeds: [receipt],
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
