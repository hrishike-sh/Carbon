const DATABASE = require('../../database/models/tickets');
const config = require('../../config');
const { parseAmount } = require('../../utils/validators');
const { Theme } = require('../../utils/embeds');
const logDonation = require('../../utils/donationLog');

module.exports = {
  name: 'karuta',
  aliases: ['k', 'karu'],
  roles: [config.roles.staff.admin, config.roles.staff.mod, config.roles.giveawayManager],

  async execute(message, args, client) {
    const eg = '**How to run this command:**\n\nfh k <target> <action> <amount>\n <target>: @ping or id\n <action>: add/remove/+/-\n <amount>: 100000/1m/2e6';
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
    let dbUser = await DATABASE.findOne({ userId });
    if (!dbUser) {
      dbUser = new DATABASE({ userId });
    }
    const change = ['add', '+'].includes(action) ? amount : -amount;
    dbUser.amount += change;
    await dbUser.save();
    await logDonation(message, { donorId: userId, amount: change, total: dbUser.amount, command: 'fh k' });
    if (change > 0) {
      return message.reply({
        embeds: [
          {
            title: 'Amount Added',
            color: Theme.success,
            description: `**Amount Added:** :tickets: ${amount.toLocaleString()}\n**Total Donated by User:** :tickets: ${dbUser.amount.toLocaleString()}`,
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
            description: `**Amount Removed:** :tickets: ${amount.toLocaleString()}\n**Total Donated by User:** :tickets: ${dbUser.amount.toLocaleString()}`,
            timestamp: new Date()
          }
        ]
      });
    }
  }
};
