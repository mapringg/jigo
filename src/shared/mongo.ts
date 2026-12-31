import type { MongoClientOptions } from "mongodb";
import { MongoClient } from "mongodb";

type Limit =
  | "connectTimeoutMS"
  | "serverSelectionTimeoutMS"
  | "socketTimeoutMS"
  | "waitQueueTimeoutMS";

type Place = { url: () => string; name?: () => string; optional?: boolean };

type Options = MongoClientOptions & Required<Pick<MongoClientOptions, Limit>>;

const WRONG_OPTION =
  /^(?:options? .+ not supported$|connection string contains unsupported options)/u;

function clientFor(address: string, options: Options) {
  const wrong = { isOption: false };
  try {
    return new MongoClient(address, options);
  } catch (error) {
    wrong.isOption = error instanceof Error && WRONG_OPTION.test(error.message);
  }
  throw new Error(
    wrong.isOption
      ? "The address or the settings of a MongoDB database have an unknown option"
      : "The address of a MongoDB database is missing or wrong",
  );
}

export function defineDatabase({
  url,
  name,
  optional = false,
  ...options
}: Place & Options) {
  const state: { isOpen: boolean; client?: MongoClient | undefined } = {
    isOpen: false,
  };
  const connect = () => {
    const made = clientFor(url(), options);
    return made.once("topologyClosed", () => {
      if (state.client === made) {
        state.client = undefined;
      }
    });
  };
  const client = () => {
    if (!state.isOpen) {
      throw new Error(
        "The database is not open. Call openDatabase() when the server starts, and send no query after close()",
      );
    }
    return (state.client ??= connect());
  };
  const database = () => client().db(name?.());
  const close = async () => {
    const { client: last } = state;
    state.isOpen = false;
    state.client = undefined;
    last?.once("topologyOpening", () => {
      void last.close().catch(() => undefined);
    });
    await last?.close();
  };
  const connectChecked = () => {
    const made = connect();
    made.db(name?.());
    return made;
  };
  const open = () => {
    if (!optional) {
      state.client ??= connectChecked();
    }
    state.isOpen = true;
    return { database, close };
  };
  return { open, client, database };
}
