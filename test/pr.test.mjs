import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { check } from "../core/pr.mjs";

const BODY = `Ticket: SOL-1

## Summary

\`\`\`diff
- two PR shapes
+ one template, checked in CI
\`\`\`

## Evidence

- **Before:** \`standard-pr\` missing.
  **After:** \`standard-pr\` passes.

## Merge Danger

**Door:** two-way

**Blast Radius:** adopters
`;

const pull = {
  number: 7,
  title: "Check PR titles in pnpm lint",
  body: BODY,
  bot: false,
};

test("a PR in the template passes", () => {
  deepEqual(check(pull), []);
});

test("PRs by a bot are skipped", () => {
  deepEqual(check({ ...pull, bot: true, body: "" }), []);
});

test("the body uses the template's three sections in order with no preamble", () => {
  deepEqual(check({ ...pull, body: "Hi\n\n## Why\n\nx\n" }), [
    "Body: start with ## Summary (after an optional Ticket: line); skip preambles.",
    "Body: use the template's sections once each, in order: ## Summary, ## Evidence, ## Merge Danger. Got ## Why.",
  ]);
});

test("each section carries what the template asks for", () => {
  const body =
    "## Summary\n\nWords only.\n\n## Evidence\n\nTests pass.\n\n## Merge Danger\n\n**Door:** maybe\n\nBlast Radius: many things\n";
  deepEqual(check({ ...pull, body }), [
    "Summary: add one visual, such as pseudocode, a call tree, a component tree, a file tree, a Mermaid diagram or a diff block.",
    "Evidence: show a Before: and an After: (screenshot, output or test).",
    "Merge Danger: add a line **Door:** one-way or **Door:** two-way.",
    "Merge Danger: add a line **Blast Radius:** <one word>, naming who or what the change can hurt.",
  ]);
});

test("evidence accepts output and visual attachments", () => {
  const shown = BODY.replace("**After:** `standard-pr` passes.", "**After:** ![after](https://example.com/after.png)");
  deepEqual(check({ ...pull, body: shown }), []);
  const output = BODY.replace("**After:** `standard-pr` passes.", "**After:**\n\n```text\n1 passed\n```");
  deepEqual(check({ ...pull, body: output }), []);
});

test("evidence requires both entries to contain proof", () => {
  const after = "**After:** `standard-pr` passes.";
  const missing = ["**After:**", "**After:** <!-- add proof -->", "**After:** <screenshot/output/passing test run>"];
  for (const entry of missing) {
    deepEqual(check({ ...pull, body: BODY.replace(after, entry) }), [
      "Evidence: show a Before: and an After: (screenshot, output or test).",
    ]);
  }
});

test("the title is one plain sentence that fits the squash subject", () => {
  deepEqual(check({ ...pull, title: "feat(pr): check titles." }), [
    "Title: drop the type(scope): prefix and write one plain sentence.",
    "Title: drop the trailing period.",
  ]);
  deepEqual(check({ ...pull, title: "check titles" }), [
    "Title: start with a capitalised verb, such as Allow, Fix or Remove.",
  ]);
  deepEqual(check({ ...pull, title: `Allow ${"x".repeat(70)}` }), [
    'Title: shorten to 80 characters including " (#7)". It is 81.',
  ]);
  deepEqual(check({ ...pull, title: `Allow ${"x".repeat(69)}` }), []);
});

const SHA = "0123456789abcdef0123456789abcdef01234567";
const upload = (number, name, repository = "acme/app") =>
  `https://github.com/${repository}/raw/${SHA}/pr/${number}/${SHA}/${name}-d41d8cd98f00b204e9800998ecf8427e.png`;
const UI_PROBLEM =
  "Evidence: this PR changes UI files, so show a screenshot or video uploaded for this PR under both Before: and After:. Upload it with gh pr create --attach or gh pr edit --attach, or drag it into the PR body on GitHub.";
const evidence = (before, after) =>
  BODY.replace(
    "- **Before:** `standard-pr` missing.\n  **After:** `standard-pr` passes.",
    `- **Before:** ${before}\n  **After:** ${after}`,
  );
const ui = { ...pull, repository: "acme/app", files: ["apps/web/src/features/task/task-view.tsx", "README.md"] };

test("a PR that changes UI files needs media uploaded for it under Before and After", () => {
  deepEqual(check(ui), [UI_PROBLEM]);
  const shown = evidence(`![before](${upload(7, "before")})`, "https://github.com/user-attachments/assets/1234-abcd");
  deepEqual(check({ ...ui, body: shown }), []);
  const video = evidence(
    `[before.mp4](${upload(7, "before").replace(".png", ".mp4")})`,
    `<img src="https://raw.githubusercontent.com/acme/app/pr-evidence-assets/pr/7/x/after.png">`,
  );
  deepEqual(check({ ...ui, body: video }), []);
});

test("UI evidence accepts GitHub attachments under Before and After", () => {
  const image = "https://github.com/user-attachments/assets/1234-abcd";
  const video = "https://github.com/user-attachments/assets/5678-ef90";
  deepEqual(check({ ...ui, head: SHA, body: evidence(`![before](${image})`, `\n\n  ${video}`) }), []);
});

test("UI evidence rejects placeholders and images from other PRs or repos", () => {
  const rejected = [
    "![after](https://example.com/after.png)",
    "after.png",
    '<img src="after.png">',
    "<video></video>",
    `![after](${upload(8, "after")})`,
    `![after](${upload(7, "after", "other/app")})`,
    `![after](${upload(7, "after").replace(SHA + "/pr", "main/pr")})`,
    `\n\n  \`\`\`text\n  ${upload(7, "after")}\n  \`\`\``,
  ];
  for (const after of rejected)
    deepEqual(check({ ...ui, body: evidence(`![before](${upload(7, "before")})`, after) }), [UI_PROBLEM], after);
});

const OLD = "fedcba9876543210fedcba9876543210fedcba98";
const STALE_PROBLEM =
  "Evidence: the After: upload comes from an older commit than this PR's head 0123456. Upload a new After: with gh pr edit --attach, or drag it into the PR body on GitHub.";

test("After: evidence must come from the PR head while Before: may come from any commit on the PR", () => {
  const atHead = { ...ui, head: SHA };
  const old = (name) => upload(7, name).replace(`/pr/7/${SHA}/`, `/pr/7/${OLD}/`);
  deepEqual(check({ ...atHead, body: evidence(`![before](${old("before")})`, `![after](${upload(7, "after")})`) }), []);
  deepEqual(check({ ...atHead, body: evidence(`![before](${upload(7, "before")})`, `![after](${old("after")})`) }), [
    STALE_PROBLEM,
  ]);
  deepEqual(
    check({
      ...atHead,
      body: evidence(`![before](${old("before")})`, "https://github.com/user-attachments/assets/1234-abcd"),
    }),
    [],
  );
  deepEqual(check({ ...atHead, body: evidence(`![before](${old("before")})`, `![after](${upload(8, "after")})`) }), [
    UI_PROBLEM,
  ]);
  deepEqual(check({ ...ui, body: evidence(`![before](${upload(7, "before")})`, `![after](${old("after")})`) }), []);
});

test("UI files include every frontend extension but not Next.js API routes", () => {
  for (const file of [
    "src/a.tsx",
    "src/a.jsx",
    "src/a.vue",
    "src/a.astro",
    "src/a.css",
    "src/a.scss",
    "src/app/globals.ts",
  ])
    deepEqual(check({ ...pull, files: [file] }).length, 1, file);
  for (const file of [
    "apps/api/src/app.ts",
    "core/pr.mjs",
    "apps/web/src/app/api/tasks/route.ts",
    "apps/web/app/api/auth/[...nextauth]/route.ts",
    "apps/web/src/pages/api/health.ts",
    "apps/web/src/app/feed/route.ts",
  ])
    deepEqual(check({ ...pull, files: [file] }), [], file);
});

test("test and fixture files are not UI files, but a component beside them is", () => {
  const tests = [
    "src/a.test.tsx",
    "src/components/card.test.ts",
    "src/app/page.fixture.tsx",
    "src/components/__snapshots__/card.test.tsx.snap",
  ];
  deepEqual(check({ ...pull, files: tests }), []);
  for (const file of ["src/components/card.tsx", "src/latest.tsx", "src/test.tsx", "src/a.test.d/card.tsx"])
    deepEqual(check({ ...pull, files: [...tests, file] }).length, 1, file);
});

test("a diff that cannot be read fails instead of skipping the UI check", () => {
  deepEqual(check({ ...pull, files: null }), [
    "Diff: could not list the files this PR changes, so the UI evidence check cannot run. Check out with fetch-depth: 0.",
  ]);
});

const commit = (message) => ({ sha: SHA, message });
const commitProblem = (line) =>
  `Commit 0123456: drop the AI attribution "${line}". Reword the commit without it and push a new commit or branch.`;
const bodyProblem = (line) => `Body: drop the AI attribution "${line}". Credit only the people who wrote the change.`;

test("clean commits and a clean body pass the attribution check", () => {
  deepEqual(check({ ...pull, commits: [commit("Add a check\n\nExplain why.\n"), commit("Fix a typo")] }), []);
});

test("a commit with an AI co-author trailer fails and names its short SHA", () => {
  const line = "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>";
  deepEqual(check({ ...pull, commits: [commit(`Add a check\n\n${line}\n`)] }), [commitProblem(line)]);
});

test("every AI attribution form in a commit fails", () => {
  for (const line of [
    "Co-authored-by: Amp <amp@ampcode.com>",
    "co-authored-by: someone <noreply@openai.com>",
    "Generated with Claude Code",
    "🤖 Generated with [Claude Code](https://claude.com/claude-code)",
    "Assisted-by: Codex",
    "Generated-by: Gemini",
    "Made-with: Cursor",
    "Co-authored-by: Copilot <copilot@github.com>",
    "Co-authored-by: Aider <aider@aider.chat>",
    "Co-authored-by: Devin AI <devin-ai-integration[bot]@users.noreply.github.com>",
    "Co-authored-by: factory-droid[bot] <bot@factory.ai>",
    "Co-authored-by: Antigravity <agent@antigravity.google>",
  ])
    deepEqual(check({ ...pull, commits: [commit(`Add a check\n\n${line}`)] }), [commitProblem(line)], line);
});

test("a body with AI attribution fails", () => {
  for (const line of [
    "🤖 Generated with [Claude Code](https://claude.com/claude-code)",
    "Co-authored-by: Claude <noreply@anthropic.com>",
  ])
    deepEqual(check({ ...pull, body: `${BODY}\n${line}\n` }), [bodyProblem(line)], line);
});

test("a body may quote AI attribution inside a code fence or inline code", () => {
  const quoted = `${BODY}\n\`\`\`\nCo-authored-by: Claude <noreply@anthropic.com>\n\`\`\`\n\n\`Generated with Claude Code\` lines fail.\n`;
  deepEqual(check({ ...pull, body: quoted }), []);
});

test("human and dependabot co-authors pass", () => {
  deepEqual(
    check({
      ...pull,
      commits: [
        commit("Pair on a fix\n\nCo-authored-by: Jane Doe <jane@example.com>\n"),
        commit("Bump yaml\n\nCo-authored-by: dependabot[bot] <49699333+dependabot[bot]@users.noreply.github.com>\n"),
      ],
      body: `${BODY}\nCo-authored-by: Jane Doe <jane@example.com>\n`,
    }),
    [],
  );
});

test("PRs by a bot still reject AI attribution", () => {
  const line = "Co-authored-by: Claude <noreply@anthropic.com>";
  deepEqual(check({ ...pull, bot: true, body: "", commits: [commit(`Bump\n\n${line}`)] }), [commitProblem(line)]);
});
