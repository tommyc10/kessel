import fs from 'node:fs';
import path from 'node:path';
import { originUrl, siteProfile } from './config.mjs';

// Kessel never talks to GitLab, GitHub or a ticket tracker itself. It asks the model running it,
// which uses whatever its host has (an MCP server, glab, gh), and checks the JSON that comes back.
// /kessel:setup records which tool does each job, so each task can name it.

// Kessel ends every comment it writes with this, so it never reads its own replies as review comments.
export const MARKER = '<!-- kessel -->';

const SHAPES = {
  'open-pr': '{"url": "<web URL of the merge request>"}',
  'update-pr': '{"url": "<web URL of the merge request>"}',
  'pr-status':
    '{"state": "open|merged|closed", "head": "<full SHA of the merge request\'s latest commit>", ' +
    '"pipeline": null, or {"sha": "<full SHA it ran on>", "created_at": "<ISO time>", "status": "pending|passed|failed", "failed": [{"id": "<job id>", "name": "<job name>", "log": "<last 80 lines>"}]}, ' +
    '"threads": [{"id": "<thread id>", "comment": "<latest comment id>", "author": "<username>", "file": "<path or null>", "line": "<line or null>", "body": "<latest comment text>"}]}',
  'retry-ci': '{"retried": ["<job id>"]}',
  reply: '{"replied": ["<thread id>"]}',
  comment: '{"url": "<web URL of the comment, or null>"}',
};

const text = (v) => typeof v === 'string' && v.length > 0;
const list = (v, name) => (Array.isArray(v) ? [] : [`${name} must be a list`]);
const prUrl = (v) => (text(v?.url) ? [] : ['url must be the merge request URL']);

function pipelineProblems(p) {
  if (p === null) return [];
  if (typeof p !== 'object') return ['pipeline must be null or an object'];
  return [
    ...(text(p.sha) ? [] : ['pipeline.sha must be the commit it ran on']),
    ...(Number.isNaN(Date.parse(p.created_at)) ? ['pipeline.created_at must be an ISO time'] : []),
    ...(['pending', 'passed', 'failed'].includes(p.status) ? [] : ['pipeline.status must be pending, passed or failed']),
    ...list(p.failed ?? [], 'pipeline.failed'),
  ];
}

const CHECKS = {
  'open-pr': prUrl,
  'update-pr': prUrl,
  'pr-status': (v) => [
    ...(['open', 'merged', 'closed'].includes(v.state) ? [] : ['state must be open, merged or closed']),
    ...(text(v.head) ? [] : ["head must be the merge request's latest commit"]),
    ...pipelineProblems(v.pipeline ?? null),
    ...list(v.threads, 'threads'),
    ...(Array.isArray(v.threads) && v.threads.some((t) => t.id == null || t.comment == null) ? ['every thread needs an id and a comment id'] : []),
  ],
  'retry-ci': (v) => list(v.retried, 'retried'),
  reply: (v) => list(v.replied, 'replied'),
  comment: () => [],
};

const callFile = (ctx, r, key) => path.join(ctx.paths.runs, r.id, 'site', `${key}.json`);

function call(ctx, r, key, kind, task) {
  fs.mkdirSync(path.dirname(callFile(ctx, r, key)), { recursive: true });
  return { type: 'do', key, task, file: callFile(ctx, r, key), shape: SHAPES[kind] };
}

// The checked answer to a call: { value }, { pending: action } while it is outstanding, or { failed } after 3 bad answers.
// The caller saves the run, which counts the bad answers.
export function settle(ctx, r, key, kind, task) {
  const file = callFile(ctx, r, key);
  if (!fs.existsSync(file)) return { pending: call(ctx, r, key, kind, task) };
  let value;
  let problems;
  try {
    value = JSON.parse(fs.readFileSync(file, 'utf8'));
    problems = value?.error ? [`the call failed: ${value.error}`] : CHECKS[kind](value ?? {});
  } catch (e) {
    problems = [`not JSON: ${e.message}`];
  }
  if (!problems.length) return { value: { pipeline: null, ...value } };
  const tries = (r.call_tries[key] = (r.call_tries[key] ?? 0) + 1);
  fs.renameSync(file, file.replace(/\.json$/, `.bad-${tries}.json`));
  if (tries >= 3) return { failed: problems.join('; ') };
  return { pending: call(ctx, r, key, kind, `${task} Your last answer was refused: ${problems.join('; ')}.`) };
}

// "Use get_merge_request." when setup recorded the tool for this job, and the site's notes.
function how(job) {
  const p = siteProfile();
  return [p.tools[job] && `Use ${p.tools[job]}.`, p.notes].filter(Boolean).join(' ');
}

const where = (repo) => (repo.project ? `project ${repo.project} on ${originUrl(repo.root)}` : `the site that hosts ${originUrl(repo.root)}`);
const task = (job, words) => [words, how(job)].filter(Boolean).join(' ');

export const tasks = {
  openPr: (r, repo, body) =>
    task('open_mr', `Open a draft merge request (a pull request on GitHub) in ${where(repo)}, from branch ${r.branch} into ${repo.base}, titled "${r.title}", with the contents of ${body} as its description. If one is already open for that branch, set its description instead.`),
  updatePr: (repo, body) => task('update_mr', `Set the description of ${repo.pr.url} to the contents of ${body}.`),
  prStatus: (repo) =>
    task(
      'read_mr',
      `Read ${repo.pr.url}: whether it is open, merged or closed; its latest commit; its head pipeline (for GitHub, the checks on that commit): the commit it ran on, when it was created, and its result, where pending means still running or waiting, passed means success, and failed means failed or canceled; the last 80 lines of each failed job's log; and every unresolved review thread or general comment, with its latest comment. Leave out threads whose latest comment contains ${MARKER}. Use null for the pipeline when there is none.`,
    ),
  retryCi: (repo, jobs) => task('retry_job', `Retry these failed jobs on ${repo.pr.url}: ${jobs.map((j) => `${j.name} (${j.id})`).join(', ')}.`),
  reply: (repo, file) => task('reply_thread', `On ${repo.pr.url}, reply to each thread in ${file} with its body, exactly as written. Leave the threads unresolved.`),
  comment: (ticket, file) => task('comment_ticket', `Post the contents of ${file} as a comment on ticket ${ticket.url ?? ticket.ref}.`),
};
