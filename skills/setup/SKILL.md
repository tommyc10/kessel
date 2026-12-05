---
name: setup
description: "Set kessel up for this machine and repository: find the tools that reach GitLab, GitHub or the ticket tracker, link related repositories, write .kessel/verify from the project's real checks, and choose a model for each agent. Use for /kessel:setup, before the first kessel run in a repository, or when kessel says setup is missing or failing."
---

# Kessel setup

`kessel` below means `node <kessel>/bin/kessel.mjs`, where `<kessel>` is two folders above this skill's folder.

Run `kessel init`, then `kessel doctor`. Setup has four parts. In each, show the user what you found before you save anything. Skip a part that is already done unless the user asks to redo it.

## 1. The site (once per machine, then once per repository)

During a run, kessel asks you to make each GitLab or GitHub call. Record which tool does each job.

1. Read the origin URL from `kessel doctor`. It names the site, such as GitLab, GitHub or a self-hosted GitLab.
2. List the tools you have that reach it. Include MCP servers with their tool names, and CLIs that `glab auth status` or `gh auth status` show as logged in. Note any tracker separate from the code host, such as Jira.
3. Prove one read works. Read the project or its most recent merge request.
4. Run `kessel site` to see the jobs. Record a tool for each job you have, by its exact name, for example `kessel site read_mr=get_merge_request open_mr=create_merge_request reply_thread=create_merge_request_discussion_note`. The jobs:
   - `read_ticket`, `list_tickets`, `create_ticket`, `comment_ticket`
   - `open_mr` opens a draft merge request, `update_mr` sets its description, and `read_mr` reads its state, head commit, head pipeline, failed job logs and unresolved threads
   - `retry_job`, `reply_thread`

   Add `notes="..."` for anything a run should know, such as "Jira holds tickets. GitLab holds code." or "Draft merge requests need the Draft: title prefix." Write tool names only, never a token.
5. In `.kessel/config.json`, set `"project"` to the project's path on the site, such as `"group/app"`.
6. `kessel doctor` says whether every push runs a pipeline. If it is wrong, set `"pipeline"` to `true` or `false`.
7. Ask which paths always need a full review, such as migrations, auth or billing. Set them as globs under `"full_paths"`.

## 2. Related repositories (once per repository)

Ask whether tickets here often also change another repository, such as a separate backend. Propose sibling folders that are git repositories in the same group on the same site. On yes, add them under `"repos"` in `.kessel/config.json` by name and relative path, for example `{"backend": "../backend"}`. Each one needs its own setup. Offer to run it there next.

## 3. Verify (once per repository)

`.kessel/verify` judges every run. Kessel runs the main checkout's copy inside each run's worktree, so it must work from any checkout.

1. Find the commands the project really uses. Read the CI config first (`.gitlab-ci.yml`, `.github/workflows/`), then `package.json` scripts, `Makefile`, `pyproject.toml` and the README. Prefer what CI runs.
2. Write `.kessel/verify` as a bash script that starts with `set -euo pipefail`. Install dependencies the fast way (`npm ci --prefer-offline`, `uv sync`), then run lint, typecheck, tests and build. Leave out what needs CI-only secrets, services or long runtimes. The pipeline still runs those. No prompts, no watch modes, nothing that rewrites tracked files. Anything that listens on a port uses `$KESSEL_PORT`. Test discovery must skip `.kessel/`, where run worktrees live. Make it executable.
3. If the app can run locally, write `.kessel/run-app` to start it on `$KESSEL_PORT`. The mechanic uses it to review UI changes.
4. Run `bash .kessel/verify`. If it fails only because of tests that already fail on the default branch, list each one in `.kessel/known-failing`, one per line, and make verify skip what that file lists. Read it from `${KESSEL_KNOWN_FAILING:-.kessel/known-failing}`. If it fails for any other reason, stop and tell the user.
5. Set `red.pattern` in `.kessel/config.json` to a regular expression that matches an assertion failure in this test runner's output, for example `AssertionError` for node:test and pytest, `expect\(|Expected` for jest and vitest, or `--- FAIL` for go test. Kessel uses it to tell a real failure from a crash.

## 4. Models (once per machine and host)

Run `kessel models`. It shows the host, the model each agent uses, and on Copilot the models the plan offers. Offer three presets built from those models:

| Preset | Navigator | Pilot | Mechanic | Threepio |
|---|---|---|---|---|
| lean | mid | mid | mid | mid |
| balanced (default) | strongest | mid | mid | mid |
| max | strongest | strongest | strongest | mid |

In Claude Code, strongest is `opus` and mid is `sonnet`. In VS Code agent mode and the Copilot CLI, use the model ids `kessel models` lists, such as `claude-opus-5.5` and `claude-sonnet-5.5`. If it lists none, ask the user which models their model picker shows. The user may pick a model per agent instead of a preset.

Apply the choice with `kessel models navigator=<m> pilot=<m> mechanic=<m> threepio=<m>`. On Copilot, this also writes the `kessel-<agent>` agent files into `~/.copilot/agents` and each agent's model into `~/.copilot/settings.json`. Tell the user.

Spawn each agent once, as the "Spawning" section of [the run skill](../run/SKILL.md) says, with the prompt `Setup check: reply with the single word OK and do nothing else.` If a spawn is refused because the model is not on this plan, pick the next model down with the user and apply it with `kessel models`. Show `kessel models` at the end.

## Finish

Run `kessel doctor` and show its output. Show the user `.kessel/verify` and ask them to approve it. On approval, commit `.kessel/`.
