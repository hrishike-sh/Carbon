const config = require('../../config');
const { getAutoReacts } = require('../../utils/autoReact');
const privacy = require('../../database/services/privacyService');

const USER_ID = /^\d{17,20}$/;

function pickRandom(items, count) {
  if (items.length <= count) return items;

  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }

  return copy.slice(0, count);
}

module.exports = {
  name: 'autoreact',

  async execute(message, client) {
    if (!privacy.canTrack(message)) return;
    if (message.guild?.id !== config.ids.guildId) return;
    if (!message.content) return;

    const autoReacts = await getAutoReacts(client, config.ids.guildId);
    if (!privacy.canTrack(message)) return;
    if (!autoReacts?.length) return;

    const matchedReactions = new Set();
    const selfMatches = new Map();
    const content = message.content.toLowerCase();

    for (const entry of autoReacts) {
      const { keyword } = entry;
      const isUserId = USER_ID.test(keyword);
      const matches = isUserId
        ? content.includes(`<@${keyword}>`) || content.includes(`<@!${keyword}>`)
        : content.includes(keyword);
      if (!matches) continue;

      if (isUserId && entry.createdBy === keyword) {
        const reactions = selfMatches.get(keyword) || [];
        reactions.push(entry.reaction);
        selfMatches.set(keyword, reactions);
      } else {
        matchedReactions.add(entry.reaction);
      }
    }

    for (const reactions of selfMatches.values()) {
      for (const reaction of pickRandom(reactions, 2)) {
        matchedReactions.add(reaction);
      }
    }

    for (const reaction of matchedReactions) {
      await message.react(reaction).catch(() => {});
    }
  }
};
