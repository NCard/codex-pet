const { test } = require('node:test');
const assert = require('node:assert/strict');

const { buildSearchRegex, testSearchMatch } = require('../src/utils/search_matcher');

test('search_matcher supports caseSensitive, wholeWord, and regex modes safely', () => {
  // Default: case-insensitive substring
  assert.equal(testSearchMatch('Hello World', 'hello'), true);
  assert.equal(testSearchMatch('Hello World', 'ell'), true);

  // Case sensitive (Aa)
  assert.equal(testSearchMatch('Hello World', 'hello', { caseSensitive: true }), false);
  assert.equal(testSearchMatch('Hello World', 'Hello', { caseSensitive: true }), true);

  // Whole word
  assert.equal(testSearchMatch('catalog cat', 'cat', { wholeWord: true }), true);
  assert.equal(testSearchMatch('catalog', 'cat', { wholeWord: true }), false);

  // Regex (.*)
  assert.equal(testSearchMatch('error 404 found', '40[0-9]', { useRegex: true }), true);
  assert.equal(testSearchMatch('error 500 found', '40[0-9]', { useRegex: true }), false);

  // Invalid regex fails gracefully without throwing
  const bad = buildSearchRegex('[unclosed', { useRegex: true });
  assert.equal(bad.regex, null);
  assert.ok(bad.error);
  assert.equal(testSearchMatch('anything', '[unclosed', { useRegex: true }), false);
});
