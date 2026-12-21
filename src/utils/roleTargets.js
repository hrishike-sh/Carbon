function parseTargets(text) {
  const ids = new Set();
  const names = new Set();
  for (const entry of text.split(/[\n,;|]+/)) {
    // A pasted label may be stale, numeric or another member's username.
    // Treat the parenthesized ID as the identity for that entry.
    const paired = /(?:[^\s()<>]+\s+)?\(\s*(\d{17,20})\s*\)/g;
    const rest = entry.replace(paired, (_, id) => {
      ids.add(id);
      return ' ';
    });
    const words = rest.replace(/<@!?(\d{17,20})>/g, (_, id) => {
      ids.add(id);
      return ' ';
    });
    for (const token of words.split(/\s+/)) {
      const value = token.replace(/^[*~\x60([{]+|[*~\x60)\]}:]+$/g, '');
      if (/^\d{17,20}$/.test(value)) {
        ids.add(value);
      } else if ((rest === entry || value.startsWith('@')) && /^@?[a-z0-9_.]{2,32}$/i.test(value)) {
        names.add(value.replace(/^@/, '').toLowerCase());
      }
    }
  }
  return { ids, names };
}

async function resolveNames(guild, names, ids) {
  // Scan the whole guild so an incomplete cache cannot hide duplicate usernames.
  const matches = new Map();
  let after;
  while (true) {
    const page = await guild.members.list({ after, limit: 1000, cache: false });
    for (const member of page.values()) {
      const name = member.user.username.toLowerCase();
      if (!names.has(name)) continue;
      matches.set(name, matches.has(name) ? null : member.id);
    }
    if (page.size < 1000) break;
    after = page.lastKey();
  }
  let unresolved = 0;
  for (const name of names) {
    const id = matches.get(name);
    if (id) ids.add(id);
    else unresolved++;
  }
  return unresolved;
}

module.exports = { parseTargets, resolveNames };
