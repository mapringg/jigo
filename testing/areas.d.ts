export type Areas = Readonly<Record<string, readonly string[]>>;

export interface AreaTest {
  readonly id: string;
  readonly tags: readonly string[];
}

export interface AreaChanges {
  readonly changes: { readonly files: readonly string[] };
}

export interface AreaResult {
  readonly exclude: Readonly<Record<string, string>>;
  readonly note?: string;
}

export interface AreaFilter {
  readonly name: string;
  readonly filter: (tests: readonly AreaTest[], context: AreaChanges) => AreaResult;
}

export function changedAreas(areas: Areas): AreaFilter;
