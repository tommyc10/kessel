// Kessel on GitHub Copilot (VS Code agent mode and the CLI) next to Claude Code: one plugin, both hosts.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { ENV, makeRepo, startTicket, writeManifest } from './helpers.mjs';

const ROOT = new URL('..', import.meta.url).pathname;
const BIN = path.join(ROOT, 'bin/kessel.mjs');
const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kessel-host-')));
const json = (file) => JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8'));

// A Copilot host with its own ~/.copilot and a VS Code state file that lists two models.
function copilotEnv() {
  const home = tmp();
  const state = path.join(home, 'state.vscdb');
  const db = new DatabaseSync(state);
  db.exec('create table ItemTable (key text unique on conflict replace, value blob)');
  const models = { paid: { 'claude-opus-5.5': { id: 'claude-opus-5.5', label: 'Claude Opus 5.5' }, 'claude-sonnet-5.5': { id: 'claude-sonnet-5.5', label: 'Claude Sonnet 5.5' } } };
  db.prepare('insert into ItemTable values (?, ?)').run('chat.modelsControl', JSON.stringify(models));
  db.close();
  fs.mkdirSync(path.join(home, 'copilot'), { recursive: true });
  fs.writeFileSync(path.join(home, 'copilot/settings.json'), JSON.stringify({ theme: 'dark', subagents: { agents: { other: { model: 'x' } } } }));
  return { ...ENV, KESSEL_HOME: path.join(home, 'kessel'), KESSEL_HOST: 'copilot', COPILOT_HOME: path.join(home, 'copilot'), KESSEL_VSCODE_STATE: state };
}

const kesselIn = (cwd, args, env, input) => {
  const r = spawnSync('node', [BIN, ...args], { cwd, env, input, encoding: 'utf8' });
  return { code: r.status, out: r.stdout + r.stderr };
};

test('one version across both plugin manifests, the marketplace and package.json', () => {
  const v = json('plugin.json').version;
  assert.equal(json('.claude-plugin/plugin.json').version, v);
  assert.equal(json('.claude-plugin/marketplace.json').plugins[0].version, v);
  assert.equal(json('package.json').version, v);
  assert.equal(json('plugin.json').name, json('.claude-plugin/plugin.json').name);
});

test('on Copilot, kessel models writes an agent file per agent and spawns those', () => {
  const env = copilotEnv();
  const { repo } = makeRepo();
  const set = kesselIn(repo, ['models', 'navigator=Claude Opus 5.5', 'pilot=claude-sonnet-5.5'], env);
  assert.equal(set.code, 0, set.out);
  assert.match(set.out, /host: copilot/);
  assert.match(set.out, /navigator\s+claude-opus-5\.5/, 'a picker label is stored as its id');
  assert.match(set.out, /Models this Copilot plan offers \(from VS Code\): claude-opus-5\.5 \(Claude Opus 5\.5\)/);

  const agents = path.join(env.COPILOT_HOME, 'agents');
  const pilot = fs.readFileSync(path.join(agents, 'kessel-pilot.agent.md'), 'utf8');
  assert.match(pilot, /^---\nname: kessel-pilot\ndescription: "Kessel pilot\./);
  assert.match(pilot, /\nmodel: \[claude-sonnet-5\.5, "Claude Sonnet 5\.5 \(copilot\)"\]\nmodel-policy: required\n/);
  assert.match(pilot, /You are kessel's pilot\./);
  assert.doesNotMatch(fs.readFileSync(path.join(agents, 'kessel-threepio.agent.md'), 'utf8'), /\nmodel:/, 'inherit leaves the model to Copilot');

  const settings = JSON.parse(fs.readFileSync(path.join(env.COPILOT_HOME, 'settings.json'), 'utf8'));
  assert.equal(settings.theme, 'dark', 'other settings are left alone');
  assert.deepEqual(settings.subagents.agents, { other: { model: 'x' }, 'kessel-navigator': { model: 'claude-opus-5.5' }, 'kessel-pilot': { model: 'claude-sonnet-5.5' } });

  kesselIn(repo, ['models', 'pilot=inherit'], env);
  assert.equal(JSON.parse(fs.readFileSync(path.join(env.COPILOT_HOME, 'settings.json'), 'utf8')).subagents.agents['kessel-pilot'], undefined);

  fs.mkdirSync(path.join(repo, 'tickets'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'tickets/t.md'), '# Add a subtract function\n\nsubtract(a, b) returns a - b.\n');
  const started = JSON.parse(kesselIn(repo, ['start', 'tickets/t.md', '--json'], env).out);
  assert.equal(started.actions[0].agent, 'kessel-navigator');
  assert.equal(started.actions[0].model, 'claude-opus-5.5');
});

test('outside Claude Code a wait returns within its cap and says how long is left', () => {
  const { repo } = makeRepo();
  const { id } = startTicket(repo);
  writeManifest(repo, id);
  const t = Date.now();
  const res = kesselIn(repo, ['wait', id, '30', '--json'], { ...ENV, KESSEL_HOST: 'copilot', KESSEL_WAIT_MAX: '1', COPILOT_HOME: tmp(), KESSEL_VSCODE_STATE: '/nowhere' });
  assert.equal(res.code, 0, res.out);
  assert.ok(Date.now() - t < 10000);
  assert.deepEqual(JSON.parse(res.out).actions, [{ type: 'wait', seconds: 29, reason: 'still waiting' }]);
});

test('guard: Copilot and VS Code calls are read too', () => {
  const hook = path.join(ROOT, 'hooks/guard.mjs');
  const call = (event) => spawnSync('node', [hook], { input: JSON.stringify(event), encoding: 'utf8' });
  const denied = call({ toolName: 'bash', toolArgs: JSON.stringify({ command: 'git push origin HEAD' }), agentType: 'kessel-pilot' });
  assert.equal(denied.status, 2);
  assert.equal(JSON.parse(denied.stdout).permissionDecision, 'deny');
  assert.equal(call({ tool_name: 'run_in_terminal', tool_input: { command: 'cd /r/.kessel/worktrees/001-x && glab mr merge 7' } }).status, 2, 'VS Code: the worktree marks a kessel agent');
  assert.equal(call({ tool_name: 'run_in_terminal', tool_input: { command: 'git push' } }).status, 0, "the user's own push");
  assert.equal(call({ tool_name: 'gitlab-create_merge_request', agent_type: 'kessel-pilot' }).status, 2, 'Copilot CLI MCP name');
  assert.equal(call({ tool_name: 'mcp_gitlab_create_merge_request_note', cwd: '/r/.kessel/worktrees/001-x' }).status, 2, 'VS Code MCP name');
  assert.equal(call({ tool_name: 'mcp_gitlab_get_merge_request', agent_type: 'kessel-mechanic' }).status, 0, 'reading is fine');
  assert.equal(call({ tool_name: 'create_file', agent_type: 'kessel-pilot', tool_input: { filePath: '/r/x.js' } }).status, 0, 'built-in file tools are not site writes');
});

test('the session hook names the kessel CLI in a kessel repository, in each host format', () => {
  const hook = path.join(ROOT, 'hooks/session.mjs');
  const { repo } = makeRepo();
  const run = (args, cwd, env = ENV) => spawnSync('node', [hook, ...args], { input: JSON.stringify({ cwd }), env, encoding: 'utf8' });
  const claude = JSON.parse(run([], repo).stdout);
  assert.equal(claude.hookSpecificOutput.hookEventName, 'SessionStart');
  assert.match(claude.hookSpecificOutput.additionalContext, new RegExp(`node "${BIN.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}"`));
  const env = copilotEnv();
  const copilot = JSON.parse(run(['copilot'], repo, env).stdout);
  assert.match(copilot.additionalContext, /This repository uses kessel/);
  assert.ok(fs.existsSync(path.join(env.COPILOT_HOME, 'agents/kessel-mechanic.agent.md')), 'it keeps the agent files in step');
  assert.equal(run([], tmp()).stdout, '', 'silent elsewhere');
});
