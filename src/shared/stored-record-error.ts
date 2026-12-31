type Problem = { id?: unknown; fields?: readonly string[] };

export class StoredRecordError extends Error {
  public override name = "StoredRecordError";
  public readonly id: unknown;
  public readonly fields: readonly string[];

  public constructor(message: string, { id, fields = [] }: Problem = {}) {
    super(message);
    this.id = id;
    this.fields = fields;
  }
}
