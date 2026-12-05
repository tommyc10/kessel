// One ticket that changes two repositories: one run, one branch and one push per repository.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { build, kessel, makeRepo, next, run, runDir, runText, sh, startTicket, write } from './helpers.mjs';

const API_TEST = `import test from 'node:test';\nimport assert from 'node:assert';\nimport * as calc from '../src/calc.js';\ntest('api subtract', () => assert.equal(calc.subtract?.(9, 4), 5));\n`;

function workspace() {
  const back = makeRepo({ name: 'backend' });
  const front = makeRepo({ name: 'frontend', tmp: back.tmp, config: { repos: { backend: '../backend' } } });
  return { front, back };
}

test('the navigator brings in a second repository only when the ticket needs it', () => {
  const { front, back } = workspace();
  const { id, first } = startTicket(front.repo);
  assert.match(first.actions[0].prompt, /Other repositories this ticket may also change: backend at .*backend/);
  assert.equal(fs.existsSync(path.join(back.repo, '.kessel/worktrees', id)), false, 'no worktree until it is needed');

  const added = kessel(front.repo, `repo ${id} backend`);
  assert.equal(added.code, 0, added.out);
  const backWt = added.out.trim();
  assert.equal(backWt, path.join(back.repo, '.kessel/worktrees', id));

  write(path.join(front.repo, '.kessel/worktrees', id), 'tests/subtract.test.js', `import test from 'node:test';\nimport assert from 'node:assert';\nimport * as calc from '../src/calc.js';\ntest('subtract', () => assert.equal(calc.subtract?.(5, 3), 2));\n`);
  write(backWt, 'tests/api.test.js', API_TEST);
  write(
    runDir(front.repo, id),
    'manifest.md',
    'DECISION: ACCEPT\nLANE: quick\nSURFACES: none\n\n## Summary\n- both sides\n\n## Scope\nsubtract in both.\n\n## Criteria\n- AC-1 (test) the UI can subtract: `node --test tests/subtract.test.js`\n- AC-2 (test) [backend] the API can subtract: `node --test tests/api.test.js`\n\n## Check files\n- tests/subtract.test.js\n- backend:tests/api.test.js\n\n## Touches\n- src/calc.js\n- backend:src/calc.js\n',
  );
  let res = next(front.repo, id);
  assert.equal(res.stage, 'build', res.lines.join('\n'));
  assert.match(sh(backWt, 'git log --oneline -1'), /checks for AC-2, red on the base/);
  assert.match(res.actions[0].prompt, /Worktrees: frontend \(home\) at .*; backend at /);

  const code = 'export const add = (a, b) => a + b;\nexport const subtract = (a, b) => a - b;\n';
  write(backWt, 'src/calc.js', code);
  sh(backWt, 'git commit -qam "api subtract"');
  build(front.repo, id, 1, { code });
  res = next(front.repo, id);
  assert.equal(res.stage, 'merge-ready', res.lines.join('\n'));
  for (const origin of [front.origin, back.origin]) assert.match(sh(origin, 'git branch --list'), new RegExp(`kessel/${id}`));
  assert.match(runText(front.repo, id, 'pr-frontend.md'), /## Also changes\n- backend: branch kessel\//);
  assert.match(runText(front.repo, id, 'pr-backend.md'), /^Part of tickets\/subtract\.md/);
  assert.deepEqual(run(front.repo, id).repos.map((r) => r.name), ['frontend', 'backend']);
});

test('a criterion in a repository the run has not brought in is refused with the command to fix it', () => {
  const { front } = workspace();
  const { id } = startTicket(front.repo);
  write(runDir(front.repo, id), 'manifest.md', 'DECISION: ACCEPT\nLANE: quick\nSURFACES: none\n\n## Criteria\n- AC-1 (existing) [backend] api works: `node --test tests/add.test.js`\n');
  assert.equal(next(front.repo, id).stage, 'manifest');
  assert.match(runText(front.repo, id, 'manifest-feedback.md'), /AC-1 runs in backend, which has no worktree in this run yet\. Run `node .*kessel\.mjs repo .* backend`/);
});
