#!/usr/bin/env node
// Design system audit: everything that escapes the DS tokens and components.
// Usage: node audit.mjs [--config ds.config.json] [--tokens a.css ...] [--ds ui.css src/components/ui ...]
//                       [--app src ...] [--ignore src/pages/docs ...] [--icons 16,20] [--tailwind | --no-tailwind] [--md] [--max 15] [--strict]
// Config: ds.config.json in the current folder, or --config <file>:
//   {"tokens": ["src/index.css"], "ds": ["src/components/ui"], "app": ["src"], "themes": ["src/theme-green.css"], "ignore": ["src/pages/inspiration"], "icons": [16, 20], "tailwind": true}
//   Paths are relative to the config file. Paths given on the command line replace the config ones.
//   No config and no paths: guessed from shadcn's components.json when present.
// --tokens : files where raw values are allowed (token definitions, Tailwind @theme). App code: a theme folder works too.
// --ds     : DS files or folders (component CSS, shadcn components/ui). Not audited as screens.
// --app    : screens (files or folders). Reads .css, .pcss, .scss, .tsx, .jsx, .ts, .js, .md, .mdx, .vue, .svelte, .astro, .html,
//            and app code: .swift, .kt, .xaml, .dart (hardcoded values per family: text sizes, radii, spacing, colors,
//            opacities, shadows; dimensions and line widths for review). App: --tokens DS.swift --app Sources.
// --themes : alternate theme files (same token names on purpose: brand variants). Not duplicates;
//            checked for tokens of the base theme they lack.
// --ignore : files or folders left out of the audit (DS docs, inspiration or mockup pages, generated files).
// --icons  : allowed icon sizes in px (default 16,20).
// --strict : exit 1 when a blocking defect is found. Default: report only, exit 0.
// --md     : markdown report.   --max N : examples shown per defect (default 15).
// --tailwind / --no-tailwind : force Tailwind mode (default: detected from package.json).
// --built  : a deployed site, no source (pages saved as .html + their CSS). Rules repeated in every page
//            are read once, tokens are wherever :root defines them, DS vs screen checks are left out.
// Code samples in docs (<Code>{`...`}, <pre>, code={`...`} over several lines) are ignored.
// --help   : this text.
// No dependencies. Read only.
import fs from "node:fs";
import path from "node:path";

// --- Arguments and config.
const cli = { tokens: [], ds: [], app: [], ignore: [], themes: [] };
if (process.argv.some((a) => a === "--help" || a === "-h")) {
  // The header comment is the help: one place to keep up to date.
  const head = fs.readFileSync(new URL(import.meta.url), "utf8").split("\n").slice(1).join("\n").match(/^(\/\/.*\n)+/)[0].trimEnd().split("\n").map((l) => l.replace(/^\/\/ ?/, ""));
  console.log(head.join("\n")); process.exit(0);
}
const args = { tokens: [], ds: [], app: [], ignore: [], themes: [], md: false, max: 15, icons: [16, 20], strict: false, tailwind: undefined, config: null, built: false };
{
  let k = null;
  const needsValue = ["max", "icons", "config"];
  for (const a of process.argv.slice(2)) {
    if (a.startsWith("--") && needsValue.includes(k)) { console.error(`Missing value for --${k}. See --help.`); process.exit(2); }
    if (a === "--md") { args.md = true; k = null; }
    else if (a === "--strict") { args.strict = true; k = null; }
    else if (a === "--built") { args.built = true; k = null; }
    else if (a === "--tailwind") { args.tailwind = true; k = null; }
    else if (a === "--no-tailwind") { args.tailwind = false; k = null; }
    else if (a === "--max" || a === "--icons" || a === "--config") k = a.slice(2);
    else if (["--tokens", "--ds", "--app", "--ignore", "--themes"].includes(a)) k = a.slice(2);
    else if (a.startsWith("--")) { console.error(`Unknown option: ${a}. See --help.`); process.exit(2); }
    else if (k === "max") { args.max = +a; if (!Number.isFinite(args.max) || args.max < 0) { console.error(`Invalid --max value: ${a}. See --help.`); process.exit(2); } k = null; }
    else if (k === "icons") { args.icons = a.split(",").map(Number); if (!args.icons.length || args.icons.some((n) => !Number.isFinite(n) || n < 0)) { console.error(`Invalid --icons value: ${a}. See --help.`); process.exit(2); } k = null; }
    else if (k === "config") { args.config = path.resolve(a); k = null; }
    else if (k && Array.isArray(cli[k])) cli[k].push(path.resolve(a));
  }
  if (needsValue.includes(k)) { console.error(`Missing value for --${k}. See --help.`); process.exit(2); }
}
let source = "command line";
const cfgPath = args.config || (fs.existsSync("ds.config.json") ? path.resolve("ds.config.json") : null);
if (cfgPath) {
  let cfg;
  try { cfg = JSON.parse(fs.readFileSync(cfgPath, "utf8")); }
  catch (e) { console.error(`Cannot read ${cfgPath}: ${e.message}`); process.exit(2); }
  const knownKeys = ["tokens", "ds", "app", "ignore", "themes", "icons", "tailwind", "built"];
  for (const k of Object.keys(cfg)) if (!knownKeys.includes(k)) { console.error(`Unknown key "${k}" in ${cfgPath}. See --help.`); process.exit(2); }
  for (const k of ["tokens", "ds", "app", "ignore", "themes", "icons"])
    if (k in cfg && !Array.isArray(cfg[k])) { console.error(`Config key "${k}" in ${cfgPath} must be a list. See --help.`); process.exit(2); }
  if (Array.isArray(cfg.icons) && cfg.icons.map(Number).some((n) => !Number.isFinite(n) || n < 0)) {
    console.error(`Config key "icons" in ${cfgPath} must be a list of numbers. See --help.`); process.exit(2);
  }
  const base = path.dirname(cfgPath);
  for (const k of ["tokens", "ds", "app", "ignore", "themes"]) if (Array.isArray(cfg[k])) args[k] = cfg[k].map((p) => path.resolve(base, p));
  if (Array.isArray(cfg.icons)) args.icons = cfg.icons.map(Number);
  if (typeof cfg.tailwind === "boolean" && args.tailwind === undefined) args.tailwind = cfg.tailwind;
  if (cfg.built === true) args.built = true;
  source = path.relative(process.cwd(), cfgPath) || cfgPath;
}
if (!cfgPath && fs.existsSync("components.json")) {
  // shadcn project: tokens = the Tailwind CSS file, DS = components/ui, app = the source folders.
  // Only fills what the command line did not give.
  try {
    const c = JSON.parse(fs.readFileSync("components.json", "utf8"));
    const css = c.tailwind?.css;
    if (css && fs.existsSync(css)) args.tokens = [path.resolve(css)];
    const ui = (c.aliases?.ui || (c.aliases?.components ? c.aliases.components + "/ui" : "@/components/ui"));
    // @/ (React, Vue), $lib/ (SvelteKit), ~/ (Nuxt) aliases.
    const uiDir = [ui.replace(/^[@~]\//, "src/"), ui.replace(/^[@~]\//, ""), ui.replace(/^\$lib\//, "src/lib/")].find((p) => !/^[@~$]/.test(p) && fs.existsSync(p));
    if (uiDir) args.ds = [path.resolve(uiDir)];
    args.app = ["src", "app", "pages", "components"].filter((p) => fs.existsSync(p)).map((p) => path.resolve(p));
    source = "components.json (shadcn)";
  } catch { /* fall through to usage */ }
}
if (cli.ignore.length) args.ignore = cli.ignore;
if (cli.themes.length) args.themes = cli.themes;
for (const k of ["tokens", "ds", "app"]) if (cli[k].length) { args[k] = cli[k]; if (source !== "command line") source = source.replace(/( \+ command line)?$/, " + command line"); }
// A wrong path would give a clean report on nothing: stop instead.
{
  const missing = ["tokens", "ds", "app", "themes"].flatMap((k) => args[k].filter((p) => !fs.existsSync(p)).map((p) => `--${k} ${path.relative(process.cwd(), p) || p}`));
  if (missing.length) { console.error(`Path(s) not found (paths in ds.config.json are relative to that file):\n  ${missing.join("\n  ")}`); process.exit(2); }
}
if (!args.ds.length && !args.app.length) {
  console.error("Usage: node audit.mjs --tokens <css...> --ds <files or folders...> --app <folders...> [--md] [--max N] [--strict]\n       or a ds.config.json in the current folder. --help for every option.");
  process.exit(2);
}
if (args.tailwind === undefined) {
  // Nearest package.json: next to the config, the token files, the app folders, then the current folder.
  const near = (start) => { let d = start; for (;;) { const f = path.join(d, "package.json"); if (fs.existsSync(f)) return f; const up = path.dirname(d); if (up === d) return null; d = up; } };
  const starts = [cfgPath && path.dirname(cfgPath), ...args.tokens.map(path.dirname), ...args.app, process.cwd()].filter(Boolean);
  const pkgs = [...new Set(starts.map(near).filter(Boolean))];
  const hasTw = (f) => { try { const p = JSON.parse(fs.readFileSync(f, "utf8")); return Object.keys({ ...p.dependencies, ...p.devDependencies }).some((d) => d === "tailwindcss" || d.startsWith("@tailwindcss/")); } catch { return false; } };
  args.tailwind = pkgs.some(hasTw)
    || args.tokens.some((f) => fs.existsSync(f) && fs.statSync(f).isFile() && /@import\s+["']tailwindcss|@tailwind\s+(base|components|utilities)/.test(fs.readFileSync(f, "utf8")));
}

const SKIP = /(^|\/)(node_modules|dist|build|\.git|_archive|\.wrangler|\.next|\.svelte-kit|\.nuxt|coverage)(\/|$)/;
// SKIP is tested below the given root only: a project inside a folder named "build" is still read.
const ignored = (f) => args.ignore.some((g) => f === g || f.startsWith(g + path.sep));
function walk(p, out = [], root = p) {
  if (ignored(p) || (p !== root && SKIP.test(path.relative(root, p))) || !fs.existsSync(p)) return out;
  const st = fs.statSync(p);
  if (st.isFile()) out.push(p);
  else for (const f of fs.readdirSync(p)) walk(path.join(p, f), out, root);
  return out;
}
const CODE = /\.(tsx|jsx|ts|js|mdx|md|vue|svelte|astro|html)$/;
const SFC = /\.(vue|svelte|astro|html)$/;
// .md / .mdx: ``` blocks and inline `code` are shown to readers, not used (blanked, lines kept).
const readCode = (f) => { const t = fs.readFileSync(f, "utf8"); if (!/\.mdx?$/.test(f)) return t; let fence = false; return t.split("\n").map((l) => { if (/^\s*(```|~~~)/.test(l)) { fence = !fence; return ""; } return fence ? "" : l.replace(/`[^`\n]*`/g, ""); }).join("\n"); }; // files whose <style> blocks are screen CSS
const themeSet = new Set(args.themes);
args.tokens = [...new Set([...args.tokens, ...args.themes])]; // themes hold raw values too
const tokenSet = new Set(args.tokens);
const dsFiles = [...new Set(args.ds.flatMap((d) => walk(d)))];
const dsSet = new Set(dsFiles);
const unesc = (c) => c.replace(/\\(.)/g, "$1"); // .md\:pb-2 -> md:pb-2
const STYLE = /\.(css|pcss|scss)$/;
const dsCss = dsFiles.filter((f) => STYLE.test(f));
const appFiles = [...new Set(args.app.flatMap((d) => walk(d)))].filter((f) => !dsSet.has(f));
const appCss = appFiles.filter((f) => STYLE.test(f) && !tokenSet.has(f));
const appCode = appFiles.filter((f) => CODE.test(f) && !tokenSet.has(f)); // a theme file (theme.ts) given as tokens holds raw values on purpose
const rel = (f) => path.relative(process.cwd(), f);

// --- CSS reading: selectors, declarations, @media, with line numbers.
// SCSS: // comments and #{...} interpolation blanked (same length, lines kept).
const scssPrep = (t) => t.replace(/(^|[^:\\])\/\/.*$/gm, (m, a) => a + " ".repeat(m.length - a.length)).replace(/#\{[^{}]*\}/g, "§");
// Nested rules (SCSS, native CSS nesting): & = parent, else "parent child".
const nest = (parent, child) => { if (!parent) return child; const P = parent.split(","), C = child.split(","); if (P.length * C.length > 40) return child; return P.flatMap((p) => C.map((c) => (c.includes("&") ? c.replace(/&/g, p.trim()) : p.trim() + " " + c.trim()))).join(", "); };
function parseCss(text) {
  const src = text.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "));
  const decls = [], medias = [], selectors = [], utilities = [];
  const stack = [];
  let buf = "", line = 1, bufLine = 1;
  for (const ch of src) {
    if (ch === "{") {
      const raw = buf.trim(), parent = stack.filter((s) => !s.startsWith("@")).at(-1);
      const sel = raw.startsWith("@") ? raw : nest(parent, raw);
      stack.push(sel);
      const bp = sel.match(/^@include\s+(?:media-)?breakpoint-(?:up|down|only|between)\(\s*([\w-]+)/);
      if (bp) medias.push({ q: sel, name: bp[1], line: bufLine });
      else if (sel.startsWith("@media")) medias.push({ q: sel.replace(/\s+/g, " "), line: bufLine });
      else if (sel.startsWith("@utility")) utilities.push(sel.split(/\s+/)[1]);
      else if (!sel.startsWith("@")) selectors.push({ sel, line: bufLine });
      buf = ""; bufLine = line;
    } else if (ch === "}" || ch === ";") {
      const d = buf.trim();
      const m = d.match(/^(\$?[\w-]+)\s*:\s*([\s\S]+)$/);
      // $var (SCSS) counts as a token when outside any rule (top level or @ blocks only).
      if (m && m[1].startsWith("$") && stack.some((s) => !s.startsWith("@"))) { /* local variable */ }
      else if (m && (stack.length || m[1].startsWith("$"))) decls.push({ prop: m[1], value: m[2].trim(), sel: stack.filter((s) => !s.startsWith("@")).at(-1) || "", at: stack.filter((s) => s.startsWith("@")).at(-1) || "", line: bufLine });
      if (ch === "}") stack.pop();
      buf = ""; bufLine = line;
    } else if (buf || ch.trim()) { // leading blanks skipped: a 700 KB HTML page blanked around its <style> stays linear
      if (!buf) bufLine = line;
      buf += ch;
    }
    if (ch === "\n") line++;
  }
  return { decls, medias, selectors, utilities };
}
// Vue / Svelte / Astro / HTML: only the <style> blocks, other lines blanked to keep line numbers.
function sfcStyle(src) {
  if (!/<style\b/.test(src)) return null;
  let out = "", last = 0;
  for (const m of src.matchAll(/(<style\b[^>]*>)([\s\S]*?)<\/style>/g)) {
    const start = m.index + m[1].length;
    out += src.slice(last, start).replace(/[^\n]/g, " ") + m[2];
    last = start + m[2].length;
  }
  return out + src.slice(last).replace(/[^\n]/g, " ");
}

const sfcFiles = appCode.filter((f) => SFC.test(f));
const parsed = {};
for (const f of [...args.tokens, ...dsCss, ...appCss]) if (fs.existsSync(f) && fs.statSync(f).isFile()) { const t = fs.readFileSync(f, "utf8"); parsed[f] = parseCss(/\.scss$/.test(f) ? scssPrep(t) : t); }
const sfcStyled = [];
for (const f of sfcFiles) { const s = sfcStyle(fs.readFileSync(f, "utf8")); if (s) { parsed[f] = parseCss(s); sfcStyled.push(f); } }
// DS components written as .vue / .svelte / .astro: their <style> is DS CSS.
const isScoped = (f) => /\.(svelte|astro)$/.test(f) || /<style\b[^>]*\bscoped\b/.test(fs.readFileSync(f, "utf8"));
const dsScoped = new Set();
for (const f of dsFiles.filter((x) => SFC.test(x))) { const s = sfcStyle(fs.readFileSync(f, "utf8")); if (s) { parsed[f] = parseCss(s); dsCss.push(f); if (isScoped(f)) dsScoped.add(f); } }
// Built site: a page builder's editor overlay (Framer editor bar, shown on rendered pages) is the tool's, not the site's.
const TOOL_SEL = /__framer-editorbar|__framer-badge/;
if (args.built) for (const p of Object.values(parsed)) { p.decls = p.decls.filter((d) => !TOOL_SEL.test(d.sel)); p.selectors = p.selectors.filter((s) => !TOOL_SEL.test(s.sel)); }
// Scoped styles (Vue scoped, Svelte, Astro): .title in two components is two local names, not a copy.
const scoped = new Set(sfcStyled.filter(isScoped));
// Built site: the same rules are shipped in every page (inlined <style>, a component CSS also inlined).
// Each rule is counted once, in the first file holding it; copies still compare the full versions.
if (args.built) {
  const seen = new Set();
  for (const f of Object.keys(parsed).sort((a, b) => STYLE.test(b) - STYLE.test(a) || a.localeCompare(b))) {
    const p = parsed[f];
    p.declsAll = p.decls;
    p.decls = p.decls.filter((d) => { const k = `${d.at}|${d.sel}|${d.prop}|${d.value}`; if (seen.has(k)) return false; seen.add(k); return true; });
  }
}

// --- Raw values (outside token files and token definitions).
const stripVars = (v) => { let s = v, p; do { p = s; s = s.replace(/var\(--[\w-]+(,[^()]*)?\)/g, "T"); } while (s !== p); return s; };
function rawKinds(prop, value) {
  // Quoted text (including escaped quotes) is content, not a design value.
  const unquoted = value.replace(/"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'/g, " ");
  // Ignore URL fragments such as #fade, keeping any fallback color after the URL.
  const v = stripVars(unquoted.replace(/(?<![\w-])url\((?:\\[\s\S]|[^()\\])*\)/gi, " ")), out = [];
  for (const m of v.matchAll(/(?<![\w.-])(-?\d*\.?\d+)px\b/gi)) if (+m[1] !== 0) out.push(m[0].toLowerCase());
  for (const m of v.matchAll(/(?<![\w.-])(-?\d*\.?\d+)rem\b/gi)) if (+m[1] !== 0) out.push(m[0].toLowerCase());
  for (const m of v.matchAll(/#[0-9a-fA-F]{3,8}\b/g)) out.push(m[0]);
  for (const m of v.matchAll(/\b(oklch|oklab|rgba?|hsla?|hwb|lab|lch)\(\s*(?!from)[\d.]/gi)) out.push(m[1].toLowerCase() + "()");
  for (const m of v.matchAll(/(?<![\w-])color\(\s*(?!from\b)[a-z]/gi)) out.push("color()");
  if (/^font-weight$/.test(prop) && /^\d+$/.test(v)) out.push("weight " + v);
  if (/^(line-height)$/.test(prop) && /^\d*\.?\d+$/.test(v)) out.push("line-height " + v);
  if (/^(letter-spacing)$/.test(prop) && /em\b/.test(v)) out.push("letter-spacing " + v);
  if (/^z-index$/.test(prop) && /^\d+$/.test(v)) out.push("z-index " + v);
  for (const m of v.matchAll(/(?<![\w.-])(\d*\.?\d+)(ms|s)\b/g)) if (+m[1] * (m[2] === "s" ? 1000 : 1) >= 1) out.push(m[0]);
  return out;
}
const raw = []; // {file,line,prop,kind}
const tokenDefs = new Map(); // name -> [{file,sel,value,line}]
const breakpoints = new Map(); // value -> count
const mediaWidths = []; // {kind: min|max, px}
const important = [];
// Share of design values written through a token (built sites: the one figure that sums up DS use).
const DESIGN_PROP = /^(color|background(-color)?|border(-[\w-]+)?-color|fill|stroke|font-size|font-weight|line-height|letter-spacing|(margin|padding)(-[\w-]+)?|gap|row-gap|column-gap|border(-[\w-]+)?-radius|box-shadow|z-index)$/;
let viaToken = 0, rawOnly = 0;
// [data-x] counts only as a theme switch ([data-theme=dark], [data-bs-theme], [data-mode]), not a component
// selector ([data-component=button]) nor Vue's scoped [data-v-1a2b].
const isRootDef = (d) => d.scss || /:root|^html|^body|\[data-[\w-]*(theme|mode|scheme)/.test(d.sel) || (d.sel === "" && /^@theme\b/.test(d.at));
for (const [file, p] of Object.entries(parsed)) {
  for (const d of p.decls) {
    if (/^(--|\$)/.test(d.prop)) {
      if (!tokenDefs.has(d.prop)) tokenDefs.set(d.prop, []);
      tokenDefs.get(d.prop).push({ file, sel: d.sel, at: d.at, value: d.value, line: d.line, scss: d.prop.startsWith("$") });
      continue;
    }
    if (tokenSet.has(file)) continue; // token files (and a library's built CSS given as tokens) are not audited
    if (/^@font-face/.test(d.at)) continue; // describes a font file (weight 700 = the bold file), not a design value
    if (/!important/.test(d.value)) important.push({ file, line: d.line });
    const kinds = rawKinds(d.prop, d.value);
    for (const k of kinds) raw.push({ file, line: d.line, sel: d.sel, prop: d.prop, kind: k });
    if (DESIGN_PROP.test(d.prop)) { if (/var\(--/.test(d.value)) viaToken++; else if (kinds.length) rawOnly++; }
  }
  for (const m of p.medias.filter((x) => x.name)) breakpoints.set(m.name, (breakpoints.get(m.name) || 0) + 1);
  for (const m of p.medias) for (const b of m.q.matchAll(/(min|max)-width:\s*([\d.]+(px|rem|em))/g)) mediaWidths.push({ kind: b[1], px: parseFloat(b[2]) * (/px/.test(b[3]) ? 1 : 16) });
  // Range syntax (Media Queries 4): (width <= 820px), (width > 820px), (600px <= width).
  const toPx = (n, u) => parseFloat(n) * (u === "px" ? 1 : 16);
  for (const m of p.medias) {
    for (const b of m.q.matchAll(/\bwidth\s*(<=|>=|<|>)\s*([\d.]+)(px|rem|em)/g)) { const px = toPx(b[2], b[3]); mediaWidths.push(b[1][0] === "<" ? { kind: "max", px: b[1] === "<" ? px - 0.02 : px } : { kind: "min", px: b[1] === ">" ? px + 1 : px }); }
    for (const b of m.q.matchAll(/([\d.]+)(px|rem|em)\s*(<=|>=|<|>)\s*width\b/g)) { const px = toPx(b[1], b[2]); mediaWidths.push(b[3][0] === "<" ? { kind: "min", px: b[3] === "<" ? px + 1 : px } : { kind: "max", px: b[3] === ">" ? px - 0.02 : px }); }
  }
}
// One breakpoint written two ways: max 860 / min 861, max 767 / min 768 (Webflow), max 809.98 / min 810 (Framer): shown as the max (860, 767, 809).
{
  const maxKey = (px) => Math.floor(px); // 809.98 -> 809
  const maxes = new Set(mediaWidths.filter((w) => w.kind === "max").map((w) => maxKey(w.px)));
  for (const w of mediaWidths) {
    const key = String(w.kind === "max" ? maxKey(w.px) : maxes.has(w.px - 1) || w.px % 10 === 1 ? w.px - 1 : w.px);
    breakpoints.set(key, (breakpoints.get(key) || 0) + 1);
  }
}
const hairline = raw.filter((r) => r.kind === "1px" && /border|outline|inset|shadow/.test(r.prop));
const rawRem = raw.filter((r) => /^-?\d*\.?\d+rem$/.test(r.kind));
const rawReal = raw.filter((r) => !hairline.includes(r) && !rawRem.includes(r));

// --- Tokens defined in several places or outside token files.
const modeKey = (sel) => (/dark/.test(sel) ? "dark" : (sel.match(/\[data-[\w-]*theme[\w-]*=["']?([\w-]+)|\.theme-([\w-]+)/) || []).slice(1).find(Boolean) || "light/base");
const dupTokens = [], outsideTokens = [];
for (const [name, defs] of tokenDefs) {
  const files = [...new Set(defs.map((d) => d.file))];
  const rootDefs = defs.filter(isRootDef);
  const byMode = {};
  for (const d of rootDefs.filter((d) => !themeSet.has(d.file) && !d.scss)) (byMode[modeKey(d.sel)] ||= []).push(d);
  for (const [mode, ds] of Object.entries(byMode)) {
    const f = [...new Set(ds.map((d) => d.file))];
    const vals = [...new Set(ds.map((d) => d.value.replace(/\s+/g, " ")))];
    if (f.length > 1 && vals.length > 1) dupTokens.push({ name, mode, defs: ds });
  }
  // $vars of a DS component file are its own settings (SCSS libraries): only screens are flagged.
  const out = rootDefs.filter((d) => !tokenSet.has(d.file) && !(d.scss && dsSet.has(d.file)));
  if (args.tokens.length && out.length) outsideTokens.push({ name, files: [...new Set(out.map((d) => d.file))] });
}

// --- Token scales: a site can be "all tokens" and still drift (5 weights, 16 spacing steps, 7 shadows).
// Counted on base-mode root tokens (token files if given); aliases (value = var(--x)) add no value.
const COLOR_V = /^(#[0-9a-f]{3,8}\b|(oklch|oklab|rgba?|hsla?|hwb|lab|lch|color|color-mix)\()/i;
const SCALES = [ // [family, test(name, value), aim]
  ["colors", (n, v) => COLOR_V.test(v), null],
  ["shadows", (n, v) => /shadow/i.test(n) && /\d/.test(v), 4],
  ["font weights", (n, v) => /(^--(fw|weight)-|font-?weight)/i.test(n), 3],
  ["font families", (n, v) => /^--(f|ff|font|font-family|family)-/i.test(n) && /["',]|sans|serif|mono|system-ui/i.test(v), 2],
  ["text sizes", (n, v) => /^--(t|text|fs|font-size|type)-/i.test(n) && /\d(px|rem|em)\b|clamp\(/.test(v), 8],
  ["line heights", (n, v) => /^--(lh|leading|line-?height)/i.test(n), null],
  ["letter spacings", (n, v) => /^--(ls|tracking|letter-?spacing)/i.test(n), 3],
  ["spacing steps", (n, v) => /^--(s|sp|space|spacing|gap)-/i.test(n) && /\d(px|rem|em)\b/.test(v), 8],
  ["radii", (n, v) => /radius|rounded/i.test(n), 4],
  ["widths", (n, v) => /^--(w|width|container|max-w|measure)-/i.test(n), 4],
  ["durations", (n, v) => /^--(dur|duration|motion)-/i.test(n) && /\d(ms|s)\b/.test(v), 3],
];
const scaleTok = [...tokenDefs].flatMap(([name, ds]) => ds.filter((d) => isRootDef(d) && !d.scss && !themeSet.has(d.file) && modeKey(d.sel) === "light/base" && (!args.tokens.length || tokenSet.has(d.file)) && !/@media/.test(d.at || "")).slice(0, 1).map((d) => ({ name, value: d.value.replace(/\s+/g, " ").trim(), file: d.file, line: d.line })))
  .filter((t) => !/var\(--/.test(t.value)); // aliases and calc(var(--radius) * 0.8) derive, they add no decision
const tokenScales = SCALES.map(([fam, test, aim]) => {
  const vals = new Map(); // value -> names
  for (const t of scaleTok) { const fam0 = SCALES.find(([, te]) => te(t.name, t.value)); if (fam0?.[0] === fam) vals.set(t.value.toLowerCase(), [...(vals.get(t.value.toLowerCase()) || []), t.name]); }
  return { fam, aim, vals };
}).filter((s) => s.vals.size);
const scalesOver = tokenScales.filter((s) => s.aim && s.vals.size > s.aim);
// Same value under several names in every mode (--border = --border-strong): maybe one decision split in two.
// Info only: distinct roles may share a value (shadcn --card = --background); merge names that mean the same.
const modeSig = (name) => Object.entries((tokenDefs.get(name) || []).filter((d) => isRootDef(d) && !d.scss).reduce((m, d) => ((m[modeKey(d.sel) + (d.at || "")] = d.value.replace(/\s+/g, " ").trim().toLowerCase()), m), {})).sort().join(";");
const sameValue = tokenScales.flatMap((s) => [...s.vals].flatMap(([v, ns]) => {
  const bySig = new Map(); for (const n of ns) bySig.set(modeSig(n), [...(bySig.get(modeSig(n)) || []), n]);
  return [...bySig.values()].filter((g) => g.length > 1).map((names) => ({ v, names }));
}));

// Line heights as a length (24px, 1.5rem): a child with another size inherits the length, not the ratio.
const lhUnit = [...tokenDefs].filter(([n]) => /line-?height|leading/i.test(n)).flatMap(([name, ds]) => ds.filter((d) => /\d(px|rem|em)\b/.test(d.value)).map((d) => ({ name, file: d.file, line: d.line, value: d.value })));

// Alternate themes: base tokens they do not define. Fine when the theme loads on top of the base,
// broken when it replaces it (the page loses those values).
const baseNames = new Set([...tokenDefs].filter(([, ds]) => ds.some((d) => isRootDef(d) && tokenSet.has(d.file) && !themeSet.has(d.file))).map(([n]) => n));
const themeGaps = args.themes.map((f) => {
  const own = new Set((parsed[f]?.decls || []).filter((d) => d.prop.startsWith("--")).map((d) => d.prop));
  return { file: f, missing: [...baseNames].filter((n) => !own.has(n)) };
}).filter((t) => t.missing.length);

// --- Classes: defined by the DS, defined by the app, used in the code.
const classesIn = (files) => new Set(files.flatMap((f) => [
  ...(parsed[f]?.selectors || []).flatMap((s) => [...s.sel.matchAll(/\.(-?[_a-zA-Z](?:[\w-]|\\.)*)/g)].map((m) => unesc(m[1]))),
  ...(parsed[f]?.utilities || []),
]));
const dsClasses = classesIn([...args.tokens, ...dsCss].filter((f) => parsed[f]));
const appClasses = classesIn([...appCss, ...sfcStyled]);
// Same class defined in several screen files (copy-pasted piece: a component living outside the DS),
// and DS components restyled by a screen (the DS says one thing, the screen another).
const ruleOf = (f, c) => (parsed[f]?.declsAll || parsed[f]?.decls || []).filter((d) => d.sel === "." + c).map((d) => `${d.at}|${d.prop}:${d.value.replace(/\s+/g, " ")}`).sort().join(";");
const similar = (a, b) => { const A = new Set(a.split(";")), B = new Set(b.split(";")); const inter = [...A].filter((x) => B.has(x)).length; return inter / Math.max(A.size, B.size, 1) >= 0.5; };
// A file "defines" .x when a selector is .x alone (.x, .x:hover, .x.is-open); .card .x is a contextual tweak.
const ownClasses = (f) => new Set((parsed[f]?.selectors || []).flatMap((s) => s.sel.split(",").map((p) => (p.trim().match(/^\.(-?[_a-zA-Z](?:[\w-]|\\.)*)[^\s>+~]*$/) || [])[1]).filter(Boolean).map(unesc)));
const definedIn = new Map(); // class -> [app files defining it]
for (const f of [...appCss, ...sfcStyled]) for (const c of ownClasses(f)) { if (!definedIn.has(c)) definedIn.set(c, []); definedIn.get(c).push(f); }
// var(--x) used but --x defined in no given file: theme shipped by a package (node_modules) or a token file left out.
const codeText = appCode.concat(dsFiles.filter((f) => CODE.test(f))).map(readCode).join("\n");
const scssText = Object.keys(parsed).filter((f) => /\.scss$/.test(f)).map((f) => fs.readFileSync(f, "utf8")).join("\n"); // maps: (--x: v, ...)
const definedVars = new Set([...[...scssText.matchAll(/(?:^|[\s(,{;])(--[\w-]+)\s*:/gm)].map((m) => m[1]), ...Object.values(parsed).flatMap((p) => p.decls.filter((d) => d.prop.startsWith("--")).map((d) => d.prop)), ...[...codeText.matchAll(/["'`](--[\w-]+)["'`]|(?:^|[\s{;"'])(--[\w-]+)\s*:/gm)].map((m) => m[1] || m[2])]);
const undefinedVars = new Map();
// Set at runtime by a library (Tailwind internals, Radix, Swiper, Framer, Embla, Headless UI): not a missing token.
const LIB_VAR = args.built ? /^--(tw|radix|swiper|framer|embla|headlessui|reach|motion|vaul)-|^--(trigger-width|trigger-anchor-point|disclosure-panel-(height|width))$/ : /^--(tw|radix|swiper|framer|embla|headlessui|reach|motion|vaul)-/;
// Built site: CSS a JS library injects for its own widgets (Sonner toasts, cmdk, Radix, Vaul, React Aria): its variables are set by the library.
// A library's own animations (Sonner swipe-out, Vaul, Radix, cmdk) use its variables too.
// Built pages: <style> blocks are already read as CSS above, not again as page text.
const LIB_KEYFRAMES = /@keyframes\s+(swipe-out|sonner|vaul|radix|cmdk)/;
const LIB_SEL = /\[data-(sonner|radix|headlessui|vaul|rac)|\[cmdk-|\.react-aria/;
// Built site compiled with Tailwind: its CSS carries --tw-* internals. Class strings are then read as Tailwind utilities.
const builtTw = args.built && !args.tailwind && Object.values(parsed).some((p) => p.decls.some((d) => d.prop.startsWith("--tw-")));
if (!args.tailwind) for (const v of [...Object.values(parsed).flatMap((p) => p.decls.filter((d) => !(args.built && (LIB_SEL.test(d.sel) || LIB_KEYFRAMES.test(d.at)))).map((d) => d.value)), args.built ? codeText.replace(/<style\b[\s\S]*?<\/style>/g, "") : codeText].flatMap((t) => [...t.matchAll(/var\((--[\w-]+)\s*(,?)/g)])) if (!definedVars.has(v[1]) && !v[2] && !v[1].endsWith("-") && !LIB_VAR.test(v[1])) undefinedVars.set(v[1], (undefinedVars.get(v[1]) || 0) + 1);
const undefinedList = [...undefinedVars.entries()].sort((a, b) => b[1] - a[1]);
// A library file (vendor bundle, Font Awesome, Swiper, a platform's checkout CSS) is not the team's copy: the team's file overrides it.
const LIB_FILE = /vendor|swiper|slick|font-?awesome|(^|[-_.])all\.min\.css$|accelerated-checkout/i; // not every *.min.css: Webflow ships the site's own CSS minified
const copiedAll = [...definedIn.entries()].map(([c, fs_]) => [c, fs_.filter((f) => !LIB_FILE.test(path.basename(f)))]).filter(([c, fs_]) => fs_.length > 1 && !dsClasses.has(c))
  .map(([c, files]) => ({ c, files, variants: new Set(files.map((f) => ruleOf(f, c))).size }))
  .map((x) => ({ ...x, differ: x.variants > 1 }))
  // Scoped files or SCSS partials only: keep the class if two versions share at least half their rules (a real copy that drifted).
  .filter((x) => !x.files.every((f) => scoped.has(f) || /(^|\/)_[^/]+\.scss$/.test(f)) || x.files.some((f, i) => x.files.slice(i + 1).some((g) => similar(ruleOf(f, x.c), ruleOf(g, x.c)))))
  .sort((a, b) => b.differ - a.differ || b.files.length - a.files.length);
// Built site: every page ships its own copy of the CSS; only a class styled differently from page to page counts.
const copied = args.built ? copiedAll.filter((x) => x.differ) : copiedAll;
// DS classes styled by a screen: the selector's subject (last part) is a DS class, alone (.btn) or in context (.form .btn).
const subjectClasses = (f) => new Set((parsed[f]?.selectors || []).flatMap((s) => s.sel.split(",").map((p) => { const last = p.trim().split(/[\s>+~]+/).at(-1) || ""; return (last.match(/^\.(-?[_a-zA-Z](?:[\w-]|\\.)*)/) || [])[1]; }).filter(Boolean).map(unesc)));
const styledBy = new Map();
// A static HTML page only sees the DS files it links (<link href>); build hashes (site-3f2a9c.css) ignored.
const baseName = (f) => path.basename(f.split(/[?#]/)[0]).replace(/[-.][0-9a-f]{6,}(?=\.css$)/i, "");
// DS classes a screen could restyle: the ones the DS defines alone (.btn), not a contextual tweak (.promo .description).
// Scoped DS components (Vue scoped, Svelte, Astro) cannot be reached from outside: left out.
const dsFileClasses = new Map([...args.tokens, ...dsCss].filter((f) => parsed[f] && !dsScoped.has(f)).map((f) => [baseName(f), ownClasses(f)]));
const dsSubjects = new Set([...dsFileClasses.values()].flatMap((x) => [...x]));
// A screen CSS file sees what the HTML pages linking it see. No HTML in the project: everything.
const htmlLinks = new Map(appCode.filter((f) => /\.html$/.test(f)).map((f) => [f, [...fs.readFileSync(f, "utf8").matchAll(/<link\b[^>]*href=["']([^"']+\.css[^"']*)["']/g)].map((m) => baseName(m[1]))]));
const seenThrough = (links) => new Set(links.flatMap((b) => [...(dsFileClasses.get(b) || [])]));
const dsSeenBy = (f) => {
  if (htmlLinks.has(f)) return seenThrough(htmlLinks.get(f));
  const pages = [...htmlLinks.values()].filter((l) => l.includes(baseName(f)));
  return pages.length ? seenThrough(pages.flat()) : dsSubjects;
};
for (const f of [...appCss, ...sfcStyled]) { const seen = dsSeenBy(f); for (const c of subjectClasses(f)) if (seen.has(c)) { if (!styledBy.has(c)) styledBy.set(c, []); styledBy.get(c).push(f); } }
const dsOverridden = [...styledBy.entries()].map(([c, files]) => ({ c, files })).sort((a, b) => b.files.length - a.files.length);

// Tailwind: variants (hover:, data-[state=open]:, [&_svg]:, has-[>svg]:) are split off; only the utility counts.
const TW_ROOTS = "scrollbar|tab|no-underline|@container|p|px|py|pt|pr|pb|pl|ps|pe|m|mx|my|mt|mr|mb|ml|ms|me|space|gap|w|h|size|min|max|inset|top|right|bottom|left|start|end|z|order|col|row|grid|auto|flex|basis|grow|shrink|items|justify|self|content|place|text|font|leading|tracking|line|whitespace|break|wrap|hyphens|indent|align|list|decoration|underline|overline|bg|from|via|to|border|rounded|divide|outline|ring|shadow|drop|opacity|mix|blur|brightness|contrast|grayscale|hue|invert|saturate|sepia|backdrop|transition|duration|ease|delay|animate|scale|rotate|translate|skew|origin|perspective|transform|cursor|caret|accent|pointer|select|resize|scroll|snap|touch|will|appearance|fill|stroke|object|overflow|overscroll|aspect|columns|box|float|clear|isolation|isolate|visible|invisible|collapse|table|caption|field|forced|mask|sr|not|truncate|container|hidden|block|inline|contents|flow|absolute|relative|fixed|sticky|static|italic|uppercase|lowercase|capitalize|normal|antialiased|subpixel|tabular|lining|proportional|slashed|diagonal|ordinal|stacked|oldstyle|group|peer|dark|backface|scheme|bg-linear|bg-radial|bg-conic|inset-ring|inset-shadow|text-shadow|outline-hidden|wrap-break-word";
const TW_KNOWN = new RegExp(`^(${TW_ROOTS})(-|$)`);
const TW_PALETTE = /^(bg|text|border(-[trblxyse])?|ring|ring-offset|outline|fill|stroke|from|via|to|decoration|divide|shadow|inset-shadow|drop-shadow|accent|caret|placeholder)-((slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|mauve|olive|mist|taupe)-\d{2,3}|black|white)(\/[\w.[\]]+)?$/;
const RAW_IN_VALUE = /(?<![\w-])-?\d*\.?\d+(px|rem|em|vh|vw|vmin|vmax|dvh|svh|ch|deg|ms|s)\b|\d%|#[0-9a-fA-F]{3,8}\b|\b(rgba?|hsla?|hwb|oklch|oklab|lab|lch|color)\(|^-?\d*\.?\d+$/;
function splitVariants(c) {
  const parts = []; let d = 0, cur = "";
  for (const ch of c) {
    if (ch === "[" || ch === "(") d++;
    else if (ch === "]" || ch === ")") d--;
    if (ch === ":" && d === 0) { parts.push(cur); cur = ""; } else cur += ch;
  }
  parts.push(cur);
  return parts;
}
const twUtility = (c) => splitVariants(c).at(-1).replace(/^!|!$/g, "").replace(/^-/, "");
function twArbitrary(u) {
  // [mask-type:luminance] (arbitrary property) or w-[13px] (arbitrary value). w-(--x) = token, fine.
  const m = u.match(/^\[([^\]:]+):(.+)\](?:\/[\w.]+)?$/) || u.match(/^[\w-]+?-\[(.+)\](\/.*)?$/);
  if (!m) return null;
  const v = (m.length === 3 && u.startsWith("[") ? m[2] : m[1]).replace(/var\(--[\w-]+\)/g, "T").replace(/_/g, " ");
  return { raw: RAW_IN_VALUE.test(v) };
}

// Class strings on one line: class="..." or className={...} (balanced braces, literals only, ${...} removed).
function classStrings(l) {
  const out = [];
  for (const m of l.matchAll(/(:|v-bind:)?class(?:Name|:list)?=/g)) { // class:list={...} = Astro
    let i = m.index + m[0].length;
    if (m[1]) { // Vue :class="{ active: x }" or :class="['a', b]": only quoted literals inside.
      const q = l[i], j = l.indexOf(q, i + 1);
      if (q === '"' && j > 0) out.push([...l.slice(i + 1, j).matchAll(/'([^']*)'/g)].map((x) => x[1]));
      continue;
    }
    if (l[i] === '"' || l[i] === "'") { const q = l[i], j = l.indexOf(q, i + 1); if (j > 0) out.push([l.slice(i + 1, j)]); continue; }
    if (l[i] !== "{") continue;
    let depth = 0, j = i;
    for (; j < l.length; j++) { if (l[j] === "{") depth++; else if (l[j] === "}" && --depth === 0) break; }
    // Compared literals (p.load === "busy"): values, not classes.
    const expr = l.slice(i + 1, j).replace(/(===|!==|==|!=)\s*(["'])[^"']*\2/g, "$1 X").replace(/(["'])[^"']*\1\s*(===|!==|==|!=)/g, "X $2");
    const lits = [...expr.matchAll(/"([^"]*)"|'([^']*)'|`([^`]*)`/g)].map((x) => (x[1] ?? x[2] ?? x[3]).replace(/([\w-]*)\$\{([^}]*)\}/g, (_, pre, e) => " " + [...e.matchAll(/"([^"]*)"|'([^']*)'/g)].map((y) => y[1] ?? y[2]).filter(Boolean).map((v) => pre + v).join(" ") + " "));
    out.push(lits);
  }
  return out;
}
// Tailwind projects: class literals read over the whole file, so multi-line className={cn(...)}, cva(...) are seen.
const CLASS_CTX = /(:|v-bind:)?\bclass(?:Name|:list)?\s*=\s*|\b(?:cn|clsx|cx|cva|tv|twMerge|twJoin|classNames)\s*\(/g;
function closing(src, i, open, close) { // index of the matching bracket, or -1
  let d = 0;
  for (let j = i; j < src.length && j < i + 8000; j++) { if (src[j] === open) d++; else if (src[j] === close && --d === 0) return j; }
  return -1;
}
function twClassLiterals(src) {
  const starts = [0]; for (let i = 0; i < src.length; i++) if (src[i] === "\n") starts.push(i + 1);
  const lineOf = (o) => { let lo = 0, hi = starts.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (starts[m] <= o) lo = m; else hi = m - 1; } return lo; };
  const found = new Map(); // offset -> {s, line}
  const add = (o, str) => { if (!found.has(o)) found.set(o, { s: str, line: lineOf(o) }); };
  for (const m of src.matchAll(CLASS_CTX)) {
    const i = m.index + m[0].length;
    if (m[1]) { // Vue :class="{ active: x }" or :class="['a', b]": only quoted literals inside.
      const j = src.indexOf('"', i + 1);
      if (src[i] === '"' && j > 0) for (const x of src.slice(i + 1, j).matchAll(/'([^'\n]*)'/g)) add(i + 1 + x.index, x[1]);
      continue;
    }
    const call = m[0].endsWith("(");
    if (!call && (src[i] === '"' || src[i] === "'")) { const j = src.indexOf(src[i], i + 1); if (j > 0) add(i, src.slice(i + 1, j)); continue; }
    const open = call ? "(" : src[i] === "{" ? "{" : null;
    if (!open) continue;
    const from = open === "(" ? i - 1 : i, j = closing(src, from, open, open === "(" ? ")" : "}");
    if (j < 0) continue;
    // Compared literals (p.load === "busy"): values, not classes. Blanked with the same length to keep offsets.
    const expr = src.slice(from, j).replace(/\b(defaultVariants)\s*:\s*\{[^}]*\}/g, (x) => " ".repeat(x.length)).replace(/(===|!==|==|!=)\s*(["'])[^"'\n]*\2/g, (x) => " ".repeat(x.length)).replace(/(["'])[^"'\n]*\1\s*(===|!==|==|!=)/g, (x) => " ".repeat(x.length));
    for (const x of expr.matchAll(/"([^"\n]*)"|'([^'\n]*)'|`([^`]*)`/g)) {
      const str = (x[1] ?? x[2] ?? x[3]).replace(/([\w-]*)\$\{([^}]*)\}/g, (_, pre, e) => " " + [...e.matchAll(/"([^"]*)"|'([^']*)'/g)].map((y) => y[1] ?? y[2]).filter(Boolean).map((v) => pre + v).join(" ") + " ");
      add(from + x.index, str);
    }
  }
  return [...found.values()];
}
// Closed Tailwind v4 scales: `--text-*: initial;` in @theme removes the defaults, so text-lg
// is not generated at all (silent: no size). Classes using a default name not re-declared = blocking.
const TW_DEFAULTS = {
  text: { re: /^text-(xs|sm|base|lg|[2-9]?xl)$/, keys: "xs sm base lg xl 2xl 3xl 4xl 5xl 6xl 7xl 8xl 9xl" },
  radius: { re: /^rounded(?:-[trblse]{1,2})?-(xs|sm|md|lg|[2-4]?xl)$/, keys: "xs sm md lg xl 2xl 3xl 4xl" },
  shadow: { re: /^shadow-([2]?xs|sm|md|lg|[2]?xl)$/, keys: "2xs xs sm md lg xl 2xl" },
  "font-weight": { re: /^font-(thin|extralight|light|normal|medium|semibold|bold|extrabold|black)$/, keys: "" },
  breakpoint: { variant: true, keys: "sm md lg xl 2xl" },
};
const closed = {}; // namespace -> Set of allowed keys
if (args.tailwind) for (const f of args.tokens) {
  if (!fs.existsSync(f) || !fs.statSync(f).isFile()) continue;
  const src = fs.readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  for (const m of src.matchAll(/--([\w-]+)-\*\s*:\s*initial\s*;/g)) if (TW_DEFAULTS[m[1]]) closed[m[1]] = new Set();
  for (const ns of Object.keys(closed)) for (const m of src.matchAll(new RegExp(`--${ns}-([\\w.]+)\\s*:`, "g"))) if (!m[1].includes("--")) closed[ns].add(m[1]);
}
const offScale = [], dsArbitrary = [];
function checkClosed(c, u, at) {
  for (const [ns, allowed] of Object.entries(closed)) {
    const d = TW_DEFAULTS[ns];
    if (d.variant) { for (const v of splitVariants(c).slice(0, -1)) { const k = v.replace(/^max-/, ""); if (d.keys.split(" ").includes(k) && !allowed.has(k)) offScale.push({ c, at, ns }); } }
    else { const m = u.match(d.re); if (m && !allowed.has(m[1])) offScale.push({ c, at, ns }); }
  }
}
// Style objects written in code: sx={{...}}, style={{...}}, styled(X)({...}) / styled(X)(({ theme }) => ({...})), on one line or many.
function styleBlocks(t) {
  const out = [];
  const close = (from) => { const o = t[from], c = o === "{" ? "}" : ")"; let d = 0; for (let j = from; j < t.length; j++) { const ch = t[j]; if (ch === "'" || ch === '"' || ch === "`") { j++; while (j < t.length && t[j] !== ch) { if (t[j] === "\\") j++; j++; } continue; } if (ch === o) d++; else if (ch === c && --d === 0) return j; } return -1; };
  for (const m of t.matchAll(/\b(sx|style)=\{|\bstyled\(/g)) {
    let from = m.index + m[0].length - 1, end = close(from);
    if (end < 0) continue;
    if (m[0].startsWith("styled")) { if (t[end + 1] !== "(") continue; from = end + 1; end = close(from); if (end < 0) continue; }
    out.push({ kind: m[1] || "styled", line: t.slice(0, m.index).split("\n").length - 1, startLine: t.slice(0, from).split("\n").length - 1, body: t.slice(from + 1, end) });
  }
  return out;
}
// Raw value inside a style object (theme values like p: 2, color: "primary.main", theme.spacing(1) are fine).
// 0px is not a value; 1px on a border/outline is a hairline (tolerated, like in CSS).
const styleRaw = (l) => { let x = l.replace(/^\s*\/\/.*$/, "").replace(/\$\{[^}]*\}/g, "T").replace(/(?<![\d.])0px\b/g, "0"); if (/border|outline|divider/i.test(x)) x = x.replace(/(?<![\d.])1px\b/g, "H"); return /["'`]#[0-9a-fA-F]{3,8}["'`\s]|\b(rgba?|hsla?|hwb|oklch|oklab)\(\s*[\d.]|["'`\s(]-?\d*\.?\d+px\b|\b(fontSize|fontWeight|zIndex|letterSpacing)\s*:\s*-?\d/.test(x); };
// style= that changes the look. Not visual: custom properties, color:transparent and data: placeholders (image components),
// padding-top/bottom in % (aspect-ratio box), enable-background (old SVG attribute).
const visualStyle = (b) => /(font|color|background|margin|padding|gap|border|radius|shadow)/i.test(b
  .replace(/["']?--[\w-]+["']?\s*:[^;]*;?/g, "").replace(/color\s*:\s*transparent\s*;?/gi, "").replace(/background(-image)?\s*:\s*url\((["']|&quot;)?data:[^)]*\)\s*;?/gi, "")
  .replace(/background-(size|position|repeat)\s*:[^;]*;?/gi, "").replace(/padding-(top|bottom)\s*:\s*[\d.]+%\s*;?/gi, "").replace(/enable-background\s*:[^;]*;?/gi, ""));
// Rendered built page: an animation library leaves its state in style= (opacity: 0; transform: scale(0); width: 0px). Not a design choice.
const ANIM_PROP = /^(opacity|transform|transform-origin|translate|scale|rotate|filter|visibility|pointer-events|will-change|transition(-[\w-]+)?|width|height|margin(-[\w-]+)?|display)$/;
// Visually hidden text (screen readers only): clip: rect(0 0 0 0) or clip-path: inset(50%) with a 1px box.
const srOnly = (b) => /clip\s*:\s*rect\(\s*0(px)?[\s,]+0(px)?[\s,]+0(px)?[\s,]+0(px)?\s*\)|clip-path\s*:\s*inset\(\s*50%\s*\)/i.test(b) && /(width|height)\s*:\s*1px/i.test(b);
const animState = (b) => /\b(opacity|transform)\s*:/.test(b) && b.split(";").map((d) => d.split(":")[0].trim().toLowerCase()).filter(Boolean).every((p) => ANIM_PROP.test(p));
// Library state classes (Mui-selected, MuiButton-root, chakra-*, mantine-*, ant-*) come from the component library.
const LIB_CLASS = /^(Mui[A-Z-]|chakra-|mantine-|ant-)/;
const used = new Map(); // class -> [file:line]
const inlineStyles = [], arbitrary = [], codeColors = [], icons = new Map(); // icons: size -> [file:line]
const palette = [], sxRaw = [], codePx = [];
// Blank JS/JSX comments (//, /* */, {/* */}) while preserving strings, URLs (`://`), and line numbers.
// In Markdown/MDX files, only blank JSX `{/* ... */}` comments so prose like `src/*` is left alone.
function stripJsComments(src, mdx = false) {
  let out = "", i = 0;
  if (mdx) {
    while (i < src.length) {
      if (src[i] === "{" && src[i + 1] === "/" && src[i + 2] === "*") {
        out += "   "; i += 3;
        while (i < src.length && !(src[i] === "*" && src[i + 1] === "/" && src[i + 2] === "}")) {
          out += src[i] === "\n" ? "\n" : " "; i++;
        }
        if (i < src.length) { out += "   "; i += 3; }
      } else {
        out += src[i]; i++;
      }
    }
    return out;
  }
  while (i < src.length) {
    const c = src[i], n = src[i + 1];
    if (c === "/" && n === "/" && src[i - 1] !== ":" && src[i - 1] !== "\\") {
      while (i < src.length && src[i] !== "\n") { out += " "; i++; }
    } else if (c === "/" && n === "*" && src[i - 1] !== "\\") {
      const end = src.indexOf("*/", i + 2);
      if (end !== -1) {
        out += "  "; i += 2;
        while (i < end) {
          out += src[i] === "\n" ? "\n" : " "; i++;
        }
        out += "  "; i += 2;
      } else {
        out += c; i++;
      }
    } else if (c === '"' || (c === "'" && !/\w/.test(src[i - 1] || ""))) {
      const q = c; out += c; i++;
      while (i < src.length && src[i] !== q && src[i] !== "\n") {
        if (src[i] === "\\" && i + 1 < src.length) { out += src[i] + src[i + 1]; i += 2; }
        else { out += src[i]; i++; }
      }
      if (i < src.length) { out += src[i]; i++; }
    } else if (c === "`") {
      out += c; i++;
      while (i < src.length && src[i] !== "`") {
        if (src[i] === "\\" && i + 1 < src.length) { out += src[i] + src[i + 1]; i += 2; }
        else { out += src[i]; i++; }
      }
      if (i < src.length) { out += src[i]; i++; }
    } else {
      out += c; i++;
    }
  }
  return out;
}

const pairs = new Map(); // "text-gray-950 dark:text-white" -> count
for (const file of appCode) {
  const lines = readCode(file).split("\n");
  const isComp = /\.(tsx|jsx|mdx|md|vue|svelte|astro)$/.test(file) || (/\.[jt]s$/.test(file) && /from\s+["'](react|@mui\/|@emotion\/|styled-components|@chakra-ui\/|@mantine\/)/.test(lines.join("\n"))); // React in .js
  const codeLines = isComp ? stripJsComments(lines.join("\n"), /\.mdx?$/.test(file)).split("\n") : lines;
  const blocks = styleBlocks(lines.join("\n"));
  const styleAt = new Map(blocks.filter((b) => b.kind === "style").map((b) => [b.line, b]));
  let fence = false; // inside a ``` block of an .mdx page (code shown to readers)
  let sample = false; // inside a code sample of the docs (<Code>{`...`})
  let inStyle = false; // inside a Vue / Svelte / Astro <style> block (read as CSS above)
  const skipped = new Set(); // lines of code samples and <style> blocks
  lines.forEach((l, i) => {
    const at = `${rel(file)}:${i + 1}`;
    if (SFC.test(file)) {
      if (inStyle) { skipped.add(i); if (/<\/style>/.test(l)) inStyle = false; return; }
      if (/<style\b/.test(l)) { skipped.add(i); inStyle = !/<\/style>/.test(l); return; }
    }
    if (/\.mdx?$/.test(file) && /^\s*(```|~~~)/.test(l)) { fence = !fence; skipped.add(i); return; }
    if (fence) { skipped.add(i); return; }
    const ticks = (l.replace(/\\`/g, "").match(/`/g) || []).length;
    if (sample) { skipped.add(i); if (ticks % 2) sample = false; return; }
    // sample: <Code>{`, code={`, or a multi-line string that starts like code (// , /*, <tag, import)
    if (ticks % 2 && /<(Code|pre|code)\b[^>]*>\s*\{?\s*`|\bcode\s*[=:]\s*\{?\s*`|[=:(,]\s*`\s*(\/\/|\/\*|<[A-Za-z]|import\b)/.test(l)) { skipped.add(i); sample = true; return; }
    for (const m of l.matchAll(/(?<![\w-])size=\{?["']?(\d+(?:\.\d+)?)["']?\}?/g)) { const n = +m[1]; if (!icons.has(n)) icons.set(n, []); icons.get(n).push(at); }
    if (!args.tailwind) for (const strs of classStrings(l)) for (const s of strs) for (const c of s.split(/\s+/)) {
      if (!c || c.includes("$") || c.endsWith("-") || /^[a-z_]\w*\.[a-z_]/i.test(c) || !/^-?[_a-zA-Z][\w:/.[\]#%-]*$/.test(c)) continue;
      if (/\[[^\]]+\]/.test(c)) { const a = builtTw ? twArbitrary(twUtility(c)) : { raw: true }; if (a) arbitrary.push({ c, at, raw: a.raw }); }
      if (!used.has(c)) used.set(c, []);
      used.get(c).push(at);
    }
    const noStrings = l.replace(/"(?:[^"\\]|\\.)*"/g, '""');
    if (/\.html$/.test(file) && /\bstyle="/.test(noStrings)) { // built or minified pages: many elements on one line
      for (const m of l.matchAll(/\bstyle="([^"]*)"/g)) if (m[1].trim()) inlineStyles.push({ at, bad: !(args.built && (animState(m[1]) || srOnly(m[1]))) && visualStyle(m[1]), body: m[1].trim().slice(0, 90) });
    } else if (/\bstyle=\{\{|\bstyle="/.test(noStrings)) { // style= quoted inside a doc text: ignored
      const body = styleAt.get(i)?.body.replace(/\s+/g, " ").replace(/^\{|\}$/g, "") || (l.match(/style=\{\{(.*?)\}\}/) || l.match(/style="([^"]*)"/) || [, l])[1];
      const bad = visualStyle(body);
      inlineStyles.push({ at, bad, body: body.trim().slice(0, 90) });
    }
    if (isComp) {
      const cl = codeLines[i];
      for (const m of cl.matchAll(/(?<!\b(?:href|to|id|hash|path|link|url|anchor)\s*[=:]\s*\{?\s*)["'`](#[0-9a-fA-F]{3,8}|(?:oklch|oklab|rgba?|hsla?|hwb)\([^)]*\)|(?:lab|lch)\(\s*(?:[\d.+-]|none\b)[^)]*\)|color\(\s*(?!from\b)[a-z-][\w-]*\s+(?:[\d.+-]|none\b)[^)]*\))["'`]/gi)) if (!/\$\{|var\(/.test(m[1]) && /^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$|\(/i.test(m[1])) codeColors.push({ at, v: m[1] });
      for (const m of cl.matchAll(/["'`](-?\d*\.?\d+px)["'`]/g)) if (!/^-?0?\.?0+px$/.test(m[1])) codePx.push({ at, v: m[1] });
    }
  });
  // sx / styled() objects (MUI, Chakra, Emotion): every line, not only the first.
  for (const b of blocks.filter((x) => x.kind !== "style")) b.body.split("\n").forEach((l, k) => { const n = b.startLine + k; if (!skipped.has(n) && styleRaw(l)) sxRaw.push({ at: `${rel(file)}:${n + 1}`, body: l.trim().slice(0, 90) }); });
  if (args.tailwind) for (const { s, line } of twClassLiterals(lines.join("\n"))) {
    if (skipped.has(line)) continue;
    const at = `${rel(file)}:${line + 1}`;
    const lightOf = {}, darkOf = {};
    for (const c of s.split(/\s+/)) {
      if (!c || c.includes("$") || c.endsWith("-") || /^[a-z_]\w*\.[a-z_]/i.test(c) || !/^[-!*@\w[]/.test(c) || /^[A-Z][a-zA-Z]*$/.test(c)) continue; // Vercel: a name compared in clsx, not a class
      const u = twUtility(c);
      if (!u) continue;
      const arb = twArbitrary(u);
      if (arb) arbitrary.push({ c, at, raw: arb.raw });
      if (/^!|!$/.test(splitVariants(c).at(-1))) important.push({ file, line: line + 1 }); // Tailwind important: !bg-x (v3) or bg-x! (v4)
      if (TW_PALETTE.test(u)) { palette.push({ c, at }); const v = splitVariants(c).slice(0, -1).join(":"); const k = u.match(/^[a-z]+(?:-offset)?/)[0]; (v === "dark" ? darkOf : v === "" ? lightOf : {})[k] = u; }
      checkClosed(c, u, at);
      const name = u.replace(/\/[\w.[\]]+$/, "");
      if (!dsClasses.has(name) && !appClasses.has(name) && (TW_KNOWN.test(name) || arb || /^[\w-]+-\(--[\w-]+\)$/.test(name))) continue; // known Tailwind utility
      if (!used.has(name)) used.set(name, []);
      used.get(name).push(at);
    }
    // text-gray-950 dark:text-white on the same element = a role color written twice: one token would do.
    for (const k of Object.keys(lightOf)) if (darkOf[k]) { const pair = `${lightOf[k]} dark:${darkOf[k]}`; pairs.set(pair, (pairs.get(pair) || 0) + 1); }
  }
}
if (args.tailwind) for (const file of dsFiles.filter((f) => CODE.test(f))) {
  const src = fs.readFileSync(file, "utf8");
  for (const { s, line } of twClassLiterals(src)) for (const c of s.split(/\s+/)) {
    if (!c || c.includes("$") || c.endsWith("-") || /^[a-z_]\w*\.[a-z_]/i.test(c) || !/^[-!*@\w[]/.test(c)) continue;
    const u = twUtility(c);
    if (!u) continue;
    const at = `${rel(file)}:${line + 1}`;
    const arb = twArbitrary(u);
    if (arb) dsArbitrary.push({ c, at, raw: arb.raw });
    checkClosed(c, u, at);
  }
}
const notDs = [...used.entries()].filter(([c]) => !dsClasses.has(c));
const maison = notDs.filter(([c]) => appClasses.has(c));
const unknown = notDs.filter(([c]) => !appClasses.has(c) && !LIB_CLASS.test(c));
// Built site: the same class on 40 cards is one decision, counted once (xN kept for the listing).
if (args.built) { const seen = new Map(); for (const a of arbitrary) { if (seen.has(a.c)) seen.get(a.c).n++; else seen.set(a.c, { ...a, n: 1 }); } arbitrary.splice(0, arbitrary.length, ...seen.values()); }
const arbitraryRaw = arbitrary.filter((a) => a.raw);
const offIcons = [...icons.keys()].filter((n) => !args.icons.includes(n));

// --- Scales: distinct values per property (DS + app, outside tokens).
const scale = (re) => { const m = new Map(); for (const r of rawReal) if (re.test(r.prop)) m.set(r.kind, (m.get(r.kind) || 0) + 1); return [...m.entries()].sort((a, b) => b[1] - a[1]); };

// --- Blocking = a dev will ship something other than the DS: hardcoded values, duplicate tokens,
//     arbitrary values with a raw value, colors written in code. "Review" never blocks.
const blocking = () => rawReal.length + dupTokens.length + arbitraryRaw.length + codeColors.length + offScale.length + nativeBlocking;

// --- App code (SwiftUI/AppKit/UIKit, Kotlin/Compose, XAML, Flutter): raw values per family, outside token files.
// Each number is classed by the call around it and its label: .padding(.horizontal, 12) = spacing,
// RoundedRectangle(cornerRadius: 8) = radius, Modifier.padding(16.dp) = spacing, EdgeInsets.all(8) = spacing.
// Numbers next to * or / are math (DS.Space.m * 2), not values. 0 is not a value.
const NATIVE = /\.(swift|kt|kts|xaml|dart)$/;
// A token path may be a folder (ui/theme/, Styles/): every file inside holds raw values on purpose.
const inTokens = (f) => args.tokens.some((t) => f === t || f.startsWith(t + path.sep));
const nativeFiles = [...new Set([...dsFiles, ...appFiles])].filter((f) => NATIVE.test(f) && !inTokens(f));
const NFAM = { text: "text sizes", typo: "line heights, letter spacing", radius: "radii", spacing: "spacing", color: "colors", opacity: "opacities", shadow: "shadows", dim: "dimensions (frame, width, height)", line: "line widths" };
const NBLOCK = new Set(["text", "typo", "radius", "spacing", "color", "opacity", "shadow"]); // dimensions and line widths: review
// Comments and strings blanked (same length, lines kept). Kotlin/Dart: '...' is a string (or char) too.
function blankCode(t, lang) {
  let out = "", i = 0;
  const q1 = lang !== "swift";
  while (i < t.length) {
    const c = t[i], n = t[i + 1];
    if (c === "/" && n === "/") { const j = t.indexOf("\n", i); const e = j < 0 ? t.length : j; out += " ".repeat(e - i); i = e; continue; }
    if (c === "/" && n === "*") { let d = 0, j = i; for (; j < t.length; j++) { if (t[j] === "/" && t[j + 1] === "*") { d++; j++; } else if (t[j] === "*" && t[j + 1] === "/" && --d === 0) { j += 2; break; } } out += t.slice(i, j).replace(/[^\n]/g, " "); i = j; continue; }
    if (c === '"' || (q1 && c === "'")) {
      const tri = t.startsWith(c.repeat(3), i), end = tri ? c.repeat(3) : c;
      let j = i + end.length;
      for (; j < t.length; j++) { if (t[j] === "\\") { j++; continue; } if (!tri && t[j] === "\n") break; if (t.startsWith(end, j)) { j += end.length; break; } }
      out += c + t.slice(i + 1, j - 1).replace(/[^\n]/g, " ") + (j - 1 > i ? t[j - 1] : ""); i = j; continue;
    }
    out += c; i++;
  }
  return out;
}
// Enclosing call name and argument label of offset i: .frame(width: |30) -> {call: "frame", label: "width"}.
function context(t, i) {
  let d = 0, labelEnd = -1;
  for (let j = i - 1; j >= 0 && j > i - 600; j--) {
    const ch = t[j];
    if (ch === ")" || ch === "]" || ch === "}") d++;
    else if (ch === "(" || ch === "[" || ch === "{") {
      if (d === 0) {
        if (ch !== "(") return null;
        const call = (t.slice(Math.max(0, j - 80), j).match(/([\w.]+)\s*$/) || [, ""])[1];
        if (!call && /^\s*-?\s*[\d.]+\s*\)/.test(t.slice(j + 1, j + 20))) { labelEnd = -1; continue; } // (-4).dp: a grouping paren, look further out
        const arg = t.slice(labelEnd < 0 ? j + 1 : labelEnd, i); // the argument holding i, after the last top-level comma
        return { call, label: (arg.match(/^\s*(\w+)\s*[:=](?!=)/) || [, ""])[1] };
      }
      d--;
    } else if (ch === "," && d === 0 && labelEnd < 0) labelEnd = j + 1;
  }
  return null;
}
const RULES = {
  swift: [
    [(c, l) => l === "ofSize" || (l === "size" && /(^|\.)(system|custom|monospaced|monospacedDigit)$/.test(c)), "text"],
    [(c, l) => l === "cornerRadius" || /(^|\.)cornerRadius$/.test(c) || l === "topLeadingRadius" || /Radius$/.test(l) && /RoundedRectangle|UnevenRounded/.test(c), "radius"],
    [(c, l) => /(^|\.)(lineSpacing|kerning|tracking)$/.test(c), "typo"],
    [(c, l) => /(^|\.)(padding|EdgeInsets|NSEdgeInsets|UIEdgeInsets|safeAreaPadding|contentMargins)$/.test(c) || l === "spacing" || /Spacing$/.test(l), "spacing"],
    [(c, l) => /(^|\.)(shadow)$/.test(c), "shadow"],
    [(c, l) => /(^|\.)(opacity|withAlphaComponent)$/.test(c) || ((l === "opacity" || l === "alpha") && !/Color$/.test(c)), "opacity"],
    [(c, l) => l === "lineWidth" || /(^|\.)(border)$/.test(c) && l === "width", "line"],
    [(c, l) => /(^|\.)(frame)$/.test(c), "dim"],
  ],
  kt: [
    [(c, l, u) => u === "sp" && /lineHeight|letterSpacing/.test(l), "typo"],
    [(c, l, u) => u === "sp", "text"],
    [(c, l, u) => u === "dp" && (/(^|\.)(RoundedCornerShape|CornerSize|CutCornerShape)$/.test(c) || /Radius$|corner/i.test(l)), "radius"],
    [(c, l, u) => u === "dp" && (/(^|\.)(padding|absolutePadding|PaddingValues|spacedBy|offset|contentPadding)$/.test(c) || /padding|spacing/i.test(l)), "spacing"],
    [(c, l, u) => u === "dp" && (/(^|\.)shadow$/.test(c) || /elevation/i.test(l)), "shadow"],
    [(c, l, u) => u === "dp" && (/(^|\.)(border|BorderStroke)$/.test(c) || l === "thickness"), "line"],
    [(c, l, u) => u === "dp", "dim"],
    [(c, l, u) => !u && (l === "alpha" || /(^|\.)alpha$/.test(c)) && !/Color$/.test(c), "opacity"],
  ],
  dart: [
    [(c, l) => l === "fontSize", "text"],
    [(c, l) => /(^|\.)(circular|elliptical)$/.test(c) && /Radius/.test(c) || l === "borderRadius" || /Radius\.circular$/.test(c), "radius"],
    [(c, l) => /^EdgeInsets(Directional)?\./.test(c) || l === "spacing" || l === "runSpacing" || l === "mainAxisSpacing" || l === "crossAxisSpacing", "spacing"],
    [(c, l) => l === "blurRadius" || l === "spreadRadius" || l === "elevation", "shadow"],
    [(c, l) => l === "opacity" || l === "alpha" && /withValues$/.test(c) || /(^|\.)withOpacity$/.test(c), "opacity"],
    [(c, l) => /^(SizedBox|Container|ConstrainedBox|BoxConstraints)$/.test(c) && /^(width|height|min|max)/.test(l), "dim"],
    [(c, l) => l === "width" && /BorderSide|Border\.all/.test(c), "line"],
  ],
};
// Colors are whole calls, not numbers: Color(red: ...), Color(0xFF..), "#hex" in XAML. Numbers inside them are not counted twice.
const COLOR_CALL = {
  swift: /\b(?:Color|NSColor|UIColor|CGColor)\(\s*(?:red|white|hue|srgbRed|calibratedRed|calibratedWhite|calibratedHue|deviceRed|deviceWhite|deviceHue|displayP3Red|genericGamma22White|hex|\.sRGB|\.displayP3|#colorLiteral)\b|#colorLiteral\(|(?<![\w)\]])\.(?:white|black)\b|\b(?:NS|UI)?Color\.(?:white|black|red|orange|yellow|green|mint|teal|cyan|blue|indigo|purple|pink|brown|gray)\b/g,
  kt: /\bColor\(\s*(?:0x[0-9A-Fa-f]+|red\s*=|[\d.]+f?\s*,)|\bColor\.(?:White|Black|Red|Green|Blue|Gray|LightGray|DarkGray|Yellow|Cyan|Magenta)\b/g,
  dart: /\bColor(?:\.fromARGB|\.fromRGBO)?\(\s*(?:0x[0-9A-Fa-f]+|\d)|\bColors\.(?!transparent\b)[a-z]\w*/g,
};
const COLOR_CTOR = /(^|\.)(Color|NSColor|UIColor|CGColor|fromARGB|fromRGBO|colorLiteral)$/;
const nativeRaw = []; // {file, line, fam, v}
for (const file of nativeFiles) {
  const src = fs.readFileSync(file, "utf8");
  const lang = /\.swift$/.test(file) ? "swift" : /\.kts?$/.test(file) ? "kt" : /\.dart$/.test(file) ? "dart" : "xaml";
  const lineAt = (t) => { const st = [0]; for (let k = 0; k < t.length; k++) if (t[k] === "\n") st.push(k + 1); return (o) => { let lo = 0, hi = st.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (st[m] <= o) lo = m; else hi = m - 1; } return lo + 1; }; };
  if (lang === "xaml") {
    const t = src.replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, " "));
    const ln = lineAt(t);
    const XFAM = [[/^FontSize$/, "text"], [/^CornerRadius$/, "radius"], [/^(Margin|Padding|Spacing|RowSpacing|ColumnSpacing)$/, "spacing"], [/^Opacity$/, "opacity"], [/^(BorderThickness|StrokeThickness)$/, "line"], [/^(Min|Max)?(Width|Height)$/, "dim"], [/^(ShadowDepth|BlurRadius)$/, "shadow"]];
    const add = (o, prop, v) => {
      if (/^\s*\{/.test(v)) return; // {StaticResource ...}, {ThemeResource ...}, {Binding ...}
      if (/^#[0-9A-Fa-f]{3,8}$/.test(v.trim())) { if (/(Color|Brush|Background|Foreground|Fill|Stroke|Tint)$/.test(prop)) nativeRaw.push({ file, line: ln(o), fam: "color", v: v.trim() }); return; }
      const fam = (XFAM.find(([re]) => re.test(prop)) || [])[1];
      if (fam === "opacity" && +v === 1) return; // fully visible: not a design value
      if (fam && /\d/.test(v) && !/^[\s0,.]+$/.test(v) && !/^(Auto|\*|NaN)$/i.test(v.trim())) nativeRaw.push({ file, line: ln(o), fam, v: v.trim() });
    };
    for (const m of t.matchAll(/\b([\w.]+)="([^"]*)"/g)) { const prop = m[1].split(".").at(-1); if (prop !== "Value" && prop !== "Property") add(m.index, prop, m[2]); }
    for (const m of t.matchAll(/Property="([\w.]+)"\s+Value="([^"]*)"|Value="([^"]*)"\s+Property="([\w.]+)"/g)) add(m.index, (m[1] || m[4]).split(".").at(-1), m[2] ?? m[3]);
    continue;
  }
  const t = blankCode(src, lang);
  const ln = lineAt(t);
  const colorSpans = [];
  for (const m of t.matchAll(COLOR_CALL[lang])) {
    const ctx = context(t, m.index + 1);
    if (lang === "swift" && /^\.(white|black)$/.test(m[0]) && (!ctx || /weight/i.test(ctx.call) || ctx.label === "weight")) continue; // .fontWeight(.black), case .white:, let w: Font.Weight = .black
    nativeRaw.push({ file, line: ln(m.index), fam: "color", v: m[0].replace(/\s+/g, "").replace(/^Color(?:\.fromARGB|\.fromRGBO)?\((0x\w+)$/, "$1").replace(/[,=(]$/, "").slice(0, 40) });
  }
  const NUM = lang === "kt" ? /(?<![\w.])(\d+(?:\.\d+)?)(?:f|F)?(?:\.(dp|sp))?(?![\w.])|(?<![\w.])(\d+(?:\.\d+)?)\.(dp|sp)\b/g : /(?<![\w.])(\d+(?:\.\d+)?)(?![\w.]|\.\d)/g;
  for (const m of t.matchAll(NUM)) {
    const num = m[1] ?? m[3];
    const unit = m[2] ?? m[4] ?? (lang === "kt" ? (t.slice(m.index + m[0].length, m.index + m[0].length + 5).match(/^\)\.(dp|sp)\b/) || [])[1] : undefined); // (-4).dp
    if (/^0+(\.0+)?$/.test(num)) continue;
    const before = t.slice(Math.max(0, m.index - 40), m.index), after = t.slice(m.index + m[0].length, m.index + m[0].length + 3);
    if (/[*/]\s*$/.test(before) || /[\w)\]]\s*[-+]\s*$/.test(before) || /^\s*[*/]/.test(after)) continue; // math (x * 2, pointSize - 1), not a value
    if (lang === "kt" && !unit && /^\s*\.\s*(dp|sp)/.test(after)) continue;
    const ctx = context(t, m.index);
    if (!ctx) continue;
    if (COLOR_CTOR.test(ctx.call)) continue; // part of a color, counted above
    const fam = (RULES[lang].find(([test]) => test(ctx.call, ctx.label, unit)) || [])[1];
    if (fam === "opacity" && +num === 1) continue;
    const neg = /(^|[^\w)\]\s])\s*\(?-\s*$/.test(before) ? "-" : ""; // fully visible: a state (hover ? 1 : 0), not a design value
    if (fam) nativeRaw.push({ file, line: ln(m.index), fam, v: neg + num + (unit ? "." + unit : "") });
  }
}
nativeRaw.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
const nativeBlocking = nativeRaw.filter((r) => NBLOCK.has(r.fam)).length;

// --- Output.
const top = (arr, n = args.max) => arr.slice(0, n);
const byFile = (arr) => { const m = new Map(); for (const r of arr) m.set(rel(r.file), (m.get(rel(r.file)) || 0) + 1); return [...m.entries()].sort((a, b) => b[1] - a[1]); };
const sev = (n, s) => (n ? s : "ok");
const coverage = viaToken + rawOnly ? Math.round((100 * viaToken) / (viaToken + rawOnly)) + "%" : "n/a";
const rows = [
  ...(args.built ? [["Design values written through a token (color, size, spacing, radius...)", coverage, ""]] : []),
  ["Hardcoded values outside tokens (DS + app)", rawReal.length, sev(rawReal.length, "blocking")],
  ["  of which colors", rawReal.filter((r) => /#|\(\)/.test(r.kind)).length, ""],
  ["1px borders (tolerated, move to a token)", hairline.length, "minor"],
  ["rem values outside tokens", rawRem.length, sev(rawRem.length, "review")],
  ["Tokens redefined in 2 files with different values", dupTokens.length, sev(dupTokens.length, "blocking")],
  ["Themes missing base tokens (broken if the theme replaces the base)", args.themes.length ? themeGaps.length : "n/a", themeGaps.length ? "review" : "ok"],
  ["Tokens defined outside token files", args.tokens.length ? outsideTokens.length : "n/a", outsideTokens.length ? "debt" : "ok"],
  ["Distinct breakpoints (aim for 3 or fewer)", breakpoints.size, breakpoints.size > 4 ? "debt" : "ok"],
  ["One-off classes used (app CSS)", args.built ? "n/a" : maison.length, args.built ? "ok" : sev(maison.length, "debt")],
  ["Classes used but found in neither DS nor app", args.built ? "n/a" : unknown.length, args.built ? "ok" : sev(unknown.length, "review")],
  ["Tokens used but defined in no given file (theme in a package? add its CSS to tokens)", args.tailwind ? "n/a" : undefinedList.length, sev(undefinedList.length, "review")],
  ["Classes copied in several screen files (move to the DS)", args.built ? "n/a" : copied.length, args.built ? "ok" : sev(copied.length, "debt")],
  [args.built ? "Same class styled differently on two pages" : "  of which copies that already differ", copied.filter((x) => x.differ).length, sev(copied.filter((x) => x.differ).length, "debt")],
  ["DS components restyled by screens (.page .btn: add a variant)", dsOverridden.length, sev(dsOverridden.length, "debt")],
  ["style= in code", inlineStyles.length, ""],
  ["  of which visual (font, color, margin...)", inlineStyles.filter((s) => s.bad).length, inlineStyles.some((s) => s.bad) ? "debt" : "ok"],
  ["Tailwind arbitrary values", arbitrary.length, arbitrary.length > arbitraryRaw.length ? "review" : arbitrary.length ? "" : "ok"],
  ["  of which hardcoded (w-[13px], bg-[#fff])", arbitraryRaw.length, sev(arbitraryRaw.length, "blocking")],
  ["Colors written in code (tsx/jsx/vue/svelte/astro)", codeColors.length, sev(codeColors.length, "blocking")],
  ["Icon sizes off the scale (" + args.icons.join(", ") + " px)", offIcons.length, sev(offIcons.length, "debt")],
  ["!important", important.length, sev(important.length, "minor")],
  ["Line-height tokens with a unit (write a ratio: 1.5)", lhUnit.length, sev(lhUnit.length, "debt")],
  ["Token scales with more values than aimed (fold them: see Token scales)", scalesOver.length, sev(scalesOver.length, "review")],
  ["Same value under several token names in every mode (merge if same meaning)", sameValue.length, ""],
];
const extra = [
  ["Tailwind palette colors in screens (bg-blue-500: use a role token)", args.tailwind ? palette.length : "n/a", sev(palette.length, "debt")],
  ["  light/dark pairs written twice (one role token each)", args.tailwind ? pairs.size : "n/a", sev(pairs.size, "debt")],
  ["Classes off a closed scale (text-lg after --text-*: initial: not generated)", args.tailwind ? offScale.length : "n/a", sev(offScale.length, "blocking")],
  ["Arbitrary values inside DS components (w-[13px] in ui/: list them or fold into tokens)", args.tailwind ? dsArbitrary.length : "n/a", sev(dsArbitrary.length, "review")],
  ["sx= / styled() with hardcoded values (component library)", sxRaw.length, sev(sxRaw.length, "debt")],
  ["px written in code (\"13px\")", codePx.length, sev(codePx.length, "review")],
  ["Vue / Svelte / Astro / HTML files with a <style> block (read as app CSS)", sfcStyled.length, ""],
];

const out = [];
const h = (t) => out.push(args.md ? `\n## ${t}` : `\n== ${t}`);
const li = (t) => out.push(args.md ? `- ${t}` : `  ${t}`);
const table = (rs) => {
  if (args.md) { out.push("| Check | Count | Severity |", "|---|---|---|"); for (const r of rs) out.push(`| ${r[0].trim()} | ${r[1]} | ${r[2]} |`); }
  else for (const r of rs) out.push(`  ${String(r[1]).padStart(5)}  ${r[0]}${r[2] ? "  [" + r[2] + "]" : ""}`);
};
out.push(args.md ? "# Design system audit" : "DESIGN SYSTEM AUDIT");
// Pages saved by fetch-pages.mjs say how they were fetched.
const fetchModes = new Set(args.built ? appCode.filter((f) => /\.html$/.test(f)).map((f) => (fs.readFileSync(f, "utf8").slice(0, 3000).match(/<meta name="ds-fetch" content="(\w+)"/) || [])[1]).filter(Boolean) : []);
const fetchNote = fetchModes.has("raw") ? " Pages saved as raw HTML (no JS): content drawn by scripts is missing; install Playwright and fetch again to see it." : fetchModes.has("rendered") ? " Pages rendered with JS (as visitors see them)." : "";
const webRun = !nativeFiles.length || appCss.length + appCode.length + dsCss.length > 0;
out.push(`Files: ${args.tokens.length} tokens, ${dsFiles.length} DS, ${appCss.length} app CSS, ${appCode.length} code${nativeFiles.length ? `, ${nativeFiles.length} app code (Swift, Kotlin, XAML, Dart)` : ""}${args.ignore.length ? `, ${args.ignore.length} ignored path(s)` : ""}. Paths from: ${source}. Tailwind: ${args.tailwind ? "yes" : builtTw ? "yes (seen in the built CSS)" : "no"}.${args.built ? " Built site (--built): rules shipped in several pages counted once." + fetchNote : ""}`);
if (nativeFiles.length) {
  // Apps: one row per family. Distinct values = the scale actually in use (12, 12.5, 13 = drift to fold).
  const fams = Object.keys(NFAM).map((k) => { const rs = nativeRaw.filter((r) => r.fam === k); const vals = new Map(); for (const r of rs) vals.set(r.v, (vals.get(r.v) || 0) + 1); return { k, rs, vals: [...vals.entries()].sort((a, b) => b[1] - a[1]) }; });
  h("App code: hardcoded values outside token files");
  if (!args.tokens.length) li("No token file given (--tokens DS.swift, a theme folder...): every value counts.");
  table([["Hardcoded values (app code)", nativeRaw.length, sev(nativeBlocking, "blocking")], ...fams.map((f) => [`  ${NFAM[f.k]} (${f.vals.length} distinct)`, f.rs.length, f.rs.length ? (NBLOCK.has(f.k) ? "blocking" : "review") : "ok"])]);
  h("App code: actual scales (value: count)");
  for (const f of fams.filter((x) => x.rs.length)) li(`${NFAM[f.k]}: ` + f.vals.slice(0, 25).map(([v, n]) => `${v}:${n}`).join(" ") + (f.vals.length > 25 ? " ..." : ""));
  h("App code: hardcoded values per file"); for (const [f, n] of byFile(nativeRaw)) li(`${f}: ${n}`);
  h(`App code: examples (first ${Math.min(args.max, nativeRaw.length)})`); for (const r of top(nativeRaw)) li(`${rel(r.file)}:${r.line}  ${NFAM[r.fam]}  ${r.v}`);
}
if (webRun) {
h("Summary");
table(rows);
h("Stack-aware checks");
table(extra);
}

if (dupTokens.length) { h("Redefined tokens (one source expected)"); for (const t of top(dupTokens)) li(`${t.name} (${t.mode}): ` + t.defs.map((d) => `${rel(d.file)}:${d.line} = ${d.value}`).join(" | ")); }
if (rawReal.length) {
  h("Hardcoded values per file"); for (const [f, n] of byFile(rawReal)) li(`${f}: ${n}`);
  h("Actual scales (value: count)");
  li("font sizes px: " + (scale(/^font-size$|^font$/).map(([k, n]) => `${k}:${n}`).join(" ") || "-"));
  li("radii: " + scale(/radius/).map(([k, n]) => `${k}:${n}`).join(" "));
  li("dimensions (width/height/max/min): " + top(scale(/width|height/), 20).map(([k, n]) => `${k}:${n}`).join(" "));
  li("colors: " + scale(/color|background|fill|stroke|shadow|border|outline/).filter(([k]) => /#|\(\)/.test(k)).map(([k, n]) => `${k}:${n}`).join(" "));
  li("other: " + scale(/weight|line-height|letter|z-index|transition|animation/).map(([k, n]) => `${k}:${n}`).join(" "));
  h(`Examples (first ${Math.min(args.max, rawReal.length)})`); for (const r of top(rawReal)) li(`${rel(r.file)}:${r.line}  ${args.built ? r.sel.slice(0, 60) + "  " : ""}${r.prop}  ${r.kind}`);
}
if (rawRem.length) { h(`rem values outside tokens (first ${Math.min(args.max, rawRem.length)})`); for (const r of top(rawRem)) li(`${rel(r.file)}:${r.line}  ${args.built ? r.sel.slice(0, 60) + "  " : ""}${r.prop}  ${r.kind}`); }
if (breakpoints.size) { h("Breakpoints (px, min N+1 counted with N; names = SCSS mixins)"); li([...breakpoints.entries()].sort((a, b) => (isNaN(a[0]) - isNaN(b[0])) || a[0] - b[0] || String(a[0]).localeCompare(b[0])).map(([k, n]) => `${k} x${n}`).join(" · ")); }
if (tokenScales.length) {
  h("Token scales (distinct values per family; tokens can exist and still drift)");
  for (const t of tokenScales) li(`${t.fam}: ${t.vals.size}${t.aim ? ` (aim <= ${t.aim}${t.vals.size > t.aim ? ", OVER" : ""})` : ""}  ` + [...t.vals.keys()].slice(0, 16).join(" | ") + (t.vals.size > 16 ? " ..." : ""));
}
if (sameValue.length) { h("Same value under several token names in every mode (roles may share a value; merge names that mean the same thing)"); for (const x of top(sameValue, 30)) li(`${x.v}: ${x.names.join(", ")}`); }
if (lhUnit.length) { h("Line-height tokens with a unit (ratio expected)"); for (const t of top(lhUnit)) li(`${t.name}: ${rel(t.file)}:${t.line} = ${t.value}`); }
if (themeGaps.length) { h("Themes missing base tokens"); for (const t of themeGaps) li(`${rel(t.file)}: ${t.missing.length} missing (${t.missing.slice(0, 12).join(" ")}${t.missing.length > 12 ? " ..." : ""})`); }
if (args.tokens.length && outsideTokens.length) { h("Tokens defined outside token files"); for (const t of top(outsideTokens, 40)) li(`${t.name}: ${t.files.map(rel).join(", ")}`); }
if (maison.length && !args.built) { h("One-off classes"); for (const [c, at] of top(maison, 40)) li(`.${c} x${at.length} (${at[0]})`); }
if (undefinedList.length) { h("Tokens used but defined in no given file"); li(undefinedList.slice(0, 40).map(([v, n]) => `${v} x${n}`).join(" · ")); }
if (copied.length) { h(args.built ? "Same class styled differently on two pages" : "Classes copied in several screen files"); for (const x of top(copied, 40)) li(`.${x.c} in ${x.files.length} files${x.differ ? `, ${x.variants} DIFFERENT versions` : ", same rules"} (${x.files.slice(0, 3).map(rel).join(", ")}${x.files.length > 3 ? ", ..." : ""})`); }
if (dsOverridden.length) { h("DS components restyled by screens"); for (const x of top(dsOverridden, 40)) li(`.${x.c} (${x.files.slice(0, 3).map(rel).join(", ")}${x.files.length > 3 ? ", ..." : ""})`); }
if (unknown.length && !args.built) { h(args.tailwind ? "Unknown classes (typo, or CSS not given)" : "Unknown classes (Tailwind, typo, or CSS not given)"); for (const [c, at] of top(unknown, 40)) li(`${c} x${at.length} (${at[0]})`); }
if (inlineStyles.length) { h("style= in code"); for (const s of top(inlineStyles.sort((a, b) => b.bad - a.bad), 30)) li(`${s.bad ? "DEFECT " : ""}${s.at}  ${s.body}`); }
if (icons.size) { h("Icon sizes (size=)"); for (const [n, at] of [...icons.entries()].sort((a, b) => b[1].length - a[1].length)) li(`${args.icons.includes(n) ? "" : "OFF SCALE "}${n} px x${at.length} (${at[0]})`); }
if (arbitrary.length) { h("Tailwind arbitrary values"); for (const a of top([...arbitraryRaw, ...arbitrary.filter((x) => !x.raw)])) li(`${a.raw ? "HARDCODED " : ""}${a.c}${a.n > 1 ? ` x${a.n}` : ""}  ${a.at}`); }
if (offScale.length) { h("Classes off a closed scale (not generated)"); for (const o of top(offScale)) li(`${o.c}  ${o.at}  (${o.ns})`); }
if (dsArbitrary.length) { h("Arbitrary values inside DS components"); for (const a of top(dsArbitrary)) li(`${a.c}  ${a.at}`); }
const colorsPerFile = Object.entries(codeColors.reduce((m, c) => { const f = c.at.replace(/:\d+$/, ""); m[f] = (m[f] || 0) + 1; return m; }, {})).filter(([, n]) => n >= 30).sort((a, b) => b[1] - a[1]);
if (colorsPerFile.length) { h("Files holding many colors (palette data or a demo? ignore them after asking)"); for (const [f, n] of colorsPerFile) li(`${f}: ${n}`); }
if (codeColors.length) { h("Colors in code"); for (const c of top(codeColors)) li(`${c.at}  ${c.v}`); }
const topPairs = [...pairs.entries()].sort((a, b) => b[1] - a[1]);
if (topPairs.length) { h("Light/dark palette pairs (each = one role token to create, e.g. text-fg)"); for (const [p, n] of top(topPairs, 15)) li(`${p} x${n}`); }
if (palette.length) { h("Tailwind palette colors in screens"); for (const p of top(palette)) li(`${p.c}  ${p.at}`); }
if (sxRaw.length) { h("sx= / styled() with hardcoded values"); for (const s of top(sxRaw)) li(`${s.at}  ${s.body}`); }
if (codePx.length) { h("px in code"); for (const p of top(codePx)) li(`${p.at}  ${p.v}`); }
h("Result");
li(`${blocking()} blocking defect(s).` + (args.strict ? (blocking() ? " Exit 1 (--strict)." : " Exit 0.") : " Report only (exit 0); add --strict to fail on blocking defects."));
console.log(out.join("\n"));
process.exit(args.strict && blocking() ? 1 : 0);
