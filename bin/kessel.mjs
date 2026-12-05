#!/usr/bin/env node
import fs from 'node:fs';
import { host, modelsReport, setModels, setSite, siteReport } from '../lib/config.mjs';
import { context } from '../lib/context.mjs';
import { dashboard, rows, statusTable } from '../lib/report.mjs';
import { doctor, fileTickets, init, learn } from '../lib/setup.mjs';
import { KesselError } from '../lib/sh.mjs';
import { address, answer, clean, feedback, fix, next, post, reject, repo, retry } from '../lib/stages.mjs';
import { start } from '../lib/start.mjs';

const USAGE = `kessel: a ticket goes in, a merge-ready merge request comes out, a person merges.

Set up
  kessel init                      create .kessel/ (gitignore, config, known-failing)
  kessel doctor                    check the setup of every repository in the workspace
  kessel models [agent=model ...]  show or set the model each agent uses on this host
  kessel site [job=tool ...]       show or set which tool does each GitLab or GitHub job on this host

Run
  kessel start <ticket> [--punch-it]
                                   start a run. <ticket> is a markdown file, or a JSON file saved from a site
  kessel next <id> [--respawn]     do every step code can do, then print what is next
  kessel wait <id> [seconds]       sleep, then print what is next. Outside Claude Code it returns within
                                   two minutes, so a terminal tool never times out; run it again as told
  kessel repo <id> <name>          bring another repository into a run (the navigator uses this)

Answer a run
  kessel fix <id>                  yes to fixing a failed pipeline
  kessel address <id>              yes to addressing review comments
  kessel post <id>                 post the questions, reason or findings on the ticket
  kessel answer <id>               the author's answer to a NEEDS-INFO, on stdin
  kessel feedback <id>             your feedback for another round, on stdin
  kessel reject <id>               end a run; the reason on stdin
  kessel retry <id>                rerun preflight on a blocked run
  kessel learn [id]                add the line on stdin to .kessel/lessons.md
  kessel clean <id>                remove a finished run's worktrees

Look
  kessel status [--json]           every run, one line each
  kessel dashboard                 write .kessel/dashboard.html
  kessel file <drafts.md>          write drafted tickets to .kessel/tickets/

Add --json to start, next, wait and post for machine-readable output.`;

const stdin = () => (process.stdin.isTTY ? '' : fs.readFileSync(0, 'utf8'));

function printNext(res, json) {
  if (json) return console.log(JSON.stringify(res, null, 2));
  for (const l of res.lines) console.log(l);
  for (const a of res.actions) {
    if (a.type === 'spawn') console.log(`NEXT spawn ${a.agent} model=${a.model}\nPROMPT ${a.prompt}`);
    else if (a.type === 'running') console.log(`NEXT running: ${a.reason}. Wait for its notification, then \`kessel next ${res.id}\`.`);
    else if (a.type === 'do') console.log(`NEXT do ${a.key}: ${a.task}\nSAVE ${a.file}\nAS ${a.shape}`);
    else if (a.type === 'wait') console.log(`NEXT wait ${a.seconds}s: ${a.reason}. Run \`kessel wait ${res.id} ${a.seconds}\`.`);
    else if (a.type === 'ask') console.log(`NEXT ask: ${a.question}\nYES ${a.yes}`);
    else if (a.type === 'learn') console.log(`NEXT learn: ${a.files.join(' ')}`);
    else console.log(`NEXT done: ${a.summary}`);
  }
}

const sleep = (seconds) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, seconds * 1000);

// Claude Code runs a wait in the background and says when it ends. Other hosts run it in the
// foreground, where a terminal tool gives up after a few minutes, so a wait there returns early.
const MAX_FOREGROUND = 110;

// Sleeps, then moves the run. Keeps sleeping while the run is only waiting on another run.
function waitFor(ctx, id, seconds) {
  const cap = host() === 'claude-code' ? Infinity : Number(process.env.KESSEL_WAIT_MAX ?? MAX_FOREGROUND);
  const started = Date.now();
  const until = started + 1800 * 1000;
  for (;;) {
    const left = cap - (Date.now() - started) / 1000;
    if (seconds > left) {
      sleep(Math.max(0, left));
      const rest = Math.ceil(seconds - Math.max(0, left));
      return { id, lines: [], actions: [{ type: 'wait', seconds: rest, reason: 'still waiting' }] };
    }
    sleep(seconds);
    const res = next(ctx, id);
    const onlyWaiting = res.actions.every((a) => a.type === 'wait');
    if (!onlyWaiting || Date.now() > until) return res;
    seconds = res.actions[0].seconds;
  }
}

function main(argv) {
  const json = argv.includes('--json');
  const args = argv.filter((a) => !a.startsWith('--'));
  const [cmd, id] = args;
  if (!cmd || cmd === 'help') return console.log(USAGE);
  if (cmd === 'models') {
    if (args.length > 1) setModels(args.slice(1));
    return console.log(modelsReport());
  }
  if (cmd === 'site') {
    if (args.length > 1) setSite(argv.slice(1).filter((a) => !a.startsWith('--')));
    return console.log(siteReport());
  }
  const ctx = context();
  const need = () => {
    if (!id) throw new KesselError(`kessel ${cmd} needs a run id or ticket. \`kessel status\` lists runs.`);
    return id;
  };
  const then = (message) => {
    if (!json) console.log(message);
    return printNext(next(ctx, id), json);
  };

  switch (cmd) {
    case 'init': {
      const made = init(ctx);
      return console.log(made.length ? `Created ${made.join(', ')}.` : '.kessel/ is already set up.');
    }
    case 'doctor':
      return console.log(doctor(ctx));
    case 'start': {
      const s = start(ctx, need(), { punchIt: argv.includes('--punch-it') });
      if (!json) console.log(s.resumed ? `${s.id} is already running; picking it up.` : `${s.id} started. Punch it.`);
      return printNext(next(ctx, s.id), json);
    }
    case 'next':
      return printNext(next(ctx, need(), { respawn: argv.includes('--respawn') }), json);
    case 'wait':
      return printNext(waitFor(ctx, need(), Number(args[2] ?? 60)), json);
    case 'repo':
      if (!args[2]) throw new KesselError('kessel repo needs a run id and a repository name');
      return console.log(repo(ctx, need(), args[2]));
    case 'fix':
      return then(fix(ctx, need()));
    case 'address':
      return then(address(ctx, need()));
    case 'post':
      return printNext(post(ctx, need()), json);
    case 'answer':
      return then(answer(ctx, need(), stdin()));
    case 'feedback':
      return then(feedback(ctx, need(), stdin()));
    case 'reject':
      return console.log(reject(ctx, need(), stdin() || 'no reason given'));
    case 'retry':
      return then(retry(ctx, need()));
    case 'learn':
      return console.log(learn(ctx, stdin(), id));
    case 'clean':
      return console.log(clean(ctx, need()));
    case 'file':
      return console.log(fileTickets(ctx, need()));
    case 'status':
      return console.log(json ? JSON.stringify(rows(ctx), null, 2) : statusTable(ctx));
    case 'dashboard':
      return console.log(`Wrote ${dashboard(ctx)}`);
    default:
      throw new KesselError(`unknown command "${cmd}"\n\n${USAGE}`);
  }
}

try {
  main(process.argv.slice(2));
} catch (e) {
  if (!(e instanceof KesselError)) throw e;
  console.error(`kessel: ${e.message}`);
  process.exit(1);
}
