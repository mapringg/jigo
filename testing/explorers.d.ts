export interface ExplorersOptions {
  readonly context: string;
  readonly personas?: Readonly<Record<string, string>>;
}

export interface ExplorerExecutor {
  readonly name: string;
  readonly version: string;
  runStep(context: never): Promise<never>;
  answer(question: never): Promise<never>;
  extend(extension: never): ExplorerExecutor;
}

export interface ExplorerModel {
  readonly specificationVersion: "v4";
  readonly provider: string;
  readonly modelId: string;
  readonly supportedUrls: Record<string, RegExp[]>;
  doGenerate(call: never): Promise<never>;
  doStream(call: never): Promise<never>;
}

export type Explorer =
  | { readonly executor: ExplorerExecutor; readonly context: string }
  | {
      readonly model: ExplorerModel;
      readonly providerOptions: { readonly opencode: { readonly reasoningEffort: "high" } };
      readonly system?: string;
      readonly context: string;
    };

export function explorers(options: ExplorersOptions): Record<string, Explorer>;
