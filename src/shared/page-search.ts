import { z } from "zod/mini";

type Fields = Readonly<Record<string, z.ZodMiniType>>;
type Text = string | number | boolean | null | undefined;
type Search = Readonly<Record<string, Text | readonly Text[]>>;

export function parseSearch(address: string) {
  const params = new URLSearchParams(address);
  return Object.fromEntries(
    [...new Set(params.keys())].map((name) => {
      const values = params.getAll(name);
      return [name, values.length === 1 ? values[0] : values];
    }),
  );
}

export function stringifySearch(search: Search) {
  const params = new URLSearchParams(
    Object.entries(search).flatMap(([name, value]) =>
      [value]
        .flat()
        .filter((each) => each !== undefined && each !== null)
        .map((each) => [name, String(each)]),
    ),
  );
  return params.size === 0 ? "" : `?${params}`;
}

export function pageSearch<Shape extends Fields>(fields: Shape) {
  const schema = z.partial(z.object(fields));
  return {
    parse: (search: Record<string, unknown>) => {
      const { error } = schema.safeParse(search);
      const wrong = new Set(error?.issues.map(({ path }) => path[0]));
      return schema.parse(
        Object.fromEntries(
          Object.entries(search).map(([name, value]) => [
            name,
            wrong.has(name) ? undefined : value,
          ]),
        ),
      );
    },
  };
}
