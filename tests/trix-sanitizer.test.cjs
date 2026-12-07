const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { before, after, test } = require('node:test');
const { chromium } = require('@playwright/test');

const root = path.resolve(__dirname, '..');
const expectedVersion = require('../package.json').dependencies.dompurify;
const bundle = process.env.MONARC_FRONTEND_BUNDLE ||
    path.resolve(root, '../MonarcAppFO/public/js/angular-common-libs.js');
const editors = ['edit.evalcontext.html', 'trends.evalcontext.html', 'deliverable.evalcontext.html'].map(name => {
    const template = fs.readFileSync(path.resolve(root, '../ng-anr/views', name), 'utf8');
    return template.match(/<trix-editor\b[\s\S]*?<\/trix-editor>/)[0];
}).join('\n');
let browser;
before(async () => { browser = await chromium.launch({ headless: true }); });
after(async () => { await browser?.close(); });

for (const filename of [bundle, bundle.replace(/\.js$/, '.min.js')]) {
    test(`${path.basename(filename)} uses patched DOMPurify in all three analysis editors`, async t => {
        const content = fs.readFileSync(filename, 'utf8');
        assert.ok(!content.includes('DOMPurify 3.2.7'));
        assert.ok(!content.includes('function createDOMPurify'));
        const page = await browser.newPage();
        t.after(() => page.close());
        await page.setContent('<!doctype html><html><body></body></html>');
        await page.evaluate(() => {
            window.sanitizerTrace = { instances: [], calls: [] };
            let current;
            Object.defineProperty(window, 'DOMPurify', {
                configurable: true,
                get: () => current,
                set: factory => {
                    current = new Proxy(factory, {
                        apply(target, receiver, args) {
                            const instance = Reflect.apply(target, receiver, args);
                            sanitizerTrace.instances.push(instance.version);
                            const sanitize = instance.sanitize;
                            instance.sanitize = function (...values) {
                                sanitizerTrace.calls.push(instance.version);
                                return Reflect.apply(sanitize, this, values);
                            };
                            return instance;
                        },
                    });
                },
            });
        });
        await page.addScriptTag({ path: filename });
        await page.evaluate(editors => {
            const dirty = '<div><strong>Safe formatting</strong><a href="https://example.com/">Safe link</a>' +
                '<a href="java&#10;script:window.injected=true">Unsafe link</a>' +
                '<img src="invalid" onerror="window.injected=true"><script>window.injected=true</script>' +
                '<div data-trix-serialized-attributes=\'{"onmouseover":"window.injected=true"}\'>Text</div></div>';
            angular.module('EditorFixture', ['angularTrix']);
            const injector = angular.bootstrap(document.body, ['EditorFixture']);
            const scope = injector.get('$rootScope');
            scope.context = { text: dirty };
            scope.anr = { synthThreat: dirty };
            scope.deliverable = { summaryEvalRisk: dirty };
            scope.trixInitialize = () => {};
            const element = injector.get('$compile')(`<div>${editors}</div>`)(scope);
            angular.element(document.body).append(element);
            scope.$digest();
            window.editorScope = scope;
            // Check Trix's private attribute hook without changing global sanitizer behavior.
            window.sanitizedAttributes = Trix.HTMLSanitizer.sanitize(dirty).getHTML();
        }, editors);
        await page.waitForFunction(() => [...document.querySelectorAll('trix-editor')].every(element => element.editor));
        const fields = page.locator('trix-editor');
        assert.equal(await fields.count(), 3);
        for (let index = 0; index < 3; index++) {
            const editor = fields.nth(index);
            assert.equal(await editor.locator('strong').textContent(), 'Safe formatting');
            assert.equal(await editor.locator('a').first().getAttribute('href'), 'https://example.com/');
            assert.equal(await editor.locator('script, [onerror], [onmouseover], [href^="javascript:"]').count(), 0);
            await editor.evaluate(element => element.editor.insertString('Saved edit'));
        }
        await page.waitForFunction(() => [editorScope.context.text, editorScope.anr.synthThreat,
            editorScope.deliverable.summaryEvalRisk].every(value => value.includes('Saved edit')));
        const result = await page.evaluate(() => ({
            ...sanitizerTrace,
            globalVersion: DOMPurify.version,
            injected: Boolean(window.injected),
            sanitizedAttributes,
            globalKeepsDataAttributes: DOMPurify.sanitize('<div data-trix-serialized-attributes="{}">Text</div>'),
        }));
        assert.deepEqual(result.instances, [expectedVersion]);
        assert.ok(result.calls.length >= 3);
        assert.ok(result.calls.every(version => version === expectedVersion));
        assert.equal(result.globalVersion, expectedVersion);
        assert.equal(result.injected, false);
        assert.ok(!result.sanitizedAttributes.includes('data-trix-serialized-attributes'));
        assert.ok(result.globalKeepsDataAttributes.includes('data-trix-serialized-attributes'));
    });
}
