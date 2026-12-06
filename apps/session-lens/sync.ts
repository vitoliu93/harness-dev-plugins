#!/usr/bin/env bun
// Copies the DeepSeek Harness views into vendor/dsh from an upstream commit.
//   bun sync.ts [commit]      sync to commit (default: upstream HEAD), apply local.patch, prune, build
//   bun sync.ts --finish      after fixing a failed build: check, build, prune
//   bun sync.ts --save-patch  write local.patch from the vendor files that differ from the recorded commit
//   --repo <dir>              use this clone instead of the cached one
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { $ } from "bun";

const APP = import.meta.dir;
const ROOT = path.resolve(APP, "../..");
const VENDOR = path.join(APP, "vendor/dsh");
const README = path.join(VENDOR, "README.md");
const PATCH = path.join(VENDOR, "local.patch");
const UPSTREAM = "https://github.com/deepseek-ai/deepseek-harness";
const FOLDERS: Record<string, string> = {
  trajectory: "packages/client/ui-trajectory/src/client",
  stats: "packages/experimental/client-ui-stats/src/client",
  primitives: "packages/client/ui-primitives/src/client",
  "util-values": "packages/util/values/src",
  "util-code-language": "packages/util/code-language/src",
  theme: "packages/client/ui-theme/src/styles",
};
const CONTRACTS = ["trajectory/trajectory-contract.ts", "stats/stats-contract.ts"];
const KEEP = new Set(["README.md", "LICENSE", "local.patch"]);

const args = process.argv.slice(2);
const flag = (name: string) => {
  const at = args.indexOf(name);
  return at < 0 ? undefined : args.splice(at, 2)[1];
};
const repo = flag("--repo") ?? path.join(os.tmpdir(), "session-lens-dsh-upstream");
const savePatch = args.includes("--save-patch");
const target = args.find((arg) => !arg.startsWith("--"));

function recorded(): string {
  const match = /at commit `([0-9a-f]{40})`/.exec(readFileSync(README, "utf8"));
  if (match === null) throw new Error("README.md does not name the upstream commit");
  return match[1]!;
}

async function prepareRepo(): Promise<void> {
  if (!existsSync(path.join(repo, ".git"))) await $`git clone --quiet --filter=blob:none ${UPSTREAM} ${repo}`;
  else await $`git -C ${repo} fetch --quiet origin`;
}

/** Extracts the five upstream folders at one commit into a new temporary directory, laid out like vendor/dsh. */
async function extract(commit: string): Promise<string> {
  const raw = mkdtempSync(path.join(os.tmpdir(), "dsh-raw-"));
  const out = mkdtempSync(path.join(os.tmpdir(), "dsh-"));
  await $`git -C ${repo} archive ${commit} ${Object.values(FOLDERS)} LICENSE | tar -x -C ${raw}`;
  for (const [name, source] of Object.entries(FOLDERS)) await $`mv ${path.join(raw, source)} ${path.join(out, name)}`;
  await $`mv ${path.join(raw, "LICENSE")} ${out}`;
  rmSync(raw, { recursive: true, force: true });
  return out;
}

function walkFiles(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name));
}

/** Writes local.patch: the changes in vendor/dsh against the recorded upstream commit. */
async function writePatch(): Promise<void> {
  await prepareRepo();
  const pristine = await extract(recorded());
  let patch = "";
  for (const file of walkFiles(VENDOR)) {
    const relative = path.relative(VENDOR, file);
    const original = path.join(pristine, relative);
    if (KEEP.has(relative) || !existsSync(original)) continue;
    const diff = await $`git diff --no-index --no-color ${original} ${file}`.nothrow().quiet();
    if (diff.exitCode === 0) continue;
    const name = path.relative(ROOT, file);
    patch += diff.stdout.toString()
      .replaceAll(`a${original}`, `a/${name}`).replaceAll(`b${file}`, `b/${name}`)
      .replace(/^diff --git .*$/m, `diff --git a/${name} b/${name}`);
  }
  rmSync(pristine, { recursive: true, force: true });
  writeFileSync(PATCH, patch);
  console.log(patch === "" ? "no local changes" : `wrote ${path.relative(APP, PATCH)}`);
}

const PATHS = (JSON.parse(readFileSync(path.join(APP, "tsconfig.json"), "utf8")).compilerOptions.paths ?? {}) as Record<string, string[]>;
const IMPORT = /(?:import|export)\s+(type\s+)?(?:[^'"]*?\sfrom\s+)?['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)(\.[A-Z])?/g;

function resolveFile(base: string): string | null {
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, path.join(base, "index.ts"), path.join(base, "index.tsx")]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

/** Follows every import, type imports included, from the page's entry and lists what it reaches. */
function reach(): { files: Set<string>; external: Set<string>; packages: Set<string> } {
  const files = new Set<string>();
  const external = new Set<string>();
  const packages = new Set<string>();
  const queue = [path.join(APP, "src/main.tsx")];
  while (queue.length > 0) {
    const file = queue.pop()!;
    if (files.has(file)) continue;
    files.add(file);
    if (!/\.(ts|tsx)$/.test(file)) continue;
    for (const match of readFileSync(file, "utf8").matchAll(IMPORT)) {
      // `import('x').Name` in a type position is a type import too.
      const typeOnly = match[1] !== undefined || match[4] !== undefined;
      const spec = match[2] ?? match[3]!;
      let resolved: string | null = null;
      if (spec.startsWith(".")) resolved = resolveFile(path.resolve(path.dirname(file), spec));
      else if (PATHS[spec] !== undefined) resolved = resolveFile(path.resolve(APP, PATHS[spec]![0]!));
      else if (spec.startsWith("@deepseek-ai/")) {
        if (!typeOnly) external.add(`${path.relative(APP, file)}: ${spec}`);
        continue;
      } else {
        if (typeOnly) continue;
        packages.add(spec.startsWith("@") ? spec.split("/").slice(0, 2).join("/") : spec.split("/")[0]!);
        continue;
      }
      if (resolved !== null) queue.push(resolved);
      else if (!typeOnly) external.add(`${path.relative(APP, file)}: ${spec} (not found)`);
    }
  }
  return { files, external, packages };
}

async function sync(): Promise<void> {
  await prepareRepo();
  const from = recorded();
  const to = (await $`git -C ${repo} rev-parse ${target ?? "origin/HEAD"}`.text()).trim();
  const date = (await $`git -C ${repo} log -1 --format=%cs ${to}`.text()).trim();
  if (from === to) console.log(`already at ${to.slice(0, 10)}; copying again`);

  // Only the files we keep matter: list how each one changed, and which ones are gone.
  const used = walkFiles(VENDOR).map((file) => path.relative(VENDOR, file)).filter((file) => !KEEP.has(file));
  const upstreamOf = (file: string) => {
    const [folder, ...rest] = file.split("/");
    return path.join(FOLDERS[folder!]!, ...rest);
  };
  const sources = used.map(upstreamOf);
  const present = new Set((await $`git -C ${repo} ls-tree -r --name-only ${to} -- ${Object.values(FOLDERS)}`.text()).split("\n"));
  const gone = sources.filter((file) => !present.has(file));
  const renames = new Map<string, string>();
  for (const line of (await $`git -C ${repo} diff -M --name-status ${from} ${to} -- ${Object.values(FOLDERS)}`.text()).split("\n")) {
    const [status, before, after] = line.split("\t");
    if (status?.startsWith("R") && before !== undefined && after !== undefined) renames.set(before, after);
  }
  // Group moves by the directory change, so a moved folder shows as one line.
  const moves = new Map<string, number>();
  const deleted: string[] = [];
  for (const file of gone) {
    const after = renames.get(file);
    if (after === undefined) {
      deleted.push(file);
      continue;
    }
    const key = `${path.dirname(file)}/ -> ${path.dirname(after)}/`;
    moves.set(key, (moves.get(key) ?? 0) + 1);
  }
  console.log(`\n== changes ${from.slice(0, 10)}..${to.slice(0, 10)} in the ${used.length} files the page uses`);
  const kept = sources.filter((file) => present.has(file));
  console.log((kept.length > 0 ? await $`git -C ${repo} diff --stat=120 ${from} ${to} -- ${kept}`.text() : "") || "none\n");
  if (moves.size > 0) console.log(`moved upstream; update FOLDERS in sync.ts and the imports in src/:\n  ${[...moves].map(([key, count]) => `${key} (${count} files)`).join("\n  ")}\n`);
  if (deleted.length > 0) console.log(`deleted upstream:\n  ${deleted.join("\n  ")}\n`);
  const contractDiff = await $`git -C ${repo} diff ${from} ${to} -- ${CONTRACTS.map(upstreamOf)}`.text();
  console.log(`== contract changes (src/model.ts and src/App.tsx follow these)\n${contractDiff || "none\n"}`);

  const fresh = await extract(to);
  for (const name of [...Object.keys(FOLDERS), "LICENSE"]) {
    rmSync(path.join(VENDOR, name), { recursive: true, force: true });
    await $`mv ${path.join(fresh, name)} ${VENDOR}`;
  }
  rmSync(fresh, { recursive: true, force: true });
  writeFileSync(README, readFileSync(README, "utf8")
    .replace(/at commit `[0-9a-f]{40}` \([0-9-]+\)/, `at commit \`${to}\` (${date})`));

  if (readFileSync(PATCH, "utf8").trim() !== "") {
    const applied = await $`git -C ${ROOT} apply --whitespace=nowarn ${PATCH}`.nothrow().quiet();
    if (applied.exitCode !== 0) {
      console.log(`local.patch no longer applies:\n${applied.stderr}\nMake the same change by hand, then run: bun sync.ts --save-patch\n`);
    }
  }
  await finish();
}

/** Checks the imports, builds, and only after a good build removes the files the page does not import. */
async function finish(): Promise<void> {
  const { files, external, packages } = reach();
  const declared = Object.keys(JSON.parse(readFileSync(path.join(APP, "package.json"), "utf8")).dependencies ?? {});
  const missing = [...packages].filter((name) => !declared.includes(name) && !name.startsWith("node:"));
  if (missing.length > 0) {
    console.log(`adding npm packages: ${missing.join(", ")}`);
    await $`bun add ${missing}`.cwd(APP).quiet();
  }
  if (external.size > 0) console.log(`imports to map in tsconfig.json paths, src/primitives.ts or a shim:\n  ${[...external].join("\n  ")}`);

  const build = await $`bun build.ts`.cwd(APP).nothrow().quiet();
  if (build.exitCode !== 0) {
    const errors = `${build.stdout}${build.stderr}`.split("\n").filter((line) => line.startsWith("error:"));
    console.log(`\nbuild failed (${errors.length} errors); vendor/dsh keeps every upstream file until it passes:\n  ${[...new Set(errors)].slice(0, 30).join("\n  ")}`);
    console.log("\nFix src/, tsconfig.json or FOLDERS, then run: bun sync.ts --finish");
    process.exitCode = 1;
    return;
  }
  let pruned = 0;
  for (const file of walkFiles(VENDOR)) {
    if (KEEP.has(path.relative(VENDOR, file)) || files.has(file)) continue;
    rmSync(file);
    pruned += 1;
  }
  await $`find ${VENDOR} -type d -empty -delete`;
  const rebuilt = await $`bun build.ts`.cwd(APP).nothrow().quiet();
  if (rebuilt.exitCode !== 0) {
    console.log(`build failed after removing ${pruned} unused files; restore them with git and report this:\n${rebuilt.stdout}${rebuilt.stderr}`);
    process.exitCode = 1;
    return;
  }
  console.log(`removed ${pruned} files the page does not import; build ok: ${rebuilt.stdout.toString().trim()}`);
  console.log("Next: bun test, then open both views on a real session and compare screenshots.");
}

if (savePatch) await writePatch();
else if (args.includes("--finish")) await finish();
else await sync();
