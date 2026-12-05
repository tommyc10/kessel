// A run on a repository with a site. The bare origin stands in for GitLab, and the test answers each
// `NEXT do` the way the model would after calling GitLab or GitHub.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { answerCall, build, kessel, makeRepo, next, run, runDir, runText, sh, startTicket, worktree, writeManifest } from './helpers.mjs';

const URL = 'https://gitlab.example.com/team/repo/-/merge_requests/7';

// Flies a quick ticket to its first push and answers the open-pr call.
function shipped(flags = '', config = {}) {
  const { repo } = makeRepo({ config: { site: true, pipeline: true, ...config } });
  const { id } = startTicket(repo, 'tickets/subtract.md', undefined, flags);
  writeManifest(repo, id);
  next(repo, id);
  build(repo, id, 1);
  const res = next(repo, id);
  assert.equal(res.stage, 'ship');
  const [open] = res.actions;
  assert.equal(open.type, 'do');
  assert.equal(open.key, 'open-pr-repo');
  assert.match(open.task, /Open a draft merge request .* from branch kessel\/001-add-a-subtract-function into main/);
  answerCall(open, { url: URL });
  const watching = next(repo, id);
  assert.equal(watching.stage, 'watch');
  assert.equal(watching.actions[0].type, 'wait');
  return { repo, id, sha: sh(worktree(repo, id), 'git rev-parse HEAD') };
}

const OLD = '0000000000000000000000000000000000000000';
const pipe = (sha, status = 'passed', failed = [], created_at = new Date().toISOString()) => ({ sha, created_at, status, failed });
const status = (sha, extra = {}) => ({ state: 'open', head: sha, pipeline: pipe(sha), threads: [], ...extra });

// Moves the run's last push back in time, as if the watch had been going for a while.
function shippedMinutesAgo(repo, id, minutes) {
  const file = path.join(runDir(repo, id), 'run.json');
  const r = JSON.parse(fs.readFileSync(file, 'utf8'));
  r.shipped_at = new Date(Date.now() - minutes * 60000).toISOString();
  fs.writeFileSync(file, JSON.stringify(r, null, 2));
}

test('a green pipeline on the pushed commit makes the run merge-ready, then it keeps watching', () => {
  const { repo, id, sha } = shipped();
  let res = next(repo, id);
  assert.equal(res.actions[0].type, 'do');
  assert.match(res.actions[0].task, new RegExp(`Read ${URL}`));
  answerCall(res.actions[0], status(sha, { pipeline: pipe(sha, 'pending') }));
  res = next(repo, id);
  assert.equal(res.actions[0].type, 'wait', 'a running pipeline is waited on');

  res = next(repo, id);
  answerCall(res.actions[0], status(sha));
  res = next(repo, id);
  assert.equal(res.stage, 'merge-ready');
  assert.deepEqual(res.actions.map((a) => a.type), ['wait'], 'it watches for review comments');

  res = next(repo, id);
  answerCall(res.actions[0], status(sha, { state: 'merged' }));
  assert.equal(next(repo, id).stage, 'merged');
});

test('a merge request that does not show the push yet is waited on, then handed to a person', () => {
  const { repo, id } = shipped();
  let res = next(repo, id);
  answerCall(res.actions[0], status(OLD));
  res = next(repo, id);
  assert.equal(res.stage, 'watch');
  assert.match(res.actions[0].reason, /to show the push/);

  shippedMinutesAgo(repo, id, 11);
  res = next(repo, id);
  answerCall(res.actions[0], status(OLD));
  assert.equal(next(repo, id).stage, 'needs-human');
  assert.match(run(repo, id).history.at(-1).note, /shows commit 00000000/);
});

test('a pipeline from before the push says nothing about it, and none at all is handed to a person', () => {
  const { repo, id, sha } = shipped();
  let res = next(repo, id);
  answerCall(res.actions[0], status(sha, { pipeline: pipe(OLD, 'passed', [], '2020-01-01T00:00:00Z') }));
  res = next(repo, id);
  assert.equal(res.stage, 'watch', 'an old green pipeline is not this push passing');
  assert.equal(res.actions[0].type, 'wait');

  shippedMinutesAgo(repo, id, 16);
  res = next(repo, id);
  answerCall(res.actions[0], status(sha, { pipeline: null }));
  assert.equal(next(repo, id).stage, 'needs-human');
  assert.match(run(repo, id).history.at(-1).note, /no pipeline ran for the pushed commit/);
});

test("a merged results pipeline counts: it runs on a merge commit made after the push", () => {
  const { repo, id, sha } = shipped();
  const res = next(repo, id);
  answerCall(res.actions[0], status(sha, { pipeline: pipe('1111111111111111111111111111111111111111') }));
  assert.equal(next(repo, id).stage, 'merge-ready');
});

test('a repository with no pipeline is merge-ready once the merge request shows the push', () => {
  const { repo, id, sha } = shipped('', { pipeline: false });
  const res = next(repo, id);
  answerCall(res.actions[0], status(sha, { pipeline: null }));
  assert.equal(next(repo, id).stage, 'merge-ready');
});

test('a failing job gets one retry, then "Fix it?", and a yes sends the pilot', () => {
  const { repo, id, sha } = shipped();
  const failed = status(sha, { pipeline: pipe(sha, 'failed', [{ id: '91', name: 'test', log: 'AssertionError: boom' }]) });
  let res = next(repo, id);
  answerCall(res.actions[0], failed);
  res = next(repo, id);
  assert.equal(res.actions[0].key, 'retry-repo-1');
  answerCall(res.actions[0], { retried: ['91'] });
  res = next(repo, id);
  assert.equal(res.actions[0].type, 'wait');

  res = next(repo, id);
  answerCall(res.actions[0], { ...failed, pipeline: pipe(sha, 'failed', [{ id: '92', name: 'test', log: 'AssertionError: boom' }]) });
  res = next(repo, id);
  assert.equal(res.actions[0].type, 'ask');
  assert.equal(res.actions[0].yes, `kessel fix ${id}`);
  assert.match(runText(repo, id, 'ci-1.md'), /AssertionError: boom/);

  const fixed = kessel(repo, `fix ${id} --json`);
  assert.equal(fixed.code, 0, fixed.out);
  assert.match(JSON.parse(fixed.out).actions[0].prompt, /The pipeline failed: read ci-1\.md/);
});

test('review comments: asked, addressed, pushed, replied to, then offered as a lesson', () => {
  const { repo, id, sha } = shipped();
  let res = next(repo, id);
  const thread = { id: 'd1', comment: 'c1', author: 'sam', file: 'src/calc.js', line: 2, body: 'Please name it minus.' };
  answerCall(res.actions[0], status(sha, { threads: [thread, { id: 'd2', comment: 'c9', author: 'me', body: `Done.\n\n<!-- kessel -->` }] }));
  res = next(repo, id);
  assert.equal(res.actions[0].type, 'ask');
  assert.match(res.lines.join('\n'), /1 new review comment from sam/);
  assert.match(runText(repo, id, 'comments-1.md'), /### T1 \(repo, sam, src\/calc\.js:2\)\n\n> Please name it minus\./);

  res = JSON.parse(kessel(repo, `address ${id} --json`).out);
  assert.match(res.actions[0].prompt, /Reviewers left comments .* read comments-1\.md/);
  build(repo, id, 2, { code: `${'export const add = (a, b) => a + b;\n'}export const subtract = (a, b) => a - b;\nexport const minus = subtract;\n`, extra: '\n## Replies\n- T1: Added minus as an alias.\n' });
  res = next(repo, id);
  assert.equal(res.stage, 'ship');
  assert.equal(res.actions[0].key, 'update-pr-repo-2');
  answerCall(res.actions[0], { url: URL });
  res = next(repo, id);
  assert.equal(res.actions[0].key, 'reply-repo-2');
  const replies = JSON.parse(fs.readFileSync(res.actions[0].task.match(/thread in (\S+\.json)/)[1], 'utf8'));
  assert.deepEqual(replies, [{ thread: 'd1', body: 'Added minus as an alias.\n\n<!-- kessel -->' }]);
  answerCall(res.actions[0], { replied: ['d1'] });
  res = next(repo, id);
  assert.equal(res.stage, 'watch');

  const newSha = sh(worktree(repo, id), 'git rev-parse HEAD');
  assert.notEqual(newSha, sha);
  res = next(repo, id);
  answerCall(res.actions[0], status(newSha, { threads: [{ ...thread, comment: 'c2', author: 'me', body: 'Added minus as an alias.\n\n<!-- kessel -->' }] }));
  res = next(repo, id);
  assert.equal(res.stage, 'merge-ready');
  assert.deepEqual(res.actions.map((a) => a.type), ['learn', 'wait']);
  assert.match(res.actions[0].files[0], /comments-1\.md$/);
});

test('punch it addresses review comments without asking', () => {
  const { repo, id, sha } = shipped('--punch-it');
  const res = next(repo, id);
  answerCall(res.actions[0], status(sha, { threads: [{ id: 'd1', comment: 'c1', author: 'sam', body: 'Rename it.' }] }));
  const after = next(repo, id);
  assert.equal(after.stage, 'build');
  assert.equal(after.actions[0].agent, 'kessel:pilot');
});

test('a bad answer to a site call is asked for again, and three send the run to a person', () => {
  const { repo, id } = shipped();
  for (let i = 1; i <= 3; i++) {
    const res = next(repo, id);
    assert.equal(res.actions[0].type, 'do');
    if (i > 1) assert.match(res.actions[0].task, /Your last answer was refused: state must be/);
    answerCall(res.actions[0], { state: 'weird' });
  }
  assert.equal(next(repo, id).stage, 'needs-human');
  assert.equal(run(repo, id).stage, 'needs-human');
});

test('posting a NEEDS-INFO question on the ticket is a site call', () => {
  const { repo } = makeRepo({ config: { site: true } });
  fs.mkdirSync(`${repo}/.kessel/intake`, { recursive: true });
  fs.writeFileSync(`${repo}/.kessel/intake/t.json`, JSON.stringify({ ref: '#3', url: 'https://gitlab.example.com/team/repo/-/issues/3', title: 'Add subtract', body: 'x' }));
  const id = JSON.parse(kessel(repo, 'start .kessel/intake/t.json --json').out).id;
  writeManifest(repo, id, { decision: 'NEEDS-INFO' });
  const res = next(repo, id);
  assert.equal(res.actions[0].yes, `kessel post ${id}`);
  const post = JSON.parse(kessel(repo, `post ${id} --json`).out);
  assert.match(post.actions[0].task, /as a comment on ticket https:\/\/gitlab\.example\.com\/team\/repo\/-\/issues\/3/);
  assert.match(runText(repo, id, 'post-needs-info.md'), /Should subtract accept strings\?\n\n<!-- kessel -->/);
});
