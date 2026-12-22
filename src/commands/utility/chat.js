const { ActionRowBuilder, ButtonBuilder, ButtonStyle, ComponentType } = require('discord.js');
const { chatOwnerId, guildId, prefix } = require('../../config');
const planner = require('../../utils/chatPlanner');
const admin = require('../../utils/carbonAdminTools');
const logger = require('../../utils/logger');

const ChatSession = require('../../database/models/chatSession');
const queues = new Map();
const plain = content => ({ content, components: [], embeds: [], allowedMentions: { parse: [], repliedUser: false } });

async function approve(review, plan, id) {
  const approveId = 'chat:approve:' + id;
  const cancelId = 'chat:cancel:' + id;
  // Show every argument, including control characters. Never approve a truncated plan.
  const details = JSON.stringify(plan.actions, null, 2)
    .replace(/[`\p{Cf}\u2028\u2029]/gu, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
  const description = plan.summary + '\n\n**Actions in order**\n```json\n' + details + '\n```';
  if (description.length > 4000 || admin.redactSensitive(description) !== description) {
    await review.edit(plain('I cannot show this plan in full. Try a smaller request without secrets. Nothing ran.'));
    return false;
  }
  await review.edit({
    ...plain(''),
    embeds: [{ title: plan.actions.some(action => action.name === 'bash')
      ? 'Review direct VPS commands and actions' : 'Review your Carbon request', description, footer: { text: 'Results will be visible to everyone in this thread. Approval expires in 2 minutes.' } }],
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(approveId).setLabel('Approve and run').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(cancelId).setLabel('Cancel').setStyle(ButtonStyle.Secondary)
    )]
  });
  const click = await review.awaitMessageComponent({
    componentType: ComponentType.Button, time: 120000,
    filter: i => i.user.id === chatOwnerId && [approveId, cancelId].includes(i.customId)
  }).catch(() => null);
  if (!click) {
    await review.edit(plain('Approval expired. Nothing ran.'));
    return false;
  }
  const approved = click.customId === approveId;
  await click.update(plain(approved ? 'Approved. Running now.' : 'Cancelled. Nothing ran.'));
  return approved;
}

function isOwner(message) {
  return message.author.id === chatOwnerId && !message.author.bot && !message.system && !message.webhookId && message.guild?.id === guildId;
}

async function runTurn(message, thread, request, client, session) {
  const review = await thread.send(plain('Preparing your plan. Nothing will run until you approve.'));
  let started = false;
  let stage = session.sessionId ? 'resume the Codex session' : 'start a Codex session';
  try {
    const plan = await planner.plan(request, thread.id, session);
    stage = 'save the chat session';
    session.sessionId = plan.sessionId;
    session.outcome = 'No actions ran.';
    await session.save();
    if (!plan.actions.length) {
      stage = 'post the answer';
      await review.edit(plain(admin.redactSensitive(plan.summary).slice(0, 1950)));
      return;
    }
    stage = 'confirm the plan in Discord';
    if (!await approve(review, plan, message.id)) return;
    stage = 'save the approval';
    session.outcome = 'Execution interrupted. Check state before retrying.';
    await session.save();
    started = true;
    stage = 'run the plan or deliver its results';
    const context = { client, guild: message.guild, message, me: message.guild.members.me };
    const outcomes = [];
    for (const [index, action] of plan.actions.entries()) {
      const result = action.name === 'bash'
        ? await planner.runBash(action.command)
        : await admin.executeTool(context, action.name, action.args);
      const output = admin.redactSensitive(JSON.stringify(result, (_, v) => typeof v === 'bigint' ? String(v) : v, 2));
      const status = result.ok ? 'Completed' : 'Failed. Stopped';
      outcomes.push((index + 1) + ' ' + action.name + ' ' + status);
      session.outcome = outcomes.join('\n');
      await session.save();
      await thread.send({
        ...plain('**' + (index + 1) + '/' + plan.actions.length + ' ' + action.name + '** - ' + status),
        embeds: [{ description: '```json\n' + output.slice(0, 4000).replace(/`/g, "'") + '\n```' +
          (output.length > 4000 ? 'Output truncated.' : '') }]
      });
      if (!result.ok) break;
    }
    await review.edit(plain(session.outcome));
  } catch (error) {
    // CLI and Discord errors can contain prompts, command output and credentials.
    logger.error(`Chat thread ${thread.id} failed to ${stage}`, {
      type: error.name, code: error.code, signal: error.signal
    });
    await review.edit(plain(started
      ? 'Execution or result delivery interrupted. Check the current state before retrying. Some actions may have completed.'
      : `Could not ${stage}. Nothing ran.`));
  }
}

// Serialize turns within one thread so each resume sees the previous decision.
function enqueue(thread, task) {
  const previous = queues.get(thread.id) || Promise.resolve();
  const current = previous.catch(() => {}).then(task);
  queues.set(thread.id, current);
  return current.finally(() => {
    if (queues.get(thread.id) === current) queues.delete(thread.id);
  });
}

async function continueThread(message, client) {
  const thread = message.channel;
  if (!isOwner(message) || !thread.isThread() || thread.ownerId !== client.user.id) return false;
  return enqueue(thread, async () => {
    const session = await ChatSession.findById(thread.id);
    if (!session) return false;
    const text = message.content.trim();
    const command = prefix + 'chat';
    const request = text.toLowerCase() === command || text.toLowerCase().startsWith(command + ' ')
      ? text.slice(command.length).trim() : text;
    if (request) await runTurn(message, thread, request, client, session);
    else await thread.send(plain('Send a text request here to continue this chat.'));
    return true;
  });
}

module.exports = {
  name: 'chat',
  description: 'Start an owner-only Codex conversation in a thread.',
  isOwner,
  continueThread,
  async execute(message, args, client) {
    if (!isOwner(message)) return;
    if (message.channel.isThread()) return message.reply('Start a new chat in the parent channel.');
    const thread = await message.startThread({ name: 'Carbon chat ' + message.id.slice(-6) });
    return enqueue(thread, async () => {
      const session = await ChatSession.create({ _id: thread.id });
      const request = args.join(' ').trim();
      if (request) return runTurn(message, thread, request, client, session);
      return thread.send(plain('Send your request here. Only you can continue this chat or approve actions.'));
    });
  }
};
