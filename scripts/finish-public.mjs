// scripts/finish-public.mjs
// Runs after the Quartz build, on the public/ output only.
// 1. Adds noindex to every page, removes feeds and the sitemap.
// 2. Checks every card and treemap tile on the generated pages.
//    Fails if a link is dead, and fails if it finds no links at all.
import { readdirSync, readFileSync, writeFileSync, unlinkSync, existsSync } from "node:fs";
import { join, resolve, basename } from "node:path";

const PUBLIC = resolve("public");
if (basename(PUBLIC) !== "public") throw new Error("Refusing to run outside the build output.");

const META = '<meta name="robots" content="noindex, nofollow, noarchive">';
let count = 0;

function walk(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, e.name);
    if (e.isDirectory()) {
      walk(full);
    } else if (e.name.endsWith(".html")) {
      const html = readFileSync(full, "utf8");
      if (!html.includes('name="robots"')) {
        writeFileSync(full, html.replace(/<\/head>/i, META + "</head>"), "utf8");
        count++;
      }
    }
  }
}
walk(PUBLIC);

for (const f of ["sitemap.xml", "index.xml"]) {
  const p = join(PUBLIC, f);
  if (existsSync(p)) unlinkSync(p);
}
writeFileSync(join(PUBLIC, ".nojekyll"), "");
console.log(`noindex added to ${count} pages`);

// Link check: every anchor on the generated pages that has a track or tile class
const generated = ["index.html", ...readdirSync(PUBLIC).filter((f) => /^tm-.*\.html$/.test(f))];
const ANCHOR = /<a\b([^>]*)>/g;
const BASE = "https://site.test/";
const broken = [];
let checked = 0;

for (const page of generated) {
  const html = readFileSync(join(PUBLIC, page), "utf8");
  for (const m of html.matchAll(ANCHOR)) {
    const attrs = m[1];
    if (!/\bclass="[^"]*\b(track|tile)\b/.test(attrs)) continue;
    const h = /\bhref="([^"]*)"/.exec(attrs);
    if (!h) continue;

    const url = new URL(h[1].replace(/&amp;/g, "&"), BASE);
    const target = decodeURIComponent(url.pathname).replace(/^\/+|\/+$/g, "");
    checked++;
    if (target === "") continue;

    const exists = existsSync(join(PUBLIC, target, "index.html")) ||
                   existsSync(join(PUBLIC, target + ".html"));
    if (!exists) broken.push(`${page} -> /${target}/`);
  }
}

console.log(`Checked ${checked} links on ${generated.length} generated pages`);
if (checked === 0) {
  console.error("No card or tile links were found in the output. Refusing to pass an empty check.");
  process.exit(1);
}
if (broken.length) {
  console.error(`Dead links found (${broken.length}):`);
  broken.forEach((b) => console.error("  " + b));
  process.exit(1);
}