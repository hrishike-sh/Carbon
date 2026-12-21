require('dotenv').config();

const config = require('./config');
const chat = require('./commands/utility/chat');
const { createClient } = require('./client/Client');
const { installMemberCache } = require('./utils/memberCache');
const { connectDatabase } = require('./database');
const { loadCommands } = require('./command/registry');
const { loadEvents } = require('./event/registry');
const highlightModule = require('./events/messageCreate/highlight');
const lastPingModule = require('./events/messageCreate/lastping');
const settingsService = require('./database/services/settingsService');
const { CommandStatsService } = require('./database/services/commandStatsService');
const afkModel = require('./database/models/afk');
const cooldowns = require('./command/cooldowns');
const logger = require('./utils/logger');
const privacy = require('./database/services/privacyService');
const { cleanupTeamNames } = require('./utils/summerFight');
const {
  warningEmbed,
  neutralEmbed,
  errorEmbed,
  replyError
} = require('./utils/embeds');
const { Events } = require('discord.js');

async function main() {
  const client = createClient();
  installMemberCache(client, config.guildId);

  client.once(Events.ClientReady, async () => {
    console.log(`[BOT]: Client is online!\n  Server Count: ${client.guilds.cache.size}`);

    client.user.setPresence({ status: 'dnd' });
    client.emit('hourlyStats');

    // Load settings cache
    const settings = await settingsService.load();
    client.state.afkIgnore = new Set(settings.afkIgnore);

    // Load highlights into memory
    await highlightModule.load(client);

    // Load AFK users into memory
    for await (const { userId } of afkModel.find({}, { _id: 0, userId: 1 }).lean().cursor()) {
      if (!client.state.afks.has(userId)) client.state.afks.set(userId, 0);
    }

    // Leave small guilds (keep Carbon server and main guild)
    if (client.shard) {
      client.shard.broadcastEval((c) => {
        c.guilds.cache.forEach(async (guild) => {
          if (guild.id !== config.guildId &&
              guild.id !== '856111404322258956' &&
              guild.memberCount < 10) {
            await guild.leave().catch(() => {});
            console.log(`Left: ${guild.name}`);
          }
        });
      });
    }
  });

  await connectDatabase(process.env.mongopath);
  await privacy.load();
  const cleanedTeamNames = await cleanupTeamNames();
  if (cleanedTeamNames > 0) {
    logger.info(`Removed user mentions from ${cleanedTeamNames} team name(s)`);
  }
  await lastPingModule.load();

  loadCommands(client);
  loadEvents(client);

  // Prefix command handler
  client.on(Events.MessageCreate, async (message) => {
    if (message.author.bot) return;
    if (!message.guild) return;

    if (!privacy.isOptedOut(message.author.id)) {
      client.state.counts.messagesRead++;
      client.state.counts.activeUsers.add(message.author.id);
    }

    if (message.channel.isThread() && chat.isOwner(message)) {
      try {
        if (await chat.continueThread(message, client)) return;
      } catch (err) {
        logger.error('Chat thread routing failed', err);
        return replyError(message, 'Unable to continue this chat. Check the session before retrying.');
      }
    }

    const content = message.content;
    if (content.slice(0, config.prefix.length).toLowerCase() !== config.prefix) return;

    const args = content.slice(config.prefix.length).trim().split(/ +/g);
    const commandName = args.shift().toLowerCase();

    const command = client.state.commands.get(commandName);
    if (!command) return;

    // Cooldown check
    const cooldownResult = cooldowns.check(message.author.id, command.name, command.cooldown);
    if (!cooldownResult.allowed) {
      return message.reply({
        embeds: [
          warningEmbed({
            description: `Please wait ${cooldownResult.remaining}s before using that command again.`
          })
        ]
      });
    }

    // Role check
    if (command.requiredRoles?.length &&
        !message.member.roles.cache.hasAny(...command.requiredRoles)) {
      return message.reply({
        content: `You need one of these roles:\n${command.requiredRoles.map((r) => `<@&${r}>`).join(' ')}`,
        allowedMentions: { roles: [], users: [] }
      });
    }

    try {
      await command.execute(message, args, client);
      client.state.counts.commandsRan++;
      CommandStatsService.track({
        guildId: message.guild.id,
        commandName: command.name,
        commandType: 'prefix'
      });

      const logChannel = client.channels.cache.get(config.ids.channels.commandLog);
      if (logChannel) {
        logChannel.send({
          embeds: [
            neutralEmbed({
              author: {
                name: message.author.tag,
                iconURL: message.author.displayAvatarURL()
              },
              title: command.name,
              fields: [
                { name: 'Commands Ran', value: client.state.counts.commandsRan.toLocaleString(), inline: true },
                { name: 'Server', value: message.guild.name, inline: true }
              ]
            })
          ]
        }).catch(() => {});
      }
    } catch (err) {
      logger.error(`Command "${command.name}" error`, err);
      replyError(message, 'There was an error running this command.');
    }
  });

  // Slash command handler
  client.on(Events.InteractionCreate, async (interaction) => {
    if (!interaction.isChatInputCommand()) return;

    const command = client.state.slashCommands.get(interaction.commandName);
    if (!command) {
      logger.warn(`No matching slash command: ${interaction.commandName}`);
      return;
    }

    try {
      await command.execute(interaction, client);
      client.state.counts.slashCommandsRan++;
      CommandStatsService.track({
        guildId: interaction.guildId,
        commandName: command.data.name,
        commandType: 'slash'
      });
    } catch (err) {
      logger.error(`Slash command "${interaction.commandName}" error`, err);
      const embed = errorEmbed({ description: 'There was an error while executing this command!' });
      const reply = interaction.replied || interaction.deferred ? 'followUp' : 'reply';
      interaction[reply]({ embeds: [embed], flags: 64 }).catch(() => {});
    }
  });

  // Global error handlers
  process.on('uncaughtException', (err) => {
    logger.error('Uncaught exception', err);
    const errorChannel = client.channels.cache.get(config.ids.channels.errorLog);
    if (errorChannel) {
      errorChannel.send({
        embeds: [
          errorEmbed({
            title: 'Uncaught Exception',
            description: `\`${err.message}\``
          })
        ]
      }).catch(() => {});
    }
  });

  process.on('unhandledRejection', (reason) => {
    logger.error('Unhandled rejection', reason);
  });

  client.on(Events.Error, (err) => {
    logger.error('Discord client error', err);
  });

  await client.login(process.env.token);
}

main().catch((err) => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
