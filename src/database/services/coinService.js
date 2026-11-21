const Coin = require('../models/coins');

function normaliseAmount(amount) {
  const value = Math.floor(Number(amount));
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new RangeError('Coin amount must be a positive safe integer');
  }
  return value;
}

class CoinService {
  async getUser(userId) {
    let doc = await Coin.findOne({ userId });
    if (!doc) {
      doc = new Coin({ userId, coins: 0 });
      await doc.save();
    }
    return doc;
  }

  async getBalance(userId) {
    const doc = await this.getUser(userId);
    return doc.coins;
  }

  async addCoins(userId, amount) {
    amount = normaliseAmount(amount);
    const doc = await Coin.findOneAndUpdate(
      { userId },
      { $inc: { coins: amount } },
      { upsert: true, returnDocument: 'after' }
    );
    return doc;
  }

  async removeCoins(userId, amount) {
    amount = normaliseAmount(amount);
    const doc = await Coin.findOneAndUpdate(
      { userId, coins: { $gte: amount } },
      { $inc: { coins: -amount } },
      { returnDocument: 'after' }
    );
    if (!doc) {
      throw new InsufficientFundsError(userId, amount);
    }
    return doc;
  }

  async hasEnough(userId, amount) {
    const balance = await this.getBalance(userId);
    return balance >= amount;
  }

  async transfer(senderId, recipientId, amount) {
    await this.removeCoins(senderId, amount);
    await this.addCoins(recipientId, amount);
  }

  async getLeaderboard(limit = 10) {
    return Coin.find({ coins: { $gt: 0 } })
      .select({ userId: 1, coins: 1, _id: 0 })
      .sort({ coins: -1 })
      .limit(limit)
      .lean();
  }

  async wipeUser(userId) {
    return Coin.deleteOne({ userId });
  }
}

class InsufficientFundsError extends Error {
  constructor(userId, amount) {
    super(`User ${userId} has insufficient funds for ${amount}`);
    this.name = 'InsufficientFundsError';
    this.userId = userId;
    this.amount = amount;
  }
}

module.exports = {
  CoinService: new CoinService(),
  InsufficientFundsError,
  normaliseAmount
};
