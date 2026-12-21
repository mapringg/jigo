---
name: create-verification-skill
description: "Generate a project-local verify-<app> skill and feature map that drive the app the way a user does. Use only when the user asks to create, set up, or generate a verification (verify or control) skill for a repo, or says create-verification-skill. Not for proving or testing an ordinary change."
---

<!-- ratchet: advice -->

# Create a verification skill

Every serious project needs a scripted way to drive the real app and prove behavior: launch it, exercise a feature the way a user would, and capture evidence. This skill generates that as a project-local skill (`.claude/skills/verify-<app>/`) tailored to the repo, which Claude Code, Codex and Antigravity all load. You write the generator's output for the next agent, not for a human: it will be read cold, mid-task, by an agent that has never seen the app.

## 1. Interview the repo, not the user

Answer these from the codebase and only ask the user what you cannot observe:

- **Surface:** what does a user actually touch? A web UI, a CLI/TUI, a desktop app, an API, a mobile app, a library? A repo can have several; pick the primary one and note the rest.
- **Run:** how does the app start locally? Prefer the repo's own documented dev command (package scripts, Makefile, README quickstart). Note ports, env vars, seed data, auth.
- **Drive:** how can an agent interact with it programmatically? A web UI is driven with agent-browser, as the shared `verify` skill describes; a script that launches its own browser is a helper only for a check agent-browser cannot run, such as CPU throttling or a fresh browser context per step. Use a tmux/PTY harness for CLI/TUI and plain HTTP for services.
- **Sign in:** how does a test account get a session without typing a password into the browser? Prefer signing in on the server and serving a signed-in origin, such as a local proxy that adds the session cookie.
- **Observe:** what evidence can be captured? Screenshots, terminal transcripts, response bodies, logs, exit codes, DB state.
- **Isolate:** can two instances run side by side (ports, data dirs, profiles)? If not, say so in the generated skill: refusing to double-drive a shared instance beats corrupting the user's session.

If the checkout doesn't build or start as-is, fix that first (or report it precisely) before generating; a skill written against a broken base teaches wrong steps. When an irrelevant missing asset blocks startup (a static dir the API never serves, a sample config), the generated skill may create it, clearly marked as verification scaffolding, and remove it in cleanup.

## 2. Generate the skill

Write `.claude/skills/verify-<app>/` in the shape the shared `verify` skill defines at `.claude/skills/verify/SKILL.md`; `jigo check` rejects any drift. Read that skill first: it already holds the launcher contract, the browser, proof, evidence and cleanup rules, so the generated skill links it and repeats none of it. `SKILL.md` has YAML frontmatter (`name: verify-<app>` and a `description` that names the app, the surface, and when to reach for it — without frontmatter the skill never registers) and the sections in [`references/skill-sections.md`](references/skill-sections.md), each grounded in what the interview actually found (no placeholders left). The launcher is `scripts/app.mjs` with exactly `up`, `status`, `doctor` and `down`, and `scripts/proxy.mjs` serves the signed-in origin.

Keep `SKILL.md` within 6000 bytes, link `features/index.md` from it, and make every feature file reachable from that index.

## 3. Seed the feature map

Create `.claude/skills/verify-<app>/features/index.md` plus one file per user-facing feature you can identify (aim for the top 3-5 to start, from routes, commands, menus, or docs). Follow the shape in [`references/feature-map-example/`](references/feature-map-example/), with an index and one file per feature. Each file answers, from the user's point of view: what the feature is, how to reach it, how to drive it, and what observable end state proves it works. The four H2s are `Sub-features`, `How to get to it`, `Driving it`, and `Gotchas`. If the seed data lacks a precondition that a journey needs, the journey reports a failure and the reason goes in that feature's `Gotchas`. Never weaken the journey to make it pass. The map is the repo's maintained verification source; a proof that drives one convenient entry point is incomplete when the map lists others.

## 4. Share it with every host

Codex reads project skills from `.codex/skills/` and Antigravity from `.gemini/skills/`. Link both to the one copy so all three agents load it and nothing drifts: `ln -s ../../.claude/skills/verify-<app> .codex/skills/verify-<app>` and the same for `.gemini/skills/`. Commit the links with the skill.

## 5. Prove the generated skill before handing it over

Run its own instructions end to end once: launch, doctor, drive ONE mapped feature (one is enough; the map exists so later runs can cover the rest), capture evidence, clean up. After cleanup, confirm the evidence still exists at the named location — a cleanup that eats the proof fails this step. Fix what fails, and run the generated cleanup after every failed iteration too, so broken attempts don't strand processes and ports. A generated skill that was never executed is a draft, not a deliverable. If you proved it in a stand-in for the real target (a container in place of a fresh VM, a local stack in place of a remote one), list every setup step the stand-in did that the target will not. Those steps stay unverified until a run on the real target covers them.

## 6. Offer the maintenance loop

Point the user at the `maintain-verification-skill` skill for keeping the map honest as the app changes. Suggest a cadence only if they ask.
