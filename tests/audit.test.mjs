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

test("quoted CSS content does not count as raw design values", (t) => {
  const css = ".a::before { content: \"8px\"; } .a::after { content: '#fff'; }";
  assert.deepStrictEqual(run(t, css), { code: 0, count: 0 });
});

test("escaped quotes do not expose the rest of a CSS string", (t) => {
  const css = '.a::after { content: "say \\"8px\\" #fff"; }';
  assert.deepStrictEqual(run(t, css), { code: 0, count: 0 });
});

test("unquoted values alongside strings remain hardcoded", (t) => {
  const r = runAudit(t, '.a { font: 14px "Inter 8px"; color: #fff; }');
  assert.strictEqual(r.code, 1);
  assert.strictEqual(r.count, 2);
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

test("rem values outside tokens are reported as review without failing strict mode", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "audit-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, "src"));
  fs.writeFileSync(path.join(dir, "tokens.css"), ":root { --ink: #111; --gap: 1rem; }\n.tok { margin: 2rem; }\n");
  fs.writeFileSync(
    path.join(dir, "src", "page.css"),
    "@media (min-width: 48rem) { .card { margin: 0.5rem; padding: 1.5rem; gap: var(--gap, 1rem); border-width: 0rem; } }\n",
  );
  const r = spawnSync(process.execPath, [audit, "--tokens", "tokens.css", "--app", "src", "--strict"], { cwd: dir, encoding: "utf8" });
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /\b0\s+Hardcoded values outside tokens/);
  assert.match(r.stdout, /\b2\s+rem values outside tokens\s+\[review\]/);
  assert.match(r.stdout, /margin\s+0\.5rem/);
  assert.match(r.stdout, /padding\s+1\.5rem/);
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


test("config list keys written without brackets exit with 2", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "audit-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, "src"));
  fs.writeFileSync(path.join(dir, "tokens.css"), ":root { --ink: #111; }\n");
  fs.writeFileSync(path.join(dir, "src", "page.css"), ".a { color: var(--ink); }\n");
  const good = { tokens: ["tokens.css"], ds: [], app: ["src"], ignore: [], themes: [], icons: [16, 20] };
  for (const k of Object.keys(good)) {
    fs.writeFileSync(path.join(dir, "ds.config.json"), JSON.stringify({ ...good, [k]: k === "icons" ? 16 : "tokens.css" }));
    const r = spawnSync(process.execPath, [audit, "--config", "ds.config.json", "--strict"], { cwd: dir, encoding: "utf8" });
    assert.strictEqual(r.status, 2, k);
    assert.match(r.stderr, new RegExp(`Config key "${k}" .* must be a list`));
  }
  fs.writeFileSync(path.join(dir, "ds.config.json"), JSON.stringify({ ...good, icons: ["abc"] }));
  const bad = spawnSync(process.execPath, [audit, "--config", "ds.config.json", "--strict"], { cwd: dir, encoding: "utf8" });
  assert.strictEqual(bad.status, 2);
  assert.match(bad.stderr, /Config key "icons" .* must be a list of numbers/);
  assert.doesNotMatch(bad.stdout + bad.stderr, /NaN px/);
  fs.writeFileSync(path.join(dir, "ds.config.json"), JSON.stringify(good));
  const ok = spawnSync(process.execPath, [audit, "--config", "ds.config.json", "--strict"], { cwd: dir, encoding: "utf8" });
  assert.strictEqual(ok.status, 0, ok.stdout + ok.stderr);
  assert.match(ok.stdout, /1 tokens, 0 DS, 1 app CSS/);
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


test("invalid --max and --icons exit with 2", () => {
  for (const flag of ["--max", "--icons"]) {
    const r = spawnSync(process.execPath, [audit, flag, "abc"], { encoding: "utf8" });
    assert.strictEqual(r.status, 2, flag);
    assert.match(r.stderr, new RegExp(`Invalid ${flag}`));
  }
});

test("color functions accept CSS casing without counting relative colors", (t) => {
  assert.deepStrictEqual(run(t, ".a { color: RGB(255 0 0); background: HSL(0 100% 50%); }"), { code: 1, count: 2 });
  assert.deepStrictEqual(run(t, ".a { color: RGB(FROM var(--ink) r g b); background: color(FROM var(--ink) srgb r g b); }"), { code: 0, count: 0 });
  assert.deepStrictEqual(run(t, ".a { color: CoLoR(display-p3 1 0 0); }"), { code: 1, count: 1 });
});

test("colors in commented-out component code are ignored while active colors and line numbers stay accurate", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "audit-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, "src"));
  fs.writeFileSync(path.join(dir, "tokens.css"), ":root { --ink: #111; }\n");
  fs.writeFileSync(
    path.join(dir, "src", "CommentedOnly.tsx"),
    [
      '// const old = "#ff0000";',
      '{/* <Box color="#ff0000" /> */}',
      "/*",
      '  const multi = "#00ff00";',
      '  const fn = "rgb(1, 2, 3)";',
      "*/",
      "{/*",
      '  <Card bg="#0000ff" />',
      "*/}",
      'export const Clean = () => <p>Don\'t use // "#abcdef"</p>;',
    ].join("\n") + "\n",
  );
  const clean = spawnSync(process.execPath, [audit, "--tokens", "tokens.css", "--app", "src", "--strict"], { cwd: dir, encoding: "utf8" });
  assert.strictEqual(clean.status, 0, clean.stdout + clean.stderr);
  assert.match(clean.stdout, /\b0\s+Colors written in code/);

  fs.writeFileSync(
    path.join(dir, "src", "Mixed.tsx"),
    [
      "/*",
      '  ignored line 2 "#111111"',
      '  ignored line 3 "#222222"',
      "*/",
      'export const a = "#ff0000"; // brand "#333333"',
      'export const url = "https://a.com"; export const b = "#00ff00";',
    ].join("\n") + "\n",
  );
  const mixed = spawnSync(process.execPath, [audit, "--tokens", "tokens.css", "--app", "src", "--strict"], { cwd: dir, encoding: "utf8" });
  assert.strictEqual(mixed.status, 1, mixed.stdout + mixed.stderr);
  assert.match(mixed.stdout, /\b2\s+Colors written in code/);
  assert.match(mixed.stdout, /src[\\/]Mixed\.tsx:5\s+#ff0000/);
  assert.match(mixed.stdout, /src[\\/]Mixed\.tsx:6\s+#00ff00/);
  assert.doesNotMatch(mixed.stdout, /#111111|#222222|#333333/);

  // Plain-text URLs (://) and MDX glob prose (src/*) must not hide real colors.
  fs.writeFileSync(
    path.join(dir, "src", "TextUrl.tsx"),
    'export const A = () => <p>See https://a.com <Box color="#ff0000" /></p>;\n',
  );
  fs.writeFileSync(
    path.join(dir, "src", "TextUrl.vue"),
    '<template><p>See http://a.com</p><Box color="#00ff00" /></template>\n',
  );
  fs.writeFileSync(
    path.join(dir, "src", "Guide.mdx"),
    'Put files in src/* first.\n\n{/* <Box color="#444444" /> */}\n<Box color="#0000ff" />\n',
  );
  const prose = spawnSync(process.execPath, [audit, "--tokens", "tokens.css", "--app", "src", "--strict"], { cwd: dir, encoding: "utf8" });
  assert.strictEqual(prose.status, 1, prose.stdout + prose.stderr);
  assert.match(prose.stdout, /\b5\s+Colors written in code/);
  assert.match(prose.stdout, /src[\\/]TextUrl\.tsx:1\s+#ff0000/);
  assert.match(prose.stdout, /src[\\/]TextUrl\.vue:1\s+#00ff00/);
  assert.match(prose.stdout, /src[\\/]Guide\.mdx:4\s+#0000ff/);
  assert.doesNotMatch(prose.stdout, /#444444/);

  // Regex literals containing \/* or \// (and unclosed /*) must not hide real colors.
  fs.writeFileSync(
    path.join(dir, "src", "RegexSlashStar.tsx"),
    'export const u = (p) => p.replace(/\\/*$/, "");\nexport const B = () => <Box color="#ff0000" />;\n',
  );
  fs.writeFileSync(
    path.join(dir, "src", "RegexSlashSlash.tsx"),
    'export const c = (p) => /^\\/\\//.test(p) ? "#ff0000" : "";\n',
  );
  const regexes = spawnSync(process.execPath, [audit, "--tokens", "tokens.css", "--app", "src", "--strict"], { cwd: dir, encoding: "utf8" });
  assert.strictEqual(regexes.status, 1, regexes.stdout + regexes.stderr);
  assert.match(regexes.stdout, /\b7\s+Colors written in code/);
  assert.match(regexes.stdout, /src[\\/]RegexSlashStar\.tsx:2\s+#ff0000/);
  assert.match(regexes.stdout, /src[\\/]RegexSlashSlash\.tsx:1\s+#ff0000/);
});
