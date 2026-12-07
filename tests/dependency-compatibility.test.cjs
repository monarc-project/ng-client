/** Browser checks for the dependency APIs used by MONARC. Build the frontend first. */
const assert = require('node:assert/strict');
const path = require('node:path');
const { before, after, test } = require('node:test');
const { chromium } = require('@playwright/test');

const root = path.resolve(__dirname, '..');
const bundle = process.env.MONARC_FRONTEND_BUNDLE ||
    path.resolve(root, '../MonarcAppFO/public/js/angular-common-libs.js');
let browser;
before(async () => { browser = await chromium.launch({ headless: true }); });
after(async () => { await browser?.close(); });

async function environment(t) {
    const page = await browser.newPage({ timezoneId: 'Europe/Luxembourg' });
    t.after(() => page.close());
    await page.route('http://monarc.test/**', route => route.fulfill({
        contentType: 'text/html', body: '<!doctype html><html><body></body></html>',
    }));
    await page.goto('http://monarc.test/');
    await page.addScriptTag({ path: bundle });
    return page;
}

test('the configured Material date parser and formatter preserve valid dates and reject invalid ones', async t => {
    const page = await environment(t);
    await page.evaluate(() => angular.module('AnrModule', []));
    await page.addScriptTag({ path: path.join(root, 'src/ClientApp.js') });
    const result = await page.evaluate(() => {
        const app = angular.module('ClientApp');
        // Exercise the real application configuration without unrelated startup services or routing.
        app._runBlocks.length = 0;
        app.config(['$urlRouterProvider', provider => provider.deferIntercept()]);
        const locale = angular.bootstrap(document.body, ['ClientApp']).get('$mdDateLocale');
        return {
            roundTrips: ['29/02/2024', '31/03/2026', '25/10/2026', '30/11/2026'].map(
                value => locale.formatDate(locale.parseDate(value))),
            invalid: ['29/02/2025', '31/04/2026', '2026-11-30', ''].map(
                value => Number.isNaN(locale.parseDate(value).getTime())),
            empty: locale.formatDate(new Date(NaN)),
            storedDate: moment(locale.parseDate('30/11/2026')).format('YYYY-MM-DD'),
        };
    });
    assert.deepEqual(result.roundTrips, ['29/02/2024', '31/03/2026', '25/10/2026', '30/11/2026']);
    assert.deepEqual(result.invalid, [true, true, true, true]);
    assert.equal(result.empty, '');
    assert.equal(result.storedDate, '2026-11-30');
});

test('ConfigService loads language settings and encrypts the app version with the shipped Forge bundle', async t => {
    const page = await environment(t);
    await page.evaluate(() => angular.module('ClientApp', []).value('$http', {
        get: () => Promise.resolve({ data: {
            appVersion: '2.14.3', languages: { 1: 'French', 2: 'English' },
            defaultLanguageIndex: 1, checkVersion: true,
        } }),
    }));
    await page.addScriptTag({ path: path.join(root, 'src/ConfigService.js') });
    const result = await page.evaluate(async () => {
        const service = angular.injector(['ng', 'ClientApp']).get('ConfigService');
        await new Promise(resolve => service.loadConfig(resolve));
        const encrypted = service.getEncryptedVersion();
        return {
            loaded: service.isLoaded(), version: service.getVersion(),
            language: service.getLanguage(1).code,
            ciphertextBytes: forge.util.decode64(decodeURIComponent(encrypted)).length,
            checkVersion: service.getCheckVersion(),
        };
    });
    assert.deepEqual(result, {
        loaded: true, version: '2.14.3', language: 'fr', ciphertextBytes: 512, checkVersion: true,
    });
});

test('the Angular Trix editor preserves formatting and synchronizes edits after sanitizing pasted HTML', async t => {
    const page = await environment(t);
    await page.evaluate(() => {
        angular.module('EditorFixture', ['angularTrix']);
        const injector = angular.bootstrap(document.body, ['EditorFixture']);
        const scope = injector.get('$rootScope');
        scope.content = '<div><strong>Translated content</strong> <a href="https://example.com/">Link</a>' +
            '<script>window.injected = true;</script><img src="invalid" onerror="window.injected = true"></div>';
        const editor = injector.get('$compile')('<trix-editor angular-trix ng-model="content"></trix-editor>')(scope);
        angular.element(document.body).append(editor);
        scope.$digest();
        window.editorScope = scope;
    });
    await page.waitForFunction(() => document.querySelector('trix-editor').editor);
    assert.equal(await page.locator('trix-editor strong').textContent(), 'Translated content');
    assert.equal(await page.locator('trix-editor a').getAttribute('href'), 'https://example.com/');
    assert.equal(await page.locator('trix-editor script, trix-editor [onerror]').count(), 0);
    assert.equal(await page.evaluate(() => Boolean(window.injected)), false);
    await page.evaluate(() => {
        const editor = document.querySelector('trix-editor').editor;
        editor.setSelectedRange(editor.getDocument().getLength() - 1);
        editor.insertString('\nUpdated content');
    });
    await page.waitForFunction(() => editorScope.content.includes('Updated content'));
});

test('shared charts retain data callbacks, tooltips, drill-down and zoom with the shipped D3 bundle', async t => {
    const page = await environment(t);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.evaluate(() => {
        document.body.innerHTML = '<div id="bar"></div><div id="donut"></div><div id="line"></div>';
        angular.module('AnrModule', []).value('gettextCatalog', { getString: text => text });
    });
    for (const service of ['HorizontalBarChartService', 'DonutChartService', 'LineChartService']) {
        await page.addScriptTag({ path: path.resolve(root, '../ng-anr/src/Charts', service + '.js') });
    }
    await page.evaluate(() => {
        const services = angular.injector(['ng', 'AnrModule']);
        window.chartClicks = [];
        services.get('HorizontalBarChartService').draw('#bar', [{ category: 'Risks', value: 10 }], {
            onClickFunction: data => chartClicks.push(data.category),
        });
        services.get('DonutChartService').draw('#donut', [
            { category: 'Group A', series: [{ category: 'Child A', value: 2 }] },
            { category: 'Group B', value: 3 },
        ]);
        services.get('LineChartService').draw('#line', [{ category: 'Group', series: [{
            category: 'Risks', series: [{ date: '2026-01-01', value: 1 }, { date: '2026-02-01', value: 2 }],
        }] }], { width: 700 });
    });
    await page.locator('#bar g.category').dispatchEvent('click');
    assert.deepEqual(await page.evaluate(() => chartClicks), ['Risks']);
    await page.locator('#donut path').first().dispatchEvent('mousemove');
    assert.match(await page.locator('.tooltipdonut').textContent(), /Group A/);
    await page.locator('#donut path').first().dispatchEvent('click');
    assert.equal(await page.locator('#donut path').count(), 1);
    assert.match(await page.locator('#donut').textContent(), /Go back/);
    await page.locator('#line circle.point').first().dispatchEvent('mouseover', { clientX: 100, clientY: 100 });
    assert.match(await page.locator('.tooltipline').textContent(), /Value : 1\.00/);
    const beforeZoom = await page.locator('#line path.line').getAttribute('d');
    await page.locator('#line svg > g > rect').first().dispatchEvent('wheel', {
        deltaY: -100, clientX: 100, clientY: 100,
    });
    await page.waitForFunction(previous => document.querySelector('#line path.line').getAttribute('d') !== previous, beforeZoom);
    assert.deepEqual(errors, []);
});
