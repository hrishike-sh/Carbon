const { Schema, model } = require('mongoose');

const schema = new Schema({
  _id: String,
  guildId: String,
  channelId: String,
  donorId: String,
  itemKey: String,
  quantity: Number,
  confirmedAt: Date,
  prompted: { type: Boolean, default: false },
  credited: { type: Boolean, default: false }
});

schema.index({ guildId: 1, channelId: 1, donorId: 1, itemKey: 1, credited: 1, confirmedAt: 1 });

module.exports = model('PendingDankItemDonation', schema);
