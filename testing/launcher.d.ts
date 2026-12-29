export interface LauncherServiceOptions {
  readonly script: string;
  readonly up?: readonly string[];
  readonly startupTimeout: number;
  readonly shutdownTimeout?: number;
}

export interface LauncherService {
  startupTimeout: number;
  shutdownTimeout: number;
  start(context: { readonly signal: AbortSignal }): AsyncGenerator<Record<never, never>, void, undefined>;
}

export interface DoorOptions {
  readonly script: string;
  readonly origin?: string;
  readonly port: number;
  readonly home?: string;
}

export function launcherService(options: LauncherServiceOptions): LauncherService;

export function serveDoor(options: DoorOptions): Promise<void>;
