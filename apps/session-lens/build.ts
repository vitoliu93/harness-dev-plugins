// Bundles the page into the skill: skills/session-lens/dist/{app.js,app.css,index.html}.
import { rm, mkdir } from "node:fs/promises";
import path from "node:path";

const here = import.meta.dir;
const out = path.resolve(here, "../../skills/session-lens/dist");
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
const result = await Bun.build({
  entrypoints: [path.join(here, "src/main.tsx")],
  outdir: out,
  target: "browser",
  minify: true,
  splitting: true,
  naming: { entry: "app.[ext]", chunk: "chunks/[name]-[hash].[ext]", asset: "assets/[name]-[hash].[ext]" },
  define: { "process.env.NODE_ENV": '"production"' },
});
for (const log of result.logs) if (log.level === "error") console.error(log);
if (!result.success) process.exit(1);
await Bun.write(
  path.join(out, "index.html"),
  `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Session Lens</title>
<link rel="stylesheet" href="/app.css">
</head>
<body>
<div id="root"></div>
<script type="module" src="/app.js"></script>
</body>
</html>
`,
);
const total = result.outputs.reduce((sum, file) => sum + file.size, 0);
console.log(`${result.outputs.length} files, ${(total / 1024).toFixed(0)} KB`);
