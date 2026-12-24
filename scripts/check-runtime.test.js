const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
  Client, OverwriteType, PermissionFlagsBits, PermissionOverwriteManager
} = require('discord.js');
const TimedAction = require('../src/database/models/timed');
const timedActions = require('../src/events/timedActions');
const logger = require('../src/utils/logger');
const { editMessageSafely } = require('../src/utils/messages');
const pingRole = require('../src/slash-commands/mods/ping-role');

function captureDonationLogs(logs) {
  return {
    async fetch(id) {
      return { async send(payload) {
        logs.push({ id, embed: payload.embeds[0].toJSON() });
      } };
    }
  };
}

test('manual donation logs identify staff, donor, change and updated total', async t => {
  const service = require('../src/database/services/donationService');
  const logs = [];
  const message = {
    id: '111', guildId: '222', channelId: '333', author: { id: '444' },
    guild: { id: '222', channels: captureDonationLogs(logs), members: { fetch: async () => ({}) } },
    reply: async () => {}
  };
  t.mock.method(service, 'adjustMainDonation', async (_, guild, amount) => ({ messages: 5000 + amount }));
  for (const [name, model] of [['grinder', 'grinder_dono'], ['karuta', 'tickets']]) {
    t.mock.method(require('../src/database/models/' + model), 'findOne', async () => ({ amount: 5000, save: async () => {} }));
    await require('../src/commands/donations/' + name).execute(message, ['555', 'remove', '1k']);
  }
  const main = require('../src/commands/donations/donoadd');
  await main.execute(message, ['555', '-', '1k']);
  await main.execute(message, ['555', 'ADD', '1k']);
  assert.equal(logs.length, 4);
  for (const [i, { id, embed }] of logs.entries()) {
    assert.equal(id, '1585553945957503026');
    const fields = Object.fromEntries(embed.fields.map(f => [f.name, f.value]));
    assert.match(fields.Donor, /<@555>/);
    assert.equal(fields.Source, 'Manual (`fh ' + 'gkdd'[i] + '`) by <@444>');
    assert.match(fields[i === 3 ? 'Amount added' : 'Amount removed'], /1,000/);
    assert.match(fields['Total donated'], i === 3 ? /6,000/ : /4,000/);
    assert.ok(fields.Messages.includes('https://discord.com/channels/222/333/111'));
  }
});

test('Dank Memer processing edits preserve the donor until success without adding twice', async (t) => {
  const config = require('../src/config');
  const donationService = require('../src/database/services/donationService');
  const messageUpdate = require('../src/events/messageUpdate');
  const { ComponentType, InteractionType } = require('discord.js');
  const donorId = '123456789012345678';
  const messageId = '1678330616947019787';
  const replies = [];
  const receipts = new Set();
  const logs = [];
  const heldRoles = new Set(config.roles.donationMilestones.slice(0, -1).map(({ roleId }) => roleId));
  const addedRoles = [];
  const adjust = t.mock.method(donationService, 'adjustMainDonation', async (userId, guildId, amount, id) => {
    assert.deepEqual([userId, guildId, amount, id], [donorId, config.guildId, 1000, messageId]);
    if (receipts.has(id)) return null;
    receipts.add(id);
    return { messages: 10_000_000_000 };
  });
  const base = {
    id: messageId,
    guildId: config.guildId,
    author: { id: config.ids.dankMemerBotId, bot: true },
    channelId: '333',
    guild: { channels: captureDonationLogs(logs), members: {
      async fetch({ user, force }) {
        assert.equal(user, donorId);
        assert.equal(force, true);
        return { roles: { cache: heldRoles, async add(roleId) { addedRoles.push(roleId); } } };
      }
    } },
    async reply(options) { replies.push(options); }
  };
  const pending = {
    ...base,
    components: [{ type: ComponentType.TextDisplay, content: '### Pending Confirmation' }],
    interaction: {
      type: InteractionType.ApplicationCommand,
      commandName: 'serverevents donate',
      user: { id: donorId }
    }
  };
  const processing = {
    ...base,
    components: [{ type: ComponentType.TextDisplay, content: 'Processing…' }],
    interactionMetadata: { type: InteractionType.MessageComponent, user: { id: '987654321098765432' } }
  };
  const success = {
    ...base,
    components: [{ type: ComponentType.Container, components: [
      { type: ComponentType.TextDisplay, content: 'Successfully donated **⏣ 1,000**' }
    ] }]
  };

  await messageUpdate.execute(pending, processing);
  assert.equal(adjust.mock.callCount(), 0);
  assert.equal(replies.length, 0);
  await messageUpdate.execute(processing, { partial: true, fetch: async () => success });
  await messageUpdate.execute(pending, success);
  assert.equal(adjust.mock.callCount(), 2);
  assert.equal(receipts.size, 1);
  assert.equal(logs.length, 1);
  assert.equal(logs[0].id, '1585553945957503026');
  assert.match(JSON.stringify(logs[0].embed), /Automatic.*1,000.*10,000,000,000/);
  assert.equal(replies.length, 1);
  const receipt = replies[0].embeds[0].toJSON();
  assert.equal(receipt.color, 0x57f287);
  assert.match(receipt.description, /Added \*\*⏣ 1,000\*\*.*\n.*Total donated.*⏣ 10,000,000,000/);
  assert.deepEqual(addedRoles, ['1198705172432568370']);
  assert.deepEqual(receipt.fields, [{
    name: 'Milestone Role Added', value: '<@&1198705172432568370>'
  }]);
});

test('fh ping shows latency and bot uptime', async () => {
  const ping = require('../src/commands/info/ping');
  const reply = await ping.execute({ client: { ws: { ping: 42 }, uptime: 93784999 }, reply: text => text });
  assert.equal(reply, 'Pong! 42ms · Uptime: 1d 2h 3m 4s');
});

test('another user’s pls item lookup credits the original donor', t => checkItemLookup(t, 'prefix'));
test('another user’s /item lookup credits the original donor', t => checkItemLookup(t, 'slash'));

async function checkItemLookup(t, lookupType) {
  const config = require('../src/config');
  const PendingItem = require('../src/database/models/pendingDankItemDonation');
  const donationService = require('../src/database/services/donationService');
  const { execute } = require('../src/events/messageCreate/dankDonations');
  const { ComponentType, InteractionType } = require('discord.js');
  const donorId = '123456789012345678';
  const donationId = '1578331000000000001';
  const channelId = '833727597057802240';
  const confirmedAt = new Date('2026-12-04T08:45:00Z');
  const replies = [];
  const confirmations = [];
  const logs = [];
  const addedRoles = [];
  const existingRoles = new Set(['826196972167757875']);
  let pending;
  t.mock.method(PendingItem, 'findOneAndUpdate', async ({ _id }, { $setOnInsert }) => {
    pending ??= { id: _id, credited: false, ...$setOnInsert };
    return pending;
  });
  t.mock.method(PendingItem, 'updateOne', async ({ _id }, { $set }) => {
    assert.equal(_id, donationId);
    Object.assign(pending, $set);
  });
  t.mock.method(PendingItem, 'find', (filter) => ({
    sort: async () => {
      const { confirmedAt: time, ...match } = filter;
      const matching = Object.entries(match).every(([key, value]) => pending[key] === value);
      return matching && pending.confirmedAt <= time.$lte ? [pending] : [];
    }
  }));
  const adjust = t.mock.method(donationService, 'adjustMainDonation', async (...args) => {
    assert.deepEqual(args, [donorId, config.guildId, 8_000_000_000, donationId]);
    return { messages: 8_000_000_100 };
  });

  const base = {
    guildId: config.guildId,
    channelId,
    author: { id: config.ids.dankMemerBotId, bot: true },
    guild: { channels: captureDonationLogs(logs), members: {
      async fetch() {
        return { roles: { cache: existingRoles, async add(roleId) { addedRoles.push(roleId); } } };
      }
    } },
    async reply(options) { replies.push(options); }
  };
  const donation = {
    ...base,
    id: donationId,
    editedTimestamp: confirmedAt.getTime(),
    interaction: {
      type: InteractionType.ApplicationCommand,
      commandName: 'serverevents donate',
      user: { id: donorId }
    },
    components: [{
      type: ComponentType.TextDisplay,
      content: 'Successfully donated **2 <:StuffedRewardBox:1104051730456510524> Stuffed Reward Box**'
    }]
  };
  await execute(donation);
  await execute(donation);
  assert.equal(replies.length, 1);
  const prompt = replies[0].embeds[0].toJSON().description;
  assert.match(prompt, /<\/item:1011560371171102762>.*\*\*Stuffed Reward Box\*\*/);
  assert.match(prompt, /`pls item stuffedrewardbox`/);
  assert.equal(replies[0].content, undefined);

  const lookup = {
    ...base,
    id: '1578331698070945884',
    url: 'https://discord.com/channels/222/333/1578331698070945884',
    reference: { messageId: '1578331697156456469' },
    embeds: [{
      title: 'Stuffed Reward Box',
      url: 'https://dankmemer.lol/items',
      fields: [
        { name: 'Net Value', value: '⏣ 10,000,000' },
        { name: 'Market', value: 'Average Value: ⏣ 4,000,000,000\nActive Offers: 26 buy, 17 sell' }
      ]
    }],
    channel: { async send(options) { confirmations.push(options); } }
  };
  const helperId = '987654321012345678';
  const command = {
    author: { id: helperId },
    content: 'Pls item stuffedrew',
    createdAt: new Date('2026-12-04T08:46:40Z')
  };
  const prefix = { ...lookup, fetchReference: async () => command };
  await execute({ ...prefix, channelId: 'another-channel' });
  await execute({ ...prefix, embeds: [{ ...lookup.embeds[0], title: 'Another Item' }] });
  await execute({ ...lookup, fetchReference: async () => ({ ...command, createdAt: new Date(0) }) });
  await execute({
    ...lookup,
    embeds: [{ ...lookup.embeds[0], fields: lookup.embeds[0].fields.slice(0, 1) }],
    fetchReference: async () => command
  });
  assert.equal(adjust.mock.callCount(), 0);
  assert.equal(replies[1].embeds[0].toJSON().title, 'Item Donation Pending');

  const slash = {
    ...lookup,
    reference: undefined,
    interactionMetadata: {
      id: '1578336500787974154',
      type: InteractionType.ApplicationCommand,
      user: { id: helperId }
    },
    components: [{
      type: ComponentType.ActionRow,
      components: [{ type: ComponentType.Button, customId: `item-marketview:${helperId}:325` }]
    }]
  };
  await execute({ ...slash, components: [] });
  assert.equal(adjust.mock.callCount(), 0);
  await execute(lookupType === 'slash' ? slash : prefix);
  assert.equal(adjust.mock.callCount(), 1);
  await execute(slash);
  await execute({ ...lookup, fetchReference: async () => command });
  assert.equal(adjust.mock.callCount(), 1);
  assert.equal(confirmations.length, 1);
  assert.equal(logs.length, 1);
  const fields = Object.fromEntries(logs[0].embed.fields.map(f => [f.name, f.value]));
  assert.match(fields.Source, /Automatic/);
  assert.ok(fields.Donor.includes(donorId));
  assert.equal(fields.Item, 'Stuffed Reward Box');
  assert.equal(fields.Quantity, '2');
  assert.equal(fields['Market price each'], '⏣ 4,000,000,000');
  assert.equal(fields['Amount added'], '⏣ 8,000,000,000');
  assert.equal(fields['Total donated'], '⏣ 8,000,000,100');
  assert.ok(fields.Messages.includes(`/${channelId}/${donationId}`));
  assert.ok(fields.Messages.includes(lookup.url));
  assert.equal(confirmations[0].reply.messageReference, donationId);
  assert.deepEqual(confirmations[0].allowedMentions.users, [donorId]);
  const receipt = confirmations[0].embeds[0].toJSON();
  assert.equal(receipt.color, 0x57f287);
  assert.match(receipt.description, /⏣ 8,000,000,000.*⏣ 4,000,000,000 each.*\n.*⏣ 8,000,000,100/);
  assert.deepEqual(addedRoles, [
    '826197222751862877', '826197396002177044', '826197648927227944',
    '826197829126979635', '876460154705555487'
  ]);
  assert.deepEqual(receipt.fields, [{
    name: 'Milestone Roles Added',
    value: addedRoles.map((id) => `<@&${id}>`).join('\n')
  }]);
}

test('mafia ping acknowledges the command, announces the event, and has its own cooldown', async (t) => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  function interaction(role) {
    const options = {
      role: { value: role },
      event: { value: true },
      'event-type': { value: 'mafia' },
      sponsor: { user: { toString: () => '<@123456789012345678>' } },
      prize: { value: '100 coins' }
    };
    const replies = [];
    const messages = [];
    return {
      replies, messages,
      member: { roles: { cache: { hasAny: () => true } } },
      options: { get: (name) => options[name] ?? null },
      async reply(payload) {
        await Promise.resolve();
        replies.push(payload);
      },
      channel: {
        id: '853280287777882142',
        async send(payload) {
          assert.equal(replies.length, 1, 'acknowledge before sending the announcement');
          messages.push(payload);
        }
      }
    };
  }

  const mafia = interaction('1154432845318721607');
  await pingRole.execute(mafia);
  assert.deepEqual(mafia.replies, [{ content: 'Pinged!', flags: 64 }]);
  assert.equal(mafia.messages.length, 1);
  assert.equal(mafia.messages[0].content, '<@&1154432845318721607>: New event!');
  const embed = mafia.messages[0].embeds[0].toJSON();
  assert.match(embed.description, /\*\*Event\*\*: mafia/);
  assert.match(embed.description, /<@123456789012345678>/);
  assert.match(embed.description, /100 coins/);
  assert.match(embed.description, /No requirement/);

  const duplicate = interaction('1154432845318721607');
  await pingRole.execute(duplicate);
  assert.equal(duplicate.messages.length, 0);
  assert.equal(duplicate.replies[0].flags, 64);
  assert.match(duplicate.replies[0].content, /on cooldown/);

  const event = interaction('858088201451995137');
  await pingRole.execute(event);
  assert.equal(event.messages.length, 1, 'mafia cooldown must not block the event role');
  assert.equal(event.messages[0].content, '<@&858088201451995137>: New event!');

  now += 30 * 60 * 1000;
  const expired = interaction('1154432845318721607');
  await pingRole.execute(expired);
  assert.equal(expired.messages.length, 1, 'mafia ping becomes available after 30 minutes');
});

function action() {
  return {
    id: 'expired-action',
    data: { channelId: '824294231447044197', userId: '824294231447044198' },
    deleted: false,
    async deleteOne() { this.deleted = true; }
  };
}

function stubPoll(t, actions) {
  t.mock.method(TimedAction, 'find', async (query) => {
    assert.equal(query.what, 'viewlock_timeout');
    assert.ok(query.when.$lte <= Date.now());
    return actions;
  });
  t.mock.method(global, 'setInterval', () => ({ unref() {} }));
  return t.mock.method(logger, 'error', () => {});
}

test('expired viewlock clears an uncached user restriction, preserving other permissions', async (t) => {
  const pending = action();
  const errors = stubPoll(t, [pending]);
  const client = new Client({ intents: [] });
  const channel = {
    id: pending.data.channelId,
    client,
    guild: { roles: { resolveId: (id) => id, resolve: () => null } }
  };
  channel.permissionOverwrites = new PermissionOverwriteManager(channel, [{
    id: pending.data.userId,
    type: OverwriteType.Member,
    allow: PermissionFlagsBits.ReadMessageHistory.toString(),
    deny: (PermissionFlagsBits.ViewChannel | PermissionFlagsBits.SendMessages).toString()
  }]);
  assert.equal(client.users.cache.size, 0);
  const put = t.mock.method(client.rest, 'put', async (_, { body }) => {
    assert.equal(body.id, pending.data.userId);
    assert.equal(body.type, OverwriteType.Member);
    assert.equal(BigInt(body.allow), PermissionFlagsBits.ReadMessageHistory);
    assert.equal(BigInt(body.deny), PermissionFlagsBits.SendMessages);
    assert.equal(pending.deleted, false);
  });
  t.mock.method(client.channels, 'fetch', async () => channel);
  await timedActions.execute(client);
  assert.equal(put.mock.callCount(), 1);
  assert.equal(pending.deleted, true);
  assert.equal(errors.mock.callCount(), 0);
});

test('channel fetch failures retain pending actions, but deleted channels are retired', async (t) => {
  const unavailable = action();
  const deleted = action();
  deleted.data.channelId = '824294231447044199';
  const errors = stubPoll(t, [unavailable, deleted]);
  await timedActions.execute({ channels: { async fetch(id) {
    throw Object.assign(new Error('Fetch failed'), {
      code: id === deleted.data.channelId ? 10003 : 50001
    });
  } } });
  assert.equal(unavailable.deleted, false);
  assert.equal(deleted.deleted, true);
  assert.equal(errors.mock.callCount(), 1);
});

test('failed permission updates are retried without losing the action', async (t) => {
  const pending = action();
  const errors = stubPoll(t, [pending]);
  await timedActions.execute({ channels: { async fetch() {
    return { permissionOverwrites: {
      cache: new Map([[pending.data.userId, {}]]),
      async edit() { throw new Error('Network failure'); }
    } };
  } } });
  assert.equal(pending.deleted, false);
  assert.equal(errors.mock.callCount(), 1);
});

test('missing overwrites and deletion races retire stale actions', async (t) => {
  const missing = action();
  const raced = action();
  raced.data.channelId = '824294231447044199';
  const errors = stubPoll(t, [missing, raced]);
  let edits = 0;
  await timedActions.execute({ channels: { async fetch(id, options) {
    assert.equal(options.force, true);
    return { permissionOverwrites: {
      cache: new Map(id === raced.data.channelId ? [[raced.data.userId, {}]] : []),
      async edit() {
        edits++;
        throw Object.assign(new Error('Unknown Overwrite'), { code: 10009 });
      }
    } };
  } } });
  assert.equal(edits, 1);
  assert.equal(missing.deleted, true);
  assert.equal(raced.deleted, true);
  assert.equal(errors.mock.callCount(), 0);
});

test('message cleanup handles deletion races and reports other edit failures', async (t) => {
  const errors = t.mock.method(logger, 'error', () => {});
  const message = { id: 'message', async edit() {
    throw Object.assign(new Error('Unknown Message'), { code: 10008 });
  } };
  assert.equal(await editMessageSafely(message, { components: [] }), null);
  assert.equal(errors.mock.callCount(), 0);
  message.edit = async () => { throw new Error('Network failure'); };
  assert.equal(await editMessageSafely(message, { components: [] }), null);
  assert.equal(errors.mock.callCount(), 1);
  message.edit = async (options) => options;
  assert.deepEqual(await editMessageSafely(message, { components: [] }), { components: [] });
});
