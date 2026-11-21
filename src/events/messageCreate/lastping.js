const config = require('../../config');
const Database = require('../../database/models/lastping');
const privacy = require('../../database/services/privacyService');

const MAX_PINGS = 25;

module.exports = {
  name: 'lastping',

  async execute(message) {
    if (!privacy.canTrack(message)) return;
    if (message.guild.id !== config.ids.guildId) return;

    const mentions = message.mentions?.members;
    if (!mentions?.some((member) => !member.user.bot)) return;

    for (const [, member] of mentions) {
      if (privacy.isOptedOut(member.id)) continue;
      if (!member.roles.cache.hasAny(...config.roles.lastPingAllowed)) continue;
      if (!message.channel.permissionsFor(member.id).has('ViewChannel')) continue;

      await Database.updateOne(
        { userId: member.id },
        {
          $push: {
            pings: {
              $each: [
                {
                  pingerId: message.author.id,
                  msg: {
                    url: `https://discord.com/channels/${message.guild.id}/${message.channel.id}/${message.id}`,
                    content: message.content,
                    when: (message.createdTimestamp / 1000).toFixed(0)
                  }
                }
              ],
              $slice: -MAX_PINGS
            }
          }
        },
        { upsert: true }
      );
    }
  },

  async load() {
    await Database.updateMany(
      { 'pings.25': { $exists: true } },
      [{ $set: { pings: { $slice: ['$pings', -MAX_PINGS] } } }],
      { updatePipeline: true }
    );
  }
};
