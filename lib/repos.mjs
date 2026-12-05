import fs from 'node:fs';
import path from 'node:path';
import { baseBranch, hasPipeline, hasSite, loadConfig, originUrl, paths } from './config.mjs';
import { KesselError, git, tryGit } from './sh.mjs';

export const NO_PUSH = 'no-push://only-kessel-ship-pushes';
const GITIGNORE = 'runs/\nworktrees/\nintake/\ndashboard.html\n';

// Every repository a ticket here may change. Home comes first.
export function workspace(ctx) {
  return [
    { name: ctx.name, root: ctx.root },
    ...Object.entries(ctx.cfg.repos).map(([name, p]) => ({ name, root: path.resolve(ctx.root, p) })),
  ];
}

export const home = (r) => r.repos[0];
export const repoNamed = (r, name) => r.repos.find((x) => x.name === name);

// "backend:src/x.js" is a file in the backend repository. A plain path is in home.
export function locate(ctx, r, ref) {
  const m = ref.match(/^([\w.-]+):(.+)$/);
  if (m && workspace(ctx).some((w) => w.name === m[1])) return { repo: m[1], file: m[2] };
  return { repo: home(r).name, file: ref };
}

export function ensureIgnore(root) {
  const gi = path.join(paths(root).kessel, '.gitignore');
  if (fs.existsSync(gi)) return false;
  fs.mkdirSync(path.dirname(gi), { recursive: true });
  fs.writeFileSync(gi, GITIGNORE);
  return true;
}

// Gives the run its own branch and worktree in one repository. Agents there get a push URL that goes nowhere.
export function addRepo(ctx, r, name) {
  const existing = repoNamed(r, name);
  if (existing) return existing;
  const w = workspace(ctx).find((x) => x.name === name);
  if (!w) throw new KesselError(`no repository "${name}". Add it under "repos" in .kessel/config.json.`);
  if (!fs.existsSync(paths(w.root).verify)) throw new KesselError(`${name} has no .kessel/verify. Run /kessel:setup in ${w.root} first.`);
  const cfg = loadConfig(w.root);
  const origin = originUrl(w.root);
  const base = baseBranch(w.root, cfg);
  const baseRef = origin ? `origin/${base}` : base;
  const worktree = path.join(paths(w.root).worktrees, r.id);
  ensureIgnore(w.root);
  if (origin) git(w.root, 'fetch', 'origin', base);
  git(w.root, 'worktree', 'add', '--no-track', '-b', r.branch, worktree, baseRef);
  git(w.root, 'config', 'extensions.worktreeConfig', 'true');
  git(worktree, 'config', '--worktree', 'remote.origin.pushurl', NO_PUSH);
  const repo = { name, root: w.root, worktree, base, baseRef, origin: Boolean(origin), site: hasSite(w.root, cfg), project: cfg.project, pipeline: hasPipeline(w.root, cfg), pushed_sha: null, pr: null, check_hashes: {} };
  r.repos.push(repo);
  return repo;
}

export function dropRepo(r, repo) {
  tryGit(repo.root, 'worktree', 'remove', '--force', repo.worktree);
  tryGit(repo.root, 'branch', '-D', r.branch);
  r.repos = r.repos.filter((x) => x !== repo);
}

export const mergeBase = (repo) => git(repo.worktree, 'merge-base', repo.baseRef, 'HEAD');

// A repository is part of the change once the branch has commits there.
export const changed = (repo) => git(repo.worktree, 'rev-list', '--count', `${repo.baseRef}..HEAD`) !== '0';
