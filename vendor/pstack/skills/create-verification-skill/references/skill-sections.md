# Sections of the generated skill

`verify-<app>/SKILL.md` has exactly these sections, in this order. Each holds only what is specific to this app; the shared `verify` skill holds the rest.

- **Launch:** what `scripts/app.mjs up` starts, migrates, seeds and signs in, the ports and origins it prints, and its modes (a built app, recorded upstreams). Launch must reach a usable state from an empty data dir. Ready means usable, not just that a process answers: a database health check can pass while its init scripts are still running. For a short-lived CLI or TUI there is no server to keep alive: `up` builds the binary or installs deps once, and each drive runs in its own isolated PTY or tmux session.
- **Doctor:** what `scripts/app.mjs doctor` checks for this app beyond process, version and port ownership, and what each failure means.
- **Drive:** the signed-in and signed-out origins, the viewport, and the app's own handles and traps: names that repeat, controls named after their state, dialogs, dev-only overlays. Link `features/index.md`.
- **Evidence:** what this app's proofs need beyond screenshots: side effects (rows, files, messages, log lines) and how the launcher reads them. When the safe path is a dry-run or test mode, verify what it actually skips by observing (files, network, git refs) rather than trusting its name.
- **Cleanup:** what `scripts/app.mjs down` removes and anything else a run must restore. Never kill by process name; kill what you started. Cleanup never removes the evidence.

Every helper script is executable and its invocation is shown where the skill uses it. A helper the reader has to reverse-engineer is not a helper.
