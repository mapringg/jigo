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

Put proof under **Before** and **After**: text output inline, media as GitHub attachments. Reference each file by
its local path in the body file, such as `![before](./before.png)`, and put a video on its own line as
`![](./clip.mp4)` so GitHub plays it in its video player. GitHub plays MP4, MOV and WebM, so attach clips as they
are. Then attach the files, and `gh` swaps each local path for the uploaded asset:

```sh
gh pr create --title "..." --body-file body.md --attach ./before.png --attach ./clip.mp4
gh pr edit <number> --body-file body.md --attach ./after.png
```

Paths in the body file are relative to its directory. Attach the **After** media after your last push, or drag
the files into the PR body on GitHub.
