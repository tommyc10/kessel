#!/usr/bin/env node
// PreToolUse guard. Kessel's agents may read GitLab, GitHub and the rest, but never push, merge or write there.
// The main chat still opens merge requests when kessel asks, and `kessel ship` pushes from its own process.
import fs from 'node:fs';

const SHELL = [
  /\bgit\b[^|;&]*\bpush\b/,
  /\bgh\s+(pr|issue)\s+(create|merge|ready|comment|review|edit|close|reopen)\b/,
  /\bgh\s+api\b[^|;&]*\/merges?\b/,
  /\bglab\s+(mr|issue)\s+(create|merge|note|update|approve|close|reopen)\b/,
];

// An MCP tool writes to a site when its first verb is a write and it names a site thing: create_merge_request,
// merge_pull_request, add_issue_comment. get_merge_request and list_pipelines only read.
const READ = new Set(['get', 'list', 'search', 'read', 'view', 'fetch', 'show', 'find', 'describe', 'download', 'query']);
const WRITE = new Set(['create', 'update', 'delete', 'merge', 'push', 'approve', 'post', 'add', 'remove', 'edit', 'close', 'reopen', 'retry', 'cancel', 'play', 'resolve', 'submit', 'upload', 'write', 'publish', 'set', 'assign', 'fork', 'rebase', 'revert']);
const SITE = new Set(['merge', 'mr', 'pull', 'pr', 'request', 'issue', 'comment', 'note', 'discussion', 'review', 'branch', 'commit', 'file', 'release', 'tag', 'label', 'pipeline', 'job', 'push', 'wiki', 'milestone']);

function writesToSite(name) {
  const words = name.split(/[_\-.]|(?=[A-Z])/).map((w) => w.toLowerCase().replace(/s$/, '')).filter(Boolean);
  const verb = words.find((w) => READ.has(w) || WRITE.has(w));
  return WRITE.has(verb) && words.some((w) => SITE.has(w));
}

let event;
try {
  event = JSON.parse(fs.readFileSync(0, 'utf8'));
} catch {
  process.exit(0);
}

// Claude Code and Copilot's Claude-style hooks send tool_name and tool_input. Copilot's own format
// sends toolName and toolArgs, sometimes as a JSON string.
const tool = String(event?.tool_name ?? event?.toolName ?? '');
let input = event?.tool_input ?? event?.toolArgs ?? {};
if (typeof input === 'string') {
  try {
    input = JSON.parse(input);
  } catch {
    input = { command: input };
  }
}
const command = typeof input?.command === 'string' ? input.command : '';
const cwd = String(event?.cwd ?? '');

// Claude Code names a plugin's agents kessel:<agent>; on Copilot kessel spawns its own kessel-<agent> files.
// VS Code does not say which agent is calling, so there the worktree path is what marks a kessel agent.
const kesselAgent = /^kessel[:-]/.test(String(event?.agent_type ?? event?.agentType ?? event?.agent_name ?? ''));
const inWorktree = /\.kessel\/worktrees\//.test(command) || /\.kessel\/worktrees\//.test(cwd);

// MCP tools are mcp__server__tool in Claude Code, server-tool in the Copilot CLI and mcp_server_tool in VS Code.
function mcpTool(name) {
  if (name.startsWith('mcp__')) return name.split('__').slice(2).join('_');
  if (name.startsWith('mcp_')) return name.slice(4);
  if (name.includes('-') || name.includes('/')) return name;
  return null;
}

function blocked() {
  if (command) return (kesselAgent || inWorktree) && SHELL.some((re) => re.test(command));
  const mcp = mcpTool(tool);
  if (mcp && (kesselAgent || inWorktree)) return writesToSite(mcp);
  return false;
}

if (blocked()) {
  const reason = 'kessel: agents do not push, merge or write to GitLab or GitHub. Commit your work and finish; kessel ships it.';
  process.stdout.write(
    JSON.stringify({ permissionDecision: 'deny', permissionDecisionReason: reason, hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } }) + '\n',
  );
  process.stderr.write(reason + '\n');
  process.exit(2);
}
