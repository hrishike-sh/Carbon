const privacy = require('../database/services/privacyService');
const dankDonations = require('./messageCreate/dankDonations');

module.exports = {
  name: 'messageUpdate',

  async execute(oldMessage, newMessage) {
    if (newMessage.partial) {
      try {
        newMessage = await newMessage.fetch();
      } catch {
        return;
      }
    }

    if (newMessage.author?.bot) return dankDonations.execute(newMessage, oldMessage);
    if (!newMessage.author) return;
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
