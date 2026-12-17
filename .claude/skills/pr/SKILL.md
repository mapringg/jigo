---
name: pr
description: "Use when writing a PR body."
metadata:
  credits:
    skill: show-me
    author: Dex Horthy
    organisation: Humanlayer
    url: "https://github.com/humanlayer/skills/blob/main/plugins/show-me/skills/show-me/SKILL.md"
---

Start the title with a capitalised verb and keep it within 80 characters, counting the squash suffix ` (#<number>)`.

Use this template for writing the PR body:

```markdown
## Summary

<diagram, diff-sketch, or tree>

## Evidence

- **Before:** <screenshot/output/failing test run>
  **After:** <screenshot/output/passing test run>

## Merge Danger

**Door:** <one-way or two-way>

<optional: description>

**Blast Radius:** <one-word description>

<optional: potential ramifications of merge>
```

Editing the title or body starts no CI. After fixing one the PR check rejected, re-run the failed job with `gh run rerun <run-id> --failed`.

## Sections

Start each section with its visual, evidence, or label, not an introduction. Use the terms in `GLOSSARY.md` when the repo has one.

### Summary

Pick the smallest visual that makes the key point clear: pseudocode, a call tree, a component tree, a shallow file tree, a Mermaid diagram, or a `diff` of one of those when the surrounding shape already exists. Show the whole block only when most of it is new. Keep only the calls, files, props, states and boundaries the point needs, with one visual per point.

```diff
 submitForm
   createSession
     persistPrompt
+    expandSkillMention
     launchAgent
```

### Evidence

Show a before and after that proves the change works.

When the PR changes UI files (`.tsx`, `.css`, or files under `components/`, `app/` or `pages/`), the PR check requires a screenshot or video under both Before and After. Otherwise show test or command output from both revisions; for a bug fix, the test that fails before and passes after.

### Merge Danger

A two-way door is cheap to roll back; destructive or hard-to-reverse changes are one-way doors. The blast radius names the worst likely breakage and who it hits, such as consumer breakage or mobile layout.
