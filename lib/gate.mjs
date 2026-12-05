import fs from 'node:fs';
import path from 'node:path';
import { hashFiles, isArtifact, runCheck, runVerify } from './checks.mjs';
import { RED_FIRST } from './docs.mjs';
import { changed, mergeBase } from './repos.mjs';
import { git, tail } from './sh.mjs';

export const parsecDir = (ctx, r) => path.join(ctx.paths.runs, r.id, `parsec-${r.parsec}`);

// Criteria the gate runs: new checks, which must now pass, and existing ones, which must still pass.
export const gatedCriteria = (r) => (r.manifest?.criteria ?? []).filter((c) => c.cmd && [...RED_FIRST, 'existing'].includes(c.kind));

// The deterministic gate, over every repository the run changes. Writes <parsec>/<name>.md and .log.
export function gate(ctx, r, name = 'gate') {
  const dir = parsecDir(ctx, r);
  fs.mkdirSync(dir, { recursive: true });
  const failures = [];
  const log = [];
  const summary = [];

  for (const repo of r.repos) {
    const criteria = gatedCriteria(r).filter((c) => c.repo === repo.name);
    if (!changed(repo) && !criteria.length) continue;
    const label = r.repos.length > 1 ? `${repo.name}: ` : '';

    const verify = runVerify(ctx, r, repo);
    log.push(`$ ${repo.name} .kessel/verify (exit ${verify.code}, ${verify.seconds}s)\n${verify.out}`);
    if (verify.code !== 0) failures.push(`${label}verify failed with exit ${verify.code}:\n\n${tail(verify.out, 60)}`);

    let passed = 0;
    for (const c of criteria) {
      const res = runCheck(ctx, r, repo, c.cmd);
      log.push(`$ ${c.cmd} (${c.id}, exit ${res.code}, ${res.seconds}s)\n${res.out}`);
      if (res.code === 0) passed++;
      else failures.push(`${label}${c.id} check failed with exit ${res.code}: \`${c.cmd}\`\n\n${tail(res.out, 40)}`);
    }

    const hits = git(repo.worktree, 'diff', '--name-only', mergeBase(repo), 'HEAD', '--', '.kessel')
      .split('\n')
      .filter(Boolean)
      .map((f) => `${f} (kessel's own files)`);
    const now = hashFiles(repo.worktree, Object.keys(repo.check_hashes));
    for (const [f, h] of Object.entries(repo.check_hashes)) if (now[f] !== h) hits.push(`${f} (a committed check)`);
    if (hits.length) failures.push(`${label}protected files changed:\n${hits.map((h) => `- ${h}`).join('\n')}`);

    // Files a test run writes, such as junit.xml or coverage/, never belong in the merge request.
    const output = git(repo.worktree, 'diff', '--name-only', '--diff-filter=A', mergeBase(repo), 'HEAD').split('\n').filter((f) => f && isArtifact(repo, f));
    if (output.length) {
      failures.push(`${label}the branch commits test output, which a test run writes and the merge request must not carry:\n${output.map((f) => `- ${f}`).join('\n')}\nRemove it from the branch with \`git rm --cached\` and commit; add it to .gitignore if you like.`);
    }

    summary.push(
      `${label}verify ${verify.code === 0 ? 'passed' : `failed with exit ${verify.code}`} in ${verify.seconds}s`,
      `${label}checks: ${passed}/${criteria.length} pass`,
      `${label}protected files: ${hits.length ? `${hits.length} changed` : 'none changed'}`,
      `${label}commit ${git(repo.worktree, 'rev-parse', '--short', 'HEAD')}`,
    );
  }

  const pass = failures.length === 0;
  fs.writeFileSync(path.join(dir, `${name}.log`), log.join('\n\n'));
  fs.writeFileSync(
    path.join(dir, `${name}.md`),
    [`GATE: ${pass ? 'PASS' : 'FAIL'}`, '', '## Summary', ...summary.map((s) => `- ${s}`), '', ...(pass ? [] : ['## Failures', '', ...failures.map((f) => `${f}\n`)]), `Full output: ${name}.log`, ''].join('\n'),
  );
  return { pass, file: path.relative(path.join(ctx.paths.runs, r.id), path.join(dir, `${name}.md`)) };
}
