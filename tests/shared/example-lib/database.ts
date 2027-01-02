import { MongoClient } from "mongodb";

const client = new MongoClient("mongodb://127.0.0.1:27017/test");

export const QUERY_LIMIT = { maxTimeMS: 25_000 };

export function appDatabase() {
  return client.db();
}
