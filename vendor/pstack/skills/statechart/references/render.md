# Render a chart

<!-- ratchet: advice -->

Install the npm package `pele@1.9.0` once outside the repo. Use Pele to render each `.mmd` file you show, and write each SVG beside its `.mmd` file with the same base name. Give each SVG to the operator. See the [Pele API](https://pele.run/api). Pass `{ limit: 1_000_000, outputLimit: 8_000_000, maxEdges: 10_000 }` to `render`, because Pele's defaults are too small for a 500-state chart. When Pele throws a `PeleError`, show the operator the Mermaid text and the error.

## Colors

Pele ignores Mermaid `theme` and `themeVariables`. Set `--pele-*` CSS variables on `.pele`, as listed in the [Pele theming reference](https://pele.run/theming).

For TLA+ `stateDiagram-v2` charts, each state gets its group color class, such as `class sN teal`. Bad states get `breaks` or `mayBreak`, shortest bug paths get `bugPath`, and states repeated forever by a `PROPERTY` counterexample get `repeats`. Only `breaks` and `mayBreak` have `classDef` lines in the `.mmd` file.

For Lean 4 `flowchart TD` charts, `lemmas.mmd` and `proof.mmd` emit `classDef` and `class` lines for `target`, `goalRoot`, `subRoot`, `termRoot`, `closed`, `sorry`, `error`, `open`, `axiom`, `native`, `restsOn`, `doubtPath`, `folded`, `stub`, and `note`. Flowchart nodes render as `rect`, `polygon`, or `circle`, so the CSS rules below match all three.

Pele writes `classDef` colors as inline `style` attributes, which take precedence over normal CSS rules. The mark rules there use `!important` so dark mode overrides those inline colors, and come after group colors so marks show over them. Put the CSS from [`pele-light.md`](pele-light.md) and then [`pele-dark.md`](pele-dark.md) in one `<style>` block first inside the root `<svg>` element so the SVG is valid XML and follows the viewer's light or dark theme.
