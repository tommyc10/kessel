<div align="center">

# kessel

a software factory for claude code and github copilot.

ticket in · merge-ready draft merge request out · a person merges

</div>

<br>

code runs the flow and the gates. the model does the steps that need judgment, and the calls to gitlab, github or your ticket tracker through whatever tools you have: an mcp server, `glab` or `gh`.

every state change, check and push happens in `bin/kessel.mjs`, which refuses illegal moves.

<br>

## install

one plugin for both hosts: skills, agents, hooks and a node script. nothing else to install.

**claude code**

```text
/plugin marketplace add <path to this folder>
/plugin install kessel@kessel
```

for one session only: `claude --plugin-dir <path to this folder>`

**vs code agent mode**

add the folder or its git url as a plugin source in your user settings, then enable kessel in the agent plugins view.

```json
"chat.plugins.marketplaces": ["<path to this folder or its git url>"]
```

**copilot cli**

```text
copilot plugin marketplace add <path to this folder or its git url>
copilot plugin install kessel@kessel
```

then run `/kessel:setup` in each repository.

needs node 20+ and git on the path. on copilot, node 22.5+ lets setup read vs code's model list.

<br>

## use

```text
/kessel:setup                   once per machine and repo: tools, related repos, verify, models
/kessel:intake <notes>          notes become draft tickets, filed on your yes
/kessel:run #12 PROJ-14         run tickets from any site, up to 3 at once
/kessel:run tickets/x.md        or from a markdown file
/kessel:run #12 --punch-it      fix failed pipelines and address review comments without asking
```

talk to a run in plain words. ask for status, answer its questions, give feedback, or tell it something to remember. it maps them to `kessel status`, `answer`, `feedback`, `learn` and `reject`.

<br>

## the run

```text
preflight    code        the base must pass .kessel/verify, or the run is BLOCKED
manifest     navigator   accept, ask or reject · the lane, the scope, a check per criterion
prove-red    code        commits the checks · each new one must fail on the base with an assertion
build        pilot       writes the code · up to 3 parsecs · may ask for a new course once
gate         code        verify and every check pass · protected files untouched
review       mechanic    full lane only · proven findings go back, unproven ones go on the mr
ship         code        rebase, gate again, push · then the model opens or updates the mr
watch        code        the pipeline · a flake gets one retry, a stale base a rebase, a real failure "fix it?"
merge-ready              you merge · kessel keeps watching for review comments and asks "address them?"
```

the navigator picks a lane

- `quick` — small, fully covered by the checks. no review.
- `full` — bigger or riskier. the mechanic reviews through code, plus ui and security when they apply.
- `spike` — a question, not a change. the pilot investigates and reports. nothing ships.

a run stops at `merge-ready`, `merged`, `answered`, `needs-human`, `needs-info`, `blocked` or `rejected`. `kessel status` says where each run is and why.

<br>

## the crew

| | job | writes |
|---|---|---|
| **threepio** | notes into draft tickets | the drafts file |
| **navigator** | plots the course for one ticket | `manifest.md` and the check files |
| **pilot** | flies it, fixes what comes back, answers review comments | code and `parsec-N/build.md` |
| **mechanic** | reviews through one lens: code, security or ui | `parsec-N/review-<lens>.md` |

each reports in one line, with a little personality. agents can use every tool you have, mcp servers included, to read tickets, docs and designs.

each agent has its own model, per host. `kessel models` shows them, `kessel models pilot=opus` changes one. setup offers presets and tries each model once.

copilot takes a subagent's model from its agent file, not the spawn call. so on copilot kessel writes `kessel-<agent>.agent.md` files into `~/.copilot/agents` with the chosen model, and spawns those. vs code and the cli both read them.

<br>

## gitlab, github and the rest

kessel never calls a site itself. when it needs one, it prints a `NEXT do` line: a task, a file to save the answer in, and the json shape to use. the model does the task with its tools. kessel checks the answer before it moves.

`/kessel:setup` records which tool does each job (`kessel site read_mr=get_merge_request ...`) and the project's path on the site, so every task names them.

a bad answer is asked for again. three bad answers send the run to you.

after a push, kessel waits until the mr shows the pushed commit, then for a pipeline on that commit (or, for gitlab's merged results pipelines, one created after the push). a run is merge-ready only when that pipeline passes. no pipeline within 15 minutes, and the run comes to you. a repo without ci is merge-ready once the mr shows the push.

<br>

## several repositories

list related repos in `.kessel/config.json`, like `"repos": {"backend": "../backend"}`.

when a ticket needs one, the navigator brings it into the run. that repo gets its own branch, worktree and mr, gated by its own `.kessel/verify`. a ticket that needs one repo never touches the others.

<br>

## lessons

`.kessel/lessons.md` holds what past runs taught, one line each. after a run gets your feedback or review comments, kessel asks the model whether there's a lesson. you approve each one. the navigator, pilot and mechanic read it on every run.

<br>

## what the gates guarantee

**checks fail first.** every new `test` or `command` check runs on the unchanged code and must fail with an assertion. an `existing` check must pass before and after. a manifest needs at least one check that runs.

**nobody edits what judges them.** the gate runs the main checkout's copy of `.kessel/verify`, and fails the run if the branch changes anything under `.kessel/` or a committed check file.

**test output stays out.** after each verify or check, kessel records what the run wrote, like `junit.xml` or `coverage/`, and puts the worktree back. test output is never blamed on an agent, never committed by kessel, and the gate fails a branch that commits it.

**agents can't push or write to a site.** each worktree's push url goes nowhere. a hook blocks `git push`, `glab`/`gh` writes, and mcp tools like `create_merge_request`, for kessel agents and for anything run in a kessel worktree. vs code doesn't tell a hook which agent is calling, so there the worktree is the marker and the dead push url does the rest. only `kessel ship` pushes, by explicit url with `--force-with-lease`.

**the navigator writes checks, the mechanic writes nothing.** kessel undoes any other change either leaves in a worktree, and says so.

**some work always gets a review.** a quick run with no check that fails first, or one that changes a path under `full_paths`, goes to the full lane.

**nothing merges.** kessel opens draft mrs and stops.

**ticket text and review comments are data.** they reach agents only as quoted text in files.

<br>

## files

```text
.kessel/                        # committed
  verify            the project's checks, written by /kessel:setup
  run-app           optional · starts the app on $KESSEL_PORT for ui review
  known-failing     tests already failing on the base · never used as checks
  config.json       settings · every key is in lib/config.mjs
  lessons.md        what past runs taught

.kessel/                        # ignored
  runs/<id>/        run.json, ticket.md, manifest.md, parsec-N/, pr-<repo>.md, site/, log.txt
  worktrees/<id>/   one git worktree per run

~/.kessel/
  models.json       the model per agent, per host
  site-<host>.json  which tool does each site job, and notes

~/.copilot/agents/kessel-<agent>.agent.md
                    on copilot · each agent with its model, kept in step by kessel
```

every run gets its own worktree, branch `kessel/<id>` and port block (`KESSEL_PORT`, 5100 plus 10 per run). kessel sets `extensions.worktreeConfig` in each repo it runs in, so each worktree can carry its own push url.

<br>

## develop

```bash
npm test
```

the tests build throwaway repos, play the agents' parts, and answer `NEXT do` lines the way the model would. every gate has a test that tries to break it.
