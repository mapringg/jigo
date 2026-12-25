import { Scope } from "./scope.mjs";
import { FUNCTIONS, bare, isInlineFunction, keyOf, lineAt, memberName, parse, textOf, walk } from "./source.mjs";

const TESTS = new Set(["test", "it", "bench", "specify", "xit", "xtest", "fit"]);
const SUITES = new Set(["describe", "suite", "xdescribe", "fdescribe"]);
const SKIPPED_NAMES = new Set(["xit", "xtest", "fit", "xdescribe", "fdescribe"]);
const UNRUN = new Set(["skip", "only", "todo", "fixme", "fail", "fails", "failing", "skipIf", "runIf"]);
const HOOKS = new Set(["beforeEach", "beforeAll", "afterEach", "afterAll", "aroundEach", "aroundAll"]);
const OPTIONS = new Set([...UNRUN, "platforms"]);
const RETRIES = new Set(["retries", "retry"]);
const VI = new Set(["vi", "vitest", "jest"]);
const ALWAYS = "Delete the skip; a test always runs.";
const NO_AI = "Remove agent; a saved test has no AI steps. Use screen and expect, and explore with e2e explore.";
const DERIVES = new Set(["extend", "override", "scoped"]);
const TABLES = new Set(["each", "for"]);
const CURRIES = new Set([...TABLES, "prop", "skipIf", "runIf"]);
const QUIET = new Set([...DERIVES, ...CURRIES, "step", "info", "setTimeout", "slow", "use", "configure", ...HOOKS]);
const VITEST = /^vitest$/;
const E2E = /^(?:e2e|@e2e-dev\/(?:web|mobile|desktop|electron))$/;
const OTHERS =
  /^(?:node:test|test|bun:test|@jest\/globals|jest|mocha|ava|tap|tape|uvu|qunit|jasmine|cypress|testcafe|nightwatch|(?:@playwright|playwright)\/test|@vitest\/(?:runner|spy|expect)|@(?:effect|fast-check)\/vitest(?:\/.*)?|@japa\/runner|@std\/testing(?:\/.*)?)$/;
const LOCAL = /\.(?:fixture|test-utils)(?:\.[cm]?[jt]sx?)?(?:[?#].*)?$/;
const TEST_FILE = /\.(?:test|fixture|test-utils)\.[cm]?[jt]sx?$/;
const LOADS = /\b(?:import|require)\b/;
const ALLOWED = new Set([
  "useFakeTimers",
  "useRealTimers",
  "isFakeTimers",
  "setSystemTime",
  "getMockedSystemTime",
  "getRealSystemTime",
  "advanceTimersByTime",
  "advanceTimersByTimeAsync",
  "advanceTimersToNextTimer",
  "advanceTimersToNextTimerAsync",
  "advanceTimersToNextFrame",
  "runAllTimers",
  "runAllTimersAsync",
  "runAllTicks",
  "runOnlyPendingTimers",
  "runOnlyPendingTimersAsync",
  "clearAllTimers",
  "getTimerCount",
  "setTimerTickMode",
  "waitFor",
  "waitUntil",
  "restoreAllMocks",
]);
const FIXTURE_ONLY = new Set(["stubEnv", "unstubAllEnvs"]);
const FLUENT = /^(?:use|set|advance|run|clear|stub|unstub|restore|reset)/;
const BRANCHES = new Set([
  "IfStatement",
  "ConditionalExpression",
  "LogicalExpression",
  "SwitchStatement",
  "TryStatement",
  "ForStatement",
  "ForInStatement",
  "ForOfStatement",
  "WhileStatement",
  "DoWhileStatement",
]);
const WORDS =
  /\b(?:fixture|test-utils|test|it|describe|suite|bench|specify|x(?:it|test|describe)|f(?:it|describe)|vi|vitest|jest|mock|(?:before|after|around)(?:Each|All))\b/;

const kindOf = (name) => (SUITES.has(name) ? "suite" : TESTS.has(name) ? "test" : HOOKS.has(name) ? "hook" : null);

export function runnerOf(source) {
  if (VITEST.test(source)) return "vitest";
  if (E2E.test(source)) return "e2e";
  if (OTHERS.test(source)) return "other";
  return LOCAL.test(source) ? "local" : null;
}

function passedOn(node, ancestors) {
  let child = node;
  for (const [index, parent] of [...ancestors.entries()].toReversed()) {
    if (bare(parent) !== parent) {
      child = parent;
      continue;
    }
    if (parent.type === "CallExpression" || parent.type === "NewExpression") return parent.arguments.includes(child);
    if (parent.type === "AssignmentExpression") return parent.right === child;
    if (parent.type === "Property") return parent.value === child && ancestors[index - 1]?.type === "ObjectExpression";
    if (parent.type === "ArrowFunctionExpression") return parent.body === child;
    return ["ArrayExpression", "ReturnStatement", "ConditionalExpression", "LogicalExpression"].includes(parent.type);
  }
  return false;
}

function ownReturns(body) {
  const found = [];
  walk(body, (node, ancestors) => {
    if (node.type !== "ReturnStatement" || (node.argument && !isUndefined(bare(node.argument)))) return;
    if (!ancestors.some(({ type }) => FUNCTIONS.has(type))) found.push(node);
  });
  return found;
}

const isUndefined = (node) =>
  node?.type === "Literal" || (node?.type === "Identifier" && node.name === "undefined") || node?.operator === "void";

const isEmpty = (body) => (body.type === "BlockStatement" ? body.body.length === 0 : isUndefined(bare(body)));

function throws(node) {
  return (node.type === "BlockStatement" ? node.body.at(-1) : node)?.type === "ThrowStatement";
}

function mayDoNothing(input) {
  const node = bare(input);
  if (node?.type === "IfStatement") return !node.alternate && !throws(node.consequent);
  if (node?.type === "ExpressionStatement") return mayDoNothing(node.expression);
  if (node?.type === "ReturnStatement") return mayDoNothing(node.argument);
  if (node?.type === "ConditionalExpression") return [node.consequent, node.alternate].map(bare).some(isUndefined);
  return node?.type === "LogicalExpression";
}

function isConditional(body) {
  const work = body.type === "BlockStatement" ? body.body.filter(({ type }) => type !== "VariableDeclaration") : [body];
  return work.length > 0 && work.every(mayDoNothing);
}

function functionsIn(node) {
  const value = bare(node);
  if (isInlineFunction(value)) return [value];
  if (value?.type === "ArrayExpression") return value.elements.flatMap(functionsIn);
  if (value?.type === "ObjectExpression") return value.properties.flatMap((item) => functionsIn(item.value));
  return [];
}

class Reader {
  constructor(text, program, { fixture, testing, e2e }) {
    this.text = text;
    this.program = program;
    this.fixture = fixture;
    this.testing = testing;
    this.e2e = e2e;
    this.banned = new Map([["skip", ALWAYS], ...(e2e ? [["agent", NO_AI]] : [])]);
    this.scope = new Scope(program);
    this.contexts = new Set();
    this.runners = [];
    this.registered = [];
    this.unrun = [];
    this.mocks = [];
    this.hidden = [];
    this.global = null;
  }

  note(list, node, message) {
    const line = lineAt(this.text, node.start);
    if (!list.some((item) => item.line === line && item.message === message)) list.push({ line, message });
  }

  named(source, name) {
    const runner = runnerOf(source);
    if (!runner) return null;
    if (name === "*") return "space";
    if (VI.has(name) || (name === "mock" && runner !== "local")) return "mocker";
    return kindOf(name) ?? (name === "default" && runner === "other" ? "test" : null);
  }

  step(kind, name) {
    if (kind === "space") return VI.has(name) ? "mocker" : kindOf(name);
    if (kind === "mocker") return null;
    return kind && (kindOf(name) ?? kind);
  }

  bound(node, seen) {
    const binding = this.scope.find(node);
    if (!binding) return ["vi", "jest"].includes(node.name) ? "mocker" : kindOf(node.name);
    if (binding.typeOnly || seen.has(binding)) return null;
    if (binding.from !== undefined) return this.named(binding.from, binding.name);
    if (!binding.init) return null;
    return binding.path.reduce(
      (kind, name) => this.step(kind, name),
      this.kind(binding.init, new Set([...seen, binding])),
    );
  }

  kind(input, seen = new Set()) {
    const node = bare(input);
    if (node?.type === "Identifier") return this.bound(node, seen);
    if (node?.type === "MemberExpression") return this.step(this.kind(node.object, seen), memberName(node));
    if (node?.type === "TaggedTemplateExpression") return this.kind(node.tag, seen);
    if (node?.type === "AwaitExpression") return this.kind(node.argument, seen);
    if (node?.type === "ImportExpression") return this.named(textOf(node.source) ?? "", "*");
    if (node?.type !== "CallExpression") return null;
    const callee = bare(node.callee);
    const name = memberName(callee);
    if (callee?.type === "MemberExpression" && this.kind(callee.object, seen) === "mocker")
      return FLUENT.test(name ?? "") ? "mocker" : null;
    return DERIVES.has(name) || CURRIES.has(name) ? this.kind(callee, seen) : null;
  }

  isRunner(node) {
    return ["test", "suite", "hook"].includes(this.kind(node));
  }

  imports(node) {
    const runner = node.source && runnerOf(node.source.value);
    if (!runner || node.importKind === "type" || node.exportKind === "type") return;
    if (node.type === "ExportAllDeclaration") {
      if (runner === "local")
        this.runners.push({ runner, source: node.source.value, line: lineAt(this.text, node.start) });
      else this.note(this.hidden, node, "Export test by name instead of exporting everything from the test runner.");
      return;
    }
    const names = node.specifiers
      .filter(({ importKind, exportKind }) => importKind !== "type" && exportKind !== "type")
      .map(({ type, imported, local }) => {
        if (type === "ImportNamespaceSpecifier") return "*";
        if (type === "ImportDefaultSpecifier") return "default";
        const from = imported ?? local;
        return from.name ?? from.value;
      });
    const uses = names.some((name) => this.named(node.source.value, name) !== null);
    if (runner === "other" || uses)
      this.runners.push({ runner, source: node.source.value, line: lineAt(this.text, node.start) });
  }

  options(args) {
    const options = bare(args[1]);
    const body = args.slice(1).map(bare).find(isInlineFunction);
    const bag = isInlineFunction(options) ? bare(args[2]) : options;
    if (!body) return {};
    if (!bag || bag === body || bag.type === "Literal") return { body };
    return { body, bag };
  }

  settings(bag) {
    if (bag.type !== "ObjectExpression" || bag.properties.some(({ type }) => type === "SpreadElement")) {
      this.note(this.unrun, bag, "Write the options inline, so a skip cannot hide in them.");
      return;
    }
    for (const item of bag.properties) {
      const name = keyOf(item);
      const value = item.value.type === "Literal" ? item.value.value : undefined;
      if (OPTIONS.has(name) && value !== false) this.note(this.unrun, item, `Delete ${name}; every test always runs.`);
      if (RETRIES.has(name) && value !== 0)
        this.note(this.unrun, item, `Delete ${name}; a test passes the first time or it fails.`);
    }
  }

  context(callee, args) {
    const curried = bare(callee)?.type === "CallExpression" ? memberName(bare(bare(callee).callee)) : null;
    if (curried === "each" && !this.e2e) return;
    const rows = curried === "each" ? bare(bare(callee).arguments[0]) : null;
    const inline = rows?.type === "ArrayExpression" ? rows.elements.map(bare) : [];
    const cells = inline.some((row) => row?.type === "SpreadElement" || row?.type === "Identifier") ? [] : inline;
    const spread = cells.length > 0 && cells.every((row) => row?.type === "ArrayExpression");
    for (const inner of args.flatMap(functionsIn)) {
      const last = Math.max(1, inner.params.length - 1);
      const afterRow = spread ? cells[0].elements.length : cells.length > 0 ? 1 : last;
      const param = inner.params[curried === "each" ? afterRow : curried === "for" ? 1 : 0];
      if (param) this.contexts.add(param);
      if (param?.type === "AssignmentPattern") this.contexts.add(param.left);
    }
  }

  contextUse(node) {
    const from = (value, name) => {
      const origin = this.scope.origin(value);
      return origin && this.contexts.has(origin.param) && origin.path.length === 0 && this.banned.has(name);
    };
    if (node.type === "MemberExpression" && from(node.object, memberName(node)))
      this.note(this.unrun, node, this.banned.get(memberName(node)));
    if (node.type === "VariableDeclarator" && node.id.type === "ObjectPattern")
      for (const item of node.id.properties)
        if (item.type !== "RestElement" && from(node.init, keyOf(item)))
          this.note(this.unrun, item, this.banned.get(keyOf(item)));
    if (this.contexts.has(node) && node.type === "ObjectPattern")
      for (const item of node.properties)
        if (this.banned.has(keyOf(item))) this.note(this.unrun, item, this.banned.get(keyOf(item)));
  }

  table(node, given) {
    const callee = bare(node.callee ?? node.tag ?? node);
    const name = memberName(callee);
    const kind = this.kind(callee);
    if (!TABLES.has(name) || !["test", "suite"].includes(kind)) return;
    const rows = bare(given);
    const isRow = (item) => item !== null && item.type !== "SpreadElement";
    if (rows?.type === "ArrayExpression" && rows.elements.length > 0 && rows.elements.every(isRow)) return;
    this.note(
      this.unrun,
      node,
      `Write every row inside the table's own array, as ${kind === "suite" ? "describe" : "test"}.${name}([{ given: 1, expected: 2 }]); jigo counts the rows there, and a variable, call, spread or condition can leave none.`,
    );
  }

  isGlobal(callee) {
    let root = bare(callee);
    while (root && root.type !== "Identifier") root = bare(root.object ?? root.callee ?? root.tag);
    return Boolean(root) && this.scope.find(root) === null;
  }

  placement(ancestors) {
    const inner = ancestors.findLastIndex((node) => FUNCTIONS.has(node.type));
    const branch = ancestors.slice(inner + 1).find((node) => BRANCHES.has(node.type));
    if (branch) return "Register the test unconditionally; use test.each for a table.";
    if (inner === -1) return null;
    const call = ancestors[inner - 1];
    const grouped = call?.type === "CallExpression" && call.arguments.includes(ancestors[inner]);
    if (grouped && this.kind(call.callee) === "suite") return this.placement(ancestors.slice(0, inner - 1));
    return "Register the test at the top level of the file or in a describe block, not in a function.";
  }

  call(node, ancestors) {
    this.table(node, node.arguments[0]);
    const kind = this.kind(node.callee);
    if (DERIVES.has(memberName(bare(node.callee))) && kind && passedOn(node, ancestors))
      this.note(this.hidden, node, "Call test.extend at the top level, as export const test = base.extend({ ... }).");
    if (!["test", "suite", "hook"].includes(kind)) return;
    const callee = bare(node.callee);
    const name = memberName(callee);
    if (name === "configure" && node.arguments.length > 0) this.settings(bare(node.arguments[0]));
    if (kind !== "suite") this.context(callee, node.arguments);
    if (kind === "hook" || QUIET.has(name)) return;
    const { body, bag } = this.options(node.arguments);
    if (UNRUN.has(name) && !body && ancestors.some(({ type }) => FUNCTIONS.has(type))) return;
    this.registered.push({ kind, node });
    if (this.isGlobal(callee) && !SKIPPED_NAMES.has(callee.name)) this.global ??= lineAt(this.text, node.start);
    if (SKIPPED_NAMES.has(callee.name))
      this.note(this.unrun, node, `Write test or describe instead of ${callee.name}, so it always runs.`);
    const place = this.placement(ancestors);
    if (place) this.note(this.hidden, node, place);
    if (bag) this.settings(bag);
    if (!body) this.note(this.unrun, node, `Give the ${kind} an inline function; without one nothing runs.`);
    else if (isEmpty(body.body)) this.note(this.unrun, node, `Write the ${kind}'s body; an empty one proves nothing.`);
    else if (isConditional(body.body))
      this.note(this.unrun, node, "Take the body out of its if, so the test always checks something.");
    if (body)
      for (const item of ownReturns(body.body))
        this.note(this.unrun, item, "Remove the early return; a test always runs to its end.");
  }

  member(node, ancestors) {
    const name = memberName(node);
    const kind = this.kind(node.object);
    if (kind === "mocker") this.mock(node, name, ancestors);
    if (kind === "space") this.reference(node, ancestors);
    if (kind !== "test" && kind !== "suite") return;
    if (name === null) this.note(this.unrun, node, "Name the method directly, so a skip cannot hide in it.");
    else if (UNRUN.has(name)) this.note(this.unrun, node, `Delete .${name}; every test always runs.`);
    const user = ancestors.findLast((item) => bare(item) === item);
    if (bare(user?.callee ?? user?.tag) !== node) this.table(node);
    if (!["name", "length"].includes(name)) this.reference(node, ancestors);
  }

  mock(node, name, ancestors) {
    if (ALLOWED.has(name) || (this.fixture && FIXTURE_ONLY.has(name))) return;
    const call = ancestors.at(-1);
    const [target, method] = call?.type === "CallExpression" && call.callee === node ? call.arguments : [];
    const network =
      bare(target)?.type === "Identifier" && bare(target).name === "globalThis" && textOf(method) === "fetch";
    if (name === "spyOn" && this.fixture && network) return;
    this.note(
      this.mocks,
      node,
      `Remove ${name === null ? "this call" : `vi.${name}`}; use the real code and database, and fake only an outside service, with MSW or vi.spyOn(globalThis, "fetch") in a *.fixture.ts.`,
    );
  }

  reference(node, ancestors) {
    if (!passedOn(node, ancestors)) return;
    const kind = this.kind(node);
    if (kind === null || kind === "space" || kind === "hook") return;
    this.note(
      kind === "mocker" ? this.mocks : this.hidden,
      node,
      `Call ${this.text.slice(node.start, node.end)} directly instead of passing it on.`,
    );
  }

  destructured(node) {
    if (node.type !== "VariableDeclarator" || node.id.type !== "ObjectPattern") return;
    const kind = this.kind(node.init);
    if (kind === "mocker")
      this.note(this.mocks, node, "Call vi's methods as vi.<method>, so jigo sees which ones the test uses.");
    else if (kind && kind !== "space")
      this.note(this.hidden, node, "Call the runner's methods as test.<method>, so jigo sees every test.");
  }

  makesRequire(input, seen = new Set()) {
    const node = bare(input);
    if (node?.type !== "Identifier") return memberName(node) === "createRequire";
    const binding = this.scope.find(node);
    if (!binding || seen.has(binding)) return node.name === "createRequire";
    if (binding.path.length > 0) return binding.path.at(-1) === "createRequire";
    return binding.init
      ? this.makesRequire(binding.init, new Set([...seen, binding]))
      : binding.name === "createRequire";
  }

  isRequire(input, seen = new Set()) {
    const node = bare(input);
    if (node?.type === "CallExpression") return this.makesRequire(node.callee);
    if (memberName(node) === "require") {
      const owner = bare(node.object);
      return owner.name === "module" && !this.scope.find(owner);
    }
    if (node?.type !== "Identifier") return false;
    const binding = this.scope.find(node);
    if (!binding) return node.name === "require";
    if (!binding.init || binding.path.length > 0 || seen.has(binding)) return false;
    return this.isRequire(binding.init, new Set([...seen, binding]));
  }

  loader(node, ancestors) {
    const isImport = node.type === "ImportExpression";
    if (!isImport && !(node.type === "CallExpression" && this.isRequire(node.callee))) return;
    const source = textOf(isImport ? node.source : node.arguments[0]);
    const runner = runnerOf(source ?? "");
    if (source === null && this.testing)
      this.note(this.hidden, node, "Write the path as plain text in an import statement at the top of the file.");
    else if (runner === "local" && !this.takesHelpers(source, ancestors))
      this.note(
        this.hidden,
        node,
        `Import ${source} with an import statement at the top of the file, so jigo sees every test that uses it.`,
      );
    else if (runner && runner !== "local")
      this.note(this.hidden, node, "Import the test runner with an import statement at the top of the file.");
  }

  takesHelpers(source, ancestors) {
    const user = ancestors.findLast((item) => bare(item) === item && item.type !== "AwaitExpression");
    const taken = user?.type === "AssignmentExpression" ? user.left : user?.id;
    if (taken?.type !== "ObjectPattern") return false;
    return taken.properties.every(
      (item) => !item.computed && item.value?.type === "Identifier" && this.named(source, keyOf(item)) === null,
    );
  }

  exported(node) {
    const check = (kind, name) => {
      if (kind === null || kind === "space" || (kind === "mocker" ? VI.has(name) : kindOf(name))) return;
      const wanted = kind === "mocker" ? "vi" : "test";
      this.note(
        kind === "mocker" ? this.mocks : this.hidden,
        node,
        `Export it as ${wanted} instead of ${name}, so jigo sees every use of it.`,
      );
    };
    if (node.type === "ExportDefaultDeclaration") check(this.kind(node.declaration), "default");
    if (node.type !== "ExportNamedDeclaration") return;
    for (const { id } of node.declaration?.declarations ?? [])
      if (id.type === "Identifier") check(this.kind(id), id.name);
    for (const { local, exported } of node.specifiers) {
      const from = local.name ?? local.value;
      check(node.source ? this.named(node.source.value, from) : this.kind(local), exported.name ?? exported.value);
    }
  }

  read() {
    walk(this.program, (node) => {
      if (/^(?:Import|Export\w+)Declaration$/.test(node.type)) this.imports(node);
    });
    walk(this.program, (node, ancestors) => {
      this.loader(node, ancestors);
      this.destructured(node);
      if (node.type === "CallExpression") this.call(node, ancestors);
      else if (node.type === "TaggedTemplateExpression") this.table(node);
      else if (node.type === "MemberExpression") this.member(node, ancestors);
      else if (node.type === "Identifier") this.reference(node, ancestors);
      else if (node.type.startsWith("Export")) this.exported(node);
      if (node.type === "MemberExpression" && node.object.type === "MetaProperty" && memberName(node) === "vitest")
        this.note(this.hidden, node, "Remove import.meta.vitest; source files never hold tests.");
    });
    walk(this.program, (node) => this.contextUse(node));
  }
}

export function readTests(file, text) {
  const testing = TEST_FILE.test(file);
  if (!WORDS.test(text) && !(testing && LOADS.test(text))) return null;
  const { program, broken } = parse(file, text);
  if (broken) return { broken };
  const reader = new Reader(text, program, {
    fixture: /\.fixture\.[cm]?[jt]sx?$/.test(file),
    testing,
    e2e: /^apps\/[^/]+\/e2e\//.test(file),
  });
  reader.read();
  const { registered, unrun, mocks, hidden, runners, global } = reader;
  return {
    tests: registered.filter(({ kind }) => kind === "test").length,
    registersAt: registered.length > 0 ? lineAt(text, registered[0].node.start) : null,
    runners,
    global,
    unrun,
    mocks,
    hidden,
  };
}
