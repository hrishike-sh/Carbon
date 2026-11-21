const { PermissionFlagsBits } = require('discord.js');
const db = require('../../database/models/highlight');
const { warningEmbed } = require('../../utils/embeds');
const privacy = require('../../database/services/privacyService');

const NOTIFICATION_COOLDOWN = 5 * 60 * 1000;
const CONTEXT_MESSAGE_LIMIT = 2;
const CONTEXT_CONTENT_LIMIT = 600;
const scheduledCleanups = new WeakSet();

function normalizeHighlight(value) {
  return value.trim().replace(/\s+/g, ' ').toLowerCase();
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function highlightRegex(keywords, flags = 'giu') {
  const alternatives = keywords
    .slice()
    .sort((a, b) => b.length - a.length)
    .map(escapeRegex)
    .join('|');

  return new RegExp(`(?<![\\p{L}\\p{N}_])(${alternatives})(?![\\p{L}\\p{N}_])`, flags);
}

function truncate(content, maxLength) {
  if (content.length <= maxLength) return content;
  return `${content.slice(0, maxLength - 1)}…`;
}

function keywordMatches(matchers, keyword, content) {
  let matcher = matchers.get(keyword);
  if (!matcher) {
    matcher = highlightRegex([keyword], 'iu');
    matchers.set(keyword, matcher);
  }
  return matcher.test(content);
}

function onCooldown(client, userId, now) {
  const lastPing = client.state.lastHighlightPing?.get(userId);
  return lastPing !== undefined && now - lastPing < NOTIFICATION_COOLDOWN;
}

function scheduleCleanup(timestamps) {
  if (scheduledCleanups.has(timestamps)) return;
  scheduledCleanups.add(timestamps);
  setTimeout(() => {
    scheduledCleanups.delete(timestamps);
    const cutoff = Date.now() - NOTIFICATION_COOLDOWN;
    for (const [userId, time] of timestamps) {
      if (time <= cutoff) timestamps.delete(userId);
    }
    if (timestamps.size) scheduleCleanup(timestamps);
  }, NOTIFICATION_COOLDOWN).unref();
}

async function onMessage(message, client) {
  if (!privacy.canTrack(message)) return;
  const highlightMap = client.state.highlights;
  if (!message.content || !highlightMap || highlightMap.size === 0) return;

  const matchers = client.state.highlightMatchers ??= new Map();
  const now = Date.now();
  let usersToNotify;

  for (const [keyword, subscribers] of highlightMap) {
    if (!keywordMatches(matchers, keyword, message.content)) continue;

    for (const userId of subscribers) {
      if (privacy.isOptedOut(userId)) continue;
      if (userId === message.author.id) continue;
      if (onCooldown(client, userId, now)) continue;
      if (!message.channel.permissionsFor(userId)?.has(PermissionFlagsBits.ViewChannel)) continue;

      usersToNotify ??= new Map();
      const matchedKeywords = usersToNotify.get(userId);
      if (matchedKeywords) matchedKeywords.push(keyword);
      else usersToNotify.set(userId, [keyword]);
    }
  }

  if (!usersToNotify) return;

  const previousMessages = await message.channel.messages.fetch({
    before: message.id,
    limit: CONTEXT_MESSAGE_LIMIT,
    cache: false
  });
  const contextMessages = [...previousMessages.values()].reverse().concat(message);

  for (const [userId, keywords] of usersToNotify) {
    if (!privacy.canTrack(message) || privacy.isOptedOut(userId)) continue;
    if (onCooldown(client, userId, Date.now())) continue;

    const user = await client.users.fetch(userId, { cache: false }).catch(() => null);
    if (!user) continue;
    if (!privacy.canTrack(message) || privacy.isOptedOut(userId)) continue;

    const matchRegex = highlightRegex(keywords);
    const contextLog = contextMessages
      .filter(privacy.canTrack)
      .map((contextMessage) => {
        const unixTime = Math.floor(contextMessage.createdTimestamp / 1000);
        const rawContent = contextMessage.content || (contextMessage.attachments.size ? '[attachment]' : '[no text]');
        const content = truncate(rawContent, CONTEXT_CONTENT_LIMIT).replace(matchRegex, '**$1**');
        return `<t:${unixTime}:T> **${contextMessage.author.username}:** ${content}`;
      })
      .join('\n');

    const matched = keywords.map((keyword) => `\`${keyword.replace(/`/g, '\u02cb')}\``).join(', ');
    const embed = warningEmbed({
      description:
        `**${message.guild.name} · ${message.channel}**\n` +
        `Matched ${matched} · [Jump to message](${message.url})\n\n${contextLog}`
    });

    try {
      await user.send({ embeds: [embed] });
      const timestamps = client.state.lastHighlightPing ??= new Map();
      timestamps.set(userId, Date.now());
      scheduleCleanup(timestamps);
    } catch (error) {
      if (error.code !== 50007) console.error('Highlight notification error:', error);
    }
  }
}

async function loadHighlights(client) {
  const entries = db.find({}, 'userId highlights -_id').lean().cursor();
  const highlightMap = new Map();

  for await (const entry of entries) {
    for (const storedKeyword of entry.highlights || []) {
      const keyword = normalizeHighlight(storedKeyword);
      if (!keyword) continue;

      const subscribers = highlightMap.get(keyword) || [];
      if (!subscribers.includes(entry.userId)) subscribers.push(entry.userId);
      highlightMap.set(keyword, subscribers);
    }
  }

  client.state.highlights = highlightMap;
  client.state.highlightMatchers = new Map();
  client.state.lastHighlightPing = new Map();
  console.log('Loaded highlights into memory.');
}

module.exports = {
  name: 'highlight',
  execute: onMessage,
  load: loadHighlights
};
