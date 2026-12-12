import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classify, pageFile, route } from './pages.mjs';
const metadata = { title: 'Guide', summary: 'A guide.', kind: 'guide', audience: ['developer'], quality: 'unverified', tags: ['docs'] };
const rules = { rules: [{ pattern: '^guide.md$', group: 'Guides' }], metadata: { 'guide.md': metadata } };
test('requires exactly one path group', () => {
  assert.throws(() => classify('missing.md', '', rules), /exactly one/);
  assert.throws(() => classify('guide.md', '', { ...rules, rules: [...rules.rules, ...rules.rules] }), /exactly one/);
});
test('file keys override declarations and maintainer audience changes grouping', () => {
  assert.equal(classify('guide.md', '---\ntitle: New title\n---\n', rules).title, 'New title');
  const maintainer = { rules: [{ pattern: '^guide.md$', group: 'Maintainers' }], metadata: { 'guide.md': { ...metadata, audience: ['maintainer'] } } };
  assert.equal(classify('guide.md', '', maintainer).group, 'Maintainers');
  assert.throws(() => classify('guide.md', '', { ...maintainer, rules: rules.rules }), /differs/);
});
test('missing core is undeclared, invalid values and source dates fail', () => {
  assert.equal(classify('guide.md', '', { ...rules, metadata: {} }).quality, 'undeclared');
  for (const header of ['kind: invented', 'quality: tested-maybe', 'audience: [invented]', 'updated: 2026-12-12']) {
    assert.throws(() => classify('guide.md', `---\n${header}\n---\n`, rules));
  }
});
test('README and hidden paths remain routable', () => {
  assert.equal(route('README.md'), '/');
  assert.equal(route('apps/play/README.md'), '/apps/play/');
  assert.equal(pageFile('apps/maps/.impeccable/surface.md'), 'apps/maps/_impeccable/surface.md');
});
