import fs from 'node:fs';
import path from 'node:path';
import { gate } from './gate.mjs';
import { changed, home } from './repos.mjs';
import { git, tryGit } from './sh.mjs';

export const prFile = (ctx, r, repo) => path.join(ctx.paths.runs, r.id, `pr-${repo.name}.md`);

const cell = (s) => s.replace(/\|/g, '\\|');
const RESULT = {
  test: 'failed on the base, passes on this branch',
  command: 'failed on the base, passes on this branch',
  existing: 'passes before and after',
  manual: 'needs a person',
};

function prBody(r, repo) {
  const isHome = repo === home(r);
  const criteria = (r.manifest?.criteria ?? []).filter((c) => c.repo === repo.name);
  const rows = criteria.map((c) => `| ${c.id} | ${cell(c.text)} | ${c.cmd ? `\`${cell(c.cmd)}\`` : c.kind} | ${RESULT[c.kind]} |`);
  const human = [...criteria.filter((c) => c.kind === 'manual').map((c) => `- [ ] ${c.id} ${c.text}`), ...(isHome ? r.human_checks.map((h) => `- [ ] ${h}`) : [])];
  const others = r.repos.filter((x) => x !== repo && changed(x)).map((x) => `- ${x.name}: ${x.pr?.url ?? `branch ${r.branch}`}`);
  const ticket = r.ticket.url ?? r.ticket.ref;
  return [
    isHome ? (r.ticket.url ? `Closes ${ticket}` : `Ticket: ${ticket}`) : `Part of ${ticket}`,
    '',
    '## Summary',
    r.summary || '- See the commits.',
    ...(others.length ? ['', '## Also changes', ...others] : []),
    ...(rows.length ? ['', '## Acceptance criteria', '| ID | Criterion | Check | Result |', '|---|---|---|---|', ...rows] : []),
    ...(human.length ? ['', '## Needs a person', ...human] : []),
    ...(isHome && r.unproven.length ? ['', '## Worth a look', 'The mechanic raised these but could not prove them with a failing command.', '', ...r.unproven.map((u) => `- ${u}`)] : []),
    '',
    `Lane: ${r.lane}. ${r.lenses.length ? `Reviewed through: ${r.lenses.join(', ')}.` : 'No review in this lane.'} Built by kessel run \`${r.id}\` in ${r.parsec} parsec${r.parsec === 1 ? '' : 's'}. A person merges.`,
  ].join('\n');
}

// Rebase every changed repository, gate again, then push each by explicit URL and write its PR description.
export function ship(ctx, r) {
  const repos = r.repos.filter(changed);
  for (const repo of repos) {
    if (repo.origin) git(repo.worktree, 'fetch', 'origin', repo.base);
    if (tryGit(repo.worktree, 'rebase', repo.baseRef).code !== 0) {
      const files = tryGit(repo.worktree, 'diff', '--name-only', '--diff-filter=U').stdout.trim().split('\n').filter(Boolean);
      tryGit(repo.worktree, 'rebase', '--abort');
      return { conflict: { repo: repo.name, files } };
    }
  }

  const g = gate(ctx, r, 'ship-gate');
  if (!g.pass) return { gateFailed: g.file };

  for (const repo of repos) {
    const head = git(repo.worktree, 'rev-parse', 'HEAD');
    if (repo.origin && head !== repo.pushed_sha) {
      const url = git(repo.root, 'remote', 'get-url', 'origin');
      repo.pushed_at = new Date().toISOString();
      git(repo.worktree, 'push', url, `HEAD:refs/heads/${r.branch}`, `--force-with-lease=refs/heads/${r.branch}:${repo.pushed_sha ?? ''}`);
      repo.pushed_sha = head;
    }
  }
  for (const repo of repos) fs.writeFileSync(prFile(ctx, r, repo), prBody(r, repo) + '\n');
  r.shipped_at = new Date().toISOString();
  return { repos };
}
