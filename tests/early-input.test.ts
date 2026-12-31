import { chromium } from "playwright-core";
import type { Page } from "playwright-core";
import { expect, onTestFinished, test } from "vitest";

import { startBuilt } from "./built-app.ts";

const files = {
  "package.json": '{ "type": "module", "imports": { "#/*": "./src/*" } }',
  "tsconfig.json": '{ "compilerOptions": { "jsx": "react-jsx" } }',
  "vite.config.ts": `
    import { webConfig } from "./src/lib/web-config.ts";
    export default webConfig();`,
  "src/start.ts": `
    import { createStart } from "@tanstack/react-start";
    import { hideErrorDetails, refuseOtherSites } from "#/lib/start-guards.ts";
    export const startInstance = createStart(() => ({ requestMiddleware: [refuseOtherSites()], serializationAdapters: [hideErrorDetails] }));`,
  "src/router.tsx": `
    import { createRouter } from "@tanstack/react-router";
    import { routeTree } from "#/route-tree.gen.ts";
    export const getRouter = () => createRouter({ routeTree, ssr: { nonce: "made-up" } });`,
  "src/routes/__root.tsx": `
    import { createRootRoute, HeadContent, Outlet, Scripts } from "@tanstack/react-router";
    import { EarlyInput, whenRunning } from "#/lib/early-input.ts";
    const RootDocument = ({ children }) => <html lang="en" {...whenRunning}><head><HeadContent /></head><body><EarlyInput />{children}<Scripts /></body></html>;
    export const Route = createRootRoute({
      headers: () => ({ "content-security-policy": "script-src 'self' 'nonce-made-up'" }),
      shellComponent: RootDocument,
      component: Outlet,
    });`,
  "src/routes/index.tsx": `
    import { createFileRoute } from "@tanstack/react-router";
    import { useState } from "react";
    export const Route = createFileRoute("/")({ component: Notes });
    function Notes() {
      const [name, setName] = useState("Old");
      const [mail, setMail] = useState("");
      const [isOk, setOk] = useState(false);
      const [size, setSize] = useState("s");
      const [kind, setKind] = useState("a");
      const [file, setFile] = useState("");
      const [sent, setSent] = useState([]);
      const [count, setCount] = useState(0);
      const send = (event) => {
        event.preventDefault();
        setSent((all) => [...all, [name, mail, isOk, size, kind, file].join("|")]);
      };
      return <main>
        <form onSubmit={send}>
          <input aria-label="name" name="name" value={name} onChange={({ target }) => setName(target.value)} />
          <input aria-label="mail" name="mail" type="email" value={mail} onChange={({ target }) => setMail(target.value)} />
          <input aria-label="ok" type="checkbox" checked={isOk} onChange={({ target }) => setOk(target.checked)} />
          <input aria-label="small" type="radio" name="size" checked={size === "s"} onChange={() => setSize("s")} />
          <input aria-label="large" type="radio" name="size" checked={size === "l"} onChange={() => setSize("l")} />
          <select aria-label="kind" value={kind} onChange={({ target }) => setKind(target.value)}><option value="a">a</option><option value="b">b</option></select>
          <input aria-label="file" type="file" onChange={({ target }) => setFile(target.files[0].name)} />
          <button>Save</button>
        </form>
        <section><button type="button" onClick={() => setCount((last) => last + 1)}>Add</button></section>
        <p role="status">{sent.join(";") + " added " + count}</p>
      </main>;
    }`,
  "src/routes/late.tsx": `
    import { createFileRoute } from "@tanstack/react-router";
    import { Suspense, use, useState } from "react";
    const isServer = typeof document === "undefined";
    export const Route = createFileRoute("/late")({
      loader: () => ({ part: new Promise((resolve) => setTimeout(resolve, 900, "")) }),
      component: () => <main><Suspense fallback="waiting"><Late part={Route.useLoaderData().part} /></Suspense></main>,
    });
    function Late({ part }) {
      const [text, setText] = useState("Old" + use(part));
      const [count, setCount] = useState(0);
      return <><input aria-label="name" value={text} onChange={({ target }) => setText(target.value)} /><section><button type="button" onClick={() => setCount((last) => last + 1)}>Add</button></section><p role="status">{text + " added " + count}</p></>;
    }`,
  "src/routes/changes.tsx": `
    import { createFileRoute } from "@tanstack/react-router";
    import { useEffect, useLayoutEffect, useRef, useState } from "react";
    export const Route = createFileRoute("/changes")({ component: Changes });
    const useChange = typeof document === "undefined" ? useEffect : useLayoutEffect;
    function Changes() {
      const [rows, setRows] = useState(["one", "two"]);
      const [text, setText] = useState("Old");
      const [isOn, setOn] = useState(false);
      const [gone, setGone] = useState([]);
      const box = useRef(null);
      useChange(() => {
        setRows(["new", "one", "two"]);
        setText("From the app");
        setOn(false);
        const reached = () => { globalThis.reached = true; };
        for (const each of [document.body, box.current]) each.addEventListener("touchcancel", reached, true);
      }, []);
      const remove = (row) => setGone((all) => [...all, row]);
      return <main ref={box} onTouchCancel={() => { globalThis.reached = true; }}>
        <input aria-label="name" value={text} onChange={({ target }) => setText(target.value)} />
        <ul>{rows.map((row) => <li key={row}><b>{row}</b><button type="button" onClick={() => remove(row)}>Delete by name</button></li>)}</ul>
        <ol>{rows.map((row, at) => <li key={at}><b>{row}</b><button type="button" onClick={() => remove(row)}>Delete by place</button></li>)}</ol>
        <div>{rows.map((row, at) => <div key={at}><b>{row}</b><button type="button" onClick={() => remove(row)}>Delete without a list</button></div>)}</div>
        <p role="status">{text + " gone " + gone.join()}</p>
      </main>;
    }`,
};

const button = (page: Page, name: string, at = 0) =>
  page.getByRole("button", { name, exact: true }).nth(at);
const press = async (page: Page, name: string, at = 0) =>
  button(page, name, at).click();

async function write(page: Page, text: string) {
  await page.getByLabel("name").focus();
  await page.keyboard.press("End");
  await page.keyboard.type(text);
}

async function compose(page: Page, texts: readonly string[], end?: string) {
  const session = await page.context().newCDPSession(page);
  await page.getByLabel("name").focus();
  await page.keyboard.press("End");
  for (const text of texts) {
    await session.send("Input.imeSetComposition", {
      text,
      selectionStart: text.length,
      selectionEnd: text.length,
    });
  }
  if (end !== undefined) {
    await session.send("Input.insertText", { text: end });
  }
}

type Case = {
  readonly path?: string;
  readonly early?: (page: Page) => Promise<unknown>;
  readonly wait?: number;
  readonly during?: (page: Page) => Promise<unknown>;
  readonly after?: (page: Page) => Promise<unknown>;
  readonly shows: string;
  readonly holds?: string;
};

const LATE = 3300;
const cases: Record<string, Case> = {
  "typed text reaches the app": {
    early: async (page) => write(page, " text"),
    after: async (page) => press(page, "Save"),
    shows: "Old text||false|s|a| added 0",
  },
  "every kind of field reaches the app before the press on Save": {
    early: async (page) => {
      await write(page, " text");
      await page.getByLabel("mail").fill("a@b.test");
      await page.getByLabel("ok").click();
      await page.getByLabel("large").click();
      await page.getByLabel("kind").selectOption("b");
      await page.getByLabel("file").setInputFiles({
        name: "note.txt",
        mimeType: "text/plain",
        buffer: Buffer.from("made up"),
      });
      await press(page, "Save");
    },
    shows: "Old text|a@b.test|true|l|b|note.txt added 0",
  },
  "Enter sends the form once": {
    early: async (page) => {
      await write(page, " text");
      await page.keyboard.press("Enter");
    },
    shows: "Old text||false|s|a| added 0",
  },
  "an emptied field stays empty": {
    early: async (page) => {
      await page.getByLabel("name").fill("");
      await press(page, "Save");
    },
    shows: "||false|s|a| added 0",
    holds: "",
  },
  "text that the browser filled in reaches the app": {
    early: async (page) =>
      page.getByLabel("mail").evaluate((field) => {
        Object.assign(field, { value: "filled@in.test" });
      }),
    after: async (page) => press(page, "Save"),
    shows: "Old|filled@in.test|false|s|a| added 0",
  },
  "Thai typing that ends before the page runs": {
    early: async (page) => compose(page, ["ก", "กำ"], "กำลัง"),
    after: async (page) => press(page, "Save"),
    shows: "Oldกำลัง||false|s|a| added 0",
  },
  "Thai typing that goes on while the page starts": {
    early: async (page) => compose(page, ["ก", "กำ"]),
    after: async (page) => {
      await compose(page, ["กำล"], "กำลัง");
      await press(page, "Save");
    },
    shows: "Oldกำลัง||false|s|a| added 0",
  },
  "one press acts once": {
    early: async (page) => press(page, "Add"),
    shows: " added 1",
  },
  "a double press acts once": {
    early: async (page) => button(page, "Add").dblclick(),
    shows: " added 1",
  },
  "a press is not done after three seconds": {
    early: async (page) => press(page, "Add"),
    wait: LATE,
    shows: " added 0",
  },
  "a press is not done after another key": {
    early: async (page) => {
      await press(page, "Add");
      await write(page, " text");
    },
    shows: " added 0",
  },
  "only the last press is done": {
    early: async (page) => {
      await press(page, "Save");
      await press(page, "Add");
    },
    shows: " added 1",
  },
  "a press is not done after a press somewhere else": {
    early: async (page) => {
      await press(page, "Add");
      await page.mouse.click(5, 500);
    },
    shows: " added 0",
  },
  "presses while the page starts each act once": {
    during: async (page) => {
      for (let times = 1; times <= 12; times += 1) {
        await press(page, "Add");
        await page.getByText(`added ${times}`).waitFor();
      }
    },
    shows: " added 12",
  },
  "text and a press in a part that arrives late": {
    path: "/late",
    early: async (page) => {
      await write(page, " text");
      await press(page, "Add");
    },
    shows: "Old text added 1",
  },
  "a value that the app set in the meantime stays": {
    path: "/changes",
    early: async (page) => write(page, " text"),
    shows: "From the app gone ",
  },
  "a row that keeps its button is the one that is deleted": {
    path: "/changes",
    early: async (page) => press(page, "Delete by name", 1),
    shows: "From the app gone two",
  },
  "a button that now belongs to another row does nothing": {
    path: "/changes",
    early: async (page) => press(page, "Delete by place", 1),
    shows: "From the app gone ",
  },
  "a button does nothing when rows without a list have moved": {
    path: "/changes",
    early: async (page) => press(page, "Delete without a list", 1),
    shows: "From the app gone ",
  },
  "nothing is given back after the person left the page": {
    early: async (page) => {
      await write(page, " text");
      await press(page, "Add");
      await page.evaluate(
        'void dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }))',
      );
    },
    after: async (page) => press(page, "Save"),
    shows: "Old||false|s|a| added 0",
  },
};

test("what a person does before the page runs is not lost, and is never done late, twice or to something else", async () => {
  expect.hasAssertions();
  const { address } = await startBuilt(files);
  const browser = await chromium.launch();
  onTestFinished(async () => browser.close());

  async function run(each: Case, size: { width: number; height: number }) {
    const { path = "/", early, wait = 0, during, after, holds } = each;
    const page = await browser.newPage({ viewport: size });
    const problems: string[] = [];
    const visited: string[] = [];
    page.on("pageerror", ({ message }) => problems.push(message));
    page.on("console", (message) => {
      if (message.type() === "error") {
        problems.push(message.text());
      }
    });
    page.on("request", (request) => {
      if (request.isNavigationRequest()) {
        visited.push(request.url());
      }
    });
    const scripts = Promise.withResolvers<undefined>();
    await page.route(/\/assets\/.*\.js$/u, async (route) => {
      await scripts.promise;
      await route.continue();
    });
    await page.goto(address + path, { waitUntil: "commit" });
    await page.getByLabel("name").waitFor();
    await early?.(page);
    await Bun.sleep(wait);
    scripts.resolve(undefined);
    await during?.(page);
    await page.waitForLoadState("load");
    await Bun.sleep(700);
    await after?.(page);
    const shows = await page.locator("p[role=status]").textContent();
    const reached = await page.evaluate(() => "reached" in globalThis);
    const held = await page.getByLabel("name").inputValue();
    await page.close();
    return {
      shows,
      problems,
      visited,
      reached,
      ...(holds === undefined ? {} : { holds: held }),
    };
  }

  const wanted = ({ path = "/", shows, holds }: Case) => ({
    shows,
    problems: [],
    visited: [address + path],
    reached: false,
    ...(holds === undefined ? {} : { holds }),
  });
  const all = Object.entries(cases);
  for (const size of [
    { width: 1280, height: 800 },
    { width: 390, height: 844 },
  ]) {
    const found = await Promise.all(
      all.map(async ([name, each]) => [name, await run(each, size)]),
    );
    expect(Object.fromEntries(found)).toStrictEqual(
      Object.fromEntries(all.map(([name, each]) => [name, wanted(each)])),
    );
  }
}, 90_000);
