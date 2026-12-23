const crypto = require('node:crypto');
const randomInt = (...args) => crypto.randomInt(...args);

const pick = items => items[randomInt(items.length)];
function shuffle(items) {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

// Each round shares a puzzle. Only the player sees their progress.
const win = detail => ({ won: true, detail });
const hint = detail => ({ detail });
const out = detail => ({ out: true, detail });

function sequence(labels, answer) {
  return (player, key) => {
    const index = player.index || 0;
    if (key !== answer[index]) {
      player.index = 0;
      return hint('Wrong note! Start again from the beginning.');
    }
    player.index = index + 1;
    const progress = answer.slice(0, player.index).map(i => labels[i]).join(' ');
    return player.index === answer.length ? win(progress) : hint(progress + ' …');
  };
}

function sleigh() {
  return {
    prompt: 'Wait for the green light! An early launch knocks you out.',
    labels: ['🛷 Launch'],
    delay: randomInt(3000, 8001), allowEarly: true,
    reveal: '🟢 **GO!** Launch Santa’s sleigh!',
    play: (_, key, ready) => ready ? win('Liftoff!') : out('Too soon! Your sleigh is grounded.')
  };
}

function bells() {
  const labels = ['🔴', '🟡', '🟢', '🔵'];
  const notes = Array.from({ length: 5 }, () => randomInt(4));
  const tune = notes.map(i => labels[i]).join(' ');
  return {
    prompt: 'Memorize this carol! The bells disappear in 6 seconds.\n\n' + tune,
    labels, delay: 6000, reveal: 'Play the five bells in order from memory.',
    answer: tune,
    play: sequence(labels, notes)
  };
}

function stockings() {
  const target = randomInt(1, 26);
  return {
    prompt: 'An elf hid a golden stocking behind door 1–25. You get five guesses and a higher or lower clue each time.',
    labels: Array.from({ length: 25 }, (_, i) => String(i + 1)),
    answer: 'Door ' + target,
    play(player, key) {
      const guess = key + 1;
      if (guess === target) return win('Door ' + target + ' held the golden stocking!');
      player.left = (player.left ?? 5) - 1;
      if (!player.left) return out('Out of guesses!');
      return hint(guess + ' → ' + (guess < target ? 'Higher ⬆️' : 'Lower ⬇️') + ' · ' + player.left + ' left');
    }
  };
}

function letters() {
  const word = pick(['FROST', 'ANGEL', 'SLEIGH', 'CAROL', 'SNOW', 'CHIMNEY', 'TINSEL', 'GRINCH', 'WREATH']);
  const labels = shuffle(word);
  if (labels.join('') === word) labels.reverse();
  return {
    prompt: 'The North Pole mail sorter shredded a Christmas word! Tap every letter once in order. A wrong letter resets your word.',
    labels, answer: word,
    play(player, key) {
      player.word = (player.word || '') + labels[key];
      if (player.word === word) return win(word + ' restored!');
      if (word.startsWith(player.word)) return hint('✉️ ' + player.word + '…');
      player.word = '';
      return hint('Paper jam! Try again from the first letter.');
    }
  };
}

function delivery() {
  const path = shuffle([1, 1, 1, 4, 4, 4]);
  const safe = new Set([0]);
  let pos = 0;
  for (const step of path) safe.add(pos += step);
  const board = here => Array.from({ length: 16 }, (_, i) =>
    (i === here ? '🦌' : i === 15 ? '🏠' : safe.has(i) ? '⬜' : '🌲') +
    (i % 4 === 3 ? '\n' : '')).join('');
  return {
    prompt: 'Guide Rudolph home across the snow. Hitting a tree or the edge sends you back!\n\n' + board(0),
    labels: ['⬆️', '➡️', '⬇️', '⬅️'],
    play(player, key) {
      const from = player.pos || 0;
      const next = from + [-4, 1, 4, -1][key];
      const valid = safe.has(next) && Math.abs(next % 4 - from % 4) <= 1;
      player.pos = valid ? next : 0;
      if (player.pos === 15) return win('Rudolph made the delivery!');
      return hint((valid ? '' : 'Back to the start!\n') + board(player.pos));
    }
  };
}

function cookies() {
  return {
    prompt: 'Santa wants **18–21 cookies**. Each scoop adds 2–8. Serve in range to win. Go over 21 and you’re out!',
    labels: ['🍪 Scoop', '🥛 Serve'],
    play(player, key) {
      player.total ??= 0;
      if (key === 1) return player.total >= 18 ? win(player.total + ' cookies served!') : hint('Only ' + player.total + ' cookies. Scoop more!');
      player.total += randomInt(2, 9);
      if (player.total > 21) return out(player.total + ' cookies! The tray tipped over.');
      return hint('🍪 ' + player.total + ' cookies' + (player.total >= 18 ? ' · Serve now!' : ' · Keep scooping!'));
    }
  };
}

function lights() {
  const toggle = (mask, i) => mask ^ [3, 7, 14, 28, 24][i];
  const start = shuffle([0, 1, 2, 3, 4]).slice(0, 2).reduce(toggle, 31);
  const show = mask => Array.from({ length: 5 }, (_, i) => mask & (1 << i) ? '🟡' : '⚫').join(' ');
  return {
    prompt: 'Light all five bulbs. Each switch flips its bulb and both immediate neighbors. Two moves can solve it!\n\n' + show(start),
    labels: ['1', '2', '3', '4', '5', 'Reset'],
    play(player, key) {
      player.mask = key === 5 ? start : toggle(player.mask ?? start, key);
      return player.mask === 31 ? win('The tree is glowing!') : hint(show(player.mask));
    }
  };
}

function packing() {
  const weights = shuffle([2, 3, 4, 5, 6, 7, 8, 9]).slice(0, 5);
  const solution = shuffle(weights).slice(0, 3);
  const sum = values => values.reduce((a, b) => a + b, 0);
  const target = sum(solution);
  return {
    prompt: 'Balance the sleigh! Pack exactly **three different parcels** weighing **' + target + ' kg** together. Tap again to unpack.',
    labels: weights.map(w => w + ' kg'), answer: solution.join(' + ') + ' kg',
    play(player, key) {
      player.bag ??= new Set();
      const bag = player.bag;
      if (bag.has(weights[key])) bag.delete(weights[key]);
      else if (bag.size < 3) bag.add(weights[key]);
      const total = sum([...bag]);
      const detail = ([...bag].join(' + ') || 'Empty') + ' = ' + total + ' kg';
      if (bag.size === 3 && total === target) return win(detail);
      return hint(detail + (bag.size === 3 ? ' · Tap a parcel to unpack it.' : ''));
    }
  };
}

function vault() {
  const labels = ['🎄', '⭐', '🔔', '🎁'];
  const code = shuffle(labels).slice(0, 3);
  return {
    prompt: 'Crack Santa’s vault. Enter three **different** symbols in order. After each try, 🟩 counts exact matches and 🟨 counts misplaced symbols. Six tries!',
    labels, answer: code.join(' '), duration: 120,
    play(player, key) {
      player.guess ??= [];
      player.history ??= [];
      const guess = player.guess;
      if (guess.includes(labels[key])) return hint('Choose a different symbol. ' + guess.join(' '));
      guess.push(labels[key]);
      if (guess.length < 3) return hint([...player.history, guess.join(' ') + ' …'].join('\n'));
      const exact = guess.filter((v, i) => code[i] === v).length;
      if (exact === 3) return win('Unlocked! ' + code.join(' '));
      const misplaced = guess.filter(v => code.includes(v)).length - exact;
      player.history.push(guess.join(' ') + ' → 🟩 ' + exact + '  🟨 ' + misplaced);
      player.guess = [];
      return player.history.length === 6 ? out('The vault froze shut!') : hint(player.history.join('\n'));
    }
  };
}

function snowball() {
  const beats = [2, 0, 1];
  const labels = ['❄️ Throw', '🛡️ Block', '⛄ Build'];
  return {
    prompt: 'Beat the snowman in a snowball duel! First to three points wins. Throw beats Build, Build beats Block, Block beats Throw. Ties replay.',
    labels,
    play(player, key) {
      player.you ??= 0;
      player.snowman ??= 0;
      const rival = randomInt(3);
      if (beats[key] === rival) player.you++;
      else if (key !== rival) player.snowman++;
      const score = labels[key] + ' vs ' + labels[rival] + ' · You ' + player.you + '–' + player.snowman + ' ⛄';
      if (player.you === 3) return win(score);
      return player.snowman === 3 ? out(score) : hint(score);
    }
  };
}

module.exports = [
  ['🛷 Sleigh Launch', sleigh, 25],
  ['🔔 Carol Echo', bells, 50],
  ['🧦 Golden Stocking', stockings, 40],
  ['✉️ Letters to Santa', letters, 50],
  ['🦌 Rudolph’s Route', delivery, 50],
  ['🍪 Midnight Cookies', cookies, 35],
  ['🎄 Tangled Lights', lights, 60],
  ['📦 Parcel Panic', packing, 45],
  ['🔐 Santa’s Vault', vault, 100],
  ['⛄ Snowball Showdown', snowball, 45]
].map(([title, create, prize]) => ({ title, create, prize }));
