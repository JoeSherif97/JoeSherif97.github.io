// scripts/build-home.mjs
// Writes content/index.md (home) and one flat page per drill-down level (content/tm-*.md).
// Reads content/ only. Writes only inside content/.
import { readdirSync, readFileSync, writeFileSync, unlinkSync, statSync } from "node:fs";
import { join, resolve, basename } from "node:path";

const CONTENT = resolve("content");
if (basename(CONTENT) !== "content") throw new Error("Refusing to run outside the build copy.");

const MARK = "generated-by: build-home"; // marks pages this script creates
const MAX_DEPTH = 4;
const MIN_COUNT = 1;
const SKIP = new Set(["Map Of Content", ".obsidian", "Others", "Templates", "private", "explore"]);
const PALETTE = ["#8b5cf6", "#3b82f6", "#10b981", "#f59e0b", "#ef4444", "#06b6d4", "#ec4899", "#84cc16"];
const OTHER_COLOR = "#7c7689";

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;")
  .replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// Same URLs Quartz produces: lowercase, spaces become hyphens, everything else kept as written.
// Only characters that would break a URL are escaped.
const slugSegment = (s) => s.toLowerCase().replace(/ /g, "-").replace(/[#?%]/g, (c) => encodeURIComponent(c));
const folderHref = (p) => (p ? "/" + p.split("/").map(slugSegment).join("/") + "/" : "/");

// Explore pages are flat (one URL segment), so no fake folder appears in the breadcrumb.
const idOf = (p) => "tm-" + p.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
const viewHref = (node) => `/${idOf(node.path)}/`;

const isGenerated = (file) => readFileSync(file, "utf8").slice(0, 600).includes(MARK);

// Remove pages from a previous run. Only files carrying our marker are touched.
for (const f of readdirSync(CONTENT)) {
  const full = join(CONTENT, f);
  if (f.endsWith(".md") && statSync(full).isFile() && isGenerated(full)) unlinkSync(full);
}

// 1. Scan folders into a tree; collect every note path
const files = [];
function scan(dir, rel) {
  const node = { name: rel ? rel.split("/").pop() : "Home", path: rel, notes: 0, subs: [] };
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    const full = join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name.startsWith(".") || SKIP.has(e.name)) continue;
      node.subs.push(scan(full, r));
    } else if (e.name.endsWith(".md") && r !== "index.md" && !isGenerated(full)) {
      node.notes++;
      files.push(r);
    }
  }
  return node;
}
const root = scan(CONTENT, "");
const size = (n) => n.notes + n.subs.reduce((s, c) => s + size(c), 0);

if (files.length === 0) throw new Error("No notes found in content; not writing pages.");

// 2. Stats
const mocs = readdirSync(join(CONTENT, "Map Of Content"))
  .filter((f) => f.endsWith(".md") && f !== "Home.md").length;
const stats = {
  total: files.length,
  mocs,
  sessions: files.filter((f) => f.split("/").pop().startsWith("Session")).length,
  labs: files.filter((f) => /^(Incident Response Analyst\/SOC LABS|Courses\/(OverTheWire|CyberDefenders|LetsDefend))\//.test(f)).length,
  rooms: files.filter((f) => f.startsWith("Courses/TryHackMe/")).length,
};

// 3. Topic cards
const tracks = [
  { title: "Digital Forensics Professional Track", desc: "Acquisition, file systems, memory, and network forensics.",
    moc: "Digital Forensics Professional Track",
    match: (f) => f.startsWith("Courses/Digital Forensics Professional Track/") },
  { title: "Incident Response Analyst", desc: "Sessions on Linux, Windows, networking, and SOC operations.",
    moc: "Incident Response Analyst",
    match: (f) => f.startsWith("Incident Response Analyst/") && !f.startsWith("Incident Response Analyst/Security Engineering/") },
  { title: "Security Engineering", desc: "Malware, cryptography, SIEM, regulations, and social engineering.",
    moc: "Security Engineering",
    match: (f) => f.startsWith("Incident Response Analyst/Security Engineering/") },
  { title: "Courses & Labs", desc: "TryHackMe, OverTheWire, CyberDefenders, and LetsDefend.",
    moc: "Courses",
    match: (f) => f.startsWith("Courses/") && !f.startsWith("Courses/Digital Forensics Professional Track/") },
];
const cards = tracks.map((t) =>
  `<a class="track" href="${folderHref("Map Of Content/" + t.moc)}"><h3>${esc(t.title)}</h3>` +
  `<p>${esc(t.desc)}</p><div class="count">${files.filter(t.match).length} notes</div></a>`
).join("");

// 4. Grouping. Colors are assigned per level in levelHTML, not inherited.
function group(subs, parent) {
  const keep = [], small = [];
  for (const s of subs) (size(s) < MIN_COUNT ? small : keep).push(s);
  if (small.length) {
    keep.push({ name: `Other (${small.length})`, path: parent.path,
      notes: small.reduce((a, s) => a + size(s), 0), subs: [], other: true });
  }
  return keep;
}

function itemsOf(node) {
  const items = [];
  if (node.notes > 0) {
    items.push({ name: "Notes in this folder", path: node.path, notes: node.notes, subs: [] });
  }
  return items.concat(group(node.subs, node));
}

// 5. One level of the treemap. Colors restart from the palette at every level.
function levelHTML(node, depth) {
  const tiles = itemsOf(node).map((it, i) => {
    const s = size(it);
    const isContainer = it.subs.length > 0 && depth + 1 < MAX_DEPTH;
    const href = isContainer ? viewHref(it) : folderHref(it.path);
    const color = it.other ? OTHER_COLOR : PALETTE[i % PALETTE.length];
    return `<a class="tile${it.other ? " other" : ""}" href="${href}" style="flex:${s} 1 0;background:${color}">` +
      `<strong>${esc(it.name)}</strong><span>${s} notes</span></a>`;
  }).join("");
  return `<div class="box">${tiles}</div>`;
}

// 6. Collect one page per drill-down level
const pages = [];
const seen = new Map();
function collect(node, depth, trail) {
  const id = idOf(node.path);
  if (seen.has(id)) throw new Error(`Duplicate id "${id}" for ${node.path} and ${seen.get(id)}`);
  seen.set(id, node.path);

  const crumbs = [...trail.map((c) => `<a href="${c.href}">${esc(c.name)}</a>`),
    `<span>${esc(node.name)}</span>`].join(" › ");
  const body = `<div class="home"><nav class="crumbs">${crumbs}</nav>` +
    `<h1>${esc(node.name)} <span class="sub">${size(node)} notes</span></h1>` +
    `<div class="tm-stage">${levelHTML(node, depth)}</div>` +
    `<p class="caption">Click a box to go deeper. Boxes with no subfolders open their folder page.</p></div>`;
  pages.push({ id, title: node.name, body });

  const next = [...trail, { name: node.name, href: viewHref(node) }];
  for (const it of itemsOf(node)) {
    if (it.subs.length > 0 && depth + 1 < MAX_DEPTH) collect(it, depth + 1, next);
  }
}
for (const track of root.subs) {
  if (track.subs.length > 0 || track.notes > 0) collect(track, 1, [{ name: "Home", href: "/" }]);
}

// 7. CSS. Colors come from Quartz's own theme variables, so light and dark follow the site toggle.
const CSS = `
:root{--accent:#8b5cf6}
.home{color:var(--dark)}
.home h1{margin:0;font-size:clamp(1.9rem,5vw,2.6rem);letter-spacing:-0.02em;color:var(--dark)}
.home h1 span{color:var(--accent)}
.home h1 .sub{font-size:.9rem;color:var(--gray);font-weight:400;letter-spacing:0;margin-left:8px}
.home .lead{color:var(--gray);max-width:60ch;margin:8px 0 20px}
.home h2{font-size:1.1rem;margin:40px 0 12px;font-weight:600;color:var(--dark)}
.home h2 small{color:var(--gray);font-weight:400;margin-left:8px}
.home .stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:12px}
.home .stat{background:color-mix(in srgb,var(--dark) 4%,var(--light));border:1px solid var(--lightgray);border-top:3px solid var(--accent);border-radius:14px;padding:14px 16px}
.home .stat .value{font-size:1.7rem;font-weight:700;line-height:1.1;color:var(--dark)}
.home .stat .label{color:var(--gray);font-size:.85rem}
.home .tracks{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:14px}
.home .track{display:block;text-decoration:none;color:var(--dark);background:color-mix(in srgb,var(--dark) 4%,var(--light));border:1px solid var(--lightgray);border-radius:14px;padding:18px;position:relative;overflow:hidden}
.home .track::before{content:"";position:absolute;left:0;top:0;bottom:0;width:4px;background:var(--accent)}
.home .track h3{margin:0 0 4px;font-size:1.05rem;color:var(--dark)}
.home .track p{margin:0 0 12px;color:var(--gray);font-size:.92rem}
.home .track .count{font-size:.85rem;font-weight:600;color:var(--accent)}
.home .crumbs{font-size:.9rem;color:var(--gray);margin:0 0 10px}
.home .crumbs a{color:var(--accent);text-decoration:none}
.home .box{height:440px;display:flex;flex-direction:row;gap:4px;border-radius:14px;overflow:hidden}
.home a.tile{display:flex;flex-direction:column;justify-content:flex-end;min-width:0;min-height:0;overflow:hidden;padding:8px 10px;border-radius:8px;color:#fff;text-decoration:none;text-shadow:0 1px 2px rgba(0,0,0,.35)}
.home a.tile:hover{filter:brightness(1.08)}
.home a.tile strong{font-size:.9rem;line-height:1.2}
.home a.tile span{font-size:.75rem;opacity:.92}
.home .caption{color:var(--gray);font-size:.85rem;margin-top:8px}
@media (max-width:560px){.home .box{height:auto;min-height:560px;flex-direction:column}}
`;

// 8. Home page
const homeLevel = levelHTML(root, 0);
const homeBody = `<div class="home">` +
  `<section><h1>Sufi's <span>Knowledge Base</span></h1>` +
  `<p class="lead">Notes on digital forensics, incident response, and security engineering, organized by track.</p></section>` +
  `<h2>At a glance <small>as of last publish</small></h2>` +
  `<div class="stats">` +
  `<div class="stat"><div class="value">${stats.total}</div><div class="label">Total notes</div></div>` +
  `<div class="stat"><div class="value">${stats.mocs}</div><div class="label">Maps of content</div></div>` +
  `<div class="stat"><div class="value">${stats.sessions}</div><div class="label">Sessions</div></div>` +
  `<div class="stat"><div class="value">${stats.labs}</div><div class="label">Labs</div></div>` +
  `<div class="stat"><div class="value">${stats.rooms}</div><div class="label">Rooms</div></div>` +
  `</div><h2>Tracks</h2><div class="tracks">${cards}</div>` +
  `<h2>Where the notes are <small>click a box to drill in</small></h2>` +
  `<div class="tm-stage">${homeLevel}</div>` +
  `<p class="caption">Each step opens a page for that level of folders.</p>` +
  `</div>`;

// 9. Write. Only files in content/ are created.
const pageFile = (id, title, body) =>
  `---\ntitle: ${JSON.stringify(title)}\nunlisted: true\n${MARK}\n---\n<style>${CSS}</style>\n${body}\n`;

for (const p of pages) writeFileSync(join(CONTENT, `${p.id}.md`), pageFile(p.id, p.title, p.body), "utf8");
writeFileSync(join(CONTENT, "index.md"),
  `---\ntitle: Sufi's Knowledge Base\ndescription: Notes on digital forensics, incident response, and security engineering.\n${MARK}\n---\n<style>${CSS}</style>\n${homeBody}\n`,
  "utf8");

console.log(`Wrote index.md and ${pages.length} level pages`);
console.log(`Notes: ${stats.total} | MOCs: ${stats.mocs} | Sessions: ${stats.sessions} | Labs: ${stats.labs} | Rooms: ${stats.rooms}`);