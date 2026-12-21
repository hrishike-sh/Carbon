const { ActionRowBuilder, ButtonBuilder, ButtonStyle, ComponentType } = require('discord.js');
const { chatOwnerId, guildId } = require('../../config');
const planner = require('../../utils/chatPlanner');
const admin = require('../../utils/carbonAdminTools');

let busy = false;
const plain = content => ({ content, components: [], embeds: [], allowedMentions: { parse: [] } });

async function approve(dm, plan, id) {
  const approveId = 'chat:approve:' + id;
  const cancelId = 'chat:cancel:' + id;
  // Show every argument, including control characters. Never approve a truncated plan.
  const details = JSON.stringify(plan.actions, null, 2)
    .replace(/[`\p{Cf}\u2028\u2029]/gu, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
  const description = plan.summary + '\n\n**Actions in order**\n```json\n' + details + '\n```';
  if (description.length > 4000 || admin.redactSensitive(description) !== description) {
    await dm.edit(plain('I cannot show this plan in full. Try a smaller request without secrets. Nothing ran.'));
    return false;
  }
  await dm.edit({
    ...plain(''),
    embeds: [{ title: 'Review your Carbon request', description, footer: { text: 'Expires in 2 minutes. Execution stops on the first error.' } }],
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(approveId).setLabel('Approve and run').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(cancelId).setLabel('Cancel').setStyle(ButtonStyle.Secondary)
    )]
  });
  const click = await dm.awaitMessageComponent({
    componentType: ComponentType.Button, time: 120000,
    filter: i => i.user.id === chatOwnerId && [approveId, cancelId].includes(i.customId)
  }).catch(() => null);
  if (!click) {
    await dm.edit(plain('Approval expired. Nothing ran.'));
    return false;
  }
  const approved = click.customId === approveId;
  await click.update({ content: approved ? 'Approved. Running now.' : 'Cancelled. Nothing ran.', components: [] });
  return approved;
}

module.exports = {
  name: 'chat',
  description: 'Review and approve Discord or Linux actions in DMs.',
  async execute(message, args, client) {
    if (message.author.id !== chatOwnerId || message.author.bot || message.webhookId || message.guild?.id !== guildId) return;
    const request = args.join(' ').trim();
    if (!request) return message.reply('Try `fh chat list the server roles`. I will DM you the plan.');
    if (busy) return message.reply('Finish the current request in DMs first.');
    busy = true;
    let dm;
    let started = false;
    try {
      dm = await message.author.send(plain('Preparing your plan. Nothing will run until you approve.'));
      const plan = await planner.plan(request, message.channel.id);
      if (!plan.actions.length) {
        return await dm.edit(plain(admin.redactSensitive(plan.summary).slice(0, 1850) + '\nNothing ran. Send a new `fh chat` request.'));
      }
      if (!await approve(dm, plan, message.id)) return;
      started = true;
      const context = { client, guild: message.guild, message, me: message.guild.members.me };
      for (const [index, action] of plan.actions.entries()) {
        const result = action.name === 'bash'
          ? await planner.runBash(action.command)
          : await admin.executeTool(context, action.name, action.args);
        const output = admin.redactSensitive(JSON.stringify(result, (_, v) => typeof v === 'bigint' ? String(v) : v, 2));
        const status = result.ok ? 'Completed' : 'Failed. Stopped';
        await message.author.send({
          ...plain('**' + (index + 1) + '/' + plan.actions.length + ' ' + action.name + '** - ' + status),
          embeds: [{ description: '```json\n' + output.slice(0, 4000).replace(/`/g, "'") + '\n```' +
            (output.length > 4000 ? 'Output truncated.' : '') }]
        });
        if (!result.ok) break;
      }
      await dm.edit({ content: 'Execution ended. See results below.', components: [] });
    } catch {
      if (!dm) return message.reply('Enable DMs from this server and try again. Nothing ran.');
      await dm.edit(plain(started
        ? 'Execution interrupted. Check the current state before retrying. Some actions may have completed.'
        : 'Could not prepare or confirm the plan. Check the Codex CLI installation and login. Nothing ran.'));
    } finally {
      busy = false;
    }
  }
};
