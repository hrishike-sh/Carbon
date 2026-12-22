const childProcess = require('node:child_process');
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

function sessionFromEvents(events, expected) {
  const started = events.split('\n').filter(Boolean).map(line => JSON.parse(line))
    .find(event => event.type === 'thread.started');
  const id = started?.thread_id;
  if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id) || (expected && expected !== id)) {
    throw new Error('Unexpected Codex session');
  }
  return id;
}

async function plan(request, channelId, { sessionId, outcome } = {}) {
  const cwd = await mkdtemp(path.join(tmpdir(), 'carbon-plan-'));
  try {
    await writeFile(path.join(cwd, 'schema.json'), JSON.stringify(schema));
    const prompt = [
      'Plan only. Never use tools, inspect files or run commands. Only plan the newest request.',
      'For conversation or questions answerable without live data, respond in summary with zero actions.',
      'For questions about current VPS or guild state, propose a read-only check for approval. Never guess live values.',
      'Prior approval never carries over.',
      'Previous plan outcome: ' + (outcome || 'No prior plan.'),
      'Summarize what the owner wants, exact steps and risks in plain text under 500 characters.',
      'For unclear requests ask for clarification with zero actions. Never guess IDs or secrets.',
      'Return up to 10 independent sequential actions. Discord input is a JSON object encoded as a string.',
      'Use names or string IDs from the request. Current Discord channel ID is ' + channelId + '.',
      'For terminal tasks use raw Bash commands. After approval they run directly on the Linux VPS',
      'as the Carbon service account from the project root. Use noninteractive commands only.',
      'Plans and results are visible in the Discord thread. Avoid commands that print secrets or private data.',
      'Prefer Discord actions for guild tasks. Keep the complete plan under 3000 characters.',
      JSON.stringify(tools),
      'Owner request: ' + request
    ].join('\n');
    const { HOME, PATH, CODEX_HOME } = process.env;
    const env = { HOME, PATH, CODEX_HOME };
    if (process.platform === 'win32') {
      for (const key of ['SystemRoot', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'TEMP', 'TMP', 'PATHEXT']) {
        env[key] = process.env[key];
      }
    }
    const events = await new Promise((resolve, reject) => {
      const child = childProcess.execFile('codex', [
        // Resume inherits the session's subagent setting. The CLI rejects this flag on resume.
        'exec', ...(sessionId ? [] : ['--no-subagents']),
        '--sandbox', 'read-only', '--disable', 'shell_tool', '--disable', 'unified_exec',
        '-c', 'web_search="disabled"', ...(sessionId ? ['resume'] : []),
        '--skip-git-repo-check', '--ignore-user-config', '--json', '--output-schema', path.join(cwd, 'schema.json'),
        '-o', path.join(cwd, 'plan.json'), ...(sessionId ? [sessionId] : []), '-'
      ], { cwd, env, timeout: 120000, killSignal: 'SIGKILL', maxBuffer: 4194304 },
      (err, stdout) => err ? reject(err) : resolve(stdout));
      child.stdin.on('error', reject);
      child.stdin.end(prompt);
    });
    const plan = parsePlan(await readFile(path.join(cwd, 'plan.json'), 'utf8'));
    return { ...plan, sessionId: sessionFromEvents(events, sessionId) };
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

function runBash(command) {
  if (process.platform !== 'linux') throw new Error('Terminal requires Linux');
  const { HOME, PATH, USER, LANG, CODEX_HOME } = process.env;
  return new Promise(resolve => {
    const child = childProcess.execFile('/bin/bash', ['--noprofile', '--norc', '-c', command], {
      cwd: path.resolve(__dirname, '../..'),
      env: { HOME, PATH, USER, LANG, CODEX_HOME },
      timeout: 30000, killSignal: 'SIGKILL', maxBuffer: 65536
    }, (err, stdout, stderr) => resolve({
      ok: !err, status: err ? err.code ?? err.signal ?? 'failed' : 0, stdout, stderr
    }));
    child.stdin.end();
  });
}

module.exports = { plan, parsePlan, runBash, sessionFromEvents };
