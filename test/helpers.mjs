import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const BIN = new URL('../bin/kessel.mjs', import.meta.url).pathname;
// Nested `node --test` reports to its parent instead of exiting non-zero when this is set.
const { NODE_TEST_CONTEXT, ...PARENT_ENV } = process.env;
const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kessel-home-')));
export const ENV = {
  ...PARENT_ENV,
  KESSEL_HOME: HOME,
  KESSEL_HOST: 'claude-code',
  GIT_AUTHOR_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 'test@example.com',
  GIT_COMMITTER_NAME: 'Test',
  GIT_COMMITTER_EMAIL: 'test@example.com',
};

export function sh(cwd, cmd, input) {
  const r = spawnSync('bash', ['-c', cmd], { cwd, input, encoding: 'utf8', env: ENV });
  if (r.status !== 0) throw new Error(`${cmd} failed:\n${r.stdout}${r.stderr}`);
  return r.stdout.trim();
}

export function write(dir, file, text) {
  fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  fs.writeFileSync(path.join(dir, file), text);
}

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

// A tiny calculator repo with a bare origin, a passing test and a kessel verify.
export function makeRepo({ baseFails = false, name = 'repo', tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kessel-'))), config } = {}) {
  const origin = path.join(tmp, `${name}.git`);
  const repo = path.join(tmp, name);
  sh(tmp, `git init -q --bare -b main ${origin} && git clone -q ${origin} ${name} 2>/dev/null`);
  write(repo, 'src/calc.js', 'export const add = (a, b) => a + b;\n');
  write(repo, 'tests/add.test.js', `import test from 'node:test';\nimport assert from 'node:assert';\nimport { add } from '../src/calc.js';\ntest('add', () => assert.equal(add(2, 3), ${baseFails ? 6 : 5}));\n`);
  write(repo, 'package.json', '{ "type": "module" }\n');
  write(repo, '.kessel/verify', '#!/usr/bin/env bash\nset -euo pipefail\nnode --test tests/*.test.js\n');
  sh(repo, 'chmod +x .kessel/verify');
  kessel(repo, 'init');
  if (config) write(repo, '.kessel/config.json', JSON.stringify({ ...readJson(path.join(repo, '.kessel/config.json')), ...config }, null, 2));
  sh(repo, 'git checkout -q -b main 2>/dev/null || true; git add -A && git commit -qm base && git push -q origin main');
  return { tmp, repo, origin };
}

export function kessel(cwd, args, input) {
  const r = spawnSync('node', [BIN, ...args.split(' ').filter(Boolean)], { cwd, input, encoding: 'utf8', env: ENV });
  return { code: r.status, out: r.stdout + r.stderr };
}

export function next(cwd, id) {
  const r = kessel(cwd, `next ${id} --json`);
  if (r.code !== 0) throw new Error(r.out);
  return JSON.parse(r.out);
}

export function startTicket(repo, file = 'tickets/subtract.md', text = '# Add a subtract function\n\nsubtract(a, b) returns a - b.\n', flags = '') {
  write(repo, file, text);
  const r = kessel(repo, `start ${file} --json ${flags}`);
  if (r.code !== 0) throw new Error(r.out);
  const first = JSON.parse(r.out);
  return { id: first.id, first };
}

export const run = (repo, id) => readJson(path.join(repo, '.kessel/runs', id, 'run.json'));
export const runDir = (repo, id) => path.join(repo, '.kessel/runs', id);
export const worktree = (repo, id) => path.join(repo, '.kessel/worktrees', id);
export const runText = (repo, id, file) => fs.readFileSync(path.join(runDir(repo, id), file), 'utf8');

export const SUBTRACT_TEST = `import test from 'node:test';\nimport assert from 'node:assert';\nimport * as calc from '../src/calc.js';\ntest('subtract', () => assert.equal(calc.subtract?.(5, 3), 2));\n`;
export const SUBTRACT = 'export const add = (a, b) => a + b;\nexport const subtract = (a, b) => a - b;\n';

// What the navigator would write for "add a subtract function".
export function writeManifest(repo, id, { lane = 'quick', surfaces = 'none', checkTest = SUBTRACT_TEST, touches = 'src/calc.js', decision = 'ACCEPT', criteria } = {}) {
  if (checkTest) write(worktree(repo, id), 'tests/subtract.test.js', checkTest);
  const crit = criteria ?? '- AC-1 (test) subtract(5, 3) returns 2: `node --test tests/subtract.test.js`\n- AC-2 (manual) The README mentions subtract';
  write(
    runDir(repo, id),
    'manifest.md',
    `DECISION: ${decision}\nLANE: ${lane}\nSURFACES: ${surfaces}\n\n## Summary\n- add subtract\n\n## Scope\nAdd subtract(a, b).\n\n## Why\nSmall and clear.\n\n## Criteria\n${crit}\n\n## Check files\n${checkTest ? '- tests/subtract.test.js' : ''}\n\n## Touches\n- ${touches}\n\n## Questions\n1. Should subtract accept strings?\n`,
  );
}

// What the pilot would do: write code, commit, report.
export function build(repo, id, parsec, { code = SUBTRACT, file = 'src/calc.js', status = 'READY', extra = '', wt = worktree(repo, id) } = {}) {
  if (code !== null) {
    write(wt, file, code);
    sh(wt, `git add -A && git commit -qm "parsec ${parsec}" || true`);
  }
  write(runDir(repo, id), `parsec-${parsec}/build.md`, `STATUS: ${status}\n\n## Summary\n- added subtract\n${extra}`);
}

// What the model would write back for a `NEXT do` line.
export function answerCall(action, value) {
  fs.writeFileSync(action.file, JSON.stringify(value));
}
