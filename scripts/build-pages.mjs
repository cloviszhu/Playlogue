// Builds the offline demo as a static site in dist/pages.
//
// The page is the same workspace the Worker serves, pinned to the in-browser
// demo adapter: synthetic sample study, rule-based planner and synthesis, no
// API, no model calls and no network requests after load. Every module is
// found by following imports from client/bootstrap.js, so the output holds
// exactly the code the page can load.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'dist', 'pages');
const entry = 'client/bootstrap.js';
const importPattern =
  /(?:^|[;\s])(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)|^import\s*['"]([^'"]+)['"]/gm;

/** Every local module reachable from `start`, as paths relative to the repo root. */
function moduleGraph(start) {
  const seen = new Set();
  const queue = [start];
  while (queue.length) {
    const file = queue.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    const source = fs.readFileSync(path.join(root, file), 'utf8');
    for (const m of source.matchAll(importPattern)) {
      const spec = m[1] || m[2] || m[3];
      if (!spec.startsWith('.'))
        throw new Error(`${file} imports "${spec}"; the static demo only ships relative modules.`);
      const target = path.posix.normalize(path.posix.join(path.posix.dirname(file), spec));
      if (!/^(client|shared)\//.test(target))
        throw new Error(`${file} imports ${target}, outside client/ and shared/.`);
      queue.push(target);
    }
  }
  return [...seen].sort();
}

const modules = moduleGraph(entry);
const files = [...modules, 'client/styles.css'];

const index = fs
  .readFileSync(path.join(root, 'index.html'), 'utf8')
  .replace('href="/client/styles.css"', 'href="client/styles.css"')
  .replace('src="/client/bootstrap.js"', 'src="client/bootstrap.js"')
  .replace(
    '<meta name="viewport"',
    '<meta name="playlogue-build" content="static-demo"><meta name="viewport"',
  )
  .replace(
    /<meta name="description" content="[^"]*">/,
    '<meta name="description" content="Playlogue offline demo: eight synthetic game UX interviews, rule-based follow-ups and findings traced to exact answer revisions. Runs entirely in your browser.">',
  );
for (const marker of ['playlogue-build', 'href="client/styles.css"', 'src="client/bootstrap.js"'])
  if (!index.includes(marker))
    throw new Error(`index.html no longer matches the build (${marker}).`);

fs.rmSync(out, { recursive: true, force: true });
for (const file of files) {
  const target = path.join(out, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(path.join(root, file), target);
}
fs.writeFileSync(path.join(out, 'index.html'), index);
// Serve files as they are; GitHub Pages would otherwise run Jekyll over them.
fs.writeFileSync(path.join(out, '.nojekyll'), '');

const bytes = files.reduce((n, f) => n + fs.statSync(path.join(root, f)).size, 0);
console.log(
  `Static demo: ${files.length + 1} files, ${(bytes / 1024).toFixed(0)} KiB -> dist/pages`,
);
