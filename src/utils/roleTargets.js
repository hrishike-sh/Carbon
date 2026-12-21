const { usernameIndex } = require('./memberCache');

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
  const index = usernameIndex(guild);
  let unresolved = 0;
  for (const name of names) {
    let id = index?.get(name);
    if (id === undefined || (id && guild.members.cache.get(id)?.user.username.toLowerCase() !== name)) {
      const found = await guild.members.search({ query: name, limit: 1000 });
      // Prefix searches can be truncated. Never guess when uniqueness is uncertain.
      const exact = [...found.values()].filter(m => m.user.username.toLowerCase() === name);
      id = found.size < 1000 && exact.length === 1 ? exact[0].id : null;
    }
    if (id) ids.add(id);
    else unresolved++;
  }
  return unresolved;
}

module.exports = { parseTargets, resolveNames };
