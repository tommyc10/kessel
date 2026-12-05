import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// GitHub Copilot (VS Code agent mode, the Copilot CLI) picks a subagent's model from its agent file,
// not from the spawn call. So kessel writes one agent file per agent into ~/.copilot/agents, named
// kessel-<agent>, with the model from `kessel models`, and spawns those. VS Code and the CLI both read it.

const PLUGIN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const copilotHome = () => process.env.COPILOT_HOME ?? path.join(os.homedir(), '.copilot');
export const copilotAgent = (agent) => `kessel-${agent}`;

function vscodeStateFiles() {
  if (process.env.KESSEL_VSCODE_STATE) return [process.env.KESSEL_VSCODE_STATE];
  const base =
    process.platform === 'win32' ? process.env.APPDATA ?? path.join(os.homedir(), 'AppData', 'Roaming')
    : process.platform === 'darwin' ? path.join(os.homedir(), 'Library', 'Application Support')
    : process.env.XDG_CONFIG_HOME ?? path.join(os.homedir(), '.config');
  return ['Code', 'Code - Insiders'].map((app) => path.join(base, app, 'User', 'globalStorage', 'state.vscdb')).filter((f) => fs.existsSync(f));
}

function readState(file, keys) {
  // node:sqlite ships with Node 22.5+ and warns that it is experimental; the warning is noise here.
  const emit = process.emitWarning;
  process.emitWarning = (w, ...rest) => (/SQLite/i.test(String(w)) ? undefined : emit.call(process, w, ...rest));
  try {
    const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
    const db = new DatabaseSync(file, { readOnly: true });
    const get = db.prepare('select value from ItemTable where key = ?');
    const out = Object.fromEntries(keys.map((k) => [k, get.get(k)?.value]));
    db.close();
    return out;
  } finally {
    process.emitWarning = emit;
  }
}

// The models this Copilot plan offers, as VS Code's model picker lists them: [{ id, label }].
// Empty when VS Code is not installed or its state cannot be read.
export function copilotModels() {
  for (const file of vscodeStateFiles()) {
    try {
      const s = readState(file, ['chat.modelsControl', 'extensionsAssignmentFilterProvider.copilotSku']);
      const plans = JSON.parse(s['chat.modelsControl'] || '{}');
      const plan = /free/i.test(s['extensionsAssignmentFilterProvider.copilotSku'] || '') ? 'free' : 'paid';
      const list = Object.values(plans[plan] ?? plans.paid ?? plans.free ?? {}).filter((m) => m?.id && m.id !== 'auto');
      if (list.length) return list.map((m) => ({ id: m.id, label: m.label ?? m.id }));
    } catch {
      // Unreadable state: fall through to the next file.
    }
  }
  return [];
}

// "Claude Sonnet 5.5" or "claude-sonnet-5.5" both name claude-sonnet-5.5.
export function copilotModelId(value, list = copilotModels()) {
  const m = list.find((x) => x.id === value || x.label.toLowerCase() === value.toLowerCase());
  return m?.id ?? value;
}

const frontmatter = (text) => text.match(/^---\n([\s\S]*?)\n---\n/);

// The agent file for one kessel agent. VS Code's chat matches "Name (copilot)" and the CLI matches ids,
// so the model line lists both. model-policy: required stops the parent's model winning.
export function agentFileText(agent, model, list = []) {
  const shipped = fs.readFileSync(path.join(PLUGIN, 'agents', `${agent}.md`), 'utf8');
  const description = frontmatter(shipped)[1].match(/^description:\s*(.*)$/m)[1];
  const body = shipped.slice(frontmatter(shipped)[0].length);
  const label = list.find((m) => m.id === model)?.label;
  const front = ['---', `name: ${copilotAgent(agent)}`, `description: ${description}`];
  if (model && model !== 'inherit') front.push(`model: ${label ? `[${model}, "${label} (copilot)"]` : model}`, 'model-policy: required');
  front.push('user-invocable: false', '---');
  return `${front.join('\n')}\n${body}`;
}

function settings() {
  const file = path.join(copilotHome(), 'settings.json');
  if (!fs.existsSync(file)) return { file, value: {} };
  try {
    return { file, value: JSON.parse(fs.readFileSync(file, 'utf8') || '{}') };
  } catch {
    return { file, value: null };
  }
}

// Writes ~/.copilot/agents/kessel-<agent>.agent.md for every agent, and the model into Copilot's
// settings.json, which outranks the agent file. Touches no other agent or setting. Returns the files it changed.
export function syncCopilotAgents(models) {
  const list = copilotModels();
  const dir = path.join(copilotHome(), 'agents');
  fs.mkdirSync(dir, { recursive: true });
  const changed = [];
  for (const [agent, model] of Object.entries(models)) {
    const file = path.join(dir, `${copilotAgent(agent)}.agent.md`);
    const text = agentFileText(agent, model, list);
    if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== text) {
      fs.writeFileSync(file, text);
      changed.push(file);
    }
  }
  const s = settings();
  if (s.value) {
    const agents = { ...(s.value.subagents?.agents ?? {}) };
    let dirty = false;
    for (const [agent, model] of Object.entries(models)) {
      const id = copilotAgent(agent);
      const want = model && model !== 'inherit' ? model : undefined;
      if (agents[id]?.model === want) continue;
      const { model: _old, ...rest } = agents[id] ?? {};
      if (want) agents[id] = { ...rest, model: want };
      else if (Object.keys(rest).length) agents[id] = rest;
      else delete agents[id];
      dirty = true;
    }
    if (dirty) {
      s.value.subagents = { ...(s.value.subagents ?? {}), agents };
      fs.writeFileSync(s.file, JSON.stringify(s.value, null, 2) + '\n');
      changed.push(s.file);
    }
  }
  return changed;
}
