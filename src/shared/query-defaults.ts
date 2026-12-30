import { RequestError } from "#/lib/request-error.ts";

export const queryDefaults = {
  networkMode: "always",
  refetchOnReconnect: true,
  retry: (failures: number, error: unknown) =>
    failures < 1 && error instanceof RequestError && error.mayRepeat,
  staleTime: 30_000,
} as const;

export const mutationDefaults = {
  networkMode: "always",
  retry: false,
} as const;
