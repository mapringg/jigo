---
name: pr
description: "Use when writing a PR body."
metadata:
  credits:
    skill: show-me
    author: Dex Horthy
    organisation: Humanlayer
    url: "https://github.com/humanlayer/skills/blob/main/plugins/show-me/skills/show-me/SKILL.md"
  upstream: "https://github.com/mattpocock/skills/blob/e484a8095543718ced436b9b49a8160ed4554000/skills/engineering/pr/SKILL.md"
  license: "MIT, see LICENSE"
---

1. Write the body from this template, starting each section with its visual, evidence or label:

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

2. In Summary, show the smallest visual that makes the point: pseudocode, a call or component tree, a shallow file tree, a Mermaid diagram, or a `diff` of one when the shape already exists.
3. In Evidence, prove the change works; for a bug fix, show the test that fails before and passes after.
4. In Merge Danger, call a change that is hard to reverse a one-way door and name the worst likely breakage and who it hits.
5. Use the terms in `GLOSSARY.md` when the repo has one.
6. After fixing a title or body the PR check rejected, rerun the failed job with `gh run rerun <run-id> --failed`.
