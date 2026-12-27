---
name: pr
description: "Use when writing a PR body or capturing its before and after evidence."
metadata:
  credits:
    skill: show-me
    author: Dex Horthy
    organisation: Humanlayer
    url: "https://github.com/humanlayer/skills/blob/main/plugins/show-me/skills/show-me/SKILL.md"
  upstream: "https://github.com/mattpocock/skills/blob/e484a8095543718ced436b9b49a8160ed4554000/skills/engineering/pr/SKILL.md"
  license: "MIT, see LICENSE"
---

Write the body from this template, starting each section with its visual, evidence or label:

```markdown
## Summary

<diagram, diff-sketch, or tree>

## Evidence

- **Before:** <screenshot/output/failing test run>
  **After:** <screenshot/output/passing test run>

## Merge Danger

**Door:** <one-way or two-way>

**Blast Radius:** <one-word description>
```

- **Summary:** the smallest visual that makes the point.
- **Evidence:** prove the change works. For a bug fix, show the test that fails before and passes after. If capture is blocked, name the blocker.
- **Merge Danger:** a change that is hard to reverse is a one-way door. Name the worst likely breakage and who it hits.

## Before and after

Capture the same scenario on base and head, with the same viewport, theme, test accounts and fixtures. Use a PNG for a visible difference, and a short MP4 for motion or timing. Never attach anything that shows real data.

Name the files by local path in the body, each video alone on its line, and attach them after your last push:

```sh
gh pr create --title "..." --body-file body.md --attach ./before.png --attach ./clip.mp4
gh pr edit <number> --body-file body.md --attach ./after.png
```
