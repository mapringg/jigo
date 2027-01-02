import { taken } from "./everywhere.ts";

export const everyTestRuns = {
  "MemberExpression[object.name=/^(test|describe)$/][property.name='concurrent'], CallExpression[callee.name='test'] > ObjectExpression > Property[value.raw!='false']:matches([key.name='concurrent'], [key.value='concurrent']), CallExpression[callee.callee.object.name='test'] > ObjectExpression > Property[value.raw!='false']:matches([key.name='concurrent'], [key.value='concurrent'])":
    "Run tests one after another. They share the fakes and the clock.",
  "MemberExpression[object.name=/^(test|describe)$/][property.name=/^(skip|skipIf|runIf|if|only|todo|fails|failing|fixme)$/]":
    "A test always runs. Repair it or delete it.",
};

const RESPONSE =
  "Call an HTTP response response, and call it answer only after it was read into { status, body }.";

const GIVEN_NAME =
  ":matches(VariableDeclarator > .id, :function > .params, AssignmentPattern > .left, ObjectPattern > Property > .value)";

export const answerNames = {
  [`Identifier[name='res']${GIVEN_NAME}:not(NewExpression[callee.name='Promise'] > :function > Identifier), CallExpression > MemberExpression.callee[property.name='json'] > Identifier[name=/^(result|answer)$/], CallExpression > MemberExpression.callee[property.name=/^(get|getSetCookie)$/] > MemberExpression[property.name='headers'] > Identifier[name=/^(result|answer)$/], VariableDeclarator[id.name=/^(result|answer)$/] > NewExpression[callee.name='Response'], VariableDeclarator[id.name=/^(result|answer)$/] > AwaitExpression > CallExpression:matches([callee.name='fetch'], [callee.object.name=/^(request|route)$/][callee.property.name=/^(get|post|fetch)$/])`]:
    RESPONSE,
  "CallExpression[callee.name=/^(parseJson|safeParseJson)$/] > MemberExpression[object.name='response'][property.name='body']":
    "This was already read into { status, body }, so call it answer. An HTTP response is called response.",
};

export const testHabits = {
  "CallExpression[callee.object.name='test'][callee.property.name='each']:matches([arguments.0.elements.0.type='ArrayExpression'], [arguments.0.expression.elements.0.type='ArrayExpression']), CallExpression[callee.callee.object.name='test'] > :function > ArrayPattern:first-child, CallExpression[callee.callee.object.name='test'] > :function[params.0.name='row'] > BlockStatement > VariableDeclaration > VariableDeclarator[id.type='ArrayPattern'][init.name='row']":
    'Write each row as an object, so a reader sees what each value means: test.for([{ title: "", status: 400 }])("answers $status", async ({ title, status }) => {}). Bun cuts a $ value after 40 characters. A row with one value needs no list: test.for(["a", "b"]).',
  "CallExpression[callee.name='describe'], MemberExpression[object.name='describe'], MemberExpression[object.name=/^(test|it)$/][property.name='describe'], ImportSpecifier[imported.name=/^(describe|suite)$/][local.name!='describe']":
    "Write the tests without describe. If the name of the group says something, put it into the name of each test. Tests that share set-up, such as test.override or beforeEach, go in a file of their own, with that set-up at the top.",
  "ImportSpecifier[imported.name='test'][local.name!='test'], ImportSpecifier[local.name='it'], CallExpression[callee.object.name=/^(test|it|base)$/][callee.property.name='extend']":
    "Use one test in each file, and call it test. Write a fixture of its own in a .fixture.ts file, and import test from there. Move tests that need another test to their own file.",
  ...answerNames,
};

const TEST_HELPERS = "#/lib/test.fixture.ts";

const oneTest = {
  "ImportDeclaration[source.value=/^(vitest|bun:test)$/] > ImportSpecifier[imported.name=/^(test|it)$/]": `Take test from #/lib/app.fixture.ts, which extends the test of ${TEST_HELPERS}, or from that file itself. Every test then starts at a fixed time and puts back what it changed. jigo fix writes test.fixture.ts.`,
};

const functionNamed = (name: string) =>
  `:matches(FunctionDeclaration[id.name=${name}] > Identifier.id, VariableDeclarator[id.name=${name}][init.type=/Function/] > Identifier.id, Property[key.name=${name}][value.type=/Function/] > Identifier.key, CallExpression[callee.property.name='extend'] > ObjectExpression > Property[key.name=${name}]:matches([value.elements.0.type=/Function/], [value.elements.0.type='Identifier'][value.elements.0.name!='undefined'], [value.type='Identifier'][value.name!='undefined']) > Identifier.key)`;

const ownSignIn = functionNamed(
  String.raw`/^((signed|log(ged)?)In(As|With|User|Admin)?|signInAs|login(As)?)$/`,
);

const oneHelperEach = (from: string) => ({
  "CallExpression[callee.object.name='vi'][callee.property.name='setSystemTime'], CallExpression[callee.object.name='vi'][callee.property.name='useFakeTimers']:not(:has(Property[key.name='toFake'] > ArrayExpression:has(> Literal[value='Date']) > Literal[value!='Date']))": `Set the time with clock("2026-01-31T00:00:00Z") ${from}. The real time comes back after the last clean-up. To fake another timer too, name both: vi.useFakeTimers({ toFake: ["Date", "setTimeout"] }). Without "Date", the test runs at the real time. A clean-up that waits for a timer calls vi.useRealTimers() first.`,
  "CallExpression:matches([callee.name=/^(subscribe|channel)$/], [callee.property.name=/^(subscribe|channel)$/]) > Literal[value=/^console\\.(error|log)$/]": `Read what the API logged with recordErrors() or recordLog() ${from}. Both give a list of lines that grows, and stop after the test.`,
});

const FROM_FILE = `from ${TEST_HELPERS}`;

const GIVEN =
  "that the test gets, as in async ({ clock, stubEnv, recordErrors, recordLog }) => {}";

const STUBS_SHELL =
  "CallExpression[callee.object.name='vi'][callee.property.name=/^(stubEnv|unstubAllEnvs)$/]";

const changesSettings =
  ":matches(AssignmentExpression[left.object.name='env'], AssignmentExpression[left.object.expression.name='env'], UnaryExpression[operator='delete'][argument.object.name='env'], CallExpression[callee.object.name=/^(Object|Reflect)$/][callee.property.name=/^(assign|set|deleteProperty|defineProperty)$/][arguments.0.name='env'])";

const changeSettings = (from: string) =>
  `Change a setting with stubEnv({ NAME: value }) ${from}. It puts the old value back after the test. For every test, call it in a fixture with { auto: true }. A fixture with { scope: "file" } takes stubEnvForFile instead.`;

const FROM_TEST =
  "/^(signIn|clock|stubEnv|stubEnvForFile|recordErrors|recordLog)$/";

export const inApiTest = {
  "CallExpression[callee.name='test'] > ObjectExpression > Property[key.name='retry'], CallExpression[callee.type='CallExpression'][callee.callee.object.name='test'] > ObjectExpression > Property[key.name='retry']":
    "Delete retry, and repair what makes the test fail now and then. What is left of a failed try can change the next test, and the run still passes.",
  ...oneTest,
  ...oneHelperEach(GIVEN),
  [ownSignIn]:
    "Move it to #/lib/app.fixture.ts, and add it to the test there as signIn: signIn(person) signs one person in and gives back a client for that person. Then take it from the test: async ({ signIn }) => {}. A second kind of person gets signIn<Kind>, such as signInAdmin.",
  [changesSettings]: changeSettings(GIVEN),
  [STUBS_SHELL]: `This changes the shell's settings, which env does not read again. Change env with stubEnv({ NAME: value }) ${GIVEN}. If the test starts another program that needs the setting, call vi.stubEnv in a .fixture.ts file.`,
  [`ImportSpecifier[imported.name=${FROM_TEST}], ${functionNamed(FROM_TEST)}`]:
    'Take it from the test: test("does something", async ({ signIn, clock, stubEnv, recordErrors, recordLog }) => {}). Write signIn in #/lib/app.fixture.ts and add it to the test there.',
};

export const inHelper = {
  ":matches(ExportNamedDeclaration, ExportAllDeclaration)[source]":
    "Delete this. Import it from the file that owns it.",
  "CallExpression[callee.property.name='extend'][arguments.length>1] > Literal:first-child":
    "Write all fixtures in one object: base.extend<{ name: Type }>({ name: async ({ other }, provide) => { await provide(value); } }). Options go beside the function: [async (...) => {}, { auto: true }].",
  ":function > ObjectPattern.params + Identifier[name='use']":
    "Call it provide, as in every project.",
  "CallExpression[callee.property.name='onCleanup']":
    "Clean up on the lines after await provide(...).",
};

export const inApiHelper = {
  ...oneTest,
  ...oneHelperEach(FROM_FILE),
  [ownSignIn]:
    "Call it signIn: signIn(person) signs one person in and gives back a client for that person. If an app signs in two kinds of people, name the second one signIn<Kind>, such as signInAdmin.",
  ...inHelper,
  [`:function ${changesSettings}`]: changeSettings(FROM_FILE),
  "ArrayExpression:has(> ObjectExpression:has(> Property[key.name='scope'][value.value='file'])) > :function CallExpression[callee.name='stubEnv']:not(ArrayExpression > :function :function CallExpression)":
    "Take stubEnvForFile from the fixture's first parameter: async ({ stubEnvForFile }, provide) => {}. What stubEnv changes ends with the first test, but this fixture lives until the file ends.",
  "CallExpression[callee.object.name='vi'][callee.property.name=/^(mock|doMock|stubGlobal|spyOn)$/]":
    "Run the real code. Fake only an outside service, with fake() from @mapringg/jigo/fake. Read the log with recordErrors() or recordLog().",
};

const AFTER_EACH =
  "CallExpression:matches([callee.name='afterEach'], [callee.property.name='afterEach'])";

export const apiCleanUp = {
  [AFTER_EACH]:
    "Clean up in the fixture that made it, or call onTestFinished where the test makes it.",
};

export const screenCleanUp = {
  [AFTER_EACH]:
    "Clean up in the fixture that made it, after its call to provide.",
};

const title = (start: string) =>
  `CallExpression:matches([callee.name='test'], [callee.callee.object.name='test'][callee.callee.property.name=/^(each|for)$/]) > :matches(Literal[value=/^${start}/], TemplateLiteral:has(> TemplateElement:first-child[value.raw=/^${start}/])):first-child`;

export const smallTitle = {
  [title("[A-Z][a-z]")]:
    "Start the name of an API test with a small letter. If it starts with a name, put another word first.",
};

export const capitalTitle = {
  [title("[a-z]")]: "Start the name of an end-to-end test with a capital.",
};

export const hasGone = {
  "MemberExpression[property.name='toBeHidden'][object.property.name='not']":
    "Use toBeVisible().",
  "MemberExpression[property.name='toBeHidden']:not([object.property.name='not'])":
    "Use toHaveCount(0), which proves that it has gone. Use not.toBeVisible() only for something that stays in the page while it is hidden.",
};

const CLOSES = String.raw`[^"']*["'](?= ?[is]?\])`;

const UNQUOTED = String.raw`^(${CLOSES}|(?!${CLOSES}))([^"']|"[^"]*"|'[^']*')*?`;

const HAS_ROLE = String.raw`((?<![^])|[ >+~,(])(a|article|aside|button|dd|dialog|div|dl|dt|footer|form|h[1-6]|header|input(?![^ >+~,]*\[type=.?file)|label|li|main|nav|ol|option|p|section|select|span|table|tbody|td|textarea|th|thead|tr|ul)(?=[ >+~,:.#)]|\[|$)`;

const SEEN_NAME = String.raw`[.#][a-z][\w-]*|\[(alt|aria-label|href|placeholder|role|title)(?![\w-]|=.?(none|presentation))`;

const seen = `/${UNQUOTED}(${HAS_ROLE}|${SEEN_NAME})/i`;

const IN_PAGE =
  "CallExpression[callee.property.name=/^(evaluate|evaluateHandle|waitForFunction|addInitScript)$/]";

export const stopsWrites = {
  "ImportDeclaration[source.value=/^(e2e|@e2e-dev\\/web)$/] > ImportSpecifier[imported.name='test']":
    "Take test from @mapringg/jigo/e2e/browser. It stops every write that the test did not plan with allowWrites(...), and every request that would leave this computer.",
};

export const inScreenTest = {
  [`ImportDeclaration[source.value=/^((node:)?timers(\\/promises)?|#\\/lib\\/timer\\.ts)$/], ${taken("sleep|sleepSync")}, ImportDeclaration[source.value='bun'] > ImportSpecifier[imported.name=/^sleep(Sync)?$/], CallExpression:matches([callee.name=/^set(Timeout|Interval)$/], [callee.object.name=/^(globalThis|window)$/][callee.property.name=/^set(Timeout|Interval)$/]):not(${IN_PAGE} *)`]:
    "Do not wait for a fixed time. Wait for what must happen with expect(...) or expect.poll(...). Wait until nothing moves with waitUntilStill(browser) from @mapringg/jigo/e2e/browser. To answer late, hold the answer back with Promise.withResolvers() until the page shows what it must show.",
  "Literal[value=/skills\\/verify-.+\\/app\\.(mjs|ts)$/], TemplateElement[value.raw=/skills\\/verify-.+\\/app\\.(mjs|ts)$/]":
    "Ask the launcher with launcherStatus(schema) from @mapringg/jigo/e2e/launcher, which finds it by itself.",
  "ImportDeclaration[source.value=/^zod(\\/v4)?$/]":
    'Import it from "zod/mini", as in every end-to-end test.',
  "CallExpression[callee.object.name='browser'][callee.property.name='goto'][arguments.length=1] > :matches(Literal[value=/^\\//], TemplateLiteral:has(> TemplateElement:first-child[value.raw=/^\\//])):first-child":
    "Open a page of the app itself with app.open(...).",
  [`CallExpression[callee.property.name='locator'] > :matches(Literal[value=${seen}], TemplateLiteral:has(> TemplateElement[value.raw=${seen}])):first-child`]:
    'Find it as a person does, with getByRole("row"), getByRole("main"), getByLabel(...) or getByText(...). Only what has no role and no text, such as video or [data-region="posts"], takes locator(...), inside what was found by its role.',
};

export const hasTest = {
  "CallExpression[callee.name='test'], CallExpression[callee.callee.object.name='test']":
    'Add a test: test("does something", async () => {}).',
};

export const hollow = (names: string) => ({
  [`CallExpression[callee.object.name='z'][callee.property.name=/^(${names})$/], CallExpression[callee.object.name='z'][callee.property.name='custom'][arguments.length=0]`]:
    "This accepts every value. Describe the value with z.object, z.string and so on.",
  "TSAsExpression:not([typeAnnotation.typeName.name='const'])":
    "Do not claim a type for a schema. Let z.infer read it from the schema.",
});

export const hollowTable = {
  ...hollow("any"),
  "CallExpression[callee.object.name='z'][callee.property.name='unknown']:not(VariableDeclarator[id.name=/^unchecked[A-Z]/] > CallExpression)":
    "Describe the value with z.object, z.string and so on. If nobody can know its form, say so in a name, const uncheckedPayload = z.unknown(), and check it where it is read.",
};
