const { PermissionFlagsBits } = require('discord.js');
const { waitForCache } = require('../../utils/memberCache');

const { payload, progress, results, scanProgress, runChanges } = require('../../utils/roleProgress');

const activeGuilds = new Set();

async function roleCount(guild, role) {
  try {
    return (await guild.roles.fetchMemberCounts()).get(role.id);
  } catch {
    return undefined;
  }
}

async function holders(guild, role, onProgress) {
  const count = await roleCount(guild, role);
  if (count === 0) return [];
  if (count !== undefined) {
    await waitForCache(guild, onProgress);
    const cached = role.members;
    if (cached.size === count) return [...cached.values()];
  }
  return scan(guild, role, onProgress);
}

async function scan(guild, role, onProgress) {
  let scanned = 0;
  const members = [];
  let after;
  while (true) {
    const page = await guild.members.list({ limit: 1000, after, cache: true });
    for (const member of page.values()) {
      if (member.roles.cache.has(role.id)) members.push(member);
    }
    scanned += page.size;
    onProgress(scanned, guild.memberCount);
    if (page.size < 1000) return members;
    after = page.lastKey();
  }
}

module.exports = {
  name: 'rall',
  async execute(message, args) {
    const { guild, member } = message;
    if (!member?.permissions.has(PermissionFlagsBits.Administrator)) {
      return message.reply('You need Administrator permission to use this command.');
    }
    const id = args.length === 1 && /^<@&(\d+)>$/.exec(args[0])?.[1];
    const role = id && guild.roles.cache.get(id);
    if (!role) return message.reply('Usage: `fh rall @role` (mention exactly one role).');
    if (role.id === guild.id || role.managed) {
      return message.reply('I cannot remove @everyone or a managed role.');
    }
    if (role.comparePositionTo(member.roles.highest) >= 0) {
      return message.reply('The role must be below your highest role.');
    }
    if (!role.editable) {
      return message.reply('I need Manage Roles permission and a role above the target.');
    }
    if (activeGuilds.has(guild.id)) {
      return message.reply('A role removal is already running in this server.');
    }

    activeGuilds.add(guild.id);
    const runStarted = Date.now();
    let status;
    const state = { done: 0, failed: 0 };
    try {
      status = await message.reply(payload('Scanning server members…'));
      const targets = await holders(guild, role, scanProgress(status));
      const total = targets.length;
      if (total) {
        await runChanges(status, targets, async target => {
          if (!guild.roles.cache.has(id) || !role.editable ||
              role.comparePositionTo(member.roles.highest) >= 0) return false;
          await target.roles.remove(id, `fh rall requested by ${message.author.id}`);
        }, state);
      }
      const remaining = total ? (await roleCount(guild, role)) ??
        (await scan(guild, role, scanProgress(status))).length : 0;
      const summary = payload(`${progress(Math.max(0, total - remaining), remaining)}\n${results(state.done, state.failed, 'removed', runStarted)}`);
      await status.edit(summary).catch(() => message.reply(summary));
    } catch (error) {
      if (!status) throw error;
      console.error('fh rall failed', error);
      const notice = payload(`Stopped. Could not verify the remaining count.\n${results(state.done, state.failed, 'removed', runStarted)}`);
      await status.edit(notice).catch(() => message.reply(notice));
    } finally {
      activeGuilds.delete(guild.id);
    }
  }
};
