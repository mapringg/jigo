import type {
  AggregateOptions,
  Collection,
  CreateIndexesOptions,
  Db,
  Document,
  Filter,
  FindOneAndDeleteOptions,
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
  collection: () => string;
  build: (indexes: IndexDescription[]) => Promise<void>;
  indexes: readonly IndexDescription[];
};

const planned: Planned[] = [];

export async function buildAllIndexes() {
  const builds = planned.map(async ({ collection, build, indexes }) => {
    try {
      await build(indexes.map((index) => ({ background: true, ...index })));
    } catch (error) {
      log.warn("MongoDB index build failed", {
        collection: collection(),
        error,
      });
    }
  });
  await Promise.all(builds);
}

const recordIdSchema = z
  .object({ _id: z.union([z.string(), z.number(), z.instanceof(ObjectId)]) })
  .transform(({ _id }) => String(_id));

function checkOf<S extends z.ZodType>(name: () => string, shape: S) {
  const broken = (record: Document, { issues }: z.ZodError, count = 1) => {
    const collection = name();
    const id = recordIdSchema.safeParse(record).data;
    const fields = issues.map(({ path }) => path.join("."));
    log.warn("Stored record has a wrong field", {
      collection,
      id,
      fields: fields.join(", "),
      count,
    });
    return new StoredRecordError(
      `A stored record in ${collection} has a wrong field`,
      { id, fields },
    );
  };
  return {
    readable: (records: Document[]) => {
      const checks = records.map((record) => {
        const { data, error } = shape.safeParse(record);
        return error ? { bad: [{ record, error }] } : { good: [data] };
      });
      const bad = checks.flatMap((check) => check.bad ?? []);
      if (bad[0]) {
        broken(bad[0].record, bad[0].error, bad.length);
      }
      return checks.flatMap((check) => check.good ?? []);
    },
    required: (record: Document) => {
      const { success, data, error } = shape.safeParse(record);
      if (!success) {
        throw broken(record, error);
      }
      return data;
    },
  };
}

export async function nullIfBroken<T>(read: Promise<T>) {
  try {
    return await read;
  } catch (error) {
    if (error instanceof StoredRecordError) {
      return null;
    }
    throw error;
  }
}

type Reads<D extends Document, S> = {
  name: () => string;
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
    async findOneAndDelete(
      where: Filter<D>,
      options?: FindOneAndDeleteOptions,
    ) {
      const record = await collection().findOneAndDelete(where, {
        ...limited,
        ...options,
      });
      return record === null ? null : required(record);
    },
    async findReadable(where: Filter<D>, options?: FindOptions) {
      const found = await load(where, options);
      return readable(found);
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
        records: readable(page),
        next: found.length > limit ? ends.at(-1) : undefined,
      };
    },
  };
}

type Hidden =
  | "aggregate"
  | "createIndex"
  | "createIndexes"
  | "distinct"
  | "find"
  | "findOne"
  | "findOneAndDelete"
  | "findOneAndReplace"
  | "findOneAndUpdate";

type Place = {
  indexes: readonly IndexDescription[];
  indexesOnDemand?: boolean;
  database?: () => Db;
};

type Indexed = {
  createIndex: (
    key: IndexDescription["key"],
    options: CreateIndexesOptions,
  ) => Promise<string>;
  createIndexes: (indexes: IndexDescription[]) => Promise<string[]>;
};

type Stored<T> = T extends { _id: ObjectId } ? Omit<T, "_id"> : T;

export function defineCollection<S extends z.ZodObject>(
  name: string | (() => string),
  schema: S,
  { indexes, indexesOnDemand = false, database = appDatabase }: Place,
) {
  const nameNow = typeof name === "string" ? () => name : name;
  const collection = () => database().collection<Stored<z.input<S>>>(nameNow());
  const build = async (wanted: IndexDescription[], maxTimeMS?: number) => {
    const stored: Indexed = collection();
    if (maxTimeMS !== undefined) {
      const builds = wanted.map(async ({ key, ...options }) =>
        stored.createIndex(key, { ...options, maxTimeMS }),
      );
      await Promise.all(builds);
    } else if (wanted.length > 0) {
      await stored.createIndexes(wanted);
    }
  };
  if (indexes.length > 0 && !indexesOnDemand) {
    planned.push({ collection: nameNow, build, indexes });
  }
  const writes: () => Omit<ReturnType<typeof collection>, Hidden> = collection;
  return Object.assign(writes, {
    ...readsOf({ name: nameNow, collection, shape: schema }),
    buildIndexes: async ({ maxTimeMS }: { maxTimeMS?: number } = {}) =>
      build([...indexes], maxTimeMS),
    only<P extends z.ZodObject>(shape: P) {
      const projection = Object.fromEntries(
        Object.keys(shape.shape).map((field) => [field, 1]),
      );
      return readsOf({ name: nameNow, collection, shape, projection });
    },
    async aggregate<R extends z.ZodType>(
      row: R,
      pipeline: Document[],
      options?: AggregateOptions,
    ) {
      const rows = await collection()
        .aggregate(pipeline, { ...QUERY_LIMIT, ...options })
        .toArray();
      const { readable } = checkOf(nameNow, row);
      return readable(rows);
    },
  });
}
