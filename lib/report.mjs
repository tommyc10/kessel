import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { list } from './state.mjs';

// API-equivalent cost of a run's agents, from Claude Code's subagent transcripts.
// Every kessel prompt names the run folder, which is how a transcript is matched to a run.
export function cost(ctx, r) {
  const slugDir = path.join(os.homedir(), '.claude', 'projects', ctx.root.replace(/[/.]/g, '-'));
  if (!fs.existsSync(slugDir)) return null;
  const marker = `Run folder: ${path.join(ctx.paths.runs, r.id)}/`;
  const seen = new Set();
  let usd = 0;
  let found = false;
  for (const session of fs.readdirSync(slugDir)) {
    const sub = path.join(slugDir, session, 'subagents');
    if (!fs.existsSync(sub)) continue;
    for (const f of fs.readdirSync(sub).filter((x) => x.endsWith('.jsonl'))) {
      const text = fs.readFileSync(path.join(sub, f), 'utf8');
      if (!text.includes(marker)) continue;
      found = true;
      for (const line of text.split('\n')) {
        if (!line.includes('"usage"')) continue;
        let msg;
        try {
          msg = JSON.parse(line).message;
        } catch {
          continue;
        }
        if (!msg?.usage || seen.has(msg.id)) continue;
        seen.add(msg.id);
        const p = ctx.cfg.prices_usd_per_mtok[msg.model];
        if (!p) continue;
        const u = msg.usage;
        usd +=
          ((u.input_tokens ?? 0) * p.input +
            (u.output_tokens ?? 0) * p.output +
            (u.cache_creation_input_tokens ?? 0) * p.cache_write +
            (u.cache_read_input_tokens ?? 0) * p.cache_read) /
          1e6;
      }
    }
  }
  return found ? Math.round(usd * 100) / 100 : null;
}

const age = (iso) => {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  return m < 60 ? `${m}m` : m < 1440 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d`;
};

export function rows(ctx) {
  return list(ctx.paths.runs).map((r) => ({
    id: r.id,
    title: r.title,
    stage: r.stage,
    parsec: `${r.parsec}/${r.parsec_limit}`,
    lane: r.lane ?? '-',
    pr: r.repos.filter((x) => x.pr).map((x) => x.pr.url).join(' ') || '-',
    cost: cost(ctx, r),
    updated: age(r.updated),
    note: r.history.at(-1)?.note ?? '',
    ticket: r.ticket,
    history: r.history,
    lenses: r.lenses,
    human_checks: r.human_checks,
  }));
}

export function statusTable(ctx) {
  const rs = rows(ctx);
  if (!rs.length) return 'No runs yet. Start one with `kessel start <ticket>`.';
  const cols = ['id', 'stage', 'parsec', 'lane', 'pr', 'cost', 'updated', 'note'];
  const cells = rs.map((r) => cols.map((c) => (c === 'cost' ? (r.cost == null ? '-' : `$${r.cost.toFixed(2)}`) : String(r[c]))));
  const width = cols.map((c, i) => Math.min(48, Math.max(c.length, ...cells.map((row) => row[i].length))));
  const fmt = (row) => row.map((v, i) => (v.length > width[i] ? v.slice(0, width[i] - 1) + '…' : v.padEnd(width[i]))).join('  ').trimEnd();
  return [fmt(cols.map((c) => c.toUpperCase())), ...cells.map(fmt)].join('\n');
}

export function dashboard(ctx) {
  const data = JSON.stringify(rows(ctx)).replace(/</g, '\\u003c');
  const template = fs.readFileSync(new URL('../dashboard/template.html', import.meta.url), 'utf8');
  fs.writeFileSync(ctx.paths.dashboard, template.replace('__KESSEL_DATA__', data).replace('__KESSEL_REPO__', path.basename(ctx.root)));
  return ctx.paths.dashboard;
}
