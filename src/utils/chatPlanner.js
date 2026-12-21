const { execFile } = require('node:child_process');
const { mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { TOOL_DEFINITIONS } = require('./carbonAdminTools');

const tools = TOOL_DEFINITIONS.map(t => t.function)
  .filter(t => !['get_eval_context', 'run_reviewed_eval'].includes(t.name));
const names = new Set(tools.map(t => t.name));
const schema = {
  type: 'object', additionalProperties: false, required: ['summary', 'actions'],
  properties: {
    summary: { type: 'string' },
    actions: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false, required: ['name', 'input'],
        properties: {
          name: { type: 'string', enum: [...names, 'bash'] },
          input: { type: 'string' }
        }
      }
    }
  }
};

function parsePlan(json) {
  const { summary, actions } = JSON.parse(json);
  if (typeof summary !== 'string' || !summary.trim() || !Array.isArray(actions) || actions.length > 10) {
    throw new Error('Invalid plan');
  }
  return {
    summary,
    actions: actions.map(({ name, input }) => {
      if (typeof input !== 'string' || !input.trim() || input.includes('\0')) throw new Error('Invalid input');
      if (name === 'bash') return { name, command: input };
      if (!names.has(name)) throw new Error('Unknown action');
      const args = JSON.parse(input);
      if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error('Invalid arguments');
      return { name, args };
    })
  };
}

async function plan(request, channelId) {
  const cwd = await mkdtemp(path.join(tmpdir(), 'carbon-plan-'));
  try {
    await writeFile(path.join(cwd, 'schema.json'), JSON.stringify(schema));
    const prompt = [
      'Plan only. Never use tools, inspect files or run commands. No actions have happened.',
      'Summarize what the owner wants, exact steps and risks in plain text under 500 characters.',
      'For unclear requests ask for clarification with zero actions. Never guess IDs or secrets.',
      'Return up to 10 independent sequential actions. Discord input is a JSON object encoded as a string.',
      'Use names or string IDs from the request. Current Discord channel ID is ' + channelId + '.',
      'For terminal tasks use bash with raw command input. Linux sandbox in /carbon, writable src,',
      'read-only package.json and node_modules, no network, credentials, host services or other project files.',
      'Prefer Discord actions for guild tasks. Keep the complete plan under 3000 characters.',
      JSON.stringify(tools),
      'Owner request: ' + request
    ].join('\n');
    const { HOME, PATH, CODEX_HOME } = process.env;
    await new Promise((resolve, reject) => {
      const child = execFile('codex', [
        'exec', '--ephemeral', '--skip-git-repo-check', '--ignore-user-config', '--no-subagents',
        '--sandbox', 'read-only', '--disable', 'shell_tool', '--disable', 'unified_exec',
        '-c', 'web_search="disabled"', '--output-schema', 'schema.json', '-o', 'plan.json', '-'
      ], { cwd, env: { HOME, PATH, CODEX_HOME }, timeout: 120000, killSignal: 'SIGKILL', maxBuffer: 4194304 },
      err => err ? reject(err) : resolve());
      child.stdin.on('error', reject);
      child.stdin.end(prompt);
    });
    return parsePlan(await readFile(path.join(cwd, 'plan.json'), 'utf8'));
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

function runBash(command) {
  if (process.platform !== 'linux' || process.getuid() === 0) {
    throw new Error('Terminal requires a non-root Linux user');
  }
  const root = path.resolve(__dirname, '../..');
  const args = [
    '--unshare-all', '--die-with-parent', '--new-session', '--clearenv',
    '--setenv', 'PATH', '/usr/bin:/bin', '--setenv', 'HOME', '/tmp',
    '--ro-bind', '/usr', '/usr', '--ro-bind', '/bin', '/bin',
    '--ro-bind', '/lib', '/lib', '--ro-bind-try', '/lib64', '/lib64',
    '--proc', '/proc', '--dev', '/dev', '--tmpfs', '/tmp',
    '--ro-bind', path.join(root, 'package.json'), '/carbon/package.json',
    '--ro-bind', path.join(root, 'node_modules'), '/carbon/node_modules',
    '--bind', path.join(root, 'src'), '/carbon/src', '--chdir', '/carbon',
    '--', '/bin/bash', '--noprofile', '--norc', '-c', command
  ];
  return new Promise(resolve => {
    const child = execFile('/usr/bin/bwrap', args, {
      env: {}, timeout: 30000, killSignal: 'SIGKILL', maxBuffer: 65536
    }, (err, stdout, stderr) => resolve({
      ok: !err, status: err ? err.code ?? err.signal ?? 'failed' : 0, stdout, stderr
    }));
    child.stdin.end();
  });
}

module.exports = { plan, parsePlan, runBash };
