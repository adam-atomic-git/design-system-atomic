import { test } from "node:test";
import assert from "node:assert";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const audit = fileURLToPath(new URL("../skills/design-system-atomic/scripts/audit.mjs", import.meta.url));

// Runs the audit on one CSS page inside a temporary folder.
function runAudit(t, css, app = "src") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "audit-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, "src"));
  fs.writeFileSync(path.join(dir, "tokens.css"), ":root { --ink: #111; }\n");
  fs.writeFileSync(path.join(dir, "src", "page.css"), css);
  const r = spawnSync(process.execPath, [audit, "--tokens", "tokens.css", "--app", app, "--strict"], { cwd: dir, encoding: "utf8" });
  const count = r.stdout.match(/(\d+)\s+Hardcoded values outside tokens/);
  return { code: r.status, count: count && Number(count[1]), stdout: r.stdout };
}

function run(t, css, app = "src") {
  const { code, count } = runAudit(t, css, app);
  return { code, count };
}

test("a page using only tokens passes", (t) => {
  assert.deepStrictEqual(run(t, ".a { color: var(--ink); }"), { code: 0, count: 0 });
});

test("a raw px value fails in strict mode", (t) => {
  assert.deepStrictEqual(run(t, ".a { margin: 8px; }"), { code: 1, count: 1 });
});

test("uppercase and mixed-case px units are reported in lowercase", (t) => {
  const r = runAudit(t, ".a { width: 8PX; height: 8Px; max-width: 8px; }");
  assert.strictEqual(r.code, 1);
  assert.strictEqual(r.count, 3);
  assert.match(r.stdout, /dimensions \(width\/height\/max\/min\): 8px:3/);
  assert.doesNotMatch(r.stdout, /8P[Xx]/);
});

test("1PX borders count under 1px borders and 0PX is ignored", (t) => {
  const border = runAudit(t, ".a { border: 1PX solid var(--ink); }");
  assert.strictEqual(border.code, 0);
  assert.strictEqual(border.count, 0);
  assert.match(border.stdout, /\b1\s+1px borders/);

  assert.deepStrictEqual(run(t, ".a { margin: 0PX; padding: 0Px; }"), { code: 0, count: 0 });
});

test("a missing app folder exits with 2", (t) => {
  assert.strictEqual(run(t, ".a {}", "nope").code, 2);
});

test("an unknown config key exits with 2", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "audit-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, "ds.config.json"), JSON.stringify({ max: 0 }));
  const r = spawnSync(process.execPath, [audit, "--config", "ds.config.json"], { cwd: dir, encoding: "utf8" });
  assert.strictEqual(r.status, 2);
  assert.match(r.stderr, /Unknown key "max"/);
});


test("a .pcss file is scanned", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "audit-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, "src"));
  fs.writeFileSync(path.join(dir, "tokens.css"), ":root { --ink: #111; }");
  fs.writeFileSync(path.join(dir, "src", "page.pcss"), ".a { margin: 8px; }");
  const r = spawnSync(process.execPath, [audit, "--tokens", "tokens.css", "--app", "src", "--strict"], { cwd: dir, encoding: "utf8" });
  assert.strictEqual(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /1\s+Hardcoded values outside tokens/);
});

test("a .less file is scanned, with nesting and interpolation, and // comments are ignored", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "audit-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, "src"));
  fs.writeFileSync(path.join(dir, "tokens.css"), ":root { --ink: #111; }\n");
  fs.writeFileSync(path.join(dir, "src", "card.less"), ".card { margin: 8px; .title { padding: 4px; } }\n// .old { margin: 99px; }\n.icon-@{name} { padding: 3px; }\n");
  const r = spawnSync(process.execPath, [audit, "--tokens", "tokens.css", "--app", "src", "--strict"], { cwd: dir, encoding: "utf8" });
  assert.strictEqual(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /1 app CSS/);
  assert.match(r.stdout, /3\s+Hardcoded values outside tokens/);
  assert.match(r.stdout, /card\.less:3\s+padding\s+3px/);
  assert.doesNotMatch(r.stdout, /99px/);
});

test("--help and the README list .less", () => {
  const r = spawnSync(process.execPath, [audit, "--help"], { encoding: "utf8" });
  assert.strictEqual(r.status, 0);
  assert.match(r.stdout, /\.css, \.pcss, \.scss, \.less, /);
  const readme = fs.readFileSync(fileURLToPath(new URL("../README.md", import.meta.url)), "utf8");
  assert.match(readme, /`\.css`, `\.pcss`, `\.scss`, `\.less`, /);
});

test("named colors in color properties are reported and counted as colors", (t) => {
  const r = runAudit(t, ".a { color: red; background: white; border: 1px solid black; }");
  assert.strictEqual(r.code, 1);
  assert.strictEqual(r.count, 3);
  assert.match(r.stdout, /3\s+of which colors/);
});

test("keywords, animation names, urls and tokens are not named colors", (t) => {
  const r = runAudit(t, ".a { color: transparent; border-color: currentColor; outline-color: inherit; animation-name: red; background: url(red.png); fill: var(--red); }");
  assert.strictEqual(r.code, 0);
  assert.strictEqual(r.count, 0);
});

test("invalid --max and --icons values exit with 2 and point to --help", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "audit-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, "src"));
  fs.writeFileSync(path.join(dir, "tokens.css"), ":root { --ink: #111; }\n");
  fs.writeFileSync(path.join(dir, "src", "card.css"), ".card { margin: 8px; }\n");
  const runOpts = (opts) => spawnSync(process.execPath, [audit, "--tokens", "tokens.css", "--app", "src", ...opts], { cwd: dir, encoding: "utf8" });
  for (const [opts, name] of [[["--max", "abc"], "--max"], [["--max", "-3"], "--max"], [["--icons", "16,abc"], "--icons"], [["--max"], "--max"]]) {
    const r = runOpts(opts);
    assert.strictEqual(r.status, 2, opts.join(" "));
    assert.match(r.stderr, new RegExp(name));
    assert.match(r.stderr, /--help/);
  }
  for (const opts of [["--max", "0"], ["--max", "30"], ["--icons", "16,20,24"]]) {
    assert.strictEqual(runOpts(opts).status, 0, opts.join(" "));
  }
});

test("rem values outside tokens are review only and do not fail strict mode", (t) => {
  const r = runAudit(t, ".card { margin: 0.5rem; padding: 1.5rem; }");
  assert.strictEqual(r.code, 0);
  assert.strictEqual(r.count, 0);
  assert.match(r.stdout, /2\s+rem values outside tokens\s+\[review\]/);
  assert.match(r.stdout, /margin\s+0\.5rem/);
});

test("0rem, token defaults, token files and media queries do not count as rem values", (t) => {
  const r = runAudit(t, "@media (min-width: 48rem) { .a { margin: 0rem; gap: var(--gap, 1rem); color: var(--ink); } }");
  assert.strictEqual(r.code, 0);
  assert.match(r.stdout, /0\s+rem values outside tokens\s+\[ok\]/);
});
