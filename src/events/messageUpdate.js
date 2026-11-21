const privacy = require('../database/services/privacyService');

module.exports = {
  name: 'messageUpdate',

  async execute(oldMessage, newMessage) {
    if (newMessage.partial) {
      try {
        await newMessage.fetch();
      } catch {
        return;
      }
    }

    if (!newMessage.author || newMessage.author.bot) return;
    if (!privacy.canTrack(newMessage)) return;

    const client = newMessage.client;
    const snipes = client.state.snipes.esnipes.get(oldMessage.channel.id) || [];
    const { author } = newMessage;

    snipes.unshift({
      oldContent: oldMessage.content || '*[no content]*',
      newContent: newMessage.content || '*[no content]*',
      author: { id: author.id, name: author.tag, iconURL: author.displayAvatarURL() }
    });

    if (snipes.length > 25) snipes.pop();
    client.state.snipes.esnipes.set(oldMessage.channel.id, snipes);
  }
};
