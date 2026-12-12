#!/usr/bin/env node
// Make the home page render from its first ~14 KB response (one TCP initial
// window, RFC 6928): the CSS the page uses is inlined, the logo is inlined,
// and nothing else blocks rendering.
//
// * CSS is cut from the SOURCE text of public/assets/style.css (so every
//   declaration, vendor prefix and fallback survives byte for byte); headless
//   Chromium is used only to answer "does this selector match anything on the
//   page?". State pseudo-classes (:hover, :checked, ...), pseudo-elements and
//   [open] are stripped before matching, so every state the page can reach is
//   kept. Media queries are kept whatever the viewport.
// * The inline block's CSP hash is written to public/assets/home-style.sha256;
//   the server adds it to style-src (it never falls back to 'unsafe-inline').
//
// Source: pages/index.html (readable, links style.css). Output: public/index.html.
// Usage: node tools/home_critical.mjs [--check]
//   --check: exit 1 if index.html is not up to date (for CI / publish).
import { readFileSync, writeFileSync, existsSync, readdirSync, unlinkSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { brotliCompressSync, brotliDecompressSync, gzipSync, gunzipSync, constants as Z } from 'node:zlib';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');
const srcPath = join(root, '..', 'pages', 'index.html'); // readable source
const htmlPath = join(root, 'index.html'); // built output (served)
const cssPath = join(root, 'assets', 'style.css');
// pages/logo-inline.svg: public/assets/logo.svg optimised (svgo, then xmlns and default
// gradient coordinates dropped); same pixels, checked at 4x.
const logoPath = join(root, '..', 'pages', 'logo-inline.svg');
const hashPath = join(root, 'assets', 'home-style.sha256');

function loadPlaywright() {
  const require = createRequire(import.meta.url);
  const tries = [process.env.PLAYWRIGHT_CORE, 'playwright-core', 'playwright'];
  const npx = join(homedir(), '.npm', '_npx');
  if (existsSync(npx)) for (const d of readdirSync(npx)) tries.push(join(npx, d, 'node_modules', 'playwright-core'));
  for (const t of tries) {
    if (!t) continue;
    try { return require(t); } catch { /* next */ }
  }
  throw new Error('playwright-core not found; set PLAYWRIGHT_CORE=/path/to/playwright-core');
}

// --- a small CSS reader for hand-written CSS: comments, strings, blocks ----
function stripComments(s) {
  let out = '', i = 0;
  while (i < s.length) {
    if (s[i] === '/' && s[i + 1] === '*') { const e = s.indexOf('*/', i + 2); i = e < 0 ? s.length : e + 2; continue; }
    if (s[i] === '"' || s[i] === "'") { const q = s[i]; let j = i + 1; while (j < s.length && s[j] !== q) j += s[j] === '\\' ? 2 : 1; out += s.slice(i, j + 1); i = j + 1; continue; }
    out += s[i++];
  }
  return out;
}

// Parse a list of rules: [{prelude, body}] where body is a string (declarations)
// or a nested list (for @media / @supports).
function parse(s) {
  const rules = [];
  let i = 0;
  while (i < s.length) {
    const open = findTop(s, i, '{');
    const semi = findTop(s, i, ';');
    if (open < 0 && semi < 0) break;
    if (semi >= 0 && (open < 0 || semi < open)) { // @import / @charset etc.
      rules.push({ prelude: s.slice(i, semi).trim(), body: null });
      i = semi + 1; continue;
    }
    const prelude = s.slice(i, open).trim();
    const close = match(s, open);
    const inner = s.slice(open + 1, close);
    const nested = /^@(media|supports|layer|container)\b/.test(prelude);
    rules.push({ prelude, body: nested ? parse(inner) : inner });
    i = close + 1;
  }
  return rules;
}
function findTop(s, from, ch) {
  let depth = 0, q = null;
  for (let i = from; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === '\\') i++; else if (c === q) q = null; continue; }
    if (c === '"' || c === "'") q = c;
    else if (c === '(') depth++;
    else if (c === ')') depth--;
    else if (c === ch && depth === 0) return i;
    else if (c === '{' && ch === ';') return -1; // a block starts first
  }
  return -1;
}
function match(s, open) {
  let depth = 0, q = null;
  for (let i = open; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === '\\') i++; else if (c === q) q = null; continue; }
    if (c === '"' || c === "'") q = c;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return i;
  }
  throw new Error('unbalanced braces in style.css');
}
function splitTop(s, ch) {
  const parts = []; let depth = 0, q = null, last = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === '\\') i++; else if (c === q) q = null; continue; }
    if (c === '"' || c === "'") q = c;
    else if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth--;
    else if (c === ch && depth === 0) { parts.push(s.slice(last, i)); last = i + 1; }
  }
  parts.push(s.slice(last));
  return parts;
}

const collapse = (s) => s.replace(/\s+/g, ' ').trim();
// Minify declarations without changing meaning: whitespace only.
function minDecls(body) {
  return splitTop(body, ';').map(collapse).filter(Boolean).map((d) => {
    const c = d.indexOf(':');
    if (c < 0) return d;
    const name = d.slice(0, c).trim();
    let value = d.slice(c + 1).trim();
    if (!name.startsWith('--')) value = value.replace(/\s*,\s*/g, ',').replace(/\s*!important$/, '!important');
    return `${name}:${value}`;
  }).join(';');
}
const minSel = (s) => collapse(s).replace(/\s*([>~+,])\s*/g, '$1').replace(/\(\s+/g, '(').replace(/\s+\)/g, ')');
const minPrelude = (p) => collapse(p).replace(/:\s+/g, ':').replace(/\s*,\s*/g, ',');

// ---------------------------------------------------------------------------
const args = new Set(process.argv.slice(2));
const css = stripComments(readFileSync(cssPath, 'utf8'));
const tree = parse(css);
const html = readFileSync(srcPath, 'utf8');

// The story explorer pairs radio demo-<lang>-<n> with panel panel-<lang>-<n>
// (the stylesheet shows a panel by id). A duplicated or missing id shows two
// stories at once or none (SITE-RESULTS, 2026-12-09), so refuse to build.
{
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
  const seen = new Set();
  const dupes = ids.filter((id) => (seen.has(id) ? true : (seen.add(id), false)));
  const missing = ids
    .filter((id) => /^demo-[a-z]+-\d+$/.test(id))
    .map((id) => id.replace(/^demo-/, 'panel-'))
    .filter((id) => !seen.has(id));
  if (dupes.length || missing.length) {
    console.error(`pages/index.html: duplicate ids [${dupes.join(', ')}], radios without a panel [${missing.join(', ')}]`);
    process.exit(1);
  }
}

// Every selector that occurs, for one round trip to the browser.
const selectors = new Set();
(function collect(rules) {
  for (const r of rules) {
    if (Array.isArray(r.body)) collect(r.body);
    else if (r.body !== null && !r.prelude.startsWith('@')) for (const s of splitTop(r.prelude, ',')) selectors.add(collapse(s));
  }
})(tree);

const { chromium } = loadPlaywright();
const browser = await chromium.launch();
const page = await browser.newPage();
// The page without any stylesheet or inline art: only its DOM matters here.
await page.setContent(html.replace(/<link rel="stylesheet"[^>]*>|<style[^>]*>[\s\S]*?<\/style>/g, ''), { waitUntil: 'domcontentloaded' });
const used = await page.evaluate((list) => {
  const STATE = /::?(?:hover|focus-visible|focus-within|focus|active|visited|link|any-link|checked|target|disabled|enabled|placeholder-shown|popover-open|open|default|indeterminate|valid|invalid|user-invalid|autofill|before|after|marker|placeholder|selection|backdrop|first-letter|first-line|file-selector-button|-webkit-[a-z-]+|-moz-[a-z-]+)(?![\w-])/g;
  const out = {};
  for (const sel of list) {
    let s = sel.replace(STATE, '').replace(/\[(?:open|aria-expanded(?:="[^"]*")?)\]/g, '');
    s = s.replace(/:not\(\s*\)/g, '').replace(/:(?:is|where)\(\s*\)/g, '').trim();
    if (!s || /[>~+,]\s*$/.test(s)) s += '*';
    try { out[sel] = !!document.querySelector(s); } catch { out[sel] = true; } // unknown syntax: keep
  }
  return out;
}, [...selectors]);
await browser.close();

// Emit the kept rules, minified.
const keyframes = new Map();
function emit(rules) {
  let out = '';
  for (const r of rules) {
    if (r.body === null) { out += collapse(r.prelude) + ';'; continue; }
    if (Array.isArray(r.body)) { const inner = emit(r.body); if (inner) out += `${minPrelude(r.prelude)}{${inner}}`; continue; }
    if (/^@(-webkit-)?keyframes\b/.test(r.prelude)) {
      const name = r.prelude.split(/\s+/)[1];
      const frames = parse(r.body).map((f) => `${minSel(f.prelude)}{${minDecls(f.body)}}`).join('');
      keyframes.set(name, `@keyframes ${name}{${frames}}`);
      continue;
    }
    if (r.prelude.startsWith('@')) { out += `${collapse(r.prelude)}{${minDecls(r.body)}}`; continue; }
    const keep = splitTop(r.prelude, ',').map(collapse).filter((s) => used[s]);
    if (keep.length) out += `${keep.map(minSel).join(',')}{${minDecls(r.body)}}`;
  }
  return out;
}
let out = emit(tree);
// keyframes an animation names, directly or through a custom property (--mv: name)
for (const [name, kf] of keyframes) if (new RegExp(`(animation(-name)?|--[\\w-]+):[^;}]*\\b${name}\\b`).test(out)) out += kf;
// keyframe names with a dash (hero-*) get short names (k0, k1, ...)
{
  let n = 0;
  for (const name of new Set([...out.matchAll(/@keyframes ([\w]+-[\w-]+)/g)].map((m) => m[1]))) {
    out = out.replace(new RegExp(`(?<=@keyframes |[:,\\s])${name}(?=[\\s,;}{])`, 'g'), 'k' + (n++).toString(36));
  }
}

// Custom properties nobody reads any more (repeat: one var can feed another).
for (;;) {
  const declared = new Set([...out.matchAll(/(?<=[{;])(--[\w-]+):/g)].map((m) => m[1]));
  const read = new Set([...out.matchAll(/var\(\s*(--[\w-]+)/g)].map((m) => m[1]));
  const dead = [...declared].filter((v) => !read.has(v));
  if (!dead.length) break;
  for (const v of dead) out = out.replace(new RegExp(`(?<=[{;])${v}:[^;}]*;?`, 'g'), '');
  out = out.replace(/;}/g, '}');
}
out = out.replace(/;}/g, '}').replace(/[^{}]+\{\}/g, '');

// Logo inline (no <style> inside, so the CSP hash list stays one entry).
const logo = collapse(readFileSync(logoPath, 'utf8').replace(/<\?xml[^>]*>/, '').replace(/>\s+</g, '><'));
if (/<style/i.test(logo)) throw new Error('logo.svg has a <style>; it would need its own CSP hash');
const logoInline = (attrs) => logo.replace('<svg ', `<svg ${attrs} `).replace(/ role="img" aria-label="[^"]*"/, ' aria-hidden="true" focusable="false"').replace(/<title>[^<]*<\/title>/, '');

let next = html
  .replace(/<link rel="stylesheet" href="\/assets\/style\.css[^"]*">|<style>[\s\S]*?<\/style>/, '<style>\u0000</style>')
  .replace(/<img class="brand__logo" src="\/assets\/logo\.svg" alt="" width="40" height="40">/, logoInline('class="brand__logo" width="40" height="40"'));

// --- lossless HTML size work (the page runs no script, so class names are
// read by this CSS only) -----------------------------------------------------
// 1. Comments and runs of whitespace go, except inside <pre>/<textarea>.
next = next.split(/(<pre\b[\s\S]*?<\/pre>|<textarea\b[\s\S]*?<\/textarea>)/).map((part, i) => (i % 2 ? part
  : part.replace(/<!--(?!\[)[\s\S]*?-->/g, '').replace(/[ \t]*\n\s*/g, '\n').replace(/[ \t]{2,}/g, ' '))).join('');

// 2. Class names: short names, most used first; classes no CSS reads are dropped.
// Only selector text is touched (never declarations, strings or [attr] values).
function mapSelectors(css, fn) {
  let res = '', depth = 0, i = 0, inKf = false, kfDepth = 0;
  while (i < css.length) {
    const open = css.indexOf('{', i), close = css.indexOf('}', i);
    if (open < 0 || (close >= 0 && close < open)) { res += css.slice(i, close + 1); i = close + 1; depth--; if (inKf && depth < kfDepth) inKf = false; continue; }
    const prelude = css.slice(i, open);
    if (prelude.startsWith('@')) { if (/^@(-webkit-)?keyframes/.test(prelude)) { inKf = true; kfDepth = depth + 1; } res += prelude + '{'; depth++; i = open + 1; continue; }
    const body = css.indexOf('}', open);
    res += (inKf ? prelude : fn(prelude)) + css.slice(open, body + 1);
    i = body + 1;
  }
  return res;
}
function eachClass(sel, fn) { // outside [..] and quotes
  let res = '', i = 0;
  while (i < sel.length) {
    const c = sel[i];
    if (c === '[') { const e = sel.indexOf(']', i); res += sel.slice(i, e + 1); i = e + 1; continue; }
    if (c === '.' && /[_a-zA-Z-]/.test(sel[i + 1] || '')) {
      const m = /^-?[_a-zA-Z][\w-]*/.exec(sel.slice(i + 1));
      res += '.' + fn(m[0]); i += 1 + m[0].length; continue;
    }
    res += c; i++;
  }
  return res;
}
const count = new Map();
const bump = (c) => count.set(c, (count.get(c) || 0) + 1);
mapSelectors(out, (p) => eachClass(p, (c) => (bump(c), c)));
const inCss = new Set(count.keys());
for (const m of next.matchAll(/\sclass="([^"]*)"/g)) for (const c of m[1].split(/\s+/)) if (inCss.has(c)) bump(c);
const ALPHA = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ', REST = ALPHA + '0123456789_-';
const short = (n) => { let s = ALPHA[n % 52]; n = Math.floor(n / 52); while (n > 0) { s += REST[n % 64]; n = Math.floor(n / 64); } return s; };
const names = new Map([...count].sort((a, b) => b[1] - a[1]).map(([c], i) => [c, short(i)]));
out = mapSelectors(out, (p) => eachClass(p, (c) => names.get(c)));
next = next.replace(/\sclass="([^"]*)"/g, (_, v) => {
  const kept = v.split(/\s+/).filter((c) => names.has(c)).map((c) => names.get(c));
  return kept.length ? ` class="${kept.join(' ')}"` : '';
});

// Custom property names: short names too, most used first (they appear only in
// CSS: no style attributes; the script reads none).
const VAR = /--[a-zA-Z][\w-]*/g;
if (/\sstyle="/.test(next)) throw new Error('style attribute on the page: custom property names would need mapping there too');
{
  const vcount = new Map();
  for (const [v] of out.matchAll(VAR)) vcount.set(v, (vcount.get(v) || 0) + 1);
  const vnames = new Map([...vcount].sort((a, b) => b[1] - a[1]).map(([v], i) => [v, '--' + short(i)]));
  out = out.replace(VAR, (v) => vnames.get(v));
}

// 3. The dot art script (pages/hero.js), minified (esbuild) and inlined with
// its own CSP hash; the favicon (pages/favicon-inline.svg: the tab-icon variant,
// full-bleed yellow square with no outer outline) inlined as a data: URI (it shares the logo's art, so it
// compresses against the inline logo): the page is one request.
function loadEsbuild() {
  const require = createRequire(import.meta.url);
  const tries = [process.env.ESBUILD, 'esbuild'];
  const npx = join(homedir(), '.npm', '_npx');
  if (existsSync(npx)) for (const d of readdirSync(npx)) tries.push(join(npx, d, 'node_modules', 'esbuild'));
  for (const t of tries) {
    if (!t) continue;
    try { return require(t); } catch { /* next */ }
  }
  throw new Error('esbuild not found; npx -y esbuild --version, or set ESBUILD=/path/to/esbuild');
}
const js = loadEsbuild().transformSync(readFileSync(join(root, '..', 'pages', 'hero.js'), 'utf8'), { minify: true, target: 'es2020' }).code.trim();
if (/<\/script/i.test(js)) throw new Error('hero.js contains </script');
const icon = 'data:image/svg+xml,' + readFileSync(join(root, '..', 'pages', 'favicon-inline.svg'), 'utf8').trim().replace(' aria-hidden="true" focusable="false"', ' xmlns="http://www.w3.org/2000/svg"').replace(/"/g, "'").replace(/#/g, '%23');
if (!next.includes('<link rel="icon" href="/assets/favicon.svg" type="image/svg+xml">')) throw new Error('favicon link not found');
next = next.replace('<link rel="icon" href="/assets/favicon.svg" type="image/svg+xml">', `<link rel="icon" href="${icon}">`);
if (!next.includes('</body>')) throw new Error('no </body>');
next = next.replace('</body>', `<script>${js}</script></body>`);
const sha = (s) => 'sha256-' + createHash('sha256').update(s, 'utf8').digest('base64');
const variants = [{ css: out, page: next.replace('<style>\u0000</style>', `<style>${out}</style>`), hash: sha(out) }];
const scriptHashPath = join(root, 'assets', 'home-script.sha256');
const brotli = (s) => brotliCompressSync(Buffer.from(s), { params: { [Z.BROTLI_PARAM_QUALITY]: 11, [Z.BROTLI_PARAM_LGWIN]: 24, [Z.BROTLI_PARAM_SIZE_HINT]: Buffer.byteLength(s) } });
const files = [{ html: htmlPath, hashFile: hashPath, v: variants[0] }];
const scriptHash = sha(js);

if (args.has('--check')) {
  const fresh = (f) => existsSync(f.html) && readFileSync(f.html, 'utf8') === f.v.page && existsSync(f.html + '.br') && existsSync(f.html + '.gz') &&
    brotliDecompressSync(readFileSync(f.html + '.br')).toString() === f.v.page && gunzipSync(readFileSync(f.html + '.gz')).toString() === f.v.page &&
    existsSync(f.hashFile) && readFileSync(f.hashFile, 'utf8').trim() === f.v.hash &&
    existsSync(scriptHashPath) && readFileSync(scriptHashPath, 'utf8').trim() === scriptHash;
  if (!files.every(fresh)) { console.error('home page is stale: run node tools/home_critical.mjs'); process.exit(1); }
  process.exit(0);
}
// old per-scene variants (index-N.html), if any
for (const f of readdirSync(root)) if (/^index-\d+\.html(\.br|\.gz)?$/.test(f)) unlinkSync(join(root, f));
for (const f of readdirSync(join(root, 'assets'))) if (/^home-style-\d+\.sha256$/.test(f)) unlinkSync(join(root, 'assets', f));
// Pre-compressed at the highest levels (nginx brotli_static/gzip_static serve
// these; on-the-fly compression runs at level 5, ~2 KB larger here).
for (const f of files) {
  writeFileSync(f.html, f.v.page);
  writeFileSync(f.html + '.br', brotli(f.v.page));
  writeFileSync(f.html + '.gz', gzipSync(Buffer.from(f.v.page), { level: 9 }));
  writeFileSync(f.hashFile, f.v.hash + '\n');
}
writeFileSync(scriptHashPath, scriptHash + '\n');
console.log(`inline css ${out.length} B, script ${js.length} B, ${Object.values(used).filter(Boolean).length}/${selectors.size} selectors kept; brotli ${brotli(variants[0].page).length} B`);
