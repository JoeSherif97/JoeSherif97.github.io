// scripts/prepare-site.mjs
// Converts Obsidian-only syntax in the BUILD COPY (content) only.
// Fails loudly if any Obsidian-only syntax survives, so a broken page never ships.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve, basename } from "node:path";

const CONTENT = resolve("content");
if (basename(CONTENT) !== "content") throw new Error("Refusing to run outside the build copy.");

const DV_REGEX = /^```dataview(?:js)?[ \t]*\r?\n[\s\S]*?^```[ \t\r]*$/gm;
const CALLOUT = "> [!note] Dynamic list: open this note in Obsidian to see it live.";
const LEFTOVER = /^```dataview|^````cornell|^::cue|^::note/m;

function* walk(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, e.name);
    if (e.isDirectory()) yield* walk(full);
    else if (e.name.endsWith(".md")) yield full;
  }
}

let dvChanged = 0;
let cornellChanged = 0;
const leftovers = [];

for (const file of walk(CONTENT)) {
  const orig = readFileSync(file, "utf8");

  const afterDv = orig.replace(DV_REGEX, CALLOUT);
  if (afterDv !== orig) dvChanged++;

  const hadCornell = /^````cornell/m.test(afterDv);
  const out = [];
  let inCornell = false;
  let expectCue = false;
  for (const line of afterDv.split(/\r?\n/)) {
    if (!inCornell && /^````cornell\s*$/.test(line)) { inCornell = true; continue; }
    if (inCornell) {
      if (/^````\s*$/.test(line)) { inCornell = false; continue; }
      if (/^::cue\s*$/.test(line)) { expectCue = true; continue; }
      if (/^::note\s*$/.test(line)) continue;
      if (expectCue && line.trim() !== "") {
        out.push("### " + line.trim());
        expectCue = false;
        continue;
      }
      out.push(line);
      continue;
    }
    out.push(line);
  }
  const converted = out.join("\n");
  if (hadCornell) cornellChanged++;

  if (LEFTOVER.test(converted)) leftovers.push(file);
  if (converted !== orig) writeFileSync(file, converted, "utf8");
}

console.log(`Dataview blocks replaced in ${dvChanged} files`);
console.log(`Cornell blocks converted in ${cornellChanged} files`);
if (leftovers.length) {
  console.error(`Obsidian-only syntax still present in ${leftovers.length} files:`);
  leftovers.forEach((f) => console.error("  " + f));
  process.exit(1);
}