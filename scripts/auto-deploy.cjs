// From the live main checkout, as the user running the carbon PM2 process:
// pm2 start scripts/auto-deploy.cjs --name carbon-updater && pm2 save
// First run validates and restarts the current revision too.
// Pause with pm2 stop carbon-updater before manual maintenance.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

process.chdir(path.resolve(__dirname, '..'));
process.env.GIT_TERMINAL_PROMPT = '0';

function run(command, ...args) {
  return execFileSync(command, args, {
    encoding: 'utf8',
    timeout: 180000,
    stdio: ['ignore', 'pipe', 'inherit'],
  }).trim();
}

const git = (...args) => run('git', ...args);
const marker = git('rev-parse', '--git-path', 'carbon-deployed');

function check() {
  if (git('branch', '--show-current') !== 'main') throw Error('Expected main');
  git('fetch', '--quiet', '--no-tags', 'origin', 'refs/heads/main:refs/remotes/origin/main');
  const target = git('rev-parse', 'refs/remotes/origin/main');
  const deployed = fs.existsSync(marker) ? fs.readFileSync(marker, 'utf8').trim() : '';
  if (target === deployed && git('rev-parse', 'HEAD') === target) return;

  if (git('status', '--porcelain', '--untracked-files=no')) throw Error('Tracked edits present');
  git('merge-base', '--is-ancestor', 'HEAD', target);
  git('merge', '--ff-only', '--no-overwrite-ignore', target);

  // Compare with the last successful restart so interrupted installs get retried.
  if (!deployed || git('diff', '--name-only', deployed, target, '--', 'package.json', 'package-lock.json')) {
    run('npm', 'ci');
  }
  run('npm', 'run', 'check');
  if (git('rev-parse', 'HEAD') !== target || git('status', '--porcelain', '--untracked-files=no')) {
    throw Error('Checkout changed during validation');
  }
  run('pm2', 'restart', 'carbon');
  fs.writeFileSync(marker + '.tmp', target);
  fs.renameSync(marker + '.tmp', marker);
  console.log('Restarted carbon at', target);
}

function poll() {
  try {
    check();
  } catch (error) {
    console.error('Deployment failed', error.message, error.stdout || '');
  }
  setTimeout(poll, 30000);
}

poll();
