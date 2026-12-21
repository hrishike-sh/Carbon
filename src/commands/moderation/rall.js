const { PermissionFlagsBits } = require('discord.js');
const { setTimeout: delay } = require('node:timers/promises');

const activeGuilds = new Set();
const spacing = 500;

async function holders(guild, role) {
  const members = [];
  let after;
  while (true) {
    const page = await guild.members.list({ limit: 1000, after, cache: false });
    for (const member of page.values()) {
      if (member.roles.cache.has(role.id)) members.push(member);
    }
    if (page.size < 1000) return members;
    after = page.lastKey();
  }
}

function progress(removed, left) {
  const total = removed + left;
  const filled = total ? Math.floor(10 * removed / total) : 10;
  const bar = '▰'.repeat(filled) + '▱'.repeat(10 - filled);
  return `${bar} ${removed}/${total} · ${left} left`;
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
    const payload = description => ({
      embeds: [{ description }],
      allowedMentions: { parse: [], repliedUser: false }
    });
    let status;
    let done = 0;
    let failed = 0;
    const results = () => {
      const seconds = Math.floor((Date.now() - runStarted) / 1000);
      const duration = [
        seconds >= 3600 && `${Math.floor(seconds / 3600)}h`,
        seconds >= 60 && `${Math.floor(seconds / 60) % 60}m`,
        seconds ? `${seconds % 60}s` : 'under 1s'
      ].filter(Boolean).join(' ');
      return `${done - failed} removed${failed ? ` · ${failed} failed` : ''} · Took ${duration}`;
    };
    try {
      status = await message.reply(payload('Scanning server members…'));
      const targets = await holders(guild, role);
      const total = targets.length;
      const started = Date.now();
      let lastUpdate = 0;
      for (const target of targets) {
        if (Date.now() - lastUpdate >= 5000) {
          const now = Date.now();
          const average = done ? Math.max(spacing, (now - started) / done) : spacing;
          const finish = Math.ceil((now + (total - done) * average) / 1000);
          const removed = done - failed;
          const report = `${progress(removed, total - removed)}\n<t:${finish}:R>`;
          await status.edit(payload(report)).catch(() => {});
          lastUpdate = Date.now();
        }
        if (!guild.roles.cache.has(id) || !role.editable ||
            role.comparePositionTo(member.roles.highest) >= 0) break;

        // Space request starts and let discord.js queue any additional rate-limit waits.
        const sent = Date.now();
        try {
          await target.roles.remove(id, `fh rall requested by ${message.author.id}`);
        } catch (error) {
          failed++;
          if (error.status === 403 || error.code === 10011) {
            done++;
            break;
          }
        }
        done++;
        const wait = spacing - (Date.now() - sent);
        if (done < total && wait > 0) await delay(wait);
      }

      let remaining = 0;
      if (total) {
        await status.edit(payload(progress(done - failed, total - done + failed))).catch(() => {});
        remaining = (await holders(guild, role)).length;
      }
      const summary = payload(`${progress(Math.max(0, total - remaining), remaining)}\n${results()}`);
      await status.edit(summary).catch(() => message.reply(summary));
    } catch (error) {
      if (!status) throw error;
      console.error('fh rall failed', error);
      const notice = payload(`Stopped. Could not verify the remaining count.\n${results()}`);
      await status.edit(notice).catch(() => message.reply(notice));
    } finally {
      activeGuilds.delete(guild.id);
    }
  }
};
