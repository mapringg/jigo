---
name: capture
description: Capture and attach before and after evidence when preparing a pull request.
---

<!-- ratchet: advice -->

# Capture PR evidence

1. Pick the evidence: a PNG for a visible difference, a short MP4 for motion or timing, command or test output otherwise.
2. Capture the same scenario on base and head with the same viewport, theme, test accounts and fixtures. Drive a local app with agent-browser as the [verify](../verify/SKILL.md) skill describes, one browser session per worktree; recordings need FFmpeg. Use Executor Browse only for a page that needs the owner's own signed-in browser.
3. Write **Before** and **After** in the body file, with text inline and media referenced by local path, such as `![before](./before.png)`, and each video alone on its line as `![](./clip.mp4)`.
4. Attach the media after your last push so `gh` uploads it:

```sh
gh pr create --title "..." --body-file body.md --attach ./before.png --attach ./clip.mp4
gh pr edit <number> --body-file body.md --attach ./after.png
```

If capture is blocked, name the blocker under Evidence.
