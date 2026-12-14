#!/usr/bin/env node
// The one <style> that every page but the home page carries: public/assets/style.css
// (the readable source) without comments and line breaks, and without the selectors
// that name a class no page and no script uses.
//
// Usage: node tools/page_style.mjs [--check]
//   Writes the style into every page and its CSP hash into public/assets/style.sha256
//   (the server allows exactly this hash). --check: exit 1 if anything is out of date.
// A page with a new class needs a new run: the style is made from all pages together.
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');
const check = process.argv.includes('--check');
const all = readdirSync(root, { recursive: true }).map(String);
const pages = all.filter((f) => f.endsWith('.html') && f !== 'index.html').sort();
const STYLE = /<style>[\s\S]*?<\/style>/g;

const texts = new Map(pages.map((f) => [f, readFileSync(join(root, f), 'utf8')]));
const classes = new Set();
for (const [f, html] of texts) {
  if ((html.match(STYLE) || []).length !== 1) throw new Error(`${f}: expected exactly one <style>`);
  for (const m of html.replace(STYLE, '').matchAll(/\bclass="([^"]*)"/g)) for (const c of m[1].split(/\s+/)) classes.add(c);
}
const scripts = all.filter((f) => f.endsWith('.js')).map((f) => readFileSync(join(root, f), 'utf8')).join('\n');
const used = (c) => classes.has(c) || scripts.includes(c);

// Only white space and comments go; esbuild leaves names, values and order alone.
const css = execFileSync('npx', ['-y', 'esbuild@0.25.0', '--loader=css', '--minify-whitespace'],
  { input: readFileSync(join(root, 'assets', 'style.css')), maxBuffer: 1 << 26 }).toString().trim();

// Position of the first of `stops` at depth 0 from `i`, outside strings; -1 if none.
function find(s, i, stops) {
  let depth = 0;
  for (; i < s.length; i++) {
    const c = s[i];
    if (c === '\\') i++;
    else if (c === '"' || c === "'") { for (i++; s[i] !== c; i++) if (s[i] === '\\') i++; }
    else if (depth === 0 && stops.includes(c)) return i;
    else if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) depth--;
  }
  return -1;
}
function split(s) { // a selector list at its commas
  const out = [];
  for (let i = 0; ;) { const e = find(s, i, ','); out.push(s.slice(i, e < 0 ? undefined : e)); if (e < 0) return out; i = e + 1; }
}
// Classes outside (...) and [...] must all be on the matched elements.
function alive(selector) {
  let flat = '', depth = 0;
  for (const c of selector) { if ('(['.includes(c)) depth++; if (!depth) flat += c; if (')]'.includes(c)) depth--; }
  return [...flat.matchAll(/\.([A-Za-z_][\w-]*)/g)].every((m) => used(m[1]));
}
function prune(s) {
  let out = '';
  for (let i = 0; i < s.length;) {
    const open = find(s, i, '{;');
    if (open < 0) return out + s.slice(i);
    if (s[open] === ';') { out += s.slice(i, open + 1); i = open + 1; continue; }
    const end = find(s, open + 1, '}'), prelude = s.slice(i, open), body = s.slice(open + 1, end);
    if (/^@(media|supports|layer|container)\b/.test(prelude)) { const b = prune(body); if (b) out += `${prelude}{${b}}`; }
    else if (prelude.startsWith('@')) out += s.slice(i, end + 1);
    else { const kept = split(prelude).filter(alive); if (kept.length) out += `${kept.join(',')}{${body}}`; }
    i = end + 1;
  }
  return out;
}
const style = prune(css);
if (style.includes('</')) throw new Error('the stylesheet would end its <style>');
const hash = `sha256-${createHash('sha256').update(style).digest('base64')}\n`;

let stale = 0;
const put = (file, old, text) => { if (old !== text) { stale++; if (!check) writeFileSync(file, text); } };
for (const [f, html] of texts) put(join(root, f), html, html.replace(STYLE, () => `<style>${style}</style>`));
put(join(root, 'assets', 'style.sha256'), readFileSync(join(root, 'assets', 'style.sha256'), 'utf8'), hash);
console.log(`${pages.length} pages, style ${style.length} bytes, ${stale} files ${check ? 'out of date' : 'written'}`);
process.exit(check && stale ? 1 : 0);
