import { api } from "./api-files.ts";
import type { Kind } from "./kind.ts";
import { WRITTEN_BY_JIGO } from "./kind.ts";
import { rest } from "./other-files.ts";
import { checkedJson, oneError, ownWays } from "./patterns/everywhere.ts";
import { screens } from "./screen-files.ts";

const isAppCode = (file: string) => /^apps\/[^/]+\/(?:src|e2e)\//u.test(file);

const everywhere = (kind: Kind) => ({
  ...checkedJson,
  ...oneError,
  ...(screens.includes(kind) && ownWays),
  ...kind.never,
});

export const layout: Kind[] = [...api, ...screens, ...rest].map((kind) =>
  kind.is !== WRITTEN_BY_JIGO && kind.files.some(isAppCode)
    ? { ...kind, never: everywhere(kind) }
    : kind,
);
