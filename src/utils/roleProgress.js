const payload = description => ({
  embeds: [{ description }],
  allowedMentions: { parse: [], repliedUser: false }
});

function progress(completed, left) {
  const total = completed + left;
  const filled = total ? Math.floor(10 * completed / total) : 10;
  const bar = '▰'.repeat(filled) + '▱'.repeat(10 - filled);
  return `${bar} ${completed}/${total} · ${left} left`;
}

function report(completed, done, total, started) {
  const now = Date.now();
  const average = done ? (now - started) / done : 500;
  const finish = Math.ceil((now + (total - done) * average) / 1000);
  return `${progress(completed, total - completed)}\n<t:${finish}:R>`;
}

function results(done, failed, action, runStarted) {
  const seconds = Math.floor((Date.now() - runStarted) / 1000);
  const duration = [
    seconds >= 3600 && `${Math.floor(seconds / 3600)}h`,
    seconds >= 60 && `${Math.floor(seconds / 60) % 60}m`,
    seconds ? `${seconds % 60}s` : 'under 1s'
  ].filter(Boolean).join(' ');
  return `${done - failed} ${action}${failed ? ` · ${failed} failed` : ''} · Took ${duration}`;
}

function scanProgress(status) {
  let next = 0;
  return (count, total) => {
    if (Date.now() < next || !total) return;
    next = Date.now() + 5000;
    const bar = progress(Math.min(count, total), Math.max(0, total - count));
    status.edit(payload(`Scanning members…\n${bar}`)).catch(() => {});
  };
}

// Keep a small queue. discord.js schedules the actual requests using Discord's
// route/global rate-limit headers and retry delays.
async function runChanges(status, targets, change, state, showInitial = true) {
  const total = targets.length;
  const started = Date.now();
  const update = () => payload(report(state.done - state.failed, state.done, total, started));
  if (showInitial) await status.edit(update()).catch(() => {});
  const timer = setInterval(() => status.edit(update()).catch(() => {}), 5000);
  let index = 0;
  let stopped = false;
  async function worker() {
    while (!stopped && index < total) {
      const target = targets[index++];
      try {
        if (await change(target) === false) {
          stopped = true;
          return;
        }
      } catch (error) {
        state.failed++;
        if (error.status === 403 || error.code === 10011) stopped = true;
      }
      state.done++;
    }
  }
  try {
    await Promise.all(Array.from({ length: Math.min(3, total) }, worker));
  } finally {
    clearInterval(timer);
  }
}

module.exports = { payload, progress, report, results, scanProgress, runChanges };
