// scripts/build-home.mjs (version 2)
// Writes the home page and one flat page per treemap level into content/.
// Needs VAULT_REPO: the vault's git folder (read-only), used for the commit map.
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync, unlinkSync, statSync, existsSync } from "node:fs";
import { join, resolve, basename } from "node:path";

const CONTENT = resolve("content");
if (basename(CONTENT) !== "content") throw new Error("Refusing to run outside the build copy.");
const VAULT_REPO = process.env.VAULT_REPO;
if (!VAULT_REPO) throw new Error("VAULT_REPO is not set. Point it at the vault's git folder.");

const MARK = "generated-by: build-home";
const MAX_DEPTH = 5;
const MIN_COUNT = 1;
const TI = "Threat Intelligence 2 DFIR";
const SKIP = new Set(["Map Of Content", ".obsidian", "Others", "Templates", "private", "explore"]);
const PALETTE = ["#8b5cf6", "#3b82f6", "#10b981", "#f59e0b", "#ef4444", "#06b6d4", "#ec4899", "#84cc16"];
const OTHER = "#7c7689";
const isTI = (f) => f.split("/").includes(TI);
const isGenerated = (file) => readFileSync(file, "utf8").slice(0, 600).includes(MARK);

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;")
  .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
// Quartz writes lowercase folder paths, so links use lowercase too
const slugSegment = (s) => s.toLowerCase().replace(/ /g, "-").replace(/[#?%]/g, (c) => encodeURIComponent(c));
const folderHref = (p) => (p ? "/" + p.split("/").map(slugSegment).join("/") + "/" : "/");
const idOf = (p) => "tm-" + p.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
const viewHref = (node) => `/${idOf(node.path)}`;

// Colors: tint a palette color toward white, then pick black or white text by contrast
const rgb = (h) => { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
const hex = (c) => "#" + c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");
function tint(color, depth) {
  const pct = Math.max(0.5, 1 - (depth - 1) * 0.18);
  let c = rgb(color).map((v) => v * pct + 255 * (1 - pct));
  // Keep white label text readable: darken until white on this color reaches 4.5:1
  for (let i = 0; i < 60 && contrastWithWhite(c) < 4.5; i++) c = c.map((v) => v * 0.97);
  return hex(c);
}
function contrastWithWhite(c) {
  const lin = c.map((v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; });
  const L = 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
  return 1.05 / (L + 0.05);
}
function textOn(bg) {
  const lin = rgb(bg).map((v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  const L = 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
  const white = 1.05 / (L + 0.05);
  const dark = (L + 0.05) / 0.0608;
  return white >= dark ? "#ffffff" : "#1f1b26";
}

// 1. Clear pages from the last run (only files we generated)
for (const f of readdirSync(CONTENT)) {
  const full = join(CONTENT, f);
  if (f.endsWith(".md") && statSync(full).isFile() && isGenerated(full)) unlinkSync(full);
}

// 2. Scan the folder tree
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

// Every track card links to a map of content; fail early if one is missing
const TRACKS = [
  { title: "Digital Forensics Professional Track", moc: "Digital Forensics Professional Track",
    desc: "Acquisition, file systems, memory, and network forensics.",
    match: (f) => f.startsWith("Courses/Digital Forensics Professional Track/") && !isTI(f) },
  { title: "Incident Response Analyst", moc: "Incident Response Analyst",
    desc: "Sessions on Linux, Windows, networking, and SOC operations.",
    match: (f) => f.startsWith("Incident Response Analyst/") && !f.startsWith("Incident Response Analyst/Security Engineering/") && !isTI(f) },
  { title: "Security Engineering", moc: "Security Engineering",
    desc: "Malware, cryptography, SIEM, regulations, and social engineering.",
    match: (f) => f.startsWith("Incident Response Analyst/Security Engineering/") && !isTI(f) },
  { title: "Courses & Labs", moc: "Courses",
    desc: "TryHackMe, OverTheWire, CyberDefenders, and LetsDefend.",
    match: (f) => f.startsWith("Courses/") && !f.startsWith("Courses/Digital Forensics Professional Track/") && !isTI(f) },
  { title: TI, moc: TI,
    desc: "Threat intelligence research for DFIR work.",
    match: isTI },
];
for (const t of TRACKS) {
  if (!existsSync(join(CONTENT, "Map Of Content", `${t.moc}.md`))) {
    throw new Error(`Missing map of content: Map Of Content/${t.moc}.md`);
  }
}

// 3. Creation dates from vault history (first commit that added each note).
// The root commit (the initial import) is skipped, so it doesn't count as creation.
function creationDates(repo) {
  const git = (args) => execFileSync("git", ["-c", "core.quotePath=false", "-C", repo, ...args],
    { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  const roots = git(["rev-list", "--max-parents=0", "HEAD"]).split(/\s+/).filter(Boolean);
  const log = git(["log", "--no-renames", "--diff-filter=A", "--name-only", "--date=short",
    "--format=@@%H %ad", "HEAD", "--", "Forensic"]);
  const dates = new Map();
  let skip = false;
  let date = "";
  for (const line of log.split(/\r?\n/)) {
    if (line.startsWith("@@")) {
      const [hash, d] = line.slice(2).split(" ");
      skip = roots.includes(hash);
      date = d;
      continue;
    }
    if (!line.trim() || skip) continue;
    const rel = line.replace(/^Forensic\//, "");
    const prev = dates.get(rel);
    if (!prev || date < prev) dates.set(rel, date);
  }
  return dates;
}
const created = creationDates(VAULT_REPO);
if (created.size === 0) throw new Error("No creation history found. Is VAULT_REPO the vault's git folder, with full history?");

// 4. Commit map: notes created per day, last 53 weeks, starting on a Sunday
const today = new Date();
today.setUTCHours(0, 0, 0, 0);
const start = new Date(today);
start.setUTCDate(start.getUTCDate() - 52 * 7 - start.getUTCDay());
const counts = new Map();
let tracked = 0;
let imported = 0;
for (const f of files) {
  const d = created.get(f);
  if (d) { counts.set(d, (counts.get(d) || 0) + 1); tracked++; } else { imported++; }
}
const cells = [];
for (let d = new Date(start); d <= today; d = new Date(d.getTime() + 86400000)) {
  const iso = d.toISOString().slice(0, 10);
  cells.push({ iso, n: counts.get(iso) || 0 });
}
const maxDay = Math.max(1, ...counts.values());
const level = (n) => (n === 0 ? 0 : Math.min(4, Math.ceil((n / maxDay) * 4)));
const heatHTML =
  `<div class="heat">${cells.map((c) =>
    `<span class="hc l${level(c.n)}" title="${c.iso}: ${c.n} note${c.n === 1 ? "" : "s"}"></span>`).join("")}</div>` +
  `<div class="legend">Less <span class="hc l0"></span><span class="hc l1"></span><span class="hc l2"></span>` +
  `<span class="hc l3"></span><span class="hc l4"></span> More</div>`;

// 5. Treemap levels
const isContainer = (it, childDepth) => it.subs.length > 0 && childDepth < MAX_DEPTH;
function group(subs, parent) {
  const keep = [];
  const small = [];
  for (const s of subs) (size(s) < MIN_COUNT ? small : keep).push(s);
  if (small.length) {
    keep.push({ name: `Other (${small.length})`, path: parent.path,
      notes: small.reduce((a, s) => a + size(s), 0), subs: [], other: true });
  }
  return keep;
}
function itemsOf(node) {
  const items = [];
  if (node.notes > 0) items.push({ name: "Notes in this folder", path: node.path, notes: node.notes, subs: [] });
  return items.concat(group(node.subs, node));
}
// Hover width: enough room for the full title on one line, never more than 60% of the level.
const PX_PER_CHAR = 7.6;  // approximate width of one character at the tile's label size
const TILE_PAD = 22;      // left and right padding inside the tile
const LEVEL_PX = 900;     // approximate width of the treemap on a desktop
function hoverGrow(name, s, total) {
  const need = name.length * PX_PER_CHAR + TILE_PAD;
  const share = Math.min(0.6, need / LEVEL_PX);
  if (share <= s / total) return s;          // already wide enough
  const others = total - s;
  return Math.ceil((share * others) / (1 - share));
}
function levelHTML(node, depth) {
  const items = itemsOf(node);
  const total = items.reduce((a, it) => a + size(it), 0) || 1;
  const tiles = items.map((it, i) => {
    const s = size(it);
    const d = depth + 1;
    const href = isContainer(it, d) ? viewHref(it) : folderHref(it.path);
    const color = PALETTE[i % PALETTE.length];
    const bg = it.other ? OTHER : tint(color, d);
    // On hover a tile grows to at least 20% of its level, so its label has room
    const expand = hoverGrow(it.name, s, total);
    return `<a class="tile d${Math.min(d, 4)}${it.other ? " other" : ""}" href="${href}" ` +
      `title="${esc(it.name)}: ${s} notes" ` +
      `style="--base:${s};--expand:${expand};background:${bg}">` +
      `<strong>${esc(it.name)}</strong><span>${s} notes</span></a>`;
  }).join("");
  return `<div class="box">${tiles}</div>`;
}

// 6. One page per drill-down level
const pages = [];
const seen = new Set();
function collect(node, depth, trail) {
  const id = idOf(node.path);
  if (seen.has(id)) throw new Error(`Duplicate page id ${id}`);
  seen.add(id);
  const crumbs = [...trail.map((c) => `<a href="${c.href}">${esc(c.name)}</a>`),
    `<span>${esc(node.name)}</span>`].join(" › ");
  pages.push({
    id, title: node.name,
    body: `<div class="home"><nav class="crumbs">${crumbs}</nav>` +
      `<h1>${esc(node.name)} <span class="sub">${size(node)} notes</span></h1>` +
      `<div class="tm-stage">${levelHTML(node, depth)}</div>` +
      `<p class="caption">Click a box to go deeper. Boxes with no subfolders open their folder page.</p></div>`,
  });
  const next = [...trail, { name: node.name, href: viewHref(node) }];
  for (const it of itemsOf(node)) {
    if (it.subs.length > 0 && depth + 1 < MAX_DEPTH) collect(it, depth + 1, next);
  }
}
for (const track of root.subs) {
  if (track.subs.length > 0) collect(track, 1, [{ name: "Home", href: "/" }]);
}

// 7. CSS: Quartz theme variables, so light and dark follow the site toggle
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
.home .heat{display:grid;grid-template-rows:repeat(7,12px);grid-auto-flow:column;grid-auto-columns:12px;gap:3px;overflow-x:auto;padding-bottom:4px}
.home .hc{display:inline-block;width:12px;height:12px;border-radius:3px;background:var(--lightgray)}
.home .hc.l1{background:#ddd6fe}
.home .hc.l2{background:#c4b5fd}
.home .hc.l3{background:#8b5cf6}
.home .hc.l4{background:#6d28d9}
.home .legend{display:flex;align-items:center;gap:4px;color:var(--gray);font-size:.8rem;margin-top:8px}
.home .tracks{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:14px}
.home .track{display:block;text-decoration:none;color:var(--dark);background:color-mix(in srgb,var(--dark) 4%,var(--light));border:1px solid var(--lightgray);border-radius:14px;padding:18px;position:relative;overflow:hidden}
.home .track::before{content:"";position:absolute;left:0;top:0;bottom:0;width:4px;background:var(--accent)}
.home .track h3{margin:0 0 4px;font-size:1.05rem;color:var(--dark)}
.home .track p{margin:0 0 12px;color:var(--gray);font-size:.92rem}
.home .track .count{font-size:.85rem;font-weight:600;color:var(--accent)}
.home .crumbs{font-size:.9rem;color:var(--gray);margin:0 0 10px}
.home .crumbs a{color:var(--accent);text-decoration:none}
.home .box{height:440px;display:flex;flex-direction:row;gap:4px;border-radius:14px;overflow:hidden}
.home a.tile{display:flex;flex-direction:column;justify-content:flex-start;flex-grow:var(--base,1);flex-shrink:1;flex-basis:0;min-width:0;min-height:0;overflow:hidden;padding:8px 10px;border-radius:8px;color:#fff;text-decoration:none;text-shadow:0 1px 2px rgba(0,0,0,.35);transition:flex-grow .25s ease}
.home a.tile:hover{flex-grow:var(--expand,1);filter:brightness(1.06)}
.home a.tile strong{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;font-size:.9rem;line-height:1.2;white-space:normal;overflow-wrap:normal;word-break:normal;hyphens:none}
.home a.tile span{font-size:.75rem;opacity:.92;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.home .caption{color:var(--gray);font-size:.85rem;margin-top:8px}
@media (max-width:560px){.home .box{height:auto;min-height:560px;flex-direction:column}}
`;

// 8. Home page
const stat = (v, l) => `<div class="stat"><div class="value">${v}</div><div class="label">${l}</div></div>`;
const mocCount = readdirSync(join(CONTENT, "Map Of Content")).filter((f) => f.endsWith(".md") && f !== "Home.md").length;
const homeBody = `<div class="home">` +
  `<section><h1>Sufi's <span>Knowledge Base</span></h1>` +
  `<p class="lead">Notes on digital forensics, incident response, and security engineering, organized by track.</p></section>` +
  `<h2>At a glance <small>as of last publish</small></h2>` +
  `<div class="stats">` +
  stat(files.length, "Total notes") +
  stat(mocCount, "Maps of content") +
  stat(files.filter((f) => f.split("/").pop().startsWith("Session")).length, "Sessions") +
  stat(files.filter((f) => /^(Incident Response Analyst\/SOC LABS|Courses\/(OverTheWire|CyberDefenders|LetsDefend))\//.test(f)).length, "Labs") +
  stat(files.filter((f) => f.startsWith("Courses/TryHackMe/")).length, "Rooms") +
  stat(files.filter(isTI).length, "Threat Intel notes") +
  `</div>` +
  `<h2>Commit map <small>notes created per day, last 53 weeks</small></h2>` +
  heatHTML +
  `<p class="caption">${tracked} notes have a creation date from backup history. ${imported} were imported before tracking began and aren't counted.</p>` +
  `<h2>Tracks</h2><div class="tracks">${TRACKS.map((t) =>
    `<a class="track" href="${folderHref("Map Of Content/" + t.moc).replace(/\/$/, "")}">` +
    `<h3>${esc(t.title)}</h3><p>${esc(t.desc)}</p>` +
    `<div class="count">${files.filter(t.match).length} notes</div></a>`).join("")}</div>` +
  `<h2>Where the notes are <small>click a box to drill in</small></h2>` +
  `<div class="tm-stage">${levelHTML(root, 0)}</div>` +
  `<p class="caption">Each step opens a page for that level of folders.</p>` +
  `</div>`;

// 9. Write
const pageFile = (title, body) =>
  `---\ntitle: ${JSON.stringify(title)}\nunlisted: true\n${MARK}\n---\n<style>${CSS}</style>\n${body}\n`;
for (const p of pages) writeFileSync(join(CONTENT, `${p.id}.md`), pageFile(p.title, p.body), "utf8");
writeFileSync(join(CONTENT, "index.md"),
  `---\ntitle: Sufi's Knowledge Base\ndescription: Notes on digital forensics, incident response, and security engineering.\n${MARK}\n---\n<style>${CSS}</style>\n${homeBody}\n`,
  "utf8");

console.log(`Wrote index.md and ${pages.length} level pages`);
console.log(`Commit map: ${tracked} notes dated, ${imported} imported before tracking, max ${maxDay} in one day`);