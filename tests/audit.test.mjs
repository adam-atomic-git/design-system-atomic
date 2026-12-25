import { test } from "node:test";
import assert from "node:assert";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const audit = fileURLToPath(new URL("../skills/design-system-atomic/scripts/audit.mjs", import.meta.url));

// Runs the audit on one CSS page inside a temporary folder.
function run(t, css, app = "src") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "audit-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, "src"));
  fs.writeFileSync(path.join(dir, "tokens.css"), ":root { --ink: #111; }\n");
  fs.writeFileSync(path.join(dir, "src", "page.css"), css);
  const r = spawnSync(process.execPath, [audit, "--tokens", "tokens.css", "--app", app, "--strict"], { cwd: dir, encoding: "utf8" });
  const count = r.stdout.match(/(\d+)\s+Hardcoded values outside tokens/);
  return { code: r.status, count: count && Number(count[1]) };
}

test("a page using only tokens passes", (t) => {
  assert.deepStrictEqual(run(t, ".a { color: var(--ink); }"), { code: 0, count: 0 });
});

test("a raw px value fails in strict mode", (t) => {
  assert.deepStrictEqual(run(t, ".a { margin: 8px; }"), { code: 1, count: 1 });
});

test("a missing app folder exits with 2", (t) => {
  assert.strictEqual(run(t, ".a {}", "nope").code, 2);
});

test("named colors are hardcoded values", (t) => {
  assert.deepStrictEqual(run(t, ".a { color: red; background: white; }"), { code: 1, count: 2 });
  assert.deepStrictEqual(run(t, ".a { border: 1px solid rebeccapurple; }"), { code: 1, count: 1 });
});

test("transparent, currentColor and inherit are not named colors", (t) => {
  assert.deepStrictEqual(run(t, ".a { color: transparent; background: currentColor; border-color: inherit; }"), { code: 0, count: 0 });
});

test("color words outside color properties are ignored", (t) => {
  assert.deepStrictEqual(run(t, ".a { animation-name: red; background: url(red.png); }"), { code: 0, count: 0 });
});
