export type Kind = {
  is: string;
  files: string[];
  imports?: string[];
  exports?: string[];
  never?: Record<string, string>;
  needs?: Record<string, string>;
  onceEach?: string;
  beside?: string[];
  text?: Record<string, string>;
  onlyNew?: boolean;
  byRoute?: boolean;
};

export const builtWith: Record<string, string[]> = {
  api: ["hono"],
  mobile: ["expo"],
  marketing: ["astro"],
  web: ["@tanstack/react-router", "@tanstack/react-start"],
};

export const API = "apps/{api}/src";

export const WEB = "apps/{start}/src";

export const UI = "apps/{web,mobile}/src";

export const ROUTER = "apps/{web}/src";

export const MOBILE = "apps/{mobile}/src";

export const SITE = "apps/{marketing}/src";

export const MEDIA =
  "{woff2,woff,ttf,otf,png,jpg,jpeg,gif,webp,avif,svg,ico,txt}";

export const WRITTEN_BY_JIGO = "Code that jigo writes";
