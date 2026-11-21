const privacy = require('../database/services/privacyService');

module.exports = {
  name: 'messageDelete',

  async execute(message) {
    if (message.partial) {
      try {
        await message.fetch();
      } catch {
        return;
      }
    }

    if (!message.author || message.author.bot) return;
    if (!privacy.canTrack(message)) return;

    const client = message.client;
    const snipes = client.state.snipes.snipes.get(message.channel.id) || [];
    const { author } = message;

    snipes.unshift({
      author: { id: author.id, name: author.tag, iconURL: author.displayAvatarURL() },
      content: message.content,
      image: message.attachments?.first()?.proxyURL || null,
      time: Date.now()
    });

    if (snipes.length > 25) snipes.pop();
    client.state.snipes.snipes.set(message.channel.id, snipes);
  }
};
