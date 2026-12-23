import type { ChildProcess } from "node:child_process";

export type ParitySide = "old" | "new";

export interface ParityItem {
  id: string;
  status: "ported";
  app: string;
  old: string;
  new: string;
  inputs?: Record<string, Record<ParitySide, string>>;
  parts: Record<string, string[]>;
  controls?: Record<string, string>;
}

export interface ParityReading {
  parts: Record<string, string | string[][]>;
  controls?: string[];
}

export interface ParityHooks {
  start(context: {
    launch(
      side: ParitySide,
      command: string,
      args?: readonly string[],
      options?: { cwd?: string; env?: Record<string, string> },
    ): ChildProcess;
    now: string;
  }): Promise<Record<ParitySide, string>>;
  read(context: {
    side: ParitySide;
    item: ParityItem;
    input: string;
    path: string;
    origin: string;
    now: string;
    browserArgs: string[];
  }): Promise<ParityReading>;
}

export function runParity(scripts: string, hooks: ParityHooks): Promise<never>;
