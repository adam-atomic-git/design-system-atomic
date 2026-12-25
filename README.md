# design-system-atomic

A Claude Code plugin (one skill) that helps Claude build a design system for your website or app and keep every screen on it, in the stack you already use.

Think of a box of Lego: every screen is built from the pieces in the box. When a piece is missing, it goes into the box with its instructions. Nobody carves a custom piece in a corner.

![An orders page before and after: mixed cards and buttons with 112 hardcoded values, then one card and one button style with 0.](.github/before-after.png)

*A demo page made for this README. The counts come from `scripts/audit.mjs`.*

## What it does

- **Create**: reads your `package.json` and configs, then writes tokens and components in your stack.
  - Tailwind `@theme` + shadcn, plain CSS variables, CSS Modules, or the library you already have (MUI, Chakra…).
  - It never switches your stack. An empty project gets Tailwind + shadcn, after asking.
- **Apps**: Mac and iOS (SwiftUI, AppKit, UIKit), Android (Jetpack Compose, Views), Windows (WinUI 3, WPF, MAUI), Flutter and React Native.
  - The platform's own text styles and controls come first; the system adds what the platform lacks.
  - Starters `starter/DS.swift` and `starter/Theme.kt`, light and dark.
  - Before/after screenshots of app windows: `snap.mjs --images snaps/after --against snaps/before`.
- **Audit**: `scripts/audit.mjs` lists what escapes the system, on the web and in app code (Swift, Kotlin, XAML, Dart).
  - Hardcoded colors and sizes, tokens defined twice with different values, one-off classes, `style=`.
  - Tailwind arbitrary values like `w-[13px]`, classes copied across screens, DS components restyled by a screen.
  - It reports by default and fails only with `--strict`, so you add it to CI when you're ready.
- **Extend**: a need the system lacks goes into the system first, with its rule and docs.
  - If it really can't, it becomes a written exception, with a plan to fold it in later.
- **Hand off**: a `DESIGN.md` for the devs, plus a pre-commit hook and a GitHub Action that run the audit.
- **Start from a site you like**: `scripts/extract.mjs <url>` measures the live page at desktop and phone width.
  - Colors, fonts, sizes, spacing, radii, shadows, breakpoints.
  - Claude snaps those values to clean scales and names them by role.
  - You keep the proportions and the feel; the brand color, logo, copy and paid fonts stay behind.
  - It also works from a logo or a few words.

- **Unify a site you already have**: for a site that works but drifted (five grays, three button styles, spacing picked by eye).
  - Claude collects the values the pages already use, and shows you three lists before touching any code: the values to keep, the pieces to build, and every visible change, numbered.
  - The system is built next to the old CSS, then pages move over in small batches.
  - First pass: pages move at today's values, so nothing should move on screen. Second pass: your approved changes, one at a time.
  - `scripts/snap.mjs` takes full-page screenshots before and after each step and paints the changed pixels red. When something gets taller, the content below only shifts: it isn't counted as changed.

The starter has a closed type scale (12 to 24 px, plus fluid headings), a 4 px spacing grid, role colors with light and dark themes checked for contrast, 16 and 20 px icons, and a reading width in `ch`.

## What an audit looks like

A small test project with one defect of each kind, on top of untouched shadcn components:

```
DESIGN SYSTEM AUDIT
Files: 1 tokens, 7 DS, 2 app CSS, 5 code. Paths from: components.json (shadcn). Tailwind: yes.

== Summary
      4  Hardcoded values outside tokens (DS + app)  [blocking]
      1    of which colors
      1  Tokens redefined in 2 files with different values  [blocking]
      3  One-off classes used (app CSS)  [debt]
      2  style= in code
      2    of which visual (font, color, margin...)  [debt]
      3  Tailwind arbitrary values  [review]
      2    of which hardcoded (w-[13px], bg-[#fff])  [blocking]
      2  Colors written in code (tsx/jsx/vue/svelte)  [blocking]
...
== Redefined tokens (one source expected)
  --primary (light/base): src/index.css:58 = oklch(0.205 0 0) | src/theme-override.css:1 = oklch(0.5 0.2 250)
```

A fresh shadcn project comes out at 0 on every line. A real app with a token file but no checks (51 code files) came out at 1,274 hardcoded values and 5 tokens defined twice: that's the list you work down.

## Install

As a Claude Code plugin:

```
/plugin marketplace add adam-atomic-git/design-system-atomic
/plugin install design-system-atomic@design-system-atomic-marketplace
```

Or copy the `skills/design-system-atomic` folder into `~/.claude/skills/`.

Then ask Claude: "set up a design system", "audit the DS", "unify my site", "add a badge to the DS", or "a design system inspired by example.com".

## Run the audit yourself

```
node skills/design-system-atomic/scripts/audit.mjs            # report, exit 0
node skills/design-system-atomic/scripts/audit.mjs --strict   # exit 1 on blocking defects
node skills/design-system-atomic/scripts/audit.mjs --help
```

- Paths come from a `ds.config.json`, from shadcn's `components.json`, or from the command line.
- It reads `.css`, `.pcss`, `.scss`, `.less`, `.tsx`, `.jsx`, `.ts`, `.js`, `.vue`, `.svelte`, `.astro`, `.html`, `.md` and `.mdx`, plus app code: `.swift`, `.kt`, `.xaml` and `.dart`.
- With `--built`, it audits a deployed site from its saved pages, without the source.

## What runs on your computer

No account, no key, no tracking. The plugin has no server and no hooks: Claude runs its scripts during a task, or you run them yourself.

| Script | Opens | Writes |
|---|---|---|
| `audit.mjs` | Files in your project, no network | Nothing, it prints a report |
| `extract.mjs` | The addresses you give | Measurements and screenshots |
| `snap.mjs` | The addresses you give, or a folder of images | Screenshots and their differences |
| `fetch-pages.mjs` | The addresses you give, other pages of the same site (4 pages in total by default) and their CSS files | A copy of those pages and CSS files |

- Results stay in a folder on your computer. The scripts don't upload them anywhere.
- Pages open in a headless browser (Playwright's Chromium, or your installed Chrome or Edge) with a fresh profile, so without your logins. As in any browser, a page also loads its own images, fonts and scripts. The site sees a regular Chrome or iPhone browser.
- Without Playwright, `fetch-pages.mjs` downloads the raw HTML and CSS instead.
- Those three scripts run `npm root -g` to find Playwright if you installed it globally.
- Depending on the task, Claude may also run `npm` or `npx` commands that download packages: Playwright, shadcn, or Google's `@google/design.md` to check your `DESIGN.md`.

## Requirements

- Node 18 or newer. `audit.mjs` has no dependencies and only reads.
- `extract.mjs`, `fetch-pages.mjs` and `snap.mjs` need Playwright: `npm i -D playwright && npx playwright install chromium`.
- Known limits: tokens generated by SCSS `@each` loops (give it the compiled CSS), a theme that lives in a package outside the repo, `styled.div` template literals.

## Contributing

Bug reports and first pull requests are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) explains how to run the scripts, and the [`good first issue`](https://github.com/adam-atomic-git/design-system-atomic/labels/good%20first%20issue) label lists small tasks to start with.

## License

MIT, see [LICENSE](LICENSE).
