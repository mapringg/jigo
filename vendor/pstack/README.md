# pstack verification skills

Five skills from Lauren Tan's (poteto) pstack, MIT ([LICENSE](LICENSE)).

- Upstream: https://github.com/cursor/plugins/tree/main/pstack
- Commit: `aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb`

The skills are `create-verification-skill`, `maintain-verification-skill`, `create-formal-verification-skill`,
`maintain-formal-verification-skill` and `statechart`, without the statechart test corpus.
[local.patch](local.patch) makes them run in Claude Code, Codex and Antigravity: generated skills go to
`.claude/skills/` with links from `.codex/skills/` and `.gemini/skills/`, and agents pick the skills when asked
instead of only by slash command. It also moves long sections into `references/` so each skill file fits jigo's
6000-byte budget, and marks the skills as advice so `ratchet lint --strict` passes where they are installed.
`jigo rules` links the first two from `node_modules` into each repo that uses jigo, and the other three only where
`package.json` sets `"jigo": { "formalVerification": true }`. The patch also makes generated verify skills follow
jigo's shared `verify` skill. Run `vendor/pstack/refresh` to fetch upstream and reapply the patch.
