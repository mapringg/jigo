export interface Check {
  readonly name: string;
  readonly ok: boolean;
  readonly detail: string;
}

export interface Report {
  readonly ok: boolean;
  readonly status: "up" | "down" | "starting" | "stopping" | "broken" | "failed";
  readonly origins?: Readonly<Record<string, string>>;
  readonly artifactDir?: string | null;
  readonly checks?: readonly Check[];
  readonly notes?: readonly string[];
  readonly leftRunning?: readonly string[];
  readonly error?: string;
  readonly [more: string]: unknown;
}

export type Options = Readonly<Record<string, { readonly type: "boolean" | "string" }>>;

export interface Asked {
  readonly asked: readonly string[];
  readonly options: Readonly<Record<string, string | boolean>>;
}

export interface Commands {
  readonly up: (asked: Asked) => Promise<Report> | Report;
  readonly status: (asked: Asked) => Promise<Report> | Report;
  readonly doctor: (asked: Asked) => Promise<Report> | Report;
  readonly down: (asked: Asked) => Promise<Report> | Report;
}

export interface CommandSettings {
  readonly options?: Options;
  readonly apps?: readonly string[];
  readonly args?: readonly string[];
}

export interface Run {
  readonly names: readonly string[];
  readonly artifactDir: string;
  readonly startedAt: number;
  readonly ports: Readonly<Record<string, number>>;
  readonly options: Asked["options"];
  readonly data: Readonly<Record<string, unknown>>;
  readonly at: (service: string) => string;
}

export interface Service {
  readonly command: readonly (string | number)[];
  readonly cwd?: string;
  readonly env?: Readonly<Record<string, string | number>>;
  readonly inherit?: readonly string[];
  readonly health?: string;
  readonly shows?: string;
  readonly ready?: () => Promise<boolean> | boolean;
  readonly before?: () => Promise<void> | void;
  readonly exits?: boolean;
  readonly timeout?: number;
}

export interface AppSettings {
  readonly root: string;
  readonly ports: Readonly<Record<string, number>>;
  readonly services: Readonly<Record<string, (run: Run) => Service>>;
  readonly options?: Options;
  readonly apps?: Readonly<Record<string, readonly string[]>>;
  readonly usual?: readonly string[];
  readonly prepare?: (run: Run, keep: (data: Readonly<Record<string, unknown>>) => void) => unknown;
  readonly cleanup?: (run: Run) => Promise<readonly string[]> | readonly string[];
  readonly checks?: (run: Run) => Promise<readonly Check[]> | readonly Check[];
  readonly describe?: (run: Run) => Readonly<Record<string, unknown>>;
  readonly args?: readonly string[];
}

export function runCommands(commands: Commands, settings?: CommandSettings): Promise<void>;

export function runApp(settings: AppSettings): Promise<void>;
