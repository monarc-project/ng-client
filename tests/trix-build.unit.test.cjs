const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const prepareTrix = require('../scripts/prepare-trix.cjs');
const source = fs.readFileSync(path.resolve(__dirname, '../node_modules/trix/dist/trix.umd.js'), 'utf8');

test('frontend assembly removes the embedded sanitizer and preserves Trix sanitizer hooks', () => {
    const prepared = prepareTrix(source);
    assert.ok(!prepared.includes('DOMPurify 3.2.7'));
    assert.ok(!prepared.includes('function createDOMPurify'));
    assert.ok(prepared.includes('globalThis.DOMPurify()'));
    assert.ok(prepared.includes('purify.addHook("uponSanitizeAttribute"'));
    assert.ok(prepared.includes('data-trix-serialized-attributes'));
});

test('frontend assembly rejects an unreviewed upstream Trix bundle', () => {
    assert.throws(() => prepareTrix(source + '\n'), /Trix bundle changed/);
});
