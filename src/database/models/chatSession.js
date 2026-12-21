const { Schema, model } = require('mongoose');

module.exports = model('ChatSession', new Schema({
  _id: String, // Discord thread ID
  sessionId: String,
  outcome: String
}));
