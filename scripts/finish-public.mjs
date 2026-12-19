// scripts/finish-public.mjs
// Runs after the Quartz build, on the public/ output only.
// 1. Adds noindex to every page, removes feeds and the sitemap.
// 2. Resolves every card and tile link the way a browser does, then rewrites it to an
//    absolute path that matches a file GitHub Pages will serve:
//      /name/  -> name/index.html   (folder page)
//      /name   -> name.html         (file page)
//    Any link that matches neither fails the build.
import { readdirSync, readFileSync, writeFileSync, unlinkSync, existsSync, statSync } from "node:fs";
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

// Case-sensitive, exact lookup of a decoded path inside public/
function exactExists(rel) {
  let cur = PUBLIC;
  for (const seg of rel.split("/").filter(Boolean)) {
    if (!statSync(cur).isDirectory()) return false;
    if (!readdirSync(cur).includes(seg)) return false;
    cur = join(cur, seg);
  }
  return true;
}

const SITE = "https://site.test";
const generated = ["index.html", ...readdirSync(PUBLIC).filter((f) => /^tm-.*\.html$/.test(f))];
const ANCHOR = /<a\b([^>]*)>/g;
const broken = [];
const rewrites = [];
let checked = 0;

for (const page of generated) {
  const file = join(PUBLIC, page);
  let html = readFileSync(file, "utf8");
  const edits = new Map();

  for (const m of html.matchAll(ANCHOR)) {
    const attrs = m[1];
    if (!/\bclass="[^"]*\b(track|tile)\b/.test(attrs)) continue;
    const h = /\bhref="([^"]*)"/.exec(attrs);
    if (!h) continue;

    const raw = h[1].replace(/&amp;/g, "&");
    // Resolve against the page's own location, as a browser does
    const url = new URL(raw, `${SITE}/${page}`);
    const encodedPath = url.pathname.replace(/\/+$/, ""); // absolute, still encoded
    const target = decodeURIComponent(encodedPath).replace(/^\/+/, "");
    checked++;
    if (target === "") continue;

    let canonical = null;
    if (exactExists(target + "/index.html")) canonical = encodedPath + "/";
    else if (exactExists(target + ".html")) canonical = encodedPath;

    if (canonical === null) {
      broken.push(`${page} -> ${raw}`);
      continue;
    }
    if (canonical !== raw) {
      const newTag = m[0].replace(h[0], `href="${canonical.replace(/&/g, "&amp;")}"`);
      edits.set(m[0], newTag);
      rewrites.push(`${raw}  ->  ${canonical}`);
    }
  }

  if (edits.size) {
    for (const [from, to] of edits) html = html.split(from).join(to);
    writeFileSync(file, html, "utf8");
  }
}

console.log(`Checked ${checked} links on ${generated.length} generated pages`);
console.log(`Rewrote ${rewrites.length} links to absolute paths`);
rewrites.slice(0, 8).forEach((r) => console.log("  " + r));

if (checked === 0) {
  console.error("No card or tile links were found in the output. Refusing to pass an empty check.");
  process.exit(1);
}
if (broken.length) {
  console.error(`Links with no matching page (${broken.length}):`);
  broken.forEach((b) => console.error("  " + b));
  process.exit(1);
}