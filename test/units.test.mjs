import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyRed } from '../lib/checks.mjs';
import { DEFAULTS } from '../lib/config.mjs';
import { manifestProblems, parseBuild, parseManifest, parseReview } from '../lib/docs.mjs';
import { TRANSITIONS } from '../lib/state.mjs';

const ok = { repos: ['home', 'backend'], fileExists: () => true };

test('red for the right reason', () => {
  const red = DEFAULTS.red;
  assert.equal(classifyRed({ code: 0, out: '' }, red).verdict, 'green');
  assert.equal(classifyRed({ code: 127, out: 'foo: command not found' }, red).verdict, 'crash');
  assert.equal(classifyRed({ code: 1, out: 'AssertionError' }, red).verdict, 'red');
  assert.equal(classifyRed({ code: 1, out: 'boom' }, { ...red, pattern: 'AssertionError' }).verdict, 'crash');
});

test('manifest parsing: lane, repository tags and prefixed check files', () => {
  const m = parseManifest(
    'DECISION: ACCEPT\nLANE: full\nSURFACES: ui\n\n## Criteria\n- AC-1 (test) it works: `npm test`\n- AC-2 (test) [backend] api works: `pytest`\n- AC-3 (command) builds\n\n## Check files\n- `tests/a.test.js`\n- backend:tests/test_api.py\n',
  );
  assert.equal(m.lane, 'full');
  assert.deepEqual(m.surfaces, ['ui']);
  assert.deepEqual(m.criteria.map((c) => [c.id, c.repo, c.cmd]), [['AC-1', null, 'npm test'], ['AC-2', 'backend', 'pytest'], ['AC-3', null, null]]);
  assert.deepEqual(m.checkFiles, ['tests/a.test.js', 'backend:tests/test_api.py']);
  assert.deepEqual(manifestProblems(m, ok), ['AC-3: a command criterion needs a check command in backticks']);
});

test('manifest problems: lanes, unknown repositories, all-manual, and spikes', () => {
  const base = parseManifest('DECISION: ACCEPT\nLANE: quick\n\n## Criteria\n- AC-1 (manual) looks right\n');
  assert.deepEqual(manifestProblems(base, ok), ['every criterion is manual. Add at least one test, command or existing check, so the gate has something to run']);
  assert.match(manifestProblems({ ...base, lane: 'risky' }, ok)[0], /LANE must be one of quick, full, spike/);
  const elsewhere = parseManifest('DECISION: ACCEPT\nLANE: quick\n\n## Criteria\n- AC-1 (existing) [mobile] ok: `make test`\n');
  assert.match(manifestProblems(elsewhere, ok)[0], /no repository "mobile"/);
  assert.deepEqual(manifestProblems(parseManifest('DECISION: ACCEPT\nLANE: spike\n\n## Scope\nWhy is it slow?\n'), ok), []);
  assert.deepEqual(manifestProblems(parseManifest('DECISION: ACCEPT\nLANE: spike\n'), ok), ['a spike needs the question to answer under ## Scope']);
});

test('build reports carry replies by thread and a reason to replan', () => {
  const b = parseBuild('STATUS: REPLAN\n\n## Replies\n- T1: Renamed it.\n- `T2`: Kept it,\n  because the API needs it.\n\n## Replan\nWrong module.\n');
  assert.equal(b.status, 'REPLAN');
  assert.equal(b.replan, 'Wrong module.');
  assert.deepEqual(b.replies, [{ thread: 'T1', body: 'Renamed it.' }, { thread: 'T2', body: 'Kept it,\nbecause the API needs it.' }]);
});

test('review findings carry their repro', () => {
  const r = parseReview('VERDICT: CHANGES\n\n## Findings\n- F1 PATCH sends the write twice\n  repro: `node repro.js`\n- F2 style nit\n');
  assert.equal(r.verdict, 'CHANGES');
  assert.deepEqual(r.findings.map((f) => f.repro), ['node repro.js', null]);
});

test('every transition target is a known stage', () => {
  for (const [from, tos] of Object.entries(TRANSITIONS)) for (const to of tos) assert.ok(to in TRANSITIONS, `${from} to ${to}`);
});
