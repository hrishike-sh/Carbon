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
      return out('Wrong note!');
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
    prompt: 'One attempt! Memorize this carol. The bells disappear in 6 seconds.\n\n' + tune,
    labels, delay: 6000, reveal: 'Play the five bells in order from memory. One wrong note and you are out!',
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
  const word = pick([
    'CHRISTMAS', 'MISTLETOE', 'REINDEER', 'SANTA', 'STOCKING', 'NATIVITY',
    'GINGERBREAD', 'YULETIDE', 'TINSEL', 'RUDOLPH', 'EGGNOG', 'NOEL',
    'CAROLERS', 'POINSETTIA', 'SLEIGH', 'NUTCRACKER', 'CANDYCANE', 'WREATH'
  ]);
  const scrambled = shuffle(word);
  if (scrambled.join('') === word) scrambled.reverse();
  return {
    prompt: 'Unscramble the Christmas word! Type your answer in chat.\n\n## ' + scrambled.join(' '),
    answer: word,
    accepts: text => text.trim().toUpperCase().replace(/\s+/g, '') === word
  };
}

// Each frame describes one board and the action scored against it.
const lanes = ['1', '2', '3', '4', '5'];
function track(index, icon, empty = '▫️') {
  return lanes.map((_, i) => i === index ? icon : empty).join(' ');
}
function score(player, correct, target, detail) {
  player.points = correct ? (player.points || 0) + 1 : 0;
  const progress = detail + ' · ' + player.points + '/' + target;
  return player.points === target ? win(progress) : hint(progress);
}

function snowman() {
  let last = -1;
  return {
    prompt: 'Hit ⛄ three times in a row. A miss resets your streak. One throw per board!',
    frame() {
      const target = pick(Array.from({ length: 9 }, (_, i) => i).filter(i => i !== last));
      last = target;
      const labels = shuffle(['🌲', '🌲', '🐧', '🌲', '🌲', '🌲', '🌲', '🌲']);
      labels.splice(target, 0, '⛄');
      return {
        labels, width: 3,
        play: (p, key) => score(p, key === target, 3, key === target ? '❄️ Direct hit!' : 'Miss!')
      };
    }
  };
}

function workshop() {
  const toys = shuffle(['🧸', '🚂', '🥁', '🪀', '⚽']);
  const order = shuffle(toys).slice(0, 4);
  return {
    prompt: 'Pack these toys **in order** from the moving belt. A wrong toy empties your box.\n\n' + order.join(' → '),
    frame() {
      toys.unshift(toys.pop());
      const labels = [...toys];
      return {
        labels,
        play(p, key) {
          const correct = labels[key] === order[p.points || 0];
          const result = score(p, correct, order.length, correct ? '📦 Packed ' + labels[key] : 'Wrong toy!');
          if (!result.won) result.detail += ' · Next: ' + order[p.points];
          return result;
        }
      };
    }
  };
}

function drop() {
  let house = randomInt(5);
  return {
    prompt: 'Drop two gifts down the chimney in a row. Wind blows each gift **one lane** in the arrow’s direction. Pick its release lane.',
    frame() {
      house = (house + pick([1, 4])) % 5;
      const wind = house === 0 ? -1 : house === 4 ? 1 : pick([-1, 1]);
      const release = house - wind;
      return {
        text: 'Wind ' + (wind === 1 ? '➡️' : '⬅️') + '\n' + track(house, '🏠', '🌲'),
        labels: lanes,
        play: (p, key) => score(p, key === release, 2, key === release ? '🎁 Delivered!' : 'Into a snowdrift!')
      };
    }
  };
}

function slalom() {
  let gap = 2;
  return {
    prompt: 'Steer 🛷 through 🟦 for five turns in a row. Move one lane or go straight. A crash or skipped gate resets your streak.',
    frame(turn) {
      const start = gap;
      gap = pick([start - 1, start, start + 1].filter(i => i >= 0 && i < 5));
      const goal = gap;
      return {
        text: track(start, '🛷') + '\n' + track(goal, '🟦', '🌲'),
        labels: ['⬅️ Left', '⬆️ Straight', '➡️ Right'],
        play(p, key) {
          if (p.turn !== turn - 1) p.points = 0;
          p.turn = turn;
          const correct = start + key - 1 === goal;
          return score(p, correct, 5, correct ? '🛷 Clear!' : '🌲 Crash!');
        }
      };
    }
  };
}

function shuffleCups() {
  let gift = randomInt(3);
  return {
    prompt: 'Remember the gift. Follow four stocking swaps, then pick its hiding place. **One guess!**',
    interval: 3000,
    frame(turn) {
      const labels = ['1', '2', '3'];
      if (!turn) return { labels, text: labels.map((_, i) => i === gift ? '🎁' : '🧦').join('  '), disabled: true };
      if (turn <= 4) {
        const [a, b] = shuffle([0, 1, 2]);
        if (gift === a) gift = b;
        else if (gift === b) gift = a;
        return { labels, disabled: true, text: 'Swap ' + turn + '/4 · **' + (a + 1) + ' ↔ ' + (b + 1) + '**\n' +
          labels.map((_, i) => i === a || i === b ? '🧦' : '➖').join('  ') };
      }
      return {
        labels, text: '🧦  🧦  🧦\nWhere is the gift?', final: true,
        play: (_, key) => key === gift ? win('🎁 Stocking ' + (gift + 1) + '!') : out('Just coal!')
      };
    }
  };
}

function rooftop() {
  let santa = 0;
  let direction = 1;
  let chimney = randomInt(2, 5);
  return {
    prompt: 'Santa moves one roof per tick and bounces at the ends. Press **Jump** only when he is directly above 🏠. Land twice. A mistimed jump knocks you out!',
    frame() {
      const aligned = santa === chimney;
      const text = track(santa, '🎅') + '\n' + track(chimney, '🏠', '🏚️');
      if (santa === 0 || santa === 4) direction = santa === 0 ? 1 : -1;
      if (aligned) chimney = pick([0, 1, 2, 3, 4].filter(i => Math.abs(i - santa) >= 2));
      santa += direction;
      return {
        text, labels: ['🪂 Jump'],
        play: p => aligned ? score(p, true, 2, 'Perfect landing!') : out('You landed in a snowbank!')
      };
    }
  };
}

module.exports = [
  ['🛷 Sleigh Launch', sleigh, 25],
  ['🔔 Carol Echo', bells, 50],
  ['🧦 Golden Stocking', stockings, 40],
  ['✉️ Letters to Santa', letters, 50],
  ['⛄ Snowman Sniper', snowman, 50],
  ['🧸 Workshop Conveyor', workshop, 50],
  ['🌬️ Chimney Crosswind', drop, 45],
  ['🎿 Sleigh Slalom', slalom, 65],
  ['🧦 Stocking Shuffle', shuffleCups, 55],
  ['🎅 Rooftop Hop', rooftop, 50]
].map(([title, create, prize]) => ({ title, create, prize }));
