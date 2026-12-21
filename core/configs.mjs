import api from "../api/oxlint.mjs";
import astro from "../astro/oxlint.mjs";
import expo from "../expo/oxlint.mjs";
import hono from "../hono/oxlint.mjs";
import next from "../next/oxlint.mjs";
import react from "../react/oxlint.mjs";
import typescript from "../typescript/oxlint.mjs";
import web from "../web/oxlint.mjs";

export const LAYER_WHEN = {
  typescript: "every repo with package.json",
  react: "an app depends on react, next, expo or react-native",
  next: "an app depends on next",
  expo: "an app depends on expo or react-native",
  astro: "an app depends on astro",
  hono: "an app depends on hono",
};

const SOURCES = { typescript, react, next, expo, astro, hono, web, api };

export const LINT_LAYERS = Object.keys(SOURCES);

export const layerSource = (layer) => SOURCES[layer];

const strip = ({ why: _why, ...override }) => override;

export function compile({ off = {}, offPlugins: _offPlugins, overrides, ...config }) {
  const rules = { ...config.rules, ...Object.fromEntries(Object.keys(off).map((rule) => [rule, "off"])) };
  return {
    ...config,
    ...(Object.keys(rules).length > 0 ? { rules } : {}),
    ...(overrides ? { overrides: overrides.map(strip) } : {}),
  };
}
