import fs from 'node:fs';
import path from 'node:path';
import { DEFAULTS, STARTER_KEYS, baseBranch, hasPipeline, hasSite, loadConfig, modelsReport, originUrl, paths, siteReport } from './config.mjs';
import { runVerify } from './checks.mjs';
import { parseDrafts } from './docs.mjs';
import { ensureIgnore, workspace } from './repos.mjs';
import { tryGit } from './sh.mjs';

// Creates .kessel/ with its .gitignore, a starter config and known-failing. Never overwrites.
export function init(ctx) {
  const made = [];
  if (ensureIgnore(ctx.root)) made.push('.kessel/.gitignore');
  if (!fs.existsSync(ctx.paths.config)) {
    const starter = Object.fromEntries(STARTER_KEYS.map((k) => [k, DEFAULTS[k]]));
    fs.writeFileSync(ctx.paths.config, JSON.stringify(starter, null, 2) + '\n');
    made.push('.kessel/config.json');
  }
  if (!fs.existsSync(ctx.paths.knownFailing)) {
    fs.writeFileSync(ctx.paths.knownFailing, '# Tests that already fail on the base, one per line. Kessel never uses them as checks.\n');
    made.push('.kessel/known-failing');
  }
  return made;
}

export function doctor(ctx) {
  const out = [];
  let anySite = false;
  const line = (ok, text, fix = '') => out.push(`${ok ? 'OK  ' : 'FAIL'} ${text}${!ok && fix ? `: ${fix}` : ''}`);
  for (const w of workspace(ctx)) {
    const p = paths(w.root);
    const label = w.root === ctx.root ? `${w.name} (home)` : w.name;
    if (!fs.existsSync(w.root)) {
      line(false, `${label}: ${w.root} exists`, 'fix the path under "repos" in .kessel/config.json');
      continue;
    }
    line(fs.existsSync(p.verify), `${label}: .kessel/verify exists`, `run /kessel:setup in ${w.root}`);
    if (fs.existsSync(p.verify)) {
      const v = runVerify(ctx, { id: 'doctor', port: ctx.cfg.ports.base }, { root: w.root }, w.root);
      line(v.code === 0, `${label}: .kessel/verify passes on this checkout (exit ${v.code}, ${v.seconds}s)`, 'a failing base blocks every run');
    }
    const cfg = loadConfig(w.root);
    const url = originUrl(w.root);
    const site = hasSite(w.root, cfg);
    anySite ||= site;
    line(true, `${label}: base ${baseBranch(w.root, cfg)}; ${url ? `origin ${url}${site ? '' : ' (no merge requests: kessel pushes the branch and stops)'}` : 'no origin: branches stay local'}`);
    if (site) {
      line(Boolean(cfg.project), `${label}: project ${cfg.project ?? 'not set'}`, 'set "project" in .kessel/config.json, such as "group/app"');
      line(true, `${label}: ${hasPipeline(w.root, cfg) ? 'every push runs a pipeline; kessel waits for it' : 'no pipeline; a pushed run is merge-ready'}`);
    }
  }
  const wt = tryGit(ctx.root, 'config', '--get', 'extensions.worktreeConfig').stdout.trim();
  line(true, `extensions.worktreeConfig: ${wt || 'unset (kessel sets it on the first run)'}`);
  out.push('', 'Models', modelsReport());
  if (anySite) out.push('', 'Site tools', siteReport());
  return out.join('\n');
}

// Writes drafts as ticket files, for repositories with no site to file them on.
export function fileTickets(ctx, draftsPath) {
  const drafts = parseDrafts(fs.readFileSync(path.resolve(draftsPath), 'utf8'));
  if (!drafts.length) return 'No "## Ticket:" sections in that file.';
  fs.mkdirSync(ctx.paths.tickets, { recursive: true });
  return drafts
    .map((d) => {
      const n = fs.readdirSync(ctx.paths.tickets).length + 1;
      const file = path.join(ctx.paths.tickets, `${String(n).padStart(3, '0')}-${d.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40)}.md`);
      fs.writeFileSync(file, `# ${d.title}\n\n${d.body}\n`);
      return `Wrote ${path.relative(ctx.root, file)}: ${d.title}`;
    })
    .join('\n');
}

// Adds one line to .kessel/lessons.md, which the navigator, pilot and mechanic read on every run.
export function learn(ctx, text, from) {
  const lesson = text.trim().replace(/\s+/g, ' ');
  if (!lesson) return 'Nothing to learn.';
  if (!fs.existsSync(ctx.paths.lessons)) {
    fs.writeFileSync(ctx.paths.lessons, '# Lessons\n\nWhat past runs taught. The navigator, pilot and mechanic read this on every run. Edit freely.\n\n');
  }
  fs.appendFileSync(ctx.paths.lessons, `- ${lesson}${from ? ` (from ${from})` : ''}\n`);
  return `Added to .kessel/lessons.md. Commit it when you are happy with it.`;
}
