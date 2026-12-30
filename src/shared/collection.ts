import type {
  AggregateOptions,
  Collection,
  CreateIndexesOptions,
  Db,
  Document,
  Filter,
  FindOneAndUpdateOptions,
  FindOptions,
  IndexDescription,
  UpdateFilter,
} from "mongodb";
import { ObjectId } from "mongodb";
import { z } from "zod";

import { appDatabase, QUERY_LIMIT } from "#/lib/database.ts";
import { log } from "#/lib/log.ts";
import { StoredRecordError } from "#/lib/stored-record-error.ts";

type Planned = {
  collection: string;
  build: (indexes: IndexDescription[]) => Promise<unknown>;
  indexes: readonly IndexDescription[];
};

const planned: Planned[] = [];

export async function buildAllIndexes() {
  const builds = planned.map(async ({ collection, build, indexes }) => {
    try {
      await build(indexes.map((index) => ({ ...index, background: true })));
    } catch (error) {
      log.warn("MongoDB index build failed", { collection, error });
    }
  });
  await Promise.all(builds);
}

const recordIdSchema = z
  .object({ _id: z.union([z.string(), z.instanceof(ObjectId)]) })
  .transform(({ _id }) => String(_id));

function checkOf<S extends z.ZodType>(collection: string, shape: S) {
  const readable = (record: Document) => {
    const checked = shape.safeParse(record);
    if (checked.success) {
      return [checked.data];
    }
    const id = recordIdSchema.safeParse(record).data;
    const fields = checked.error.issues
      .map(({ path }) => path.join("."))
      .join(", ");
    log.warn("Stored record has a wrong field", { collection, id, fields });
    return [];
  };
  const required = (record: Document) => {
    const [checked] = readable(record);
    if (checked === undefined) {
      throw new StoredRecordError(
        `A stored record in ${collection} has a wrong field`,
      );
    }
    return checked;
  };
  return { readable, required };
}

type Reads<D extends Document, S> = {
  name: string;
  collection: () => Collection<D>;
  shape: S;
  projection?: Document;
};

type PageOptions<C> = {
  limit: number;
  cursor: C;
} & FindOptions;

function readsOf<D extends Document, S extends z.ZodObject>({
  name,
  collection,
  shape,
  ...fields
}: Reads<D, S>) {
  const { readable, required } = checkOf(name, shape);
  const limited = { ...QUERY_LIMIT, ...fields };
  const load = async (where: Filter<D>, options?: FindOptions) => {
    const stored = collection();
    const find = stored.find.bind(stored);
    return find(where, { ...limited, ...options }).toArray();
  };
  return {
    async findOne(where: Filter<D>, options?: FindOptions) {
      const record = await collection().findOne(where, {
        ...limited,
        ...options,
      });
      return record === null ? null : required(record);
    },
    async findOneAndUpdate(
      where: Filter<D>,
      update: UpdateFilter<D>,
      options?: FindOneAndUpdateOptions,
    ) {
      const record = await collection().findOneAndUpdate(where, update, {
        ...limited,
        ...options,
      });
      return record === null ? null : required(record);
    },
    async findReadable(where: Filter<D>, options?: FindOptions) {
      const found = await load(where, options);
      return found.flatMap((record) => readable(record));
    },
    async findEvery(where: Filter<D>, options?: FindOptions) {
      const found = await load(where, options);
      return found.map((record) => required(record));
    },
    async findPage<C extends z.ZodType>(
      where: Filter<D>,
      { limit, cursor, ...options }: PageOptions<C>,
    ) {
      const found = await load(where, { ...options, limit: limit + 1 });
      const page = found.slice(0, limit);
      const ends = page.flatMap(
        (record) => cursor.safeParse(record).data ?? [],
      );
      return {
        records: page.flatMap((record) => readable(record)),
        next: found.length > limit ? ends.at(-1) : undefined,
      };
    },
  };
}

type Hidden =
  | "aggregate"
  | "createIndex"
  | "createIndexes"
  | "find"
  | "findOne"
  | "findOneAndDelete"
  | "findOneAndReplace"
  | "findOneAndUpdate";

type Place = {
  indexes: readonly IndexDescription[];
  database?: () => Db;
};

export function defineCollection<S extends z.ZodObject>(
  name: string,
  schema: S,
  { indexes, database = appDatabase }: Place,
) {
  const collection = () => database().collection<z.output<S>>(name);
  const build = async (
    wanted: IndexDescription[],
    options?: CreateIndexesOptions,
  ) => collection().createIndexes(wanted, options);
  if (indexes.length > 0) {
    planned.push({ collection: name, build, indexes });
  }
  const writes: () => Omit<ReturnType<typeof collection>, Hidden> = collection;
  return Object.assign(writes, {
    ...readsOf({ name, collection, shape: schema }),
    buildIndexes: async (options?: CreateIndexesOptions) =>
      build([...indexes], options),
    only<P extends z.ZodObject>(shape: P) {
      const projection = Object.fromEntries(
        Object.keys(shape.shape).map((field) => [field, 1]),
      );
      return readsOf({ name, collection, shape, projection });
    },
    async aggregate<R extends z.ZodType>(
      row: R,
      pipeline: Document[],
      options?: AggregateOptions,
    ) {
      const rows = await collection()
        .aggregate(pipeline, { ...QUERY_LIMIT, ...options })
        .toArray();
      const { readable } = checkOf(name, row);
      return rows.flatMap((found) => readable(found));
    },
  });
}
