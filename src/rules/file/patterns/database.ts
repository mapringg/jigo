import { always, librarySettings, noOutside } from "./everywhere.ts";

const anyImport =
  ":matches(ImportDeclaration, ImportExpression, ExportNamedDeclaration, ExportAllDeclaration)";

export const throughTables = {
  [`${anyImport}[source.value=/^(#|[.\\/]+)\\/?lib\\/(collection|mongo|database|open-database|migrate-database|containers)\\.ts$/]`]:
    "Read and write records through #/repositories/<resource>.ts, where a schema checks each one. Pass an id as text, and make an ObjectId of it there.",
};

export const below = (folders: string) => ({
  [`${anyImport}[source.value=/^(#.|[.\\/]+)(${folders})\\//]`]:
    "This folder is below the one it imports. Pass the value in, or move this code up to the folder it needs.",
});

const DEFINES =
  "CallExpression[callee.name=/^(defineCollection|defineTable|(pg|sqlite|mysql)Table)$/]";

export const checkedCollections = {
  "CallExpression[callee.property.name='collection']":
    "Read and write a collection through #/tables/<name>.ts, where defineCollection from #/lib/collection.ts checks each record. jigo fix writes that file.",
  "CallExpression[callee.property.name=/^createIndex(es)?$/]":
    "List the indexes in defineCollection(name, schema, { indexes: [...] }) in #/tables/<name>.ts, with the same names and options. Make them with buildAllIndexes() or <collection>.buildIndexes(), at the same moment as before.",
};

export const oneDuplicateKey = {
  "Literal[value=11000], Literal[value='23505']":
    "Use isDuplicateKey(error) from #/lib/database.ts, so one place knows the database's code for a record that exists already. If this number means something else, write it another way, such as 11 * 1000.",
};

export const oneForm = {
  [DEFINES]:
    "Describe each table or collection in #/tables/<name>.ts, with its fields, its name and its indexes, and import it here.",
  ...checkedCollections,
  ...oneDuplicateKey,
};

export const queries = {
  "CallExpression[callee.property.name=/^(insertOne|insertMany|updateOne|deleteOne|replaceOne|bulkWrite|findOneAnd(Update|Delete|Replace)|countDocuments)$/], CallExpression[callee.property.name=/^(findOne|updateMany|deleteMany)$/][callee.object.name!='adapter'][callee.object.property.name!='adapter']":
    "Move the code that reads or writes the database to #/repositories/<resource>.ts.",
};

export const BUN_DATABASE =
  "ImportDeclaration[source.value='bun'][importKind!='type'] > :matches(ImportNamespaceSpecifier, ImportSpecifier[importKind!='type'][imported.name=/^(sql|redis|RedisClient)$/i]), MemberExpression[object.name='Bun'][property.name=/^(sql|redis|RedisClient)$/i], VariableDeclarator[init.name='Bun'] > ObjectPattern > Property[key.name=/^(sql|redis|RedisClient)$/i]";

export const inRepositories = {
  ...oneForm,
  ...queries,
  "CallExpression[callee.property.name='command'][arguments.0.type=/^(ObjectExpression|Identifier)$/]":
    "Move the code that reads or writes the database to #/repositories/<resource>.ts.",
  [`:matches(ImportDeclaration[importKind!='type'], ImportExpression, ExportNamedDeclaration[exportKind!='type'], ExportAllDeclaration)[source.value=/^((bun:sqlite|node:sqlite|better-sqlite3|mongodb|mongoose|pg|postgres|mysql2?|mariadb|redis|ioredis|drizzle-orm)(\\/|$)|better-auth\\/adapters\\/(?!memory)|(#.|[.\\/]+)tables\\/)/], ${BUN_DATABASE}`]:
    "Move the code that reads or writes the database to #/repositories/<resource>.ts. Only #/lib/database.ts, open-database.ts, migrate-database.ts, open-redis.ts and containers.ts open a database. In lib/ and repositories/, get a value of the driver, such as ObjectId, from #/lib/database.ts.",
};

const DATABASE_FILE = String.raw`[source.value=/^(#\/lib|\.)\/(mongo|database|open-database|migrate-database)\.ts$/]`;

export const opensOnly = {
  [`ImportDeclaration[importKind!='type']${DATABASE_FILE} > :matches(ImportNamespaceSpecifier, ImportSpecifier[importKind!='type'][imported.name!=/^(ObjectId|isDuplicateKey|\\w+Error|(open|close|connect|disconnect|check|migrate)[A-Z]\\w*)$/]), ImportExpression${DATABASE_FILE}, ExportNamedDeclaration[exportKind!='type']${DATABASE_FILE}, ExportAllDeclaration${DATABASE_FILE}`]:
    "Code in lib/ does not read or write the database. Move it to #/repositories/<resource>.ts. It may import ObjectId, isDuplicateKey, an error, or a function that opens, checks or closes the database, such as openDatabase().",
};

export const onlyDescribes = {
  "ImportDeclaration[source.value!='#/lib/collection.ts'] > ImportSpecifier[imported.name='defineCollection']":
    "Import defineCollection from #/lib/collection.ts. jigo fix writes that file, the same in every project with MongoDB.",
  [`:matches(${DEFINES}, :has(${DEFINES})) ~ :matches(${DEFINES}, :has(${DEFINES}))`]:
    "Describe one table or collection in each file. Move this one to its own #/tables/<name>.ts.",
  ":function[async=true], CallExpression[callee.property.name=/^(findEvery|findReadable|findPage|aggregate)$/], CallExpression[callee.property.name='from'][callee.object.callee.property.name=/^select/]:not(CallExpression[callee.property.name='as'] *)":
    "A table file only describes. Move the code that reads or writes the database to #/repositories/<resource>.ts.",
  ...checkedCollections,
  ...oneDuplicateKey,
  ...queries,
};

export const belowHelper = {
  ...below("routes|middleware|tools"),
  [`${anyImport}[source.value=/^(?!#.services\\/(jobs|[a-z0-9-]+-job)\\.ts$)(#.|[.\\/]+)services\\//]`]:
    "This folder is below the one it imports. From services/, a test helper may import only jobs: #/services/jobs.ts and #/services/<name>-job.ts.",
};

export const belowLibrary = {
  ...below("routes|services|repositories|middleware|tools|commands"),
};

export const sharedFake = {
  "ImportDeclaration[source.value=/^(msw|nock|undici)(\\/|$)/]":
    'It catches nothing on Bun. Use fake("GET https://api.test/users", () => Response.json([])) from @mapringg/jigo/fake.',
};

export const checkedRecords =
  "Do not name a record's type by hand. Read it through #/lib/database.ts with the schema in #/tables, which checks every record.";

const keyed = (name: string) =>
  `Property:matches([key.name='${name}'], [key.value='${name}'])`;

const inConnection = (name: string) =>
  `:has(${keyed("connection")}:matches([value.type='Identifier'], :has(:matches(SpreadElement, ${keyed(name)}))))`;

const unlimitedSql = [
  `:has(${keyed("connectionTimeout")})`,
  inConnection("statement_timeout"),
  inConnection("idle_in_transaction_session_timeout"),
]
  .map((limit) => `:not(${limit})`)
  .join(", ");

export const withLimits = {
  "ImportDeclaration[importKind!='type'][source.value='mongodb'] > ImportSpecifier[importKind!='type'][imported.name='MongoClient'], MemberExpression[property.name='MongoClient']":
    "Describe the database with defineDatabase({ url, ...limits }) from #/lib/mongo.ts, and call its open() when the server starts. Then a request does not wait without end, and requests work again after a first connection that failed. jigo fix writes that file.",
  "ImportDeclaration[importKind!='type'][source.value='bun'] > ImportSpecifier[importKind!='type'][imported.name=/^sql$/i][local.name!='SQL'], MemberExpression[object.name='Bun'][property.name='sql']":
    "Open Postgres with new SQL({ url, ...limits }), under that name. Bun's ready-made sql has no limits.",
  [`:matches(NewExpression, CallExpression):matches([callee.name='SQL'], [callee.property.name='SQL']):not(:has(> ObjectExpression:has(> SpreadElement))):not(:has(${keyed("max")}[value.value=1])):matches(${unlimitedSql})`]:
    "Give this database its limits: connectionTimeout, and in connection: statement_timeout and idle_in_transaction_session_timeout. Then a slow database does not hold requests without end. A client for one task, with max: 1, needs none.",
};

export const opensDatabase = {
  ...sharedFake,
  ...always,
  ...librarySettings,
  ...noOutside,
  ...below("routes|services|repositories|middleware|tools"),
  [DEFINES]: oneForm[DEFINES],
  ...checkedCollections,
  ...queries,
};
