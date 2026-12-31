import { chromium } from "playwright-core";
import type { Page } from "playwright-core";
import { expect, onTestFinished, test } from "vitest";

import { KEEPS_PAGES } from "../testing/kept-pages.ts";
import { PERSON, startBuilt } from "./built-app.ts";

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
    import { whenRunning } from "#/lib/early-input.ts";
    import { rootHead } from "#/lib/root-head.ts";
    const RootDocument = ({ children }) => <html lang="en" {...whenRunning}><head><HeadContent /></head><body>{children}<Scripts /></body></html>;
    export const Route = createRootRoute({
      head: () => rootHead({ title: "Notes", styles: "data:text/css,", icons: [] }),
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
  "src/routes/plain.tsx": `
    import { createFileRoute } from "@tanstack/react-router";
    import { useEffect, useLayoutEffect, useState } from "react";
    export const Route = createFileRoute("/plain")({ component: Plain });
    const useChange = typeof document === "undefined" ? useEffect : useLayoutEffect;
    function Plain() {
      const [hasChanged, setChanged] = useState(false);
      const [said, setSaid] = useState([]);
      useChange(() => setChanged(true), []);
      const say = (row) => ({ target }) => setSaid((all) => [...all, row + " " + target.value]);
      const goods = hasChanged ? ["ham", "eggs"] : ["eggs", "ham"];
      return <main>
        <input aria-label="name" />
        <div>{[hasChanged ? "banana" : "apple"].map((row, at) => <div key={at}><div><b>{row}</b></div><div><label>Amount <input aria-label="single" onChange={say(row)} /></label></div></div>)}</div>
        <div>{goods.map((row, at) => <div key={at}><b key={row}>{row}</b><form><input aria-label="inner" onChange={say(row)} /></form></div>)}</div>
        <div>{(hasChanged ? ["new", "one"] : ["one"]).map((row, at) => <div key={at}><input aria-label="blind" onChange={say(row)} /></div>)}</div>
        <div>{goods.map((row, at) => <div key={at}><b>{row}</b><input aria-label="tick" type="checkbox" onChange={say(row)} /><select aria-label="pick" onChange={say(row)}><option>a</option><option>b</option></select></div>)}</div>
        <p role="status">{said.join()}</p>
      </main>;
    }`,
  "src/routes/list.tsx": `
    import { createFileRoute } from "@tanstack/react-router";
    import { Suspense, use, useEffect, useLayoutEffect, useState } from "react";
    const useChange = typeof document === "undefined" ? useEffect : useLayoutEffect;
    const PLACEHOLDERS = { bones: <i />, words: <p>Loading…</p>, both: <p>Loading…</p>, count: <i />, none: <i /> };
    export const Route = createFileRoute("/list")({
      validateSearch: ({ kind, late }) => ({ kind, late }),
      loaderDeps: ({ search }) => search,
      loader: ({ deps }) => ({ rows: new Promise((resolve) => setTimeout(resolve, Number(deps.late), ["one", "two"])) }),
      component: List,
    });
    function Rows({ rows }) { return <ul>{use(rows).map((row) => <li key={row}>{row}<input aria-label="amount" /></li>)}</ul>; }
    function List() {
      const { kind } = Route.useSearch();
      const [text, setText] = useState("");
      const [count, setCount] = useState(0);
      useChange(() => { if (kind === "count" || kind === "both") setCount(2); }, []);
      return <main><div><h1>People</h1><div><input aria-label="name" type={kind === "count" || kind === "both" ? "search" : "text"} value={text} onChange={({ target }) => setText(target.value)} /><p>{count} results</p></div><div><Suspense fallback={PLACEHOLDERS[kind]}><Rows rows={Route.useLoaderData().rows} /></Suspense></div></div><p role="status">{text}</p></main>;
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
  "src/routes/moves.tsx": `
    import { createFileRoute } from "@tanstack/react-router";
    import { useEffect, useLayoutEffect, useState } from "react";
    export const Route = createFileRoute("/moves")({ validateSearch: ({ kind }) => ({ kind }), component: Moves });
    const useChange = typeof document === "undefined" ? useEffect : useLayoutEffect;
    const EGGS = { name: "eggs", count: "9", isOn: false };
    const HAM = { name: "ham", count: "5", isOn: true };
    const FIELDS = {
      later: (row, say) => <><b>{row.name}</b><input aria-label="count" defaultValue={row.count} onChange={say} /></>,
      mark: (row, say) => <><a href={"/" + row.name}>Open</a><input aria-label="count" onChange={say} /></>,
      place: (row, say) => <input aria-label="count" onChange={say} />,
      tick: (row, say) => <><b>{row.name}</b><input aria-label="count" type="checkbox" checked={row.isOn} onChange={say} /></>,
      choice: (row, say) => <><b>{row.name}</b><select aria-label="count" value={row.count} onChange={say}><option>1</option><option>5</option><option>9</option></select></>,
    };
    function Moves() {
      const { kind } = Route.useSearch();
      const [hasMoved, setMoved] = useState(false);
      const [isOn, setOn] = useState(false);
      const [lines, setLines] = useState("");
      const [said, setSaid] = useState([]);
      const move = () => { setMoved(true); setOn(true); };
      useChange(() => { if (kind !== "later") move(); }, []);
      useEffect(() => { if (kind === "later") move(); }, []);
      const moved = kind === "mark" ? [HAM] : [HAM, EGGS];
      const rows = hasMoved ? moved : [EGGS];
      const say = (row) => ({ target }) => setSaid((all) => [...all, row.name + " " + target.value]);
      return <main>
        <input aria-label="name" />
        {kind in FIELDS && <ul>{rows.map((row, at) => <li key={at}>{FIELDS[kind](row, say(row))}</li>)}</ul>}
        {kind === "toggle" && <input aria-label="toggle" type="checkbox" checked={isOn} onChange={() => setOn((last) => !last)} />}
        {kind === "off" && <input aria-label="off" disabled={hasMoved} onChange={say(EGGS)} />}
        {kind === "lines" && <textarea aria-label="lines" data-started={hasMoved} value={lines} onChange={({ target }) => setLines(target.value)} />}
        <p role="status">{said.join() + "|" + lines + "|" + isOn}</p>
      </main>;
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
      const [hasStarted, setStarted] = useState(false);
      const [order, setOrder] = useState(START);
      const [mail, setMail] = useState("");
      const [line, setLine] = useState("");
      const [find, setFind] = useState("");
      const [one, setOne] = useState("");
      const [two, setTwo] = useState("");
      const [draws, setDraws] = useState(0);
      const [said, setSaid] = useState([]);
      const say = (...all) => setSaid((last) => [...last, all.join(" ")]);
      useChange(() => { setStarted(true); if (location.search === "?sort") setGoods(["eggs", "milk"]); const later = setTimeout(() => setDraws(1), 500); return () => clearTimeout(later); }, []);
      const field = (name) => <input aria-label={name} value={order[name]} onChange={({ target }) => setOrder((last) => ({ ...last, [name]: target.value }))} />;
      const rows = ["one", "two", "three"].filter((row) => row.startsWith(text));
      return <main>
        <form onSubmit={(event) => event.preventDefault()}><input aria-label="name" value={text} onChange={({ target }) => setText(target.value)} /><ul>{rows.map((row, at) => <li key={at}><b>{row}</b><button onClick={() => say("removed", row)}>Remove</button></li>)}</ul></form>
        <form onSubmit={(event) => event.preventDefault()}><input aria-label="search" value={text} onChange={({ target }) => setText(target.value)} />{rows.map((row, at) => <div key={at}><b>{row}</b><button onClick={() => say("dropped", row)}>Drop</button></div>)}</form>
        <ol>{goods.map((good, at) => <li key={at}><article>{good}</article><input aria-label="nested" onChange={({ target }) => say("nested", good, target.value)} /><input aria-label="good" value={good} readOnly /><input aria-label="amount" onChange={({ target }) => say(good, target.value)} /><ul><li><input aria-label="inner" onChange={({ target }) => say("inner", good, target.value)} /></li></ul></li>)}</ol>
        <article>{field("quantity")}{field("price")}{field("note")}<b>{order.quantity * order.price}</b></article>
        <input aria-label="line" data-started={hasStarted} value={line} onChange={({ target }) => setLine(target.value)} />
        <form onSubmit={(event) => event.preventDefault()}><input aria-label="find" value={find} onChange={({ target }) => setFind(target.value)} />{[find === "" ? "apple" : "banana"].map((row, at) => <div key={at}><b>{row}</b><button onClick={() => say("erased", row)}>Erase</button></div>)}</form>
        <input aria-label="mail" type="email" data-draws={draws} value={mail} onChange={({ target }) => setMail(target.value)} />
        {["a", "b"].map((each) => <input key={each} aria-label={"one " + each} type="radio" checked={one === each} onChange={() => setOne(each)} />)}
        {["a", "b"].map((each) => <input key={each} aria-label={"two " + each} type="radio" checked={two === each} onChange={() => setTwo(each)} />)}
        <p role="status">{[said.join(), Object.values(order).join(), mail + line, one + two].join("|")}</p>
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

const INSERTS_AT_THE_START = `(async () => {
  while (document.querySelector("[data-started=true]") === null) await new Promise((resolve) => setTimeout(resolve));
  for (const part of [" one", " two"]) document.execCommand("insertText", false, part);
})()`;
const counts = async (page: Page) =>
  page
    .getByLabel("count")
    .evaluateAll((all) =>
      all.map((each) => Reflect.get(each, "value")).join(","),
    );

const LATE = 3300;
const cases: Record<string, Case> = {
  "typed text reaches the app": {
    early: async (page) => write(page, " text"),
    after: async (page) => press(page, "Save"),
    shows: "Old text||false|s|a| added 0",
  },
  "every kind of field reaches the app, and an early file is taken back": {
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
    proof: async (page) =>
      (await page.getByLabel("large").isChecked()) &&
      (await page.getByLabel("file").inputValue()) === "",
  },
  "an early Enter sends nothing, and puts nothing in the address": {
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
  "an early press does nothing": {
    early: async (page) => press(page, "Add"),
    shows: " added 0",
  },
  "presses while the page starts each act once": {
    during: async (page) => {
      await page.evaluate(`(async () => {
        const isRunning = (on) => Object.keys(on).some((key) => key.startsWith("__reactFiber"));
        while (!isRunning(document.querySelector("section button"))) await new Promise((resolve) => setTimeout(resolve));
      })()`);
      for (let times = 1; times <= 12; times += 1) {
        await press(page, "Add");
        await page.getByText(`added ${times}`).waitFor();
      }
    },
    shows: " added 12",
  },
  "text in a part that arrives late reaches the app": {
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
    holds: "From the app",
  },
  "text in a part whose file comes much later reaches the app": {
    path: "/slow",
    early: async (page) => write(page, " text"),
    during: async (page) => {
      await Bun.sleep(LATE + 700);
      await page.keyboard.press("Enter");
      await page.getByText("Old text sent").waitFor();
    },
    shows: "Old text sent ",
  },
  "nothing that the app or the browser set is reported as a change": {
    path: "/settings",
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
  "a tick in a field that the app has switched off is taken back": {
    path: "/settings",
    early: async (page) => page.getByLabel("off").click(),
    shows: "|ab@c.test||true|0",
    proof: async (page) => !(await page.getByLabel("off").isChecked()),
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
  "text for one row does not reach another": {
    path: "/changes",
    early: async (page) => page.getByLabel("amount").nth(1).fill("50"),
    shows: "From the app gone ",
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
  "an early number is sent with Enter": {
    path: "/pay",
    early: async (page) => page.getByLabel("name").pressSequentially("50"),
    shows: "sent 50",
    after: async (page) => page.keyboard.press("Enter"),
  },
  "text for a row that shows its name in a field does not reach another": {
    path: "/orders?sort",
    early: async (page) => page.getByLabel("amount").nth(1).fill("50"),
    shows: "|,,||",
  },
  "text for a row with its name in a part of its own does not reach another": {
    path: "/orders?sort",
    early: async (page) => page.getByLabel("nested").nth(1).fill("50"),
    shows: "|,,||",
  },
  "text in a list inside a row does not reach another row": {
    path: "/orders?sort",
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
  "search text stays beside a list that comes before the start (none)": {
    path: "/list?kind=none&late=400",
    early: async (page) => write(page, "an"),
    wait: 800,
    during: async () => Bun.sleep(1200),
    shows: "an",
  },
  "search text stays beside a list that comes after the start (none)": {
    path: "/list?kind=none&late=1500",
    early: async (page) => write(page, "an"),
    wait: 800,
    during: async () => Bun.sleep(1200),
    shows: "an",
  },
  "search text stays beside a list that comes before the start (bones)": {
    path: "/list?kind=bones&late=400",
    early: async (page) => write(page, "an"),
    wait: 800,
    during: async () => Bun.sleep(1200),
    shows: "an",
  },
  "search text stays beside a list that comes after the start (bones)": {
    path: "/list?kind=bones&late=1500",
    early: async (page) => write(page, "an"),
    wait: 800,
    during: async () => Bun.sleep(1200),
    shows: "an",
  },
  "search text stays beside a list that comes before the start (words)": {
    path: "/list?kind=words&late=400",
    early: async (page) => write(page, "an"),
    wait: 800,
    during: async () => Bun.sleep(1200),
    shows: "an",
  },
  "search text stays beside a list that comes after the start (words)": {
    path: "/list?kind=words&late=1500",
    early: async (page) => write(page, "an"),
    wait: 800,
    during: async () => Bun.sleep(1200),
    shows: "an",
  },
  "search text stays beside a list that comes before the start (count)": {
    path: "/list?kind=count&late=400",
    early: async (page) => write(page, "an"),
    wait: 800,
    during: async () => Bun.sleep(1200),
    shows: "an",
  },
  "search text stays beside a list that comes after the start (count)": {
    path: "/list?kind=count&late=1500",
    early: async (page) => write(page, "an"),
    wait: 800,
    during: async () => Bun.sleep(1200),
    shows: "an",
  },
  "search text stays beside a list that comes before the start (both)": {
    path: "/list?kind=both&late=400",
    early: async (page) => write(page, "an"),
    wait: 800,
    during: async () => Bun.sleep(1200),
    shows: "an",
  },
  "search text stays beside a list that comes after the start (both)": {
    path: "/list?kind=both&late=1500",
    early: async (page) => write(page, "an"),
    wait: 800,
    during: async () => Bun.sleep(1200),
    shows: "an",
  },
  "text that is pasted while the page starts joins the early text": {
    path: "/orders",
    early: async (page) => {
      await page.getByLabel("line").focus();
      await page.keyboard.type("hello");
    },
    during: async (page) => {
      for (const part of [" one", " two", " three", " four", " five"]) {
        await page.keyboard.insertText(part);
        await Bun.sleep(40);
      }
    },
    shows: "|,,|hello one two three four five|",
  },
  "text that comes right after React starts joins the early text": {
    path: "/orders",
    early: async (page) => {
      await page.getByLabel("line").focus();
      await page.keyboard.type("hello");
    },
    during: async (page) => page.evaluate(INSERTS_AT_THE_START),
    shows: "|,,|hello one two|",
  },
  "text in a text area that comes right after React starts joins the early text":
    {
      path: "/moves?kind=lines",
      early: async (page) => {
        await page.getByLabel("lines").focus();
        await page.keyboard.type("hello");
      },
      during: async (page) => page.evaluate(INSERTS_AT_THE_START),
      shows: "|hello one two|true",
    },
  "text is taken back when the rows move after the start, and each row shows its own value":
    {
      path: "/moves?kind=later",
      early: async (page) => page.getByLabel("count").fill("50"),
      shows: "||true",
      proof: async (page) => (await counts(page)) === "5,9",
    },
  "text is taken back when only an address in the row changes": {
    path: "/moves?kind=mark",
    early: async (page) => page.getByLabel("count").fill("50"),
    shows: "||true",
    proof: async (page) => (await counts(page)) === "",
  },
  "text is taken back when only the place of the row changes": {
    path: "/moves?kind=place",
    early: async (page) => page.getByLabel("count").fill("50"),
    shows: "||true",
    proof: async (page) => (await counts(page)) === ",",
  },
  "a choice is taken back when the rows move, and each row shows its own": {
    path: "/moves?kind=choice",
    early: async (page) => page.getByLabel("count").selectOption("1"),
    shows: "||true",
    proof: async (page) => (await counts(page)) === "5,9",
  },
  "a tick is taken back when the rows move, and each row shows its own": {
    path: "/moves?kind=tick",
    early: async (page) => page.getByLabel("count").click(),
    shows: "||true",
    proof: async (page) =>
      (await page.getByLabel("count").first().isChecked()) &&
      !(await page.getByLabel("count").last().isChecked()),
  },
  "a tick that the app has set too is not turned around": {
    path: "/moves?kind=toggle",
    early: async (page) => page.getByLabel("toggle").click(),
    shows: "||true",
    proof: async (page) => page.getByLabel("toggle").isChecked(),
  },
  "text in a field that the app has switched off is taken back": {
    path: "/moves?kind=off",
    early: async (page) => page.getByLabel("off").fill("50"),
    shows: "||true",
    proof: async (page) => (await page.getByLabel("off").inputValue()) === "",
  },
  "typing goes on where the person clicked": {
    path: "/orders",
    early: async (page) => {
      await page.getByLabel("line").focus();
      await page.keyboard.type("hello");
    },
    during: async (page) =>
      page.getByLabel("line").click({ position: { x: 3, y: 8 } }),
    after: async (page) => page.keyboard.type("XY"),
    shows: "|,,|XYhello|",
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
  "a remark reaches its own row when a count sorts the rows": {
    path: "/send",
    early: async (page) => {
      await page.getByLabel("count").first().fill("5");
      await page.getByLabel("remark").first().fill("hello");
    },
    shows: "zoe hello",
  },
  "choices without a name don't disturb each other": {
    path: "/orders",
    early: async (page) => {
      await page.getByLabel("one b").click();
      await page.getByLabel("two a").click();
    },
    shows: "|,,||ba",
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
  "text for the only row of a plain list is taken back when the row changes": {
    path: "/plain",
    early: async (page) => page.getByLabel("single").last().fill("50"),
    shows: "",
    proof: async (page) =>
      (await page.getByLabel("single").last().inputValue()) === "",
  },
  "text in a form in a plain row is taken back when the row changes": {
    path: "/plain",
    early: async (page) => page.getByLabel("inner").last().fill("50"),
    shows: "",
    proof: async (page) =>
      (await page.getByLabel("inner").last().inputValue()) === "",
  },
  "text for one of the rows that look the same is taken back when a row is added":
    {
      path: "/plain",
      early: async (page) => page.getByLabel("blind").last().fill("50"),
      shows: "",
      proof: async (page) =>
        (await page.getByLabel("blind").last().inputValue()) === "",
    },
  "a tick for a plain row is taken back when the row changes": {
    path: "/plain",
    early: async (page) => page.getByLabel("tick").last().click(),
    shows: "",
    proof: async (page) => !(await page.getByLabel("tick").last().isChecked()),
  },
  "a choice for a plain row is taken back when the row changes": {
    path: "/plain",
    early: async (page) => page.getByLabel("pick").last().selectOption("b"),
    shows: "",
    proof: async (page) =>
      (await page.getByLabel("pick").last().inputValue()) === "a",
  },
};

const REACT_CHANGED =
  "If only this version of React is new, it works differently inside. Look in react-dom for the setter that remembers a field's value (trackValueOnNode), for the name under which a field keeps its props (internalPropsKey) and for the events that finish the start at once (discreteReplayableEvents). Then change setterOf, propsOf or whenRunning in src/shared/early-input.ts. If React has them no more, remove early input.";

test("what a person types, ticks or chooses before the page runs reaches the app once, and a press does nothing", async () => {
  expect.hasAssertions();
  const { address } = await startBuilt(files);
  const browser = await chromium.launch();
  onTestFinished(async () => browser.close());

  async function run(each: Case, size: { width: number; height: number }) {
    const { path = "/", early, wait = 0, during, after, holds, proof } = each;
    const page = await browser.newPage({ ...PERSON, viewport: size });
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
    expect(Object.fromEntries(found), REACT_CHANGED).toStrictEqual(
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
  const page = await browser.newPage(PERSON);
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

const LOOKS_INSIDE = `(() => {
  const field = document.querySelector("[aria-label=name]");
  const asks = (type) => !field.dispatchEvent(new CustomEvent(type, { cancelable: true, detail: { asks: "jigo:asks" } }));
  return [asks("encrypted"), asks("dragend"), typeof Object.getOwnPropertyDescriptor(field, "value")?.set, Object.keys(field).some((key) => key.startsWith("__reactProps$"))];
})()`;

const HIDES_ITS_MEMORY = `
  const define = Object.defineProperty;
  Object.defineProperty = (on, name, how) => on instanceof HTMLElement && (name === "value" || name === "checked") ? on : define(on, name, how);`;

test("the page works as it does without early input when React looks different inside, and Back still shows nothing", async () => {
  expect.hasAssertions();
  const root = files["src/routes/__root.tsx"];
  const silent = root.replace(" {...whenRunning}", "");
  const [normal, unanswered, without] = await Promise.all(
    [
      root,
      silent,
      silent.replace("head: () =>", "scripts: () => [], loader: () =>"),
    ].map(async (each) =>
      startBuilt({ ...files, "src/routes/__root.tsx": each }),
    ),
  );
  const browser = await chromium.launch();
  onTestFinished(async () => browser.close());

  async function visit(address = "", script = "") {
    const page = await browser.newPage({ baseURL: address, ...PERSON });
    const problems: string[] = [];
    page.on("pageerror", ({ message }) => problems.push(message));
    await page.addInitScript(script);
    const scripts = Promise.withResolvers<undefined>();
    await page.route(/\/assets\/.*\.js$/u, async (route) => {
      await scripts.promise;
      await route.continue();
    });
    await page.goto("/", { waitUntil: "commit" });
    await write(page, " early");
    await page.getByLabel("ok").click();
    scripts.resolve(undefined);
    await page.waitForLoadState("networkidle");
    await Bun.sleep(500);
    const early = await page.getByLabel("name").inputValue();
    await page.getByLabel("mail").fill("later@c.test");
    await write(page, " later");
    await press(page, "Save");
    await press(page, "Add");
    const shows = await page.locator("p[role=status]").textContent();
    const inside = await page.evaluate(LOOKS_INSIDE);
    await page.goto("/late");
    await page.evaluate("void setTimeout(() => history.back())");
    await Bun.sleep(1500);
    const back = [
      await page.getByLabel("name").inputValue(),
      await page.getByLabel("mail").inputValue(),
    ];
    return { inside, back, page: { early, shows, problems } };
  }

  const [today, asked, hidden, plain] = await Promise.all([
    visit(normal?.address),
    visit(unanswered?.address),
    visit(normal?.address, HIDES_ITS_MEMORY),
    visit(without?.address),
  ]);
  expect(today.inside, REACT_CHANGED).toStrictEqual([
    true,
    true,
    "function",
    true,
  ]);
  expect(asked.inside).toStrictEqual([false, false, "function", true]);
  expect(hidden.inside).toStrictEqual([true, true, "undefined", true]);
  expect(asked.page).toStrictEqual(plain.page);
  expect(hidden.page).toStrictEqual(plain.page);
  expect([today.back, asked.back, hidden.back]).toStrictEqual(
    Array.from({ length: 3 }, () => ["Old", ""]),
  );
}, 60_000);

test("after Back, the next person sees and sends only what they type", async () => {
  expect.hasAssertions();
  const { address } = await startBuilt(files);
  for (const options of [{}, KEEPS_PAGES]) {
    const browser = await chromium.launch(options);
    onTestFinished(async () => browser.close());
    const page = await browser.newPage({ baseURL: address, ...PERSON });
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    await page.getByLabel("mail").fill("first@person.test");
    await page.getByLabel("ok").check();
    await write(page, " secret");
    await page.goto("/late");
    const scripts = Promise.withResolvers<undefined>();
    await page.route(/\/assets\/.*\.js$/u, async (route) => {
      await scripts.promise;
      await route.continue();
    });
    await page.evaluate("void setTimeout(() => history.back())");
    await page.waitForURL(`${address}/`, { waitUntil: "commit" });
    await page.waitForTimeout(500);
    const mail = await page.getByLabel("mail").inputValue();
    await write(page, " next");
    scripts.resolve(undefined);
    await page.waitForTimeout(1000);
    await press(page, "Save");
    const shows = await page.locator("p[role=status]").textContent();
    expect({ mail, shows }).toStrictEqual({
      mail: "",
      shows: "Old next||false|s|a| added 0",
    });
  }
}, 60_000);
