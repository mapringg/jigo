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
    const place: { collection?: string } = {};
    try {
      place.collection = collection();
      await build(indexes.map((index) => ({ background: true, ...index })));
    } catch (error) {
      log.warn("MongoDB index build failed", { ...place, error });
    }
  });
  await Promise.all(builds);
}

const recordIdSchema = z
  .object({ _id: z.union([z.string(), z.number(), z.instanceof(ObjectId)]) })
  .transform(({ _id }) => String(_id));

function refusesId(shape: z.ZodType) {
  return (
    shape instanceof z.ZodObject &&
    shape.def.catchall instanceof z.ZodNever &&
    !("_id" in shape.shape)
  );
}

function withoutId({ _id, ...record }: Document) {
  return record;
}

function checkOf<S extends z.ZodType>(name: () => string, shape: S) {
  const isWithoutId = refusesId(shape);
  const resultOf = (record: Document) =>
    shape.safeParse(isWithoutId ? withoutId(record) : record);
  const broken = (record: Document, { issues }: z.ZodError, count = 1) => {
    const collection = name();
    const fields = issues.map(({ path }) => path.join("."));
    log.warn("stored record has a wrong field", {
      collection,
      id: recordIdSchema.safeParse(record).data,
      fields: fields.join(", "),
      count,
    });
    return new StoredRecordError(
      `A stored record in ${collection} has a wrong field`,
      { id: record._id, fields },
    );
  };
  return {
    readable: (records: Document[], cursor?: z.ZodType) => {
      const checks = records.map((record) => {
        const { success, data, error } = resultOf(record);
        if (!success) {
          return { bad: [{ record, error }] };
        }
        const end = cursor?.safeParse(record);
        return end?.error
          ? { bad: [{ record, error: end.error }] }
          : { good: [data] };
      });
      const bad = checks.flatMap((check) => check.bad ?? []);
      if (bad[0]) {
        broken(bad[0].record, bad[0].error, bad.length);
      }
      return checks.flatMap((check) => check.good ?? []);
    },
    required: (record: Document) => {
      const { success, data, error } = resultOf(record);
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

type Page = { found: Document[]; usable: Document[] };

type PageOptions<C, Fixed extends string> = {
  limit: number;
  cursor: C;
  skip?: never;
  batchSize?: never;
  singleBatch?: never;
} & Omit<FindOptions, Fixed | "skip" | "batchSize" | "singleBatch">;

function readsOf<
  D extends Document,
  S extends z.ZodObject,
  Fixed extends string = never,
>({ name, collection, shape, ...fields }: Reads<D, S>) {
  const { readable, required } = checkOf(name, shape);
  const load = async (where: Filter<D>, options?: object) => {
    const stored = collection();
    const find = stored.find.bind(stored);
    return find(where, { ...QUERY_LIMIT, ...options, ...fields }).toArray();
  };
  return {
    async findOne(where: Filter<D>, options?: Omit<FindOptions, Fixed>) {
      const record = await collection().findOne(where, {
        ...QUERY_LIMIT,
        ...options,
        ...fields,
      });
      return record === null ? null : required(record);
    },
    async findOneAndUpdate(
      where: Filter<D>,
      update: UpdateFilter<D>,
      options?: Omit<FindOneAndUpdateOptions, Fixed | "includeResultMetadata">,
    ) {
      const record = await collection().findOneAndUpdate(where, update, {
        ...QUERY_LIMIT,
        ...options,
        ...fields,
        includeResultMetadata: false,
      });
      return record === null ? null : required(record);
    },
    async findOneAndDelete(
      where: Filter<D>,
      options?: Omit<FindOneAndDeleteOptions, Fixed | "includeResultMetadata">,
    ) {
      const record = await collection().findOneAndDelete(where, {
        ...QUERY_LIMIT,
        ...options,
        ...fields,
        includeResultMetadata: false,
      });
      return record === null ? null : required(record);
    },
    async findReadable(where: Filter<D>, options?: Omit<FindOptions, Fixed>) {
      const found = await load(where, options);
      return readable(found);
    },
    async findEvery(where: Filter<D>, options?: Omit<FindOptions, Fixed>) {
      const found = await load(where, options);
      return found.map((record) => required(record));
    },
    async findPage<C extends z.ZodType>(
      where: Filter<D>,
      { limit, cursor, ...options }: PageOptions<C, Fixed>,
    ) {
      if (!Number.isSafeInteger(limit) || limit < 1) {
        throw new RangeError(
          "Give findPage a limit that is a whole number above 0",
        );
      }
      const read = async (most: number): Promise<Page> => {
        const found = await load(where, {
          ...options,
          batchSize: undefined,
          singleBatch: false,
          skip: 0,
          limit: most,
        });
        const usable = found.filter(
          (record) => cursor.safeParse(record).success,
        );
        return usable.length > limit || found.length < most
          ? { found, usable }
          : read(most * 2);
      };
      const { found, usable } = await read(limit + 1);
      const last = usable.length > limit ? usable[limit - 1] : undefined;
      return last
        ? {
            records: readable(found.slice(0, found.indexOf(last) + 1), cursor),
            next: cursor.parse(last),
          }
        : { records: readable(found, cursor), next: undefined };
    },
  };
}

const fieldsOf = ({ shape }: z.ZodObject): Document =>
  Object.fromEntries(Object.keys(shape).map((field) => [field, 1]));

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
    only<P extends z.ZodObject>(shape: P, projection = fieldsOf(shape)) {
      return readsOf<Stored<z.input<S>>, P, "projection">({
        name: nameNow,
        collection,
        shape,
        projection,
      });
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
