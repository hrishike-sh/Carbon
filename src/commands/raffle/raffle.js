const { Message, Client } = require('discord.js');

const Database = require('../../database/models/raffle');
const { EmbedBuilder } = require('@discordjs/builders');
const config = require('../../config');
const { Theme } = require('../../utils/embeds');

module.exports = {
  name: 'raffle',
  /**
   *
   * @param {Message} message
   * @param {String[]} args
   * @param {Client} client
   */
  execute: async (message, args, client) => {
    const isMod = message.member.roles.cache.hasAny(
      config.roles.staff.admin,
      '1163857079300276254',
      config.roles.staff.mod,
      config.roles.staff.cman,
      config.roles.giveawayManager,
      '825783847622934549'
    );
    const subcommand = args.shift();

    if (!subcommand)
      return message.reply(
        `Please mention a subcommand!\n\n\`fh raffle help\` for more info.`
      );
    const raffleLogsChannel = client.channels.cache.get('1389605274645561354');
    if (subcommand == 'help') {
      const embed = new EmbedBuilder()
        .setTitle('Raffle Command')
        .setColor(Theme.warning)
        .addFields([
          {
            name: 'fh raffle list',
            value: 'View the complete list of raffle participants',
            inline: true
          },
          {
            name: 'fh raffle view',
            value: 'View your raffle entries'
          }
        ]);

      if (isMod) {
        embed.addFields([
          {
            name: `fh raffle add <target> <entries>`,
            value: 'Add entries to a user',
            inline: true
          },
          {
            name: `fh raffle remove <target> <entries>`,
            value: 'Remove entries from a user',
            inline: true
          }
        ]);
      }

      await message.reply({
        embeds: [embed]
      });
    } else if (subcommand == 'add') {
      if (!isMod)
        return message.reply(
          'You must be a moderator to run this sub-command!'
        );

      const target =
        message.mentions.members?.first() ||
        message.guild.members.cache.get(args[0]);

      if (!target) return message.reply('Please mention a valid user!');

      const amount = Number(args[1]);

      if (!amount) {
        return message.reply('Please specify an amount!');
      }

      if (!Number.isSafeInteger(amount) || amount <= 0) {
        return message.reply('Please specify a positive whole number!');
      }

      let p;

      try {
        p = await Database.findOneAndUpdate(
          {
            userId: target.user.id
          },
          {
            $inc: {
              amount
            }
          },
          {
            upsert: true,
            returnDocument: 'after'
          }
        );
      } catch (error) {
        console.log(error);
        message.reply(`Tell hrish about this error:\n\n${error.message}`);
        return;
      }

      message.reply({
        embeds: [
          new EmbedBuilder()
            .setTitle('Added entries')
            .setDescription(
              `${target.toString()} now has a total of **${p.amount}** entries!`
            )
        ]
      });
      raffleLogsChannel.send({
        embeds: [
          new EmbedBuilder()
            .setTitle('Entries added')
            .setDescription(
              `${
                message.author
              } added ${amount} entries to ${target.toString()} [here](${
                message.url
              })`
            )
            .setColor(Theme.success)
            .setTimestamp()
        ]
      });
    } else if (subcommand == 'remove') {
      if (!isMod)
        return message.reply(
          'You must be a moderator to run this sub-command!'
        );

      const target =
        message.mentions.members?.first() ||
        message.guild.members.cache.get(args[0]);

      if (!target) return message.reply('Please mention a valid user!');

      const amount = Number(args[1]);

      if (!amount) {
        return message.reply('Please specify an amount!');
      }

      if (!Number.isSafeInteger(amount) || amount <= 0) {
        return message.reply('Please specify a positive whole number!');
      }

      let p;

      try {
        p = await Database.findOneAndUpdate(
          {
            userId: target.user.id,
            amount: { $gte: amount }
          },
          {
            $inc: {
              amount: -amount
            }
          },
          {
            returnDocument: 'after'
          }
        );
      } catch (error) {
        console.log(error);
        message.reply(`Tell hrish about this error:\n\n${error.message}`);
        return;
      }

      if (!p) {
        return message.reply(`${target.toString()} does not have that many entries.`);
      }

      message.reply({
        embeds: [
          new EmbedBuilder()
            .setTitle('Removed entries')
            .setDescription(
              `${target.toString()} now has a total of **${p.amount}** entries!`
            )
        ]
      });
      raffleLogsChannel.send({
        embeds: [
          new EmbedBuilder()
            .setTitle('Removed entries')
            .setDescription(
              `${
                message.author
              } removed ${amount} entries from ${target.toString()} [here](${
                message.url
              })`
            )
            .setColor(Theme.error)
            .setTimestamp()
        ]
      });
    } else if (subcommand == 'list') {
      const entries = Database.find({ amount: { $gt: 0 } }, 'userId amount -_id')
        .sort({ created: 1 })
        .lean()
        .cursor({ batchSize: 100 });
      const lines = [];
      let start = 1;
      try {
        for await (const { userId, amount } of entries) {
          const end = start + amount - 1;
          lines.push(`\`${start}-${end}\`: <@${userId}> (${amount}) entries`);
          start = end + 1;
          if (lines.length === 50) {
            await sendEntryList(message.channel, lines);
            lines.length = 0;
          }
        }
        if (lines.length) await sendEntryList(message.channel, lines);
      } finally {
        await entries.close().catch(() => {});
      }
    } else if (subcommand == 'view') {
      const dbUser =
        (await Database.findOne({ userId: message.author.id })) || null;

      if (!dbUser) {
        return message.reply("You haven't joined this raffle!");
      }

      const allEntries = await Database.aggregate([
        {
          $group: {
            _id: null,
            totalAmount: {
              $sum: '$amount'
            }
          }
        },
        {
          $project: {
            totalAmount: 1
          }
        }
      ]);
      console.log(allEntries);
      const embed = new EmbedBuilder()
        .setAuthor({
          name: message.author.tag,
          iconURL: message.author.displayAvatarURL()
        })
        .setColor(Theme.success)
        .setDescription(
          `**Your entries:** ${dbUser.amount}\n**Total entries:** ${allEntries[0]?.totalAmount || 0}`
        )
        .setTimestamp();
      await message.reply({
        embeds: [embed]
      });
    }
  }
};

function sendEntryList(channel, lines) {
  const embeds = [];
  for (let index = 0; index < lines.length; index += 25) {
    embeds.push(new EmbedBuilder()
      .setDescription(lines.slice(index, index + 25).join('\n'))
      .setColor(Theme.success));
  }
  return channel.send({ embeds });
}
