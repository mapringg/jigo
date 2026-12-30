type Problem = { id: string | undefined; fields: string[] };

export class StoredRecordError extends Error {
  public override name = "StoredRecordError";
  public readonly id: string | undefined;
  public readonly fields: readonly string[];

  public constructor(message: string, { id, fields }: Problem) {
    super(message);
    this.id = id;
    this.fields = fields;
  }
}
