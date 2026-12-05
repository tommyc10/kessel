#!/usr/bin/env node
// SessionStart hook, for Claude Code and Copilot alike. In a repository set up for kessel it tells the
// session where the kessel CLI is. On Copilot it also keeps kessel's agent files in step with
// `kessel models`. A hook must never break a session, so every failure exits 0 and says nothing.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const BIN = path.join(ROOT, 'bin', 'kessel.mjs');
const copilot = Boolean(process.env.COPILOT_PLUGIN_ROOT || process.env.COPILOT_CLI || process.argv[2] === 'copilot');

function kesselRepo(dir) {
  for (let d = path.resolve(dir); ; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, '.kessel', 'config.json'))) return d;
    if (fs.existsSync(path.join(d, '.git')) || path.dirname(d) === d) return null;
  }
}

try {
  let event = {};
  try {
    event = JSON.parse(fs.readFileSync(0, 'utf8') || '{}');
  } catch {}
  if (copilot) {
    process.env.KESSEL_HOST ??= 'copilot';
    const { agentName } = await import('../lib/config.mjs');
    agentName('pilot');
  }
  const repo = kesselRepo(event.cwd ?? process.cwd());
  if (repo) {
    const text = `This repository uses kessel (ticket in, merge-ready merge request out). Its CLI is \`node "${BIN}"\`; the kessel skills (run, intake, setup) say how to drive it.`;
    const out = copilot ? { additionalContext: text } : { hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: text } };
    process.stdout.write(JSON.stringify(out) + '\n');
  }
} catch {}
process.exit(0);
