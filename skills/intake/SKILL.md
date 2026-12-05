---
name: intake
description: "Turn notes, meeting notes or a rough ask into kessel tickets with checkable acceptance criteria, then offer to run them. Use for /kessel:intake, or when the user pastes notes and wants tickets or kessel runs made from them."
---

# Kessel intake

`kessel` below means `node <kessel>/bin/kessel.mjs`, where `<kessel>` is two folders above this skill's folder.

1. Save the notes verbatim to `.kessel/intake/<YYYY-MM-DD-HHMM>-notes.md`.
2. Spawn threepio with the model `kessel models` lists for it, as the "Spawning" section of [the run skill](../run/SKILL.md) says. Prompt: `Notes: <notes path>. Drafts: <same folder>/<stamp>-drafts.md. Repository: <root>.`
3. Show the drafts file in full. Ask whether to file all of them, some, change them, or drop them. Edit the drafts file first when the user asks for changes.
4. Only on a yes, file them:
   - When `kessel doctor` shows a site, create each ticket there with the tool `kessel site` names for `create_ticket`. Give each one the label from `.kessel/config.json`, which defaults to `kessel`.
   - Otherwise run `kessel file <drafts path>`. It writes ticket files under `.kessel/tickets/`.
5. Offer to start runs on the filed tickets with the run skill.
