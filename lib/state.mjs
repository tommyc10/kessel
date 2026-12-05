import fs from 'node:fs';
import path from 'node:path';
import { KesselError } from './sh.mjs';

// The only legal moves. `kessel` refuses every other one.
export const TRANSITIONS = {
  preflight: ['manifest', 'blocked'],
  manifest: ['prove-red', 'build', 'needs-info', 'rejected', 'needs-human'],
  'needs-info': ['manifest', 'rejected'],
  'prove-red': ['build', 'manifest', 'needs-human'],
  build: ['gate', 'manifest', 'answered', 'needs-human'],
  gate: ['review', 'ship', 'build', 'needs-human'],
  review: ['ship', 'build', 'needs-human'],
  ship: ['watch', 'merge-ready', 'build', 'needs-human'],
  watch: ['merge-ready', 'build', 'ship', 'needs-human', 'merged', 'rejected'],
  'merge-ready': ['watch', 'build', 'merged', 'rejected', 'needs-human'],
  'needs-human': ['build', 'manifest', 'rejected'],
  blocked: ['preflight', 'rejected'],
  answered: [],
  rejected: [],
  merged: [],
};

// Stages that hold one of the `max_parallel` slots.
export const ACTIVE = new Set(['preflight', 'manifest', 'prove-red', 'build', 'gate', 'review', 'ship', 'watch']);
export const FINISHED = new Set(['answered', 'rejected', 'merged']);

export function load(runsDir, id) {
  const file = path.join(runsDir, id, 'run.json');
  if (!fs.existsSync(file)) throw new KesselError(`no run ${id}. \`kessel status\` lists the runs.`);
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

export function save(runsDir, run) {
  run.updated = new Date().toISOString();
  const dir = path.join(runsDir, run.id);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, 'run.json.tmp');
  fs.writeFileSync(tmp, JSON.stringify(run, null, 2) + '\n');
  fs.renameSync(tmp, path.join(dir, 'run.json'));
}

export function list(runsDir) {
  if (!fs.existsSync(runsDir)) return [];
  return fs
    .readdirSync(runsDir)
    .filter((id) => fs.existsSync(path.join(runsDir, id, 'run.json')))
    .sort()
    .map((id) => load(runsDir, id));
}

export function move(runsDir, run, to, note) {
  const from = run.stage;
  if (!TRANSITIONS[from]?.includes(to)) {
    throw new KesselError(`refused: ${run.id} cannot move from ${from} to ${to}`);
  }
  const at = new Date().toISOString();
  run.stage = to;
  run.history.push({ at, from, to, note });
  save(runsDir, run);
  fs.appendFileSync(path.join(runsDir, run.id, 'log.txt'), `${at} ${from} to ${to}: ${note}\n`);
}
