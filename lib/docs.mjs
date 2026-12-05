// Parsers for the files agents write. Each format is defined in the agent's own file under agents/.

const header = (text, key) => text.match(new RegExp(`^${key}:\\s*(.+)$`, 'm'))?.[1].trim();

export function section(text, name) {
  const m = text.match(new RegExp(`^## ${name}\\s*$([\\s\\S]*?)(?=^## |(?![\\s\\S]))`, 'mi'));
  return m ? m[1].trim() : '';
}

const bullets = (text) =>
  text
    .split('\n')
    .map((l) => l.match(/^\s*[-*]\s+(.+)$/)?.[1].trim())
    .filter(Boolean)
    .map((s) => s.replace(/^`(.+)`$/, '$1'));

// test and command checks must fail on the base. existing checks must pass before and after. manual goes to a person.
export const EVIDENCE = ['test', 'command', 'existing', 'manual'];
export const RED_FIRST = ['test', 'command'];
export const LANES = ['quick', 'full', 'spike'];
export const SURFACES = ['ui', 'security'];

export function parseManifest(text) {
  const surfaces = (header(text, 'SURFACES') ?? 'none')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s && s !== 'none');
  const criteria = [];
  for (const line of section(text, 'Criteria').split('\n')) {
    const m = line.match(/^\s*-\s+(AC-\d+)\s+\((\w+)\)\s+(?:\[([\w.-]+)\]\s+)?(.+?)(?::\s*`([^`]+)`)?\s*$/);
    if (m) criteria.push({ id: m[1], kind: m[2], repo: m[3] ?? null, text: m[4], cmd: m[5] ?? null });
  }
  return {
    decision: header(text, 'DECISION'),
    lane: header(text, 'LANE'),
    surfaces,
    criteria,
    checkFiles: bullets(section(text, 'Check files')),
    touches: bullets(section(text, 'Touches')),
    summary: section(text, 'Summary'),
    scope: section(text, 'Scope'),
    why: section(text, 'Why'),
    questions: section(text, 'Questions'),
  };
}

// Returns a list of problems. An empty list means the manifest can be flown.
// `repos` names the repositories in the workspace; `fileExists(ref)` looks a check file up in its worktree.
export function manifestProblems(m, { repos, fileExists }) {
  const p = [];
  if (!['ACCEPT', 'NEEDS-INFO', 'REJECT'].includes(m.decision)) p.push('DECISION must be ACCEPT, NEEDS-INFO or REJECT');
  if (m.decision !== 'ACCEPT') return p;
  if (!LANES.includes(m.lane)) p.push(`LANE must be one of ${LANES.join(', ')}`);
  for (const s of m.surfaces) if (!SURFACES.includes(s)) p.push(`unknown surface "${s}"`);
  if (m.lane === 'spike') {
    if (!m.scope) p.push('a spike needs the question to answer under ## Scope');
    return p;
  }
  if (!m.criteria.length) p.push('no criteria found under ## Criteria');
  for (const c of m.criteria) {
    if (!EVIDENCE.includes(c.kind)) p.push(`${c.id}: evidence must be one of ${EVIDENCE.join(', ')}`);
    if (c.kind !== 'manual' && !c.cmd) p.push(`${c.id}: a ${c.kind} criterion needs a check command in backticks`);
    if (c.repo && !repos.includes(c.repo)) p.push(`${c.id}: no repository "${c.repo}"; the workspace has ${repos.join(', ')}`);
  }
  if (m.criteria.length && m.criteria.every((c) => c.kind === 'manual')) {
    p.push('every criterion is manual. Add at least one test, command or existing check, so the gate has something to run');
  }
  if (m.criteria.some((c) => c.kind === 'test') && !m.checkFiles.length) p.push('test criteria need their files under ## Check files');
  for (const f of m.checkFiles) if (!fileExists(f)) p.push(`check file ${f} does not exist in its worktree`);
  return p;
}

// One reply per review thread: "- <thread id>: <reply>", continued on indented lines.
function replies(text) {
  const out = [];
  for (const line of section(text, 'Replies').split('\n')) {
    const m = line.match(/^\s*[-*]\s+`?([^`:\s]+)`?:\s*(.*)$/);
    if (m) out.push({ thread: m[1], body: m[2].trim() });
    else if (out.length && line.trim()) out.at(-1).body += `\n${line.trim()}`;
  }
  return out;
}

export function parseBuild(text) {
  return { status: header(text, 'STATUS'), summary: section(text, 'Summary'), replan: section(text, 'Replan'), replies: replies(text) };
}

export function parseReview(text) {
  const findings = [];
  const lines = section(text, 'Findings').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^\s*-\s+(F\d+)\s+(.+)$/);
    if (!m) continue;
    const repro = lines[i + 1]?.match(/^\s+repro:\s*`([^`]+)`/)?.[1] ?? null;
    findings.push({ id: m[1], text: m[2].trim(), repro });
  }
  return { verdict: header(text, 'VERDICT'), findings, summary: section(text, 'Summary') };
}

export function parseDrafts(text) {
  return text
    .split(/^## Ticket:\s*/m)
    .slice(1)
    .map((part) => {
      const [title, ...rest] = part.split('\n');
      return { title: title.trim(), body: rest.join('\n').trim() };
    });
}
