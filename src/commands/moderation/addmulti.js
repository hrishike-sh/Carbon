const { PermissionFlagsBits, Routes } = require('discord.js');
const { waitForCache } = require('../../utils/memberCache');
const { payload, progress, report, results, scanProgress, runChanges } = require('../../utils/roleProgress');
const { parseTargets, resolveNames } = require('../../utils/roleTargets');

module.exports = {
  name: 'addmulti',
  aliases: ['addrolemulti'],
  async execute(message, args) {
    if (!message.member?.permissions.has(PermissionFlagsBits.Administrator)) {
      return message.reply('You need Administrator permission to use this command.');
    }

    const input = args.join(' ').trim();
    const first = input.match(/^(?:<@&(\d+)>|(\d+))(?=\s|$)/);
    const role = first && message.guild.roles.cache.get(first[1] || first[2]);
    if (!role) {
      return message.reply('Please specify a role to add.');
    }
    if (role.comparePositionTo(message.member.roles.highest) > 0) {
      return message.reply('You cannot add a role above your highest role.');
    }

    if (role.id === message.guild.id || !role.editable) {
      return message.reply('I cannot assign this role. Check Manage Roles and my role position.');
    }

    const { ids: users, names } = parseTargets(input.slice(first[0].length));
    if (!users.size && !names.size) {
      return message.reply(
        'Please specify at least one user to add the role to.'
      );
    }

    const runStarted = Date.now();
    let status;
    let unresolved = 0;
    if (names.size) {
      status = await message.reply(payload('Matching usernames…'));
      try {
        await waitForCache(message.guild, scanProgress(status));
        unresolved = await resolveNames(message.guild, names, users);
      } catch {
        return status.edit(payload('Could not load server members. No roles were added.'));
      }
      if (!users.size) return status.edit(payload('No unique username matches found.'));
    }
    const total = users.size;
    if (!status) status = await message.reply(payload(report(0, 0, total, Date.now())));
    const state = { done: 0, failed: 0 };
    await runChanges(status, [...users], async userId => {
      if (!message.guild.roles.cache.has(role.id) || !role.editable ||
          role.comparePositionTo(message.member.roles.highest) > 0) return false;
      await message.client.rest.put(Routes.guildMemberRole(message.guild.id, userId, role.id), {
        reason: `fh addmulti requested by ${message.author.id}`
      });
    }, state, names.size > 0);

    const { done, failed } = state;
    const skipped = unresolved ? `\nUnmatched or ambiguous usernames: ${unresolved}` : '';
    const summary = payload(`${progress(done - failed, total - done + failed)}\n${results(done, failed, 'added', runStarted)}${skipped}`);
    await status.edit(summary).catch(() => message.reply(summary));
  }
};
