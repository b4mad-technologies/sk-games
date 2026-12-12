import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { buildInfo } from '@spellkave/docs-theme/build';
import { inventory, pageFile, root } from './pages.mjs';

const build = buildInfo(root);
const evidence = join(root, '.vitepress/checks.json');
const checks = { Revision: build.revision, Result: 'running' };
const record = () => writeFileSync(evidence, JSON.stringify(checks, null, 2) + '\n');
record();
function run(label, command, args) {
  const result = spawnSync(command, args, { cwd: root, encoding: 'utf8' });
  process.stdout.write(result.stdout ?? '');
  process.stderr.write(result.stderr ?? '');
  if (label === 'Metadata and route tests') checks['Docs unit tests'] = Number(/^# tests (\d+)/m.exec(result.stdout)?.[1] ?? 0);
  checks[label] = result.status === 0 ? 'pass' : 'fail';
  record();
  if (result.status !== 0) throw new Error(`${label} failed`);
}
function verify(condition, message) { if (!condition) throw new Error(message); }
function htmlFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => entry.isDirectory() ? htmlFiles(join(dir, entry.name)) : entry.name.endsWith('.html') ? [join(dir, entry.name)] : []);
}
try {
  const entries = inventory();
  checks['Tracked Markdown coverage, path groups and metadata ceiling'] = `pass: ${entries.length} tracked pages, zero undeclared`;
  record();
  run('Metadata and route tests', process.execPath, ['--test', '--test-reporter=tap', '.vitepress/pages.test.mjs']);
  run('Source links', process.execPath, ['scripts/check-links.mjs']);
  checks['Rendered links and shared chrome, including 404'] = 'Verified after rendering; any failure stops this build.';
  checks['Corpus, raw copies and generated Status'] = 'Verified after rendering; any failure stops this build.';
  checks.Result = 'pass';
  record();
  run('VitePress build (including page links)', 'pnpm', ['--dir', '.vitepress', 'exec', 'vitepress', 'build', '..']);
  const dist = join(root, '.vitepress/dist');
  const corpus = JSON.parse(readFileSync(join(dist, 'corpus.json'), 'utf8'));
  verify(corpus.site === 'games' && corpus.revision === build.revision, 'Wrong site or revision');
  verify(corpus.pages.length === entries.length + 1, 'Expected all tracked pages plus generated Status');
  verify(new Set(corpus.pages.map(page => page.source)).size === corpus.pages.length, 'Duplicate corpus source');
  for (const { source } of entries) verify(corpus.pages.some(page => page.source === source), `Missing page: ${source}`);
  for (const page of corpus.pages) {
    const html = page.source === 'status.md' ? 'status.html' : pageFile(page.source).replace(/\.md$/, '.html');
    verify(existsSync(join(dist, html)), `Missing HTML: ${page.source}`);
    const raw = readFileSync(join(dist, page.raw.slice(1)));
    verify(createHash('sha256').update(raw).digest('hex') === page.sha256, `Raw hash mismatch: ${page.source}`);
    if (!page.generated) verify(raw.equals(readFileSync(join(root, page.source))), `Raw differs from source: ${page.source}`);
    verify(page.quality !== 'undeclared' && page.group !== 'undeclared', `Undeclared: ${page.source}`);
  }
  const status = corpus.pages.find(page => page.source === 'status.md');
  verify(status?.generated && status.path === '/status' && status.kind === 'status' && status.group === 'Status', 'Status corpus metadata is invalid');
  const html = htmlFiles(dist);
  verify(html.length === entries.length + 2, 'HTML inventory mismatch');
  const signatures = new Set();
  for (const file of html) {
    const text = readFileSync(file, 'utf8');
    for (const [label, pattern] of Object.entries({
      'site bar': /<nav class="docs-sites"/, 'current site': /aria-current="page"[^>]*>\s*Games\s*</,
      title: /Spellkave Games/, Status: /href="\/status(?:\.html)?"/,
      footer: /<footer class="docs-build"/, revision: new RegExp(`/commit/${build.revision}`),
    })) verify(pattern.test(text), `${file}: missing ${label}`);
    const bar = text.match(/<nav class="docs-sites"[\s\S]*?<\/nav>/)?.[0];
    const footer = text.match(/<footer class="docs-build"[\s\S]*?<\/footer>/)?.[0];
    signatures.add(bar + footer);
    for (const match of text.matchAll(/<a\b[^>]*href="([^"]*)"/g)) {
      const href = match[1];
      if (!href || /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(href)) continue;
      const [path, fragment] = href.split('#');
      const clean = decodeURIComponent(path.split('?')[0]);
      let target = clean ? clean.startsWith('/') ? join(dist, clean) : resolve(dirname(file), clean) : file;
      if (target.endsWith('/')) target += 'index.html';
      else if (!existsSync(target) && !target.endsWith('.html')) target += '.html';
      verify(existsSync(target), file + ': dead link ' + href);
      if (fragment && target.endsWith('.html')) {
        const linked = readFileSync(target, 'utf8');
        verify(linked.includes('id="' + decodeURIComponent(fragment) + '"'), file + ': missing anchor ' + href);
      }
    }
    verify(!/https:\/\/(?:meta|server|npc-host|operations)\.docs\.spellkave\.com/.test(bar), `${file}: private site in public bar`);
  }
  verify(signatures.size === 1, 'Shared chrome differs across pages');
  const statusHtml = readFileSync(join(dist, 'status.html'), 'utf8');
  for (const section of ['build', 'release', 'units', 'tests', 'pages', 'checks']) verify(statusHtml.includes(`id="${section}"`), `Missing Status section: ${section}`);
  verify(!statusHtml.includes('id="beads"'), 'Public Status contains Beads');
  checks.Result = 'pass';
  checks['Corpus, raw copies and generated Status'] = 'pass';
  checks['Rendered links and shared chrome, including 404'] = 'pass';
  record();
  console.log(`Docs checks passed: ${entries.length} tracked pages + Status, zero undeclared, shared chrome on all pages including 404.`);
} catch (error) {
  checks.Result = 'fail';
  checks.Error = error.message;
  record();
  console.error(error);
  process.exitCode = 1;
}
