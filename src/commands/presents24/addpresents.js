const { PermissionFlagsBits } = require('discord.js');
const { guildId, prefix } = require('../../config');
const Presents = require('../../database/models/presents');

module.exports = {
  name: 'addpresents',
  aliases: ['padd'],
  async execute(message, args) {
    if (message.guild?.id !== guildId) return;
    if (!message.member?.permissions.has(PermissionFlagsBits.Administrator)) {
      return message.reply('You need Administrator permission to add presents.');
    }

    const target = /^(?:<@!?(\d{17,20})>|(\d{17,20}))$/.exec(args[0]);
    const amount = Number(args[1]);
    if (!target || args.length !== 2 || !/^\d+$/.test(args[1]) || !Number.isSafeInteger(amount) || amount < 1) {
      return message.reply(`Use \`${prefix}addpresents @member 100\` with a positive whole number.`);
    }

    const member = await message.guild.members.fetch(target[1] || target[2]).catch(() => null);
    if (!member || member.user.bot) return message.reply('Choose a non-bot member of this server.');

    const balance = await Presents.findOneAndUpdate(
      { userId: member.id },
      { $inc: { amount } },
      { upsert: true, returnDocument: 'after' }
    );
    return message.reply({
      content: `🎁 Added **${amount.toLocaleString()}** to <@${member.id}>. New balance: **${balance.amount.toLocaleString()}** presents.`,
      allowedMentions: { parse: [], repliedUser: false }
    });
  }
};
