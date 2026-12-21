const { PermissionFlagsBits } = require('discord.js');
const { setTimeout: delay } = require('node:timers/promises');
const { spacing, payload, progress, report, results } = require('../../utils/roleProgress');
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
        unresolved = await resolveNames(message.guild, names, users);
      } catch {
        return status.edit(payload('Could not load server members. No roles were added.'));
      }
      if (!users.size) return status.edit(payload('No unique username matches found.'));
    }
    const total = users.size;
    const started = Date.now();
    const initial = payload(report(0, 0, total, started));
    if (status) await status.edit(initial);
    else status = await message.reply(initial);
    let lastUpdate = Date.now();
    let done = 0;
    let failed = 0;
    for (const userId of users) {
      if (Date.now() - lastUpdate >= 5000) {
        await status.edit(payload(report(done - failed, done, total, started))).catch(() => {});
        lastUpdate = Date.now();
      }
      const sent = Date.now();
      try {
        const member = await message.guild.members.fetch(userId);
        await member.roles.add(role);
      } catch {
        failed++;
      }
      done++;
      const wait = spacing - (Date.now() - sent);
      if (done < total && wait > 0) await delay(wait);
    }

    const skipped = unresolved ? `\nUnmatched or ambiguous usernames: ${unresolved}` : '';
    const summary = payload(`${progress(done - failed, failed)}\n${results(done, failed, 'added', runStarted)}${skipped}`);
    await status.edit(summary).catch(() => message.reply(summary));
  }
};
