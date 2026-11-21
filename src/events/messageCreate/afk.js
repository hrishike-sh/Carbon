const Afk = require('../../database/models/afk');
const { successEmbed, infoEmbed } = require('../../utils/embeds');
const privacy = require('../../database/services/privacyService');

function formatDiscordTime(time, format = 'R') {
  return `<t:${(time / 1000).toFixed(0)}:${format}>`;
}

async function notifyReturningUser(message, pings) {
  const reply = await message.reply({
    embeds: [successEmbed({
      title: `Welcome back ${message.author.tag}`,
      description: `You were pinged ${pings.length} times, check your DMs!`
    })]
  }).catch(() => null);
  if (reply) setTimeout(() => reply.delete().catch(() => {}), 2500).unref();

  const pingList = pings.filter((ping) => !privacy.isOptedOut(ping.authorId)).map((ping) => {
    const link = ping.link ? `[[Jump]](${ping.link})` : '';
    return `[${formatDiscordTime(ping.time, 't')}] **${ping.tag}**: ${ping.content} ${link}`;
  }).join('\n');

  try {
    await message.author.send({
      embeds: [successEmbed({
        title: 'Your pings:',
        description: pingList || 'You have no friends LMAO',
        timestamp: true
      })]
    });
  } catch {}
}

module.exports = {
  name: 'afk',
  async execute(message, client) {
    if (!privacy.canTrack(message)) return;
    if (client.state.afkIgnore.has(message.channel.id)) return;

    const { afks } = client.state;
    const userId = message.author.id;
    const now = Date.now();
    const activeAt = afks.get(userId);
    if ((activeAt ?? Infinity) <= now) {
      const entry = await Afk.findOneAndDelete({ userId }).select('dms').lean();
      if (afks.get(userId) === activeAt) afks.delete(userId);
      if (entry) await notifyReturningUser(message, entry.dms || []);
    }

    for (const member of message.mentions.members.values()) {
      if ((afks.get(member.id) ?? Infinity) > now) continue;
      if (!privacy.canTrack(message) || privacy.isOptedOut(member.id)) continue;

      const entry = await Afk.findOneAndUpdate({ userId: member.id }, {
        $push: {
          dms: {
            authorId: userId,
            time: message.createdTimestamp,
            content: message.content,
            tag: message.author.tag,
            link: message.url
          }
        }
      }).select('reason time').lean();
      if (!entry || !privacy.canTrack(message) || privacy.isOptedOut(member.id)) continue;

      const reply = await message.reply({
        embeds: [infoEmbed({
          title: `${member.user.tag} is AFK!`,
          description: `Reason: ${entry.reason}\nLast seen ${formatDiscordTime(entry.time)}`,
          footer: "They'll receive a DM about this when they're back!"
        })],
        allowedMentions: { users: [], roles: [] }
      });
      setTimeout(() => reply.delete().catch(() => {}), 10_000).unref();
    }
  }
};
