import { spawn } from "node:child_process";
import { once } from "node:events";

import { expect, onTestFinished, test } from "vitest";

import { answersFor } from "../../tools/browser/answer-api.ts";
import { API_DOOR } from "../../tools/launcher/app.ts";
import { reservePorts } from "../../tools/launcher/ports.ts";

const LARGE = "a large file, ".repeat(400_000);
const CLAIM = `const { answersFor } = await import("./tools/browser/answer-api.ts");
answersFor(process.env.DOOR).answerApi("GET /me", () => new Response("mine")); console.log("up");`;

async function seen(address: string, init?: RequestInit) {
  const answer = await fetch(address, { redirect: "manual", ...init });
  return [answer.status, answer.headers.getSetCookie(), await answer.text()];
}

test("the door changes nothing, except what a test answers until it ends or is killed", async () => {
  expect.hasAssertions();
  const api = Bun.serve({
    port: 0,
    fetch: ({ body, url, headers }) => {
      const answer = new Response(body ?? url + LARGE, {
        status: 307,
        headers,
      });
      answer.headers.append("set-cookie", "a=1");
      answer.headers.append("set-cookie", headers.get("cookie") ?? "");
      return answer;
    },
  });
  const { port } = await reservePorts({ port: 23_900 });
  const DOOR = `http://127.0.0.1:${port}`;
  const env = { API_URL: api.url.origin, PORT: String(port), DOOR };
  const run = (...args: string[]) => {
    const child = spawn(process.execPath, args, { env });
    onTestFinished(() => void child.kill());
    return child.on("error", expect.unreachable);
  };
  run("tools/fakes/serve.ts", "fake", API_DOOR);
  const me = async () => seen(`${DOOR}/me`).catch(() => []);
  await expect.poll(me, { timeout: 5000 }).toContain(307);
  const headers = { cookie: "b=2; c=3", location: "/b" };
  for (const init of [{ headers }, { headers, method: "POST", body: LARGE }]) {
    const wanted = await seen(`${api.url.origin}/a%2Fb%FF?c=%20d`, init);
    const found = await seen(`${DOOR}/a%2Fb%FF?c=%20d`, init);
    expect(found).toStrictEqual(wanted);
  }
  const real = await me();
  const killed = run("-e", CLAIM);
  await once(killed.stdout, "data");
  await expect(me()).resolves.toContain("mine");
  killed.kill("SIGKILL");
  await once(killed, "close");
  await expect(me()).resolves.toStrictEqual(real);
  const { answerApi, errors, end } = answersFor(DOOR);
  answerApi("GET /me", async () => {
    throw new Error("wrong");
  });
  await expect(me()).resolves.toContain(500);
  expect(errors).toStrictEqual(["wrong"]);
  answerApi("GET /me", async (_request, pass) => pass());
  await expect(me()).resolves.toStrictEqual(real);
  for (const route of ["POST /me", "GET /me?a"]) {
    expect(() => Reflect.apply(answerApi, null, [route])).toThrow(/a read/u);
  }
  await end();
  await expect(me()).resolves.toStrictEqual(real);
  await api.stop(true);
});
