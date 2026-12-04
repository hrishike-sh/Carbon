const { createHash } = require('node:crypto');
const MainDono = require('../models/main_dono');
const GrinderDono = require('../models/grinder_dono');

class DonationService {
  async adjustMainDonation(userId, guildId, amount, donationMessageId) {
    const donor = { userID: userId, guildID: guildId };
    const existing = await MainDono.findOne(donor, { _id: 1 });
    // Keep existing records and give concurrent first writes the same indexed ID.
    const id = existing?._id ?? createHash('sha256')
      .update(`${guildId}:${userId}`)
      .digest('hex').slice(0, 24);
    const filter = { _id: id, ...donor };
    const update = { $inc: { messages: amount } };

    if (donationMessageId) {
      filter.dankDonationMessageIds = { $ne: donationMessageId };
      update.$addToSet = { dankDonationMessageIds: donationMessageId };
    }

    const options = { returnDocument: 'after', projection: { messages: 1 } };
    try {
      return await MainDono.findOneAndUpdate(filter, update, { ...options, upsert: !existing });
    } catch (err) {
      if (existing || err.code !== 11000) throw err;
      return MainDono.findOneAndUpdate(filter, update, options);
    }
  }

  async getDonations(userId, { main, grinder } = {}) {
    if (!main && !grinder) {
      throw new Error('Please provide options (main, grinder) to get donations');
    }

    const result = [];

    if (main) {
      let doc = await MainDono.findOne({ userID: userId });
      if (!doc) {
        doc = new MainDono({ userID: userId, messages: 0 });
        await doc.save();
      }
      result.push({ type: 'main', amount: doc.messages });
    }

    if (grinder) {
      let doc = await GrinderDono.findOne({ userID: userId });
      if (!doc) {
        doc = new GrinderDono({ userID: userId, amount: 0 });
        await doc.save();
      }
      result.push({ type: 'grinder', amount: doc.amount });
    }

    return result;
  }

  async addDonation(userId, type, amount) {
    const Model = type === 'main' ? MainDono : GrinderDono;

    await Model.findOneAndUpdate(
      { userID: userId },
      { $inc: type === 'main' ? { messages: amount } : { amount } },
      { upsert: true, returnDocument: 'after' }
    );
  }
}

module.exports = new DonationService();
