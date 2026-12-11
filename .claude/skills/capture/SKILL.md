---
name: capture
description: Capture and attach before and after evidence when preparing a pull request.
---

# Capture PR evidence

Use PNG screenshots for a visible difference, short MP4 recordings when motion or timing is the difference, and
test or command output when nothing is visible. Compare the same scenario on base and head with the same viewport
and theme, using test accounts and fixtures.

For web evidence, run `agent-browser skills get core` through the project's launcher, such as
`mise exec -- agent-browser skills get core`, to load its command guide. Use one browser session per worktree.
Recording requires FFmpeg. If capture is blocked, name the blocker in Evidence.

Put proof under **Before** and **After**: text output inline, media as GitHub attachments. Where jigo is installed
and the PR is open, `pnpm exec jigo evidence before.png after.mp4` uploads the media and prints Markdown to paste.
It turns `.mp4`, `.webm` and `.mov` clips into GIFs with FFmpeg so they play inline. Run it after your last push,
because the PR check rejects an **After** upload from an older commit.
