import { repositoryDocProblems } from "../../core/docs.mjs";
import { listFiles } from "../../core/files.mjs";
import { checkEvent } from "../../core/pr.mjs";
import { anchorFor, locate } from "./paths.mjs";

const CODE = /\.[cm]?[jt]sx?$/;
const anchors = new Map();

function anchorOf(root) {
  if (!anchors.has(root))
    anchors.set(
      root,
      anchorFor(
        "",
        listFiles(root).filter((rel) => CODE.test(rel)),
      ),
    );
  return anchors.get(root);
}

export default {
  meta: {
    type: "problem",
    docs: {
      description:
        "README.md and AGENTS.md follow the repository shape everywhere; in CI, a pull request also follows the PR skill. Reports on the first linted file.",
    },
  },
  create(context) {
    const where = locate(context.filename);
    if (!where || anchorOf(where.root) !== where.rel) return {};
    return {
      Program(node) {
        const event = process.env.GITHUB_EVENT_NAME === "pull_request" ? checkEvent(process.env.GITHUB_EVENT_PATH) : [];
        for (const message of [...event, ...repositoryDocProblems(where.root)]) context.report({ node, message });
      },
    };
  },
};
