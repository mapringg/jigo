import type {
  DetailedHTMLProps,
  LinkHTMLAttributes,
  MetaHTMLAttributes,
} from "react";

import { EARLY_INPUT } from "#/lib/early-input.ts";
import { NEVER_KEPT } from "#/lib/never-kept.ts";

type Meta = DetailedHTMLProps<
  MetaHTMLAttributes<HTMLMetaElement>,
  HTMLMetaElement
>;
type Link = DetailedHTMLProps<
  LinkHTMLAttributes<HTMLLinkElement>,
  HTMLLinkElement
>;

type Options = {
  readonly title: string;
  readonly styles: string;
  readonly icons: readonly `/${string}`[];
  readonly fonts?: readonly string[];
  readonly meta?: readonly Meta[];
  readonly links?: readonly Link[];
};

function iconLink(href: string): Link {
  if (href.includes("apple-touch-icon")) {
    return { rel: "apple-touch-icon", href };
  }
  return href.endsWith(".svg")
    ? { rel: "icon", href, type: "image/svg+xml", sizes: "any" }
    : { rel: "icon", href };
}

const fontLink = (href: string): Link => ({
  rel: "preload",
  href,
  as: "font",
  type: "font/woff2",
  crossOrigin: "anonymous",
});

export function rootHead({
  title,
  styles,
  icons,
  fonts = [],
  meta = [],
  links = [],
}: Options) {
  return {
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title },
      ...meta,
    ],
    links: [
      { rel: "stylesheet", href: styles },
      ...icons.map((href) => iconLink(href)),
      ...fonts.map((href) => fontLink(href)),
      ...links,
    ],
    scripts: [{ children: NEVER_KEPT }, { children: EARLY_INPUT }],
  };
}
