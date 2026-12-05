import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { paths } from './config.mjs';
import { bash, run } from './sh.mjs';

export function runEnv(r, repo) {
  return {
    KESSEL_RUN: r.id,
    KESSEL_PORT: String(r.port),
    KESSEL_KNOWN_FAILING: paths(repo.root).knownFailing,
  };
}

const timed = (fn) => {
  const start = Date.now();
  const res = fn();
  return { ...res, seconds: Math.round((Date.now() - start) / 1000) };
};

const lines = (out) => out.split('\n').filter(Boolean);
// Untracked entries git does not ignore. A folder that is wholly new shows as one "dir/" entry.
const untracked = (wt) => lines(run('git', ['ls-files', '--others', '--exclude-standard', '--directory'], { cwd: wt }).stdout);
const modified = (wt) => lines(run('git', ['diff', '--name-only', 'HEAD'], { cwd: wt }).stdout);

// Test output: files a verify or check run made or changed, such as junit.xml, coverage/ or a lock file
// an install touched. Kessel records them on the repository and treats them as nobody's edit.
export const isArtifact = (repo, file) => (repo.artifacts ?? []).some((a) => (a.endsWith('/') ? file.startsWith(a) : file === a));

// Runs fn in a run's worktree, then puts the worktree back: what the run created is removed and
// what it changed is restored, and both are recorded as test output. The main checkout is left alone.
function tidy(repo, cwd, fn) {
  const wt = repo.worktree;
  if (!wt || path.resolve(cwd) !== path.resolve(wt) || !fs.existsSync(wt)) return fn();
  const beforeU = new Set(untracked(wt));
  const beforeM = new Set(modified(wt));
  const res = fn();
  const made = untracked(wt).filter((f) => !beforeU.has(f));
  const changed = modified(wt).filter((f) => !beforeM.has(f));
  for (const f of made) fs.rmSync(path.join(wt, f), { recursive: true, force: true });
  if (changed.length) run('git', ['checkout', 'HEAD', '--', ...changed], { cwd: wt });
  const known = (repo.artifacts ??= []);
  for (const f of [...made, ...changed]) if (!known.includes(f)) known.push(f);
  return res;
}

// Always the main checkout's copy, so a branch cannot change the verify it is judged by.
export function runVerify(ctx, r, repo, cwd = repo.worktree) {
  return timed(() => tidy(repo, cwd, () => run('bash', [paths(repo.root).verify], { cwd, env: runEnv(r, repo), timeoutSeconds: ctx.cfg.check_timeout_seconds })));
}

export function runCheck(ctx, r, repo, cmd) {
  return timed(() => tidy(repo, repo.worktree, () => bash(cmd, { cwd: repo.worktree, env: runEnv(r, repo), timeoutSeconds: ctx.cfg.check_timeout_seconds })));
}

// Red for the right reason: the check ran and an assertion failed.
export function classifyRed(res, red) {
  if (res.code === 0) return { verdict: 'green', reason: 'passes on the base' };
  if (res.timedOut) return { verdict: 'crash', reason: 'timed out' };
  if (red.crash_exit_codes.includes(res.code)) return { verdict: 'crash', reason: `exit ${res.code}` };
  const hit = red.crash_patterns.find((p) => res.out.includes(p));
  if (hit) return { verdict: 'crash', reason: `output says "${hit}"` };
  if (red.pattern && !new RegExp(red.pattern, 'm').test(res.out)) {
    return { verdict: 'crash', reason: 'no assertion failure (output does not match red.pattern)' };
  }
  return { verdict: 'red', reason: `exit ${res.code}` };
}

export function knownFailing(root) {
  const file = paths(root).knownFailing;
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));
}

export function hashFiles(worktree, files) {
  const out = {};
  for (const f of files) {
    const p = path.join(worktree, f);
    out[f] = fs.existsSync(p) ? crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex') : null;
  }
  return out;
}
