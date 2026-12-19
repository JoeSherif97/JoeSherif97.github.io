// scripts/build-moc-lists.mjs
// Replaces dataview / dataviewjs blocks on each map of content with a generated note list.
// Works on the build copy (content/) only.
//   node scripts/build-moc-lists.mjs --draft  -> lists every MOC's blocks, writes scripts/moc-map.draft.json
//   node scripts/build-moc-lists.mjs          -> builds the lists from scripts/moc-map.json
import { readdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { join, resolve, basename } from "node:path";

const CONTENT = resolve("content");
if (basename(CONTENT) !== "content") throw new Error("Refusing to run outside the build copy.");
const MOC_DIR = join(CONTENT, "Map Of Content");
const SCRIPTS = resolve("scripts");
const MAP_FILE = join(SCRIPTS, "moc-map.json");
const DRAFT_FILE = join(SCRIPTS, "moc-map.draft.json");
const SKIP = new Set(["Map Of Content", ".obsidian", "Others", "Templates", "private", "explore"]);
const BLOCK = /^```dataview(?:js)?[ \t]*\r?\n[\s\S]*?^```[ \t\r]*$/gm;

const mocFiles = () =>
  readdirSync(MOC_DIR).filter((f) => f.endsWith(".md") && f !== "Home.md").sort();

// Every note under a folder, as paths relative to content/ (always "/" separators)
function notesUnder(folder) {
  const start = join(CONTENT, ...folder.split("/"));
  if (!existsSync(start)) throw new Error(`Folder not found in content: ${folder}`);
  const out = [];
  const walk = (dir, rel) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const r = `${rel}/${e.name}`;
      if (e.isDirectory()) {
        if (!e.name.startsWith(".") && !SKIP.has(e.name)) walk(join(dir, e.name), r);
      } else if (e.name.endsWith(".md")) {
        out.push(r);
      }
    }
  };
  walk(start, folder);
  return out;
}

// Markdown for one folder: notes directly inside first, then each subfolder as a group
function listFor(folder) {
  const files = notesUnder(folder);
  if (files.length === 0) return `> [!note] No notes in ${folder} yet.`;
  const groups = new Map();
  for (const f of files) {
    const rest = f.slice(folder.length + 1).split("/");
    const key = rest.length > 1 ? rest[0] : "";
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(f);
  }
  const keys = [...groups.keys()].sort((a, b) => (a === "" ? -1 : b === "" ? 1 : a.localeCompare(b)));
  const out = [];
  for (const k of keys) {
    const items = groups.get(k).sort((a, b) => a.localeCompare(b));
    if (k) out.push(`#### ${k} (${items.length})`, "");
    for (const f of items) out.push(`- [[${f.slice(0, -3)}|${basename(f, ".md")}]]`);
    out.push("");
  }
  return out.join("\n").trimEnd();
}
// Several folders in one block: each folder gets its own heading and list
function listForMany(folders) {
  return folders.map((f) => `##### ${f}\n\n${listFor(f)}`).join("\n\n");
}

// --draft: show each MOC's blocks with the heading above them, and write a draft map
// Normalize names for matching: lowercase, drop punctuation, collapse spaces
const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

// Every folder under content/ (except skipped ones), as paths relative to content/
function allFolders() {
  const out = [];
  const walk = (dir, rel) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (!e.isDirectory() || e.name.startsWith(".") || SKIP.has(e.name)) continue;
      const r = rel ? `${rel}/${e.name}` : e.name;
      out.push(r);
      walk(join(dir, e.name), r);
    }
  };
  walk(CONTENT, "");
  return out;
}

// Find a folder for a block. Prefer: folder named like the MOC, then like the section heading.
// Only exact normalized matches count, and an ambiguous match is left for review.
function guessFolder(mocName, heading, folders) {
  const names = [mocName, heading].map(norm).filter(Boolean);
  for (const name of names) {
    const hits = folders.filter((f) => norm(f.split("/").pop()) === name);
    if (hits.length === 1) return { folder: hits[0], candidates: [], how: "exact" };
    if (hits.length > 1) return { folder: null, candidates: hits, how: "shared name" };
  }
  return { folder: null, candidates: [], how: "no match" };
}

function draft() {
  const folders = allFolders();
  const map = {};
  const review = [];
  for (const f of mocFiles()) {
    const mocName = f.slice(0, -3);
    const lines = readFileSync(join(MOC_DIR, f), "utf8").split(/\r?\n/);
    let heading = mocName;
    const blocks = [];
    lines.forEach((line, i) => {
      const h = /^#{1,6}\s+(.*)/.exec(line);
      if (h) heading = h[1].trim();
      if (/^```dataview(js)?\s*$/.test(line)) {
        const g = guessFolder(mocName, heading, folders);
        blocks.push({ line: i + 1, heading, folder: g.folder, candidates: g.candidates });
        if (!g.folder) review.push(`${mocName} line ${i + 1} under "${heading}": ${g.how}`);
      }
    });
    if (blocks.length) map[mocName] = blocks;
  }
  writeFileSync(DRAFT_FILE, JSON.stringify(map, null, 2), "utf8");

  const matched = Object.values(map).flat().filter((b) => b.folder).length;
  const total = Object.values(map).flat().length;
  console.log(`Matched ${matched} of ${total} blocks automatically.`);
  console.log(`Needs your review (${review.length}):`);
  review.forEach((r) => console.log("  " + r));
  console.log(`\nWrote ${DRAFT_FILE}`);
  console.log("Matched blocks already have a folder. Review the rest, then copy the file to moc-map.json.");
}

// Build: replace each mapped block, in order, with the generated list
function build() {
  if (!existsSync(MAP_FILE)) throw new Error("scripts/moc-map.json not found. Run with --draft first.");
  const map = JSON.parse(readFileSync(MAP_FILE, "utf8"));
  for (const [moc, entries] of Object.entries(map)) {
    const file = join(MOC_DIR, `${moc}.md`);
    if (!existsSync(file)) throw new Error(`Map of content not found: ${moc}`);
    const text = readFileSync(file, "utf8");
    const total = (text.match(BLOCK) || []).length;
    if (total !== entries.length) {
      console.warn(`${moc}: map has ${entries.length} entries but the page has ${total} blocks`);
    }
    let i = 0;
    let replaced = 0;
    const out = text.replace(BLOCK, (match) => {
      const entry = entries[i++];
      const picks = entry?.folders?.length ? entry.folders : entry?.folder ? [entry.folder] : [];
      if (picks.length) {
        replaced++;
        return picks.length === 1 ? listFor(picks[0]) : listForMany(picks);
      }
      return match;
    });
    writeFileSync(file, out, "utf8");
    console.log(`${moc}: ${replaced} of ${total} block(s) replaced`);
  }
}

if (process.argv.includes("--draft")) draft();
else build();