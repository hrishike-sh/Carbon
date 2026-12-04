const { ComponentType, InteractionType } = require('discord.js');
const config = require('../../config');
const donationService = require('../../database/services/donationService');

const pendingDonors = new Map();
const MAX_PENDING_DONATIONS = 256;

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

async function execute(message, previousMessage) {
  if (!isDankMessage(message)) return;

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

  const coins = /^Successfully donated \*\*⏣\s+([1-9]\d*|[1-9]\d{0,2}(?:,\d{3})+)\*\*$/
    .exec(confirmation);
  const amount = coins && Number(coins[1].replaceAll(',', ''));
  let content;
  if (Number.isSafeInteger(amount)) {
    const donation = await donationService.adjustMainDonation(
      donorId, message.guildId, amount, message.id
    );
    if (!donation) {
      pendingDonors.delete(message.id);
      return;
    }
    content = `Added **⏣ ${amount.toLocaleString('en-US')}** to <@${donorId}>'s donations.\n` +
      `**Total donated** · ⏣ ${donation.messages.toLocaleString('en-US')}`;
  } else {
    content = `<@${donorId}>, please ping a staff member to log this donation.`;
  }

  await message.reply({
    content,
    allowedMentions: { users: [donorId], repliedUser: false },
    nonce: message.id,
    enforceNonce: true
  });
  pendingDonors.delete(message.id);
}

module.exports = { execute };
