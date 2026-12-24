const DATABASE = require('../../database/models/grinder_dono');
const config = require('../../config');
const { parseAmount } = require('../../utils/validators');
const { Theme } = require('../../utils/embeds');
const logDonation = require('../../utils/donationLog');

module.exports = {
  name: 'grinder',
  aliases: ['g'],
  roles: [config.roles.staff.mod],

  async execute(message, args, client) {
    const eg = '**How to run this command:**\n\nfh g <target> <action> <amount>\n <target>: @ping or id\n <action>: add/remove/+/-\n <amount>: 100000/1m/2e6';
    const target = args.shift();
    if (!target) return message.reply(eg);

    const userId = target.replace(/[^0-9]/g, '');
    const user = await message.guild.members.fetch({ user: userId }).catch(() => null);
    if (!user)
      return message.reply({ content: `Could not find any user in this server with the ID '${userId}'!` });

    const action = args.shift()?.toLowerCase();
    if (!['add', 'remove', '+', '-'].includes(action))
      return message.reply(eg);

    let amount = args.shift();
    if (!amount || !parseAmount(amount)) return message.reply(eg);

    amount = parseAmount(amount);
    let dbUser = await DATABASE.findOne({ userID: userId, guildID: message.guild.id });
    if (!dbUser) {
      dbUser = new DATABASE({ userID: userId, guildID: message.guild.id, amount: 0 });
    }
    const change = ['add', '+'].includes(action) ? amount : -amount;
    dbUser.amount += change;
    await dbUser.save();
    await logDonation(message, { donorId: userId, amount: change, total: dbUser.amount, command: 'fh g' });
    if (change > 0) {
      return message.reply({
        embeds: [
          {
            title: 'Amount Added',
            color: Theme.success,
            description: `**Amount Added:** ⏣ ${amount.toLocaleString()}\n**Total Donated by User:** ${dbUser.amount.toLocaleString()}`,
            timestamp: new Date()
          }
        ]
      });
    } else {
      return message.reply({
        embeds: [
          {
            title: 'Amount Removed',
            color: Theme.error,
            description: `**Amount Removed:** ⏣ ${amount.toLocaleString()}\n**Total Donated by User:** ${dbUser.amount.toLocaleString()}`,
            timestamp: new Date()
          }
        ]
      });
    }
  }
};
