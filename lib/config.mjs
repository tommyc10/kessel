import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { copilotAgent, copilotModelId, copilotModels, syncCopilotAgents } from './copilot.mjs';
import { KesselError, tryGit } from './sh.mjs';

export const AGENTS = ['threepio', 'navigator', 'pilot', 'mechanic'];

export const DEFAULTS = {
  base_branch: null,
  // true when origin is on GitLab, GitHub or another site with merge requests. null works it out from the URL.
  site: null,
  // The project on the site, such as "group/app". Site calls name it, so the model does not have to work it out.
  project: null,
  // true when every push runs a pipeline. null works it out from .gitlab-ci.yml or .github/workflows.
  pipeline: null,
  label: 'kessel',
  // Paths where a change always takes the full lane, whatever the navigator picked: ["migrations/**", "src/billing/**"].
  full_paths: [],
  // Other repositories a ticket here may also change, by name: { "backend": "../backend" }.
  repos: {},
  max_parallel: 3,
  max_parsecs: 3,
  check_timeout_seconds: 600,
  ports: { base: 5100, step: 10 },
  red: {
    pattern: null,
    crash_exit_codes: [126, 127],
    crash_patterns: ['command not found', 'Permission denied'],
  },
  watch: {
    // Seconds between pipeline checks, one per check, the last repeating.
    ci_seconds: [60, 120, 300],
    // Minutes after a push before a missing pipeline sends the run to a person.
    pipeline_start_minutes: 15,
    // Minutes between checks for review comments on a merge-ready run. 0 stops watching at merge-ready.
    comments_minutes: 10,
  },
  prices_usd_per_mtok: {
    'claude-fable-5-2': { input: 10.0, output: 50.0, cache_write: 12.5, cache_read: 0.25 },
    'claude-opus-5-5': { input: 4.0, output: 20.0, cache_write: 5.0, cache_read: 0.2 },
    'claude-sonnet-5-5': { input: 2.0, output: 10.0, cache_write: 2.5, cache_read: 0.2 },
    'claude-haiku-5-5': { input: 0.1, output: 0.5, cache_write: 0.125, cache_read: 0.01 },
  },
};

// Used when ~/.kessel/models.json has no entry for the agent. `inherit` runs the agent on the chat's model.
export const DEFAULT_MODELS = {
  'claude-code': { threepio: 'sonnet', navigator: 'opus', pilot: 'sonnet', mechanic: 'sonnet' },
};

// The keys `kessel init` writes into a new .kessel/config.json for people to edit.
export const STARTER_KEYS = ['base_branch', 'project', 'label', 'repos', 'full_paths', 'max_parallel', 'max_parsecs', 'red'];

export const kesselHome = () => process.env.KESSEL_HOME ?? path.join(os.homedir(), '.kessel');

// The assistant running kessel. Its session hook names it in KESSEL_HOST; the rest is a fallback.
// Copilot comes first because a Copilot session started from a Claude Code terminal inherits CLAUDECODE.
export function host() {
  const env = process.env;
  if (env.KESSEL_HOST) return env.KESSEL_HOST;
  if (env.COPILOT_CLI || env.COPILOT_PLUGIN_ROOT) return 'copilot';
  if (env.CLAUDECODE) return 'claude-code';
  if (env.TERM_PROGRAM === 'vscode' || env.VSCODE_PID) return 'copilot';
  return 'other';
}

// Which tool does each site job, for this host. /kessel:setup writes it after trying a read.
export const siteFile = () => path.join(kesselHome(), `site-${host()}.json`);
export const SITE_JOBS = ['read_ticket', 'list_tickets', 'create_ticket', 'comment_ticket', 'open_mr', 'update_mr', 'read_mr', 'retry_job', 'reply_thread'];

export function siteProfile() {
  const file = siteFile();
  const p = readJson(file, file);
  return { tools: p.tools ?? {}, notes: p.notes ?? '' };
}

// `kessel site read_mr=get_merge_request notes="..."`: records which tool does each job.
export function setSite(pairs) {
  const p = siteProfile();
  for (const pair of pairs) {
    const at = pair.indexOf('=');
    const [job, tool] = [pair.slice(0, at), pair.slice(at + 1)];
    if (job === 'notes') p.notes = tool;
    else if (SITE_JOBS.includes(job) && tool) p.tools[job] = tool;
    else throw new KesselError(`expected job=tool with job one of ${SITE_JOBS.join(', ')} or notes, got "${pair}"`);
  }
  fs.mkdirSync(kesselHome(), { recursive: true });
  fs.writeFileSync(siteFile(), JSON.stringify(p, null, 2) + '\n');
}

export function siteReport() {
  const p = siteProfile();
  const missing = SITE_JOBS.filter((j) => !p.tools[j]);
  return [
    `file: ${siteFile()}`,
    ...SITE_JOBS.map((j) => `${j.padEnd(15)}${p.tools[j] ?? '-'}`),
    ...(p.notes ? [`notes: ${p.notes}`] : []),
    ...(missing.length ? [`${missing.length} job(s) have no tool yet; runs will find one each time. /kessel:setup records them.`] : []),
  ].join('\n');
}
const modelsFile = () => path.join(kesselHome(), 'models.json');

function readJson(file, what) {
  if (!fs.existsSync(file)) return {};
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    throw new KesselError(`${what} is not valid JSON: ${e.message}`);
  }
}

// The model each agent runs on for this host.
export function models() {
  const mine = readJson(modelsFile(), modelsFile())[host()] ?? {};
  return Object.fromEntries(AGENTS.map((a) => [a, mine[a] ?? DEFAULT_MODELS[host()]?.[a] ?? 'inherit']));
}

export function setModels(pairs) {
  const all = readJson(modelsFile(), modelsFile());
  const mine = (all[host()] ??= {});
  const list = host() === 'copilot' ? copilotModels() : [];
  for (const pair of pairs) {
    const at = pair.indexOf('=');
    const [agent, model] = [pair.slice(0, at), pair.slice(at + 1).trim()];
    if (!AGENTS.includes(agent) || !model) throw new KesselError(`expected agent=model with agent one of ${AGENTS.join(', ')}, got "${pair}"`);
    mine[agent] = list.length ? copilotModelId(model, list) : model;
  }
  fs.mkdirSync(kesselHome(), { recursive: true });
  fs.writeFileSync(modelsFile(), JSON.stringify(all, null, 2) + '\n');
  if (host() === 'copilot') syncCopilotAgents(models());
}

// The name to spawn an agent by. Copilot spawns the agent files kessel writes, which carry the model.
let synced = false;
export function agentName(agent) {
  if (host() !== 'copilot') return `kessel:${agent}`;
  if (!synced) syncCopilotAgents(models());
  synced = true;
  return copilotAgent(agent);
}

export function modelsReport() {
  const m = models();
  const out = [`host: ${host()}`, `file: ${modelsFile()}`, ...AGENTS.map((a) => `${a.padEnd(10)}${m[a]}`)];
  if (host() === 'copilot') {
    syncCopilotAgents(m);
    const list = copilotModels();
    out.push(
      `Copilot runs agents ${AGENTS.map(copilotAgent).join(', ')} from ~/.copilot/agents; kessel keeps their models in step.`,
      list.length ? `Models this Copilot plan offers (from VS Code): ${list.map((x) => `${x.id} (${x.label})`).join(', ')}` : 'VS Code\'s model list was not found. List the models your Copilot offers and use their ids.',
    );
  }
  return out.join('\n');
}

function merge(base, over) {
  if (Array.isArray(base) || typeof base !== 'object' || base === null) return over ?? base;
  const out = { ...base };
  for (const [k, v] of Object.entries(over ?? {})) {
    out[k] = typeof v === 'object' && v !== null && !Array.isArray(v) ? merge(base[k] ?? {}, v) : v;
  }
  return out;
}

// The main checkout, even when called from inside a run's worktree.
export function findRoot(cwd = process.cwd()) {
  const r = tryGit(cwd, 'rev-parse', '--path-format=absolute', '--git-common-dir');
  if (r.code !== 0) throw new KesselError('not inside a git repository');
  return path.dirname(r.stdout.trim());
}

export function paths(root) {
  const k = path.join(root, '.kessel');
  return {
    kessel: k,
    config: path.join(k, 'config.json'),
    verify: path.join(k, 'verify'),
    knownFailing: path.join(k, 'known-failing'),
    lessons: path.join(k, 'lessons.md'),
    runs: path.join(k, 'runs'),
    worktrees: path.join(k, 'worktrees'),
    intake: path.join(k, 'intake'),
    tickets: path.join(k, 'tickets'),
    dashboard: path.join(k, 'dashboard.html'),
  };
}

export function loadConfig(root) {
  return merge(DEFAULTS, readJson(paths(root).config, '.kessel/config.json'));
}

export function originUrl(root) {
  const r = tryGit(root, 'remote', 'get-url', 'origin');
  return r.code === 0 ? r.stdout.trim() : null;
}

// A site has merge requests and pipelines. A bare repository on disk does not.
export function hasSite(root, cfg) {
  const url = originUrl(root);
  if (!url) return false;
  if (cfg.site !== null) return cfg.site;
  return !url.startsWith('/') && !url.startsWith('file:') && !url.startsWith('.');
}

export function baseBranch(root, cfg) {
  if (cfg.base_branch) return cfg.base_branch;
  const r = tryGit(root, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD');
  if (r.code === 0) return r.stdout.trim().replace(/^origin\//, '');
  for (const b of ['main', 'master']) {
    if (tryGit(root, 'rev-parse', '--verify', '--quiet', b).code === 0) return b;
  }
  const head = tryGit(root, 'symbolic-ref', '--short', 'HEAD');
  return head.code === 0 ? head.stdout.trim() : 'main';
}

// Whether a push to this repository runs a pipeline. Without one, a run is merge-ready once it is pushed.
export function hasPipeline(root, cfg) {
  if (cfg.pipeline !== null) return cfg.pipeline;
  const workflows = path.join(root, '.github', 'workflows');
  return fs.existsSync(path.join(root, '.gitlab-ci.yml')) || (fs.existsSync(workflows) && fs.readdirSync(workflows).length > 0);
}
