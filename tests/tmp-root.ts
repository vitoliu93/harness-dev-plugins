import { afterAll } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Preloaded by bunfig.toml: one temp root per test run, removed when the run ends.
const root = mkdtempSync(join(tmpdir(), "dev-kit-tests-"));
for (const k of ["TMPDIR", "TEMP", "TMP"]) process.env[k] = root;

afterAll(() => rmSync(root, { recursive: true, force: true }));
