import { spawnSync } from 'node:child_process';

export class KesselError extends Error {}

export function run(cmd, args, { cwd, input, env, timeoutSeconds } = {}) {
  const r = spawnSync(cmd, args, {
    cwd,
    input,
    env: { ...process.env, ...env },
    encoding: 'utf8',
    timeout: timeoutSeconds ? timeoutSeconds * 1000 : undefined,
    maxBuffer: 64 * 1024 * 1024,
  });
  const timedOut = r.error?.code === 'ETIMEDOUT';
  const stdout = r.stdout ?? '';
  const stderr = r.stderr ?? '';
  const code = timedOut ? 124 : (r.status ?? 1);
  return { code, stdout, stderr, out: stdout + stderr, timedOut, error: r.error };
}

export function bash(script, opts) {
  return run('bash', ['-c', script], opts);
}

export function tryGit(cwd, ...args) {
  return run('git', args, { cwd });
}

export function git(cwd, ...args) {
  const r = tryGit(cwd, ...args);
  if (r.code !== 0) throw new KesselError(`git ${args.join(' ')} failed: ${r.stderr.trim()}`);
  return r.stdout.trim();
}

export function tail(text, lines) {
  return text.trimEnd().split('\n').slice(-lines).join('\n');
}

export function slug(text, max = 24) {
  const s = text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return s.slice(0, max).replace(/-$/, '') || 'run';
}
