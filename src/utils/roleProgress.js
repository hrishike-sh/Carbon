const spacing = 500;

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
  const average = done ? Math.max(spacing, (now - started) / done) : spacing;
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

module.exports = { spacing, payload, progress, report, results };
