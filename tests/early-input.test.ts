import { chromium } from "playwright-core";
import type { Page } from "playwright-core";
import { expect, onTestFinished, test } from "vitest";

import { startBuilt } from "./built-app.ts";

const KEEPS_PAGES = {
  channel: "chromium",
  ignoreDefaultArgs: ["--disable-back-forward-cache"],
};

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
      const [gone, setGone] = useState([]);
      const box = useRef(null);
      useChange(() => {
        setRows(["new", "one", "two"]);
        setText("From the app");
        const reached = () => { globalThis.reached = true; };
        for (const each of [document.body, box.current]) for (const type of ["encrypted", "dragend"]) each.addEventListener(type, reached, true);
      }, []);
      const remove = (row) => setGone((all) => [...all, row]);
      return <main ref={box} onEncryptedCapture={() => { globalThis.reached = true; }} onEncrypted={() => { globalThis.reached = true; }} onDragEndCapture={() => { globalThis.reached = true; }}>
        <input aria-label="name" value={text} onChange={({ target }) => setText(target.value)} />
        <ul>{rows.map((row) => <li key={row}><b>{row}</b><button type="button" onClick={() => remove(row)}>Delete by name</button></li>)}</ul>
        <ol>{rows.map((row, at) => <li key={at}><b>{row}</b><button type="button" onClick={() => remove(row)}>Delete by place</button></li>)}</ol>
        <div>{rows.map((row, at) => <div key={at}><b>{row}</b><button type="button" onClick={() => remove(row)}>Delete without a list</button></div>)}</div>
        <dl>{rows.map((row, at) => <section key={at}><input aria-label="row" value={row} readOnly /><button type="button" onClick={() => remove(row)}>Delete by field</button></section>)}</dl>
        <menu>{rows.map((row, at) => <li key={at}><img alt={row} /><button type="button" onClick={() => remove(row)}>Delete by picture</button></li>)}</menu>
        <menu>{rows.map((row, at) => <li key={at}><button type="button" onClick={() => remove(row)}>Delete one of the same</button></li>)}</menu>
        <menu>{rows.map((row, at) => <li key={at}>{row}<input aria-label="amount" onChange={() => remove(row)} /></li>)}</menu>
        <p role="status">{text + " gone " + gone.join()}</p>
      </main>;
    }`,
  "src/routes/covered.tsx": `
    import { createFileRoute } from "@tanstack/react-router";
    import { useEffect, useLayoutEffect, useRef, useState } from "react";
    export const Route = createFileRoute("/covered")({ component: Covered });
    const useChange = typeof document === "undefined" ? useEffect : useLayoutEffect;
    const HOW = { unseen: { visibility: "hidden" }, clear: { opacity: 0 }, dead: { pointerEvents: "none" } };
    function Covered() {
      const [hasStarted, setStarted] = useState(false);
      const [done, setDone] = useState([]);
      const dialog = useRef(null);
      useChange(() => { setStarted(true); if (location.search === "?dialog") dialog.current.showModal(); }, []);
      const act = (name) => () => setDone((all) => [...all, name]);
      return <main>
        <input aria-label="name" />
        {Object.entries(HOW).map(([name, style]) => <section key={name} style={hasStarted ? style : {}}><button type="button" onClick={act(name)}>{name}</button></section>)}
        <section inert={hasStarted}><button type="button" onClick={act("inert")}>inert</button></section>
        <section style={{ position: "relative" }}><button type="button" onClick={act("under")}>under</button><div style={{ position: "absolute", inset: 0, display: hasStarted ? "block" : "none" }} /></section>
        <section><button type="button" onClick={act("modal")}>modal</button></section>
        <dialog ref={dialog}>Sure?</dialog>
        <p role="status">{done.join()}</p>
      </main>;
    }`,
  "src/routes/pay.tsx": `
    import { createFileRoute } from "@tanstack/react-router";
    import { useState } from "react";
    export const Route = createFileRoute("/pay")({ component: Pay });
    function Pay() {
      const [amount, setAmount] = useState("");
      const [sent, setSent] = useState("");
      return <main><form onSubmit={(event) => { event.preventDefault(); setSent("sent " + amount); }}><input aria-label="name" type="number" value={amount} onChange={({ target }) => setAmount(target.value)} /><button disabled={amount === ""}>Pay</button></form><p role="status">{sent}</p></main>;
    }`,
  "src/routes/filter.tsx": `
    import { createFileRoute } from "@tanstack/react-router";
    import { useState } from "react";
    export const Route = createFileRoute("/filter")({ component: Filter });
    function Filter() {
      const [text, setText] = useState("");
      const [gone, setGone] = useState("");
      const rows = ["one", "two", "three"].filter((row) => row.startsWith(text));
      return <main><section><input aria-label="name" value={text} onChange={({ target }) => setText(target.value)} />{rows.map((row, at) => <div key={at}><b>{row}</b><button type="button" onClick={() => setGone(row)}>Delete</button></div>)}</section><p role="status">{gone}</p></main>;
    }`,
  "src/routes/orders.tsx": `
    import { createFileRoute } from "@tanstack/react-router";
    import { useEffect, useLayoutEffect, useState } from "react";
    export const Route = createFileRoute("/orders")({ component: Orders });
    const useChange = typeof document === "undefined" ? useEffect : useLayoutEffect;
    const START = { quantity: "", price: "", note: "" };
    function Orders() {
      const [text, setText] = useState("");
      const [goods, setGoods] = useState(["milk", "eggs"]);
      const [order, setOrder] = useState(START);
      const [mail, setMail] = useState("");
      const [line, setLine] = useState("");
      const [find, setFind] = useState("");
      const [one, setOne] = useState("");
      const [two, setTwo] = useState("");
      const [draws, setDraws] = useState(0);
      const [said, setSaid] = useState([]);
      const say = (...all) => setSaid((last) => [...last, all.join(" ")]);
      useChange(() => { setGoods(["eggs", "milk"]); const later = setTimeout(() => setDraws(1), 500); return () => clearTimeout(later); }, []);
      const field = (name) => <input aria-label={name} value={order[name]} onChange={({ target }) => setOrder((last) => ({ ...last, [name]: target.value }))} />;
      const rows = ["one", "two", "three"].filter((row) => row.startsWith(text));
      return <main>
        <form onSubmit={(event) => event.preventDefault()}><input aria-label="name" value={text} onChange={({ target }) => setText(target.value)} /><ul>{rows.map((row, at) => <li key={at}><b>{row}</b><button onClick={() => say("removed", row)}>Remove</button></li>)}</ul></form>
        <form onSubmit={(event) => event.preventDefault()}><input aria-label="search" value={text} onChange={({ target }) => setText(target.value)} />{rows.map((row, at) => <div key={at}><b>{row}</b><button onClick={() => say("dropped", row)}>Drop</button></div>)}</form>
        <ol>{goods.map((good, at) => <li key={at}><input aria-label="good" value={good} readOnly /><input aria-label="amount" onChange={({ target }) => say(good, target.value)} /><ul><li><input aria-label="inner" onChange={({ target }) => say("inner", good, target.value)} /></li></ul></li>)}</ol>
        <article>{field("quantity")}{field("price")}{field("note")}<b>{order.quantity * order.price}</b></article>
        <input aria-label="line" data-first={goods[0]} value={line} onChange={({ target }) => setLine(target.value)} />
        <form onSubmit={(event) => event.preventDefault()}><input aria-label="find" value={find} onChange={({ target }) => setFind(target.value)} />{[find === "" ? "apple" : "banana"].map((row, at) => <div key={at}><b>{row}</b><button onClick={() => say("erased", row)}>Erase</button></div>)}</form>
        <input aria-label="mail" type="email" data-draws={draws} value={mail} onChange={({ target }) => setMail(target.value)} />
        {["a", "b"].map((each) => <input key={each} aria-label={"one " + each} type="radio" checked={one === each} onChange={() => setOne(each)} />)}
        {["a", "b"].map((each) => <input key={each} aria-label={"two " + each} type="radio" checked={two === each} onChange={() => setTwo(each)} />)}
        <p role="status">{[said.join(), Object.values(order).join(), mail + line, one + two].join("|")}</p>
      </main>;
    }`,
  "src/routes/search.tsx": `
    import { createFileRoute } from "@tanstack/react-router";
    import { useEffect, useLayoutEffect, useState } from "react";
    export const Route = createFileRoute("/search")({ component: Search });
    const useChange = typeof document === "undefined" ? useEffect : useLayoutEffect;
    const HIDDEN = { position: "absolute", width: 1, height: 1, overflow: "hidden", clipPath: "inset(50%)" };
    function Search() {
      const [text, setText] = useState("");
      const [said, setSaid] = useState([]);
      const [isCovered, setCovered] = useState(false);
      useChange(() => setCovered(true), []);
      const form = (name, button) => <form onSubmit={(event) => { event.preventDefault(); setSaid((all) => [...all, name + " " + text]); }}><input aria-label={name} value={text} onChange={({ target }) => setText(target.value)} />{button}</form>;
      return <main>
        {form("name", null)}
        {form("none", <button style={{ display: "none" }}>Go</button>)}
        {form("reader", <button style={HIDDEN}>Go</button>)}
        <section style={{ position: "relative" }}>{form("covered", null)}<div style={{ position: "absolute", inset: 0, display: isCovered ? "block" : "none" }} /></section>
        <p role="status">{said.join()}</p>
      </main>;
    }`,
  "src/routes/heavy.tsx": `
    import { createFileRoute } from "@tanstack/react-router";
    import { useState } from "react";
    export const Route = createFileRoute("/heavy")({ component: Heavy });
    function Slow() {
      const until = typeof document === "undefined" ? 0 : performance.now() + 4;
      while (performance.now() < until);
      globalThis.hasBegun = until > 0;
      return null;
    }
    function Heavy() {
      const [said, setSaid] = useState([]);
      const [name, setName] = useState("");
      const [isOk, setOk] = useState(false);
      const [size, setSize] = useState("small");
      const say = (text) => setSaid((all) => [...all, text]);
      return <main>
        {Array.from({ length: 200 }, (_, at) => <Slow key={at} />)}
        <input aria-label="name" value={name} onChange={({ target }) => setName(target.value)} />
        <input aria-label="ok" type="checkbox" checked={isOk} onClick={() => say("clicked")} onChange={({ target }) => setOk(target.checked)} />
        <input aria-label="small" type="radio" name="size" checked={size === "small"} onChange={() => { setSize("small"); say("small"); }} />
        <input aria-label="large" type="radio" name="size" checked={size === "large"} onChange={() => { setSize("large"); say("large"); }} />
        <input aria-label="file" type="file" onChange={() => say("file")} />
        <select aria-label="kind" onChange={({ target }) => say(target.value)}><option>a</option><option>b</option></select>
        <section><button type="button" title="pay" onClick={() => say("paid")}>Pay</button></section>
        <p role="status">{said.join() + "|" + name + "|" + isOk}</p>
      </main>;
    }`,
  "src/soon.tsx": `
    import { useState } from "react";
    export default function Soon({ setNote }) {
      const [text, setText] = useState("");
      return <input aria-label="note" value={text} onChange={({ target }) => { setText(target.value); setNote(target.value); }} />;
    }`,
  "src/routes/send.tsx": `
    import { createFileRoute } from "@tanstack/react-router";
    import { lazy, Suspense, useState } from "react";
    const Soon = lazy(() => import("#/soon.tsx"));
    export const Route = createFileRoute("/send")({ component: Send });
    const PEOPLE = [{ name: "zoe", count: "1" }, { name: "bob", count: "5" }];
    function Send() {
      const [name, setName] = useState("");
      const [mail, setMail] = useState("");
      const [note, setNote] = useState("");
      const [people, setPeople] = useState(PEOPLE);
      const [said, setSaid] = useState([]);
      const say = (text) => setSaid((all) => [...all, text]);
      const send = (text) => (event) => { event.preventDefault(); say("sent " + text); };
      const count = (person, value) => setPeople((all) => all.map((each) => each.name === person ? { ...each, count: value } : each).toSorted((one, two) => one.count - two.count || one.name.localeCompare(two.name)));
      return <main>
        <form onSubmit={send(name)}><input aria-label="name" value={name} onChange={({ target }) => setName(target.value)} /></form>
        <form onSubmit={send(mail)}><input aria-label="mail" type="email" value={mail} onChange={({ target }) => setMail(target.value)} /><button onMouseDown={(event) => event.preventDefault()} onClick={() => say("clicked")}>Pay</button></form>
        <form onSubmit={send(note)}><Suspense fallback="waiting"><Soon setNote={setNote} /></Suspense><button onClick={() => say("clicked")}>Order</button></form>
        <ul>{people.map((person, at) => <li key={at}><b>{person.name}</b><input aria-label="count" value={person.count} onChange={({ target }) => count(person.name, target.value)} /><input aria-label="remark" onChange={({ target }) => say(person.name + " " + target.value)} /></li>)}</ul>
        <p role="status">{said.join()}</p>
      </main>;
    }`,
  "src/part.tsx": `
    import { useState } from "react";
    export default function Part() {
      const [text, setText] = useState("Old");
      const [sent, setSent] = useState("");
      return <form onSubmit={(event) => { event.preventDefault(); setSent(text); }}><input aria-label="name" name="text" value={text} onChange={({ target }) => setText(target.value)} /><p role="status">{text + " sent " + sent}</p></form>;
    }`,
  "src/routes/slow.tsx": `
    import { createFileRoute } from "@tanstack/react-router";
    import { lazy, Suspense } from "react";
    const Part = lazy(() => import("#/part.tsx"));
    export const Route = createFileRoute("/slow")({ component: () => <main><Suspense fallback="waiting"><Part /></Suspense></main> });`,
  "src/routes/settings.tsx": `
    import { createFileRoute } from "@tanstack/react-router";
    import { useEffect, useLayoutEffect, useState } from "react";
    export const Route = createFileRoute("/settings")({ component: Settings });
    const useChange = typeof document === "undefined" ? useEffect : useLayoutEffect;
    function Settings() {
      const [name, setName] = useState("Old");
      const [isTicked, setTicked] = useState(false);
      const [isOk, setOk] = useState(false);
      const [kind, setKind] = useState("a");
      const [isOn, setOn] = useState(false);
      const [agreed, setAgreed] = useState(0);
      const [mail, setMail] = useState("ab@c.test");
      const [amount, setAmount] = useState("");
      const [, draw] = useState(0);
      const [said, setSaid] = useState([]);
      const say = (text) => setSaid((all) => [...all, text]);
      useChange(() => { setTicked(true); setOn(true); draw(1); }, []);
      return <main>
        <form id="far" onSubmit={(event) => { event.preventDefault(); say("sent " + name); }}>
          <input aria-label="name" name="name" value={name} onChange={({ target }) => setName(target.value)} />
          <button type="reset">Reset</button>
        </form>
        <section><button form="far">Send</button></section>
        <input aria-label="by app" type="checkbox" checked={isTicked} onChange={() => say("by app")} />
        <input aria-label="range" type="range" onChange={() => say("range")} />
        <input aria-label="color" type="color" onChange={() => say("color")} />
        <select aria-label="pick" onChange={() => say("pick")}><option disabled>Pick one</option><option>one</option></select>
        <textarea aria-label="lines" defaultValue={"one\\r\\ntwo"} onChange={() => say("lines")} />
        <input aria-label="ok" type="checkbox" checked={isOk} onChange={({ target }) => { setOk(target.checked); say("ok " + target.checked); }} />
        <input aria-label="off" type="checkbox" disabled={isTicked} />
        <select aria-label="kind" value={kind} onChange={({ target }) => { setKind(target.value); say("kind " + target.value); }}><option value="a">a</option><option value="b">b</option></select>
        <input aria-label="free s" type="radio" name="free" defaultChecked onChange={() => say("free s")} />
        <input aria-label="free l" type="radio" name="free" onChange={() => say("free l")} />
        <input aria-label="mail" type="email" value={mail} onChange={({ target }) => setMail(target.value)} />
        <input aria-label="amount" type="number" value={amount} onChange={({ target }) => setAmount(target.value)} />
        <section><button type="button" role="switch" aria-checked={isOn} onClick={() => setOn(!isOn)}>Switch</button></section>
        <label><span role="checkbox" tabIndex={0} aria-checked={agreed % 2 === 1}><svg width="20" height="20" /></span><input type="checkbox" hidden onChange={() => setAgreed((last) => last + 1)} /></label>
        <input aria-label="native switch" type="checkbox" role="switch" onChange={({ target }) => say("switch " + target.checked)} />
        <details><summary role="button">Details</summary>Inside</details>
        <input aria-label="day" type="date" defaultValue="2026-12-31" onChange={({ target }) => say(target.value)} />
        <form action="" onSubmit={(event) => { event.preventDefault(); say("empty action"); }}><input aria-label="empty" name="empty" /></form>
        <section><button type="button" commandfor="more" command="toggle-popover">More</button><div id="more" popover="auto">Shown</div></section>
        <p role="status">{[said.join(), mail, amount, isOn, agreed].join("|")}</p>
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
  readonly proof?: (page: Page) => Promise<boolean>;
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
    },
    after: async (page) => press(page, "Save"),
    shows: "Old text|a@b.test|true|l|b| added 0",
    proof: async (page) => page.getByLabel("large").isChecked(),
  },
  "Enter sends the form once": {
    early: async (page) => {
      await write(page, " text");
      await page.keyboard.press("Enter");
    },
    shows: " added 0",
  },
  "an emptied field stays empty": {
    early: async (page) => {
      await page.getByLabel("name").fill("");
    },
    after: async (page) => press(page, "Save"),
    shows: "||false|s|a| added 0",
    holds: "",
  },
  "text that the browser filled in reaches the app": {
    early: async (page) =>
      page.getByLabel("mail").evaluate((field) => {
        setTimeout(() => {
          Object.assign(field, { value: "filled@in.test" });
          field.dispatchEvent(new Event("input", { bubbles: true }));
        }, 200);
      }),
    wait: 500,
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
  "Thai typing that is confirmed unchanged after the page runs": {
    early: async (page) => compose(page, ["กำ"]),
    after: async (page) => {
      await compose(page, [], "กำ");
      await press(page, "Save");
    },
    shows: "Oldกำ||false|s|a| added 0",
  },
  "one press acts once": {
    early: async (page) => press(page, "Add"),
    shows: " added 0",
  },
  "a double press acts once": {
    early: async (page) => button(page, "Add").dblclick(),
    shows: " added 0",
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
    shows: " added 0",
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
    shows: "Old text added 0",
  },
  "a value that the app set in the meantime stays": {
    path: "/changes",
    early: async (page) => write(page, " text"),
    shows: "From the app gone ",
  },
  "a button does nothing when its row has moved": {
    path: "/changes",
    early: async (page) => press(page, "Delete by name", 1),
    shows: "From the app gone ",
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
  "a row that shows its text in a field is not mistaken for another": {
    path: "/changes",
    early: async (page) => press(page, "Delete by field", 1),
    shows: "From the app gone ",
  },
  "text and Enter in a part whose file comes much later": {
    path: "/slow",
    early: async (page) => write(page, " text"),
    during: async (page) => {
      await Bun.sleep(LATE + 700);
      await page.keyboard.press("Enter");
      await Bun.sleep(1000);
    },
    shows: "Old text sent ",
  },
  "nothing that the app or the browser set is reported as a change": {
    path: "/settings",
    shows: "|ab@c.test||true|0",
  },
  "a button outside its form sends it once": {
    path: "/settings",
    early: async (page) => {
      await write(page, " text");
      await press(page, "Send");
    },
    shows: "|ab@c.test||true|0",
  },
  "a tick and a choice survive when the app draws again": {
    path: "/settings",
    early: async (page) => {
      await page.getByLabel("ok").click();
      await page.getByLabel("kind").selectOption("b");
    },
    shows: "ok true,kind b|ab@c.test||true|0",
    proof: async (page) => page.getByLabel("ok").isChecked(),
  },
  "a choice that only the page keeps stays": {
    path: "/settings",
    early: async (page) => page.getByLabel("free l").click(),
    shows: "free l|ab@c.test||true|0",
    proof: async (page) => page.getByLabel("free l").isChecked(),
  },
  "a tick in a field that the app has switched off stays": {
    path: "/settings",
    early: async (page) => page.getByLabel("off").click(),
    shows: "|ab@c.test||true|0",
    proof: async (page) => page.getByLabel("off").isChecked(),
  },
  "a switch that the app has turned on is not turned off": {
    path: "/settings",
    early: async (page) => page.getByText("Switch", { exact: true }).click(),
    shows: "|ab@c.test||true|0",
  },
  "a box in a label is ticked once": {
    path: "/settings",
    early: async (page) => page.locator("label [role=checkbox]").click(),
    shows: "|ab@c.test||true|1",
  },
  "a button that the browser handles itself acts once": {
    path: "/settings",
    early: async (page) => press(page, "More"),
    shows: "|ab@c.test||true|0",
    proof: async (page) => page.getByText("Shown").isVisible(),
  },
  "a row that shows only a picture is not mistaken for another": {
    path: "/changes",
    early: async (page) => press(page, "Delete by picture", 1),
    shows: "From the app gone ",
  },
  "rows that look the same are not mistaken for each other": {
    path: "/changes",
    early: async (page) => press(page, "Delete one of the same", 1),
    shows: "From the app gone ",
  },
  "text for one row does not reach another": {
    path: "/changes",
    early: async (page) => page.getByLabel("amount").nth(1).fill("50"),
    shows: "From the app gone ",
  },
  "a button that the person can no longer reach does nothing (unseen)": {
    path: "/covered",
    early: async (page) => press(page, "unseen"),
    shows: "",
  },
  "a button that the person can no longer reach does nothing (clear)": {
    path: "/covered",
    early: async (page) => press(page, "clear"),
    shows: "",
  },
  "a button that the person can no longer reach does nothing (dead)": {
    path: "/covered",
    early: async (page) => press(page, "dead"),
    shows: "",
  },
  "a button that the person can no longer reach does nothing (inert)": {
    path: "/covered",
    early: async (page) => press(page, "inert"),
    shows: "",
  },
  "a button that the person can no longer reach does nothing (under)": {
    path: "/covered",
    early: async (page) => press(page, "under"),
    shows: "",
  },
  "a button behind a dialog does nothing": {
    path: "/covered?dialog",
    early: async (page) => press(page, "modal"),
    shows: "",
  },
  "a button that is still there acts": {
    path: "/covered",
    early: async (page) => press(page, "modal"),
    shows: "",
  },
  "a tick box that is shown as a switch is switched once": {
    path: "/settings",
    early: async (page) => page.getByLabel("native switch").click(),
    shows: "switch true|ab@c.test||true|0",
    proof: async (page) => page.getByLabel("native switch").isChecked(),
  },
  "details that are shown as a button open once": {
    path: "/settings",
    early: async (page) => press(page, "Details"),
    shows: "|ab@c.test||true|0",
    proof: async (page) => page.getByText("Inside").isVisible(),
  },
  "a form with an empty address of its own keeps its text out of the address": {
    path: "/settings",
    early: async (page) => page.getByLabel("empty").press("Enter"),
    shows: "|ab@c.test||true|0",
  },
  "a choice that the person changes back stays changed back": {
    path: "/settings",
    early: async (page) => {
      await page.getByLabel("free l").click();
      await page.getByLabel("free s").click();
    },
    shows: "|ab@c.test||true|0",
    proof: async (page) => page.getByLabel("free s").isChecked(),
  },
  "Enter gives a number to the app before the form is sent": {
    path: "/pay",
    early: async (page) => page.getByLabel("name").pressSequentially("50"),
    shows: "sent 50",
    after: async (page) => page.keyboard.press("Enter"),
  },
  "a press is not done when the text that is given back changes the list": {
    path: "/filter",
    early: async (page) => {
      await page.getByLabel("name").fill("t");
      await press(page, "Delete");
    },
    shows: "",
  },
  "a button in a row does nothing when text in the same form changes the rows":
    {
      path: "/orders",
      early: async (page) => {
        await page.getByLabel("name").fill("t");
        await press(page, "Remove");
      },
      shows: "|,,||",
    },
  "a button without a row of its own does nothing when text in the same form changes the rows":
    {
      path: "/orders",
      early: async (page) => {
        await page.getByLabel("search").fill("t");
        await press(page, "Drop");
      },
      shows: "|,,||",
    },
  "text for a row that shows its name in a field does not reach another": {
    path: "/orders",
    early: async (page) => page.getByLabel("amount").nth(1).fill("50"),
    shows: "|,,||",
  },
  "text in a list inside a row does not reach another row": {
    path: "/orders",
    early: async (page) => page.getByLabel("inner").nth(1).fill("50"),
    shows: "|,,||",
  },
  "every field of a row reaches the app, also when the first changes the row": {
    path: "/orders",
    early: async (page) => {
      await page.getByLabel("quantity").fill("5");
      await page.getByLabel("price").fill("7");
      await page.getByLabel("note").fill("hello");
    },
    shows: "|5,7,hello||",
  },
  "an e-mail goes on where it was after the app draws the field again": {
    path: "/orders",
    early: async (page) => {
      await page.getByLabel("mail").focus();
      await page.keyboard.type("anna@");
    },
    after: async (page) => page.keyboard.type("b.test"),
    shows: "|,,|anna@b.test|",
  },
  "typing goes on after the early text when the app has drawn the field again":
    {
      path: "/orders",
      early: async (page) => {
        await page.getByLabel("line").focus();
        await page.keyboard.type("hello");
      },
      after: async (page) => page.keyboard.type(" you"),
      shows: "|,,|hello you|",
    },
  "typing that goes on while the page starts arrives whole": {
    path: "/orders",
    early: async (page) => {
      await page.getByLabel("line").focus();
      await page.keyboard.type("This is ");
    },
    during: async (page) =>
      page.keyboard.type("a sentence that nobody interrupts.", { delay: 12 }),
    shows: "|,,|This is a sentence that nobody interrupts.|",
  },
  "the only button of a list does nothing when text in the same form changes the list":
    {
      path: "/orders",
      early: async (page) => {
        await page.getByLabel("find").fill("b");
        await press(page, "Erase");
      },
      shows: "|,,||",
    },
  "a button whose own handler has run is not pressed again when the form is sent":
    {
      path: "/send",
      early: async (page) =>
        page.getByLabel("mail").pressSequentially("a@b.test"),
      after: async (page) => press(page, "Pay"),
      shows: "clicked,sent a@b.test",
    },
  "a form is not sent without the text of a part that comes later": {
    path: "/send",
    early: async (page) => page.getByLabel("note").fill("early"),
    during: async (page) => {
      await Bun.sleep(500);
      await press(page, "Order");
      await Bun.sleep(1500);
    },
    shows: "clicked",
  },
  "Enter sends a word that is still being composed": {
    path: "/send",
    early: async (page) => compose(page, ["hel"]),
    after: async (page) => {
      await compose(page, ["hello"]);
      await page.keyboard.press("Enter");
    },
    shows: "sent hello",
  },
  "a remark does not reach another row when a count sorts the rows": {
    path: "/send",
    early: async (page) => {
      await page.getByLabel("count").first().fill("5");
      await page.getByLabel("remark").first().fill("hello");
    },
    shows: "",
  },
  "choices without a name don't disturb each other": {
    path: "/orders",
    early: async (page) => {
      await page.getByLabel("one b").click();
      await page.getByLabel("two a").click();
    },
    shows: "|,,||ba",
  },
  "Enter sends a form whose button is hidden": {
    path: "/search",
    early: async (page) => {
      await page.getByLabel("none").fill("cat");
      await page.keyboard.press("Enter");
    },
    shows: "",
  },
  "Enter sends a form whose button is only for a screen reader": {
    path: "/search",
    early: async (page) => {
      await page.getByLabel("reader").fill("cat");
      await page.keyboard.press("Enter");
    },
    shows: "",
  },
  "Enter sends a form without a button": {
    path: "/search",
    early: async (page) => {
      await page.getByLabel("name").fill("cat");
      await page.keyboard.press("Enter");
    },
    shows: "",
  },
  "Enter does nothing when the form is covered": {
    path: "/search",
    early: async (page) => {
      await page.getByLabel("covered").fill("cat");
      await page.keyboard.press("Enter");
    },
    shows: "",
  },
  "text that the person erased with Reset stays erased": {
    path: "/settings",
    early: async (page) => {
      await write(page, " text");
      await press(page, "Reset");
    },
    shows: "|ab@c.test||true|0",
    holds: "Old",
  },
  "typing goes on at the same place in an e-mail": {
    path: "/settings",
    early: async (page) => {
      await page.getByLabel("mail").focus();
      await page.keyboard.press("Home");
      await page.keyboard.type("x");
    },
    after: async (page) => {
      await page.keyboard.type("y");
    },
    shows: "|xyab@c.test||true|0",
  },
  "a number that begins with a minus stays negative": {
    path: "/settings",
    early: async (page) => {
      await page.getByLabel("amount").focus();
      await page.keyboard.type("-");
    },
    after: async (page) => {
      await page.keyboard.type("5");
    },
    shows: "|ab@c.test|-5|true|0",
  },
  "an e-mail reaches the app when the person leaves the field": {
    path: "/settings",
    early: async (page) => page.getByLabel("mail").fill("new@c.test"),
    after: async (page) => page.getByLabel("name").focus(),
    shows: "|new@c.test||true|0",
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
    const { path = "/", early, wait = 0, during, after, holds, proof } = each;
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
    await page.route(/\/assets\/part-.*\.js$/u, async (route) => {
      await scripts.promise;
      await Bun.sleep(LATE + 1200);
      await route.continue();
    });
    await page.route(/\/assets\/soon-.*\.js$/u, async (route) => {
      await scripts.promise;
      await Bun.sleep(1000);
      await route.continue();
    });
    await page.route(/\/assets\/(?!part-|soon-).*\.js$/u, async (route) => {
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
    const isProven = (await proof?.(page)) ?? true;
    await page.close();
    return {
      shows,
      problems,
      visited,
      reached,
      isProven,
      ...(holds === undefined ? {} : { holds: held }),
    };
  }

  const wanted = ({ path = "/", shows, holds }: Case) => ({
    shows,
    problems: [],
    visited: [address + path],
    reached: false,
    isProven: true,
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

const ACTS_WHILE_STARTING = `
  const by = (label) => document.querySelector("[aria-label=" + label + "], [title=" + label + "]");
  const act = () => {
    const kind = location.search.slice(1);
    const on = by(kind);
    if (kind === "small" && on !== null) globalThis.isChosen ??= by("large").click() ?? true;
    if (!globalThis.hasBegun) {
      setTimeout(act);
      return;
    }
    globalThis.wasStarting = !Object.keys(on).some((key) => key.startsWith("__reactFiber"));
    if (kind === "ok" || kind === "pay" || kind === "small") {
      on.click();
      return;
    }
    if (kind === "file") {
      const chosen = new DataTransfer();
      chosen.items.add(new File(["made up"], "note.txt"));
      on.files = chosen.files;
    } else {
      on.value = "b";
    }
    for (const type of ["input", "change"]) on.dispatchEvent(new Event(type, { bubbles: true }));
  };
  setTimeout(act);`;

test("a change or a click without a pointer while the page starts reaches the app once", async () => {
  expect.hasAssertions();
  const { address } = await startBuilt(files);
  const browser = await chromium.launch();
  onTestFinished(async () => browser.close());
  const page = await browser.newPage();
  await page.addInitScript(ACTS_WHILE_STARTING);
  const wanted = {
    file: "file||false",
    kind: "b||false",
    name: "|b|false",
    ok: "clicked||true",
    small: "small||false",
    pay: "paid||false",
  };
  const found: Record<string, unknown> = {};
  for (const kind of Object.keys(wanted)) {
    await page.goto(`${address}/heavy?${kind}`);
    await page.waitForTimeout(400);
    await page.waitForTimeout(1200);
    found[kind] = [
      await page.evaluate("globalThis.wasStarting"),
      await page.locator("p[role=status]").textContent(),
    ];
  }
  expect(found).toStrictEqual(
    Object.fromEntries(
      Object.entries(wanted).map(([kind, shows]) => [kind, [true, shows]]),
    ),
  );
}, 60_000);

test("back never fills in what the last person typed, and a page from memory keeps the help of its fields", async () => {
  expect.hasAssertions();
  const { address } = await startBuilt(files);
  for (const options of [{}, KEEPS_PAGES]) {
    const browser = await chromium.launch(options);
    onTestFinished(async () => browser.close());
    const isKept = options === KEEPS_PAGES;
    const page = await browser.newPage({ baseURL: address });
    await page.route("/", async (route) => {
      const response = await route.fetch();
      const headers = { ...response.headers() };
      await route.fulfill({
        response,
        headers: isKept ? { ...headers, "cache-control": "private" } : headers,
      });
    });
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    await page.getByLabel("mail").evaluate((field) => {
      field.setAttribute("autocomplete", "email");
    });
    await page.getByLabel("mail").fill("first@person.test");
    await write(page, " secret");
    await page.goto("/late");
    await page.evaluate("void setTimeout(() => history.back())");
    await page.waitForFunction('location.pathname === "/"');
    await page.waitForTimeout(500);
    expect({
      name: await page.getByLabel("name").inputValue(),
      mail: await page.getByLabel("mail").inputValue(),
      help: await page.getByLabel("mail").getAttribute("autocomplete"),
    }).toStrictEqual(
      isKept
        ? { name: "Old secret", mail: "first@person.test", help: "email" }
        : { name: "Old", mail: "", help: null },
    );
  }
}, 60_000);
