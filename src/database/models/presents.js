const { Schema, model } = require('mongoose');

const presentSchema = new Schema({
  userId: { type: String, required: true, unique: true },
  amount: { type: Number, default: 0 }
});

// Keep previous seasons intact when switching the active collection.
module.exports = model('Present', presentSchema, 'presents26_live');
