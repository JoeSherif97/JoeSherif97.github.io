// scripts/finish-public.mjs
// Runs after the Quartz build, on the public/ output only.
// Adds a noindex tag to every page and removes the feeds and sitemap,
// which list every page for search engines.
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

// Lists of every page: removing them keeps the site out of search indexes
for (const f of ["sitemap.xml", "index.xml"]) {
  const p = join(PUBLIC, f);
  if (existsSync(p)) unlinkSync(p);
}

// Stops GitHub Pages from hiding files that start with an underscore
writeFileSync(join(PUBLIC, ".nojekyll"), "");

console.log(`noindex added to ${count} pages`);