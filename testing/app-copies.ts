import type { AppRun } from "./app-state.ts";
import { isObject } from "./values.ts";

type Asked = Pick<AppRun, "options">;

export const addressOf = (port: number | undefined) =>
  `http://localhost:${port}`;

const nameIn = (name: string, copy: number) =>
  copy === 1 ? name : `${name}-${copy}`;

export function partsOf(name: string) {
  const { base = name, copy = "1" } =
    /^(?<base>.+)-(?<copy>[2-9])$/u.exec(name)?.groups ?? {};
  return { base, copy: Number(copy) };
}

export function copiesIn({ options: { copies = "1" } }: Asked) {
  if (typeof copies !== "string" || !/^[1-9]$/u.test(copies)) {
    throw new Error("Say how many copies, from 1 to 9, such as --copies=4.");
  }
  return Array.from({ length: Number(copies) }, (_, index) => index + 1);
}

export const namesInCopies = (
  names: readonly string[],
  copied: readonly string[],
  asked: Asked,
) =>
  copiesIn(asked).flatMap((copy) =>
    names
      .filter((name) => copy === 1 || copied.includes(name))
      .map((name) => nameIn(name, copy)),
  );

export const portsInCopies = (
  ports: Readonly<Record<string, number>>,
  copied: readonly string[],
  asked: Asked,
) =>
  Object.fromEntries(
    copiesIn(asked).flatMap((copy) =>
      Object.entries(ports)
        .filter(([name]) => copy === 1 || copied.includes(name))
        .map(([name, port]) => [nameIn(name, copy), port] as const),
    ),
  );

const dataOf = ({ data }: AppRun, copy: number) => {
  if (copy === 1) {
    return Object.fromEntries(
      Object.entries(data).filter(([name]) => !/^copy [2-9]$/u.test(name)),
    );
  }
  const { [`copy ${copy}`]: own } = data;
  return isObject(own) ? own : {};
};

export function keepData(
  run: AppRun,
  copy: number,
  data: Readonly<Record<string, unknown>>,
) {
  Object.assign(
    run.data,
    copy === 1 ? data : { [`copy ${copy}`]: { ...dataOf(run, copy), ...data } },
  );
}

export function contextOf(run: AppRun, copy = 1) {
  const ports = Object.fromEntries(
    Object.entries(run.ports)
      .filter(([name]) => partsOf(name).copy === 1)
      .map(([name, port]) => [name, run.ports[nameIn(name, copy)] ?? port]),
  );
  return {
    ...run,
    copy,
    ports,
    data: dataOf(run, copy),
    at: (name: string) => addressOf(ports[name]),
  };
}

export const startedIn = ({ ports, services }: AppRun, copy: number) =>
  Object.keys(ports).filter(
    (name) =>
      partsOf(name).copy === 1 &&
      (services[nameIn(name, copy)] ?? services[name]) !== undefined,
  );
