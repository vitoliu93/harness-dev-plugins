# Taste

This file holds the user's taste for every use-html page. When the user gives feedback on a page, change this file, not `SKILL.md`. Keep each rule one line.

## Look

Light mode only. Neutral colors and one blue accent. System fonts. White space separates sections, not boxes.

Copy this block into every page. Use colors only from these variables.

```html
<style>
  :root {
    --bg: #ffffff;
    --surface: #f6f7f9;
    --border: #e5e7eb;
    --text: #111827;
    --muted: #6b7280;
    --faint: #d1d5db;
    --accent: #2563eb;
    --accent-soft: #eaf1ff;
    --sans: -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
    --mono: ui-monospace, "SF Mono", Menlo, monospace;
  }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--text); font: 15px/1.65 var(--sans); }
  main { max-width: 1120px; margin: 0 auto; padding: 56px 32px 80px; }
  h1 { font-size: 28px; line-height: 1.35; font-weight: 600; margin: 0 0 40px; max-width: 30em; }
  h2 { font-size: 18px; font-weight: 600; margin: 48px 0 16px; }
  p, li { max-width: 40em; }
  .muted { color: var(--muted); font-size: 13px; }
  .card { background: var(--surface); border-radius: 8px; padding: 20px; }
</style>
```

- One radius (8px) for all corners. No shadows. No gradients.
- A card is for a group of things that belong together. Do not put every section in a card.
- When a chart needs more than one color, use the accent for the subject and gray (`--faint`, `--muted`) for the rest. Use different shapes or labels before you add a second hue.

## Libraries

Load from the CDN. Use nothing else.

| Use | Library | Load |
|---|---|---|
| Charts | ECharts | `<script src="https://cdn.jsdelivr.net/npm/echarts@6/dist/echarts.min.js"></script>` |
| Architecture and flow diagrams | Mermaid | `import mermaid from "https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.esm.min.mjs"` in a `<script type="module">` |
| Icons | Lucide | `<script src="https://cdn.jsdelivr.net/npm/lucide@0/dist/umd/lucide.min.js"></script>`, `<i data-lucide="name"></i>`, then `lucide.createIcons()` |

Draw an SVG by hand only when Lucide has no icon for the idea.

ECharts theme. Register it and pass `"taste"` to every `echarts.init`:

```js
echarts.registerTheme("taste", {
  color: ["#2563eb", "#9ca3af", "#93b4f5", "#d1d5db", "#1e40af"],
  backgroundColor: "transparent",
  animation: false,
  textStyle: { fontFamily: getComputedStyle(document.body).fontFamily, color: "#111827" },
  categoryAxis: { axisLine: { lineStyle: { color: "#e5e7eb" } }, axisTick: { show: false }, axisLabel: { color: "#6b7280" }, splitLine: { show: false } },
  valueAxis: { axisLine: { show: false }, axisLabel: { color: "#6b7280" }, splitLine: { lineStyle: { color: "#f0f1f3" } } },
  legend: { textStyle: { color: "#6b7280" }, icon: "circle", itemWidth: 8, itemHeight: 8 },
  tooltip: { backgroundColor: "#ffffff", borderColor: "#e5e7eb", textStyle: { color: "#111827" }, extraCssText: "box-shadow:none;" },
});
```

Mermaid setup:

```js
mermaid.initialize({
  startOnLoad: true,
  theme: "base",
  themeVariables: {
    fontFamily: getComputedStyle(document.body).fontFamily,
    fontSize: "14px",
    primaryColor: "#eaf1ff",
    primaryBorderColor: "#2563eb",
    primaryTextColor: "#111827",
    secondaryColor: "#f6f7f9",
    tertiaryColor: "#ffffff",
    lineColor: "#9ca3af",
    clusterBkg: "#f6f7f9",
    clusterBorder: "#e5e7eb",
  },
});
```

## Content

- The title is the key message as one sentence. One line is best; two lines at most. No subtitle.
- Research pages show facts, not conclusions: a neutral title, no ranking, advice or verdict. Give every number its context in full sentences: who paid whom, for what, when, how it was counted, and a source link. On these pages this rule overrides the key-message title and the ban on source and date lines.
- Big-number cards only on research and dashboard pages. Each number appears once on the page.
- Put units in axis names or next to the number. No separate unit line.
- Charts may react to the user: tooltips on hover, click to show more. No other motion: no entrance effects, no hover effects on cards, chart animation off.
- An icon goes where it makes scanning faster. Do not put an icon on every heading.

## Never

- A line for source, sample, or date.
- Hints on how to use the page, such as "hover a node to see details".
- Any character that joins phrases into one line: `·`, `|`, `/`, `—`, `–`. Write a short sentence or use separate elements.
- Dark mode, or a dark background on any section.
- A label above a heading, labels in all caps, numbered markers (01, 02) on content that is not a sequence.
- An arrow (`→`) at the end of a link or button.
- The same number or fact shown twice in two forms.
