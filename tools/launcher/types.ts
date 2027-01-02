export type Check = {
  readonly name: string;
  readonly ok: boolean;
  readonly detail: string;
};

export type Report = {
  readonly ok: boolean;
  readonly status:
    "up" | "down" | "starting" | "stopping" | "broken" | "failed";
  readonly origins?: Readonly<Record<string, string>>;
  readonly artifactDir?: string | null;
  readonly checks?: readonly Check[];
  readonly notes?: readonly string[];
  readonly leftRunning?: readonly string[];
  readonly error?: string;
  readonly [more: string]: unknown;
};

export type Options = Readonly<
  Record<string, { readonly type: "boolean" | "string" }>
>;

export type Asked = {
  readonly asked: readonly string[];
  readonly options: Readonly<Record<string, string | boolean>>;
};

type Command = (asked: Asked) => Promise<Report> | Report;

export type Commands = {
  readonly up: Command;
  readonly status: Command;
  readonly doctor: Command;
  readonly down: Command;
};

export type CommandSettings = {
  readonly options?: Options;
  readonly apps?: readonly string[];
  readonly args?: readonly string[];
};

export type Run<Port extends string = string> = {
  readonly names: readonly string[];
  readonly artifactDir: string;
  readonly startedAt: number;
  readonly ports: Readonly<Record<Port, number>>;
  readonly options: Asked["options"];
  readonly data: Readonly<Record<string, unknown>>;
  readonly copy: number;
  readonly at: (service: Port) => string;
};

export type Answer = (
  request: Request,
  params: Readonly<Record<string, string>>,
) => Promise<Response> | Response;

export type Answers = Readonly<Record<string, Answer>>;

export type Words = readonly (string | number)[];

type Started =
  | {
      readonly command: Words;
      readonly build?: Words;
      readonly dev?: Words;
      readonly answers?: never;
      readonly signedIn?: never;
    }
  | {
      readonly answers: string;
      readonly command?: never;
      readonly signedIn?: never;
    }
  | {
      readonly signedIn: string;
      readonly target: string;
      readonly command?: never;
      readonly answers?: never;
    };

export type Service = Started & {
  readonly cwd?: string;
  readonly env?: Readonly<Record<string, string | number>>;
  readonly inherit?: readonly string[];
  readonly health?: string;
  readonly shows?: string;
  readonly ready?: () => Promise<boolean> | boolean;
  readonly before?: () => Promise<void> | void;
  readonly exits?: boolean;
  readonly timeout?: number;
};

export type AppSettings<
  Port extends string = string,
  Name extends string = string,
> = {
  readonly root: string;
  readonly ports: Readonly<Record<Port, number>>;
  readonly services: Readonly<Record<Name, (run: Run<Port>) => Service>>;
  readonly options?: Options;
  readonly apps?: Readonly<Record<string, readonly string[]>>;
  readonly usual?: readonly string[];
  readonly copies?: readonly NoInfer<Name | Port>[];
  readonly prepare?: (
    run: Run<Port>,
    keep: (data: Readonly<Record<string, unknown>>) => void,
  ) => unknown;
  readonly cleanup?: (
    run: Run<Port>,
  ) => Promise<readonly string[]> | readonly string[];
  readonly checks?: (
    run: Run<Port>,
  ) => Promise<readonly Check[]> | readonly Check[];
  readonly describe?: (run: Run<Port>) => {
    readonly origins?: Readonly<Record<string, string>> | undefined;
    readonly notes?: readonly string[];
    readonly [more: string]: unknown;
  };
  readonly args?: readonly string[];
};
