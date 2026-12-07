/**
 * Browser graphics exports must work without the Node.js canvas package.
 */
const assert = require('node:assert/strict');
const path = require('node:path');
const { before, after, test } = require('node:test');
const { chromium } = require('@playwright/test');

const modules = path.resolve(__dirname, '../node_modules');
const JSZip = require(path.join(modules, 'jszip'));
let browser;
before(async () => { browser = await chromium.launch({ headless: true }); });
after(async () => { await browser?.close(); });

test('browser canvas exports a chart as PNG and embeds it in PowerPoint', async t => {
    const page = await browser.newPage();
    t.after(() => page.close());
    await page.setContent('<!doctype html><html><body>' +
        '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64">' +
        '<rect width="64" height="64" fill="red"/></svg></body></html>');
    if (process.env.MONARC_FRONTEND_BUNDLE) {
        await page.addScriptTag({ path: process.env.MONARC_FRONTEND_BUNDLE });
    } else {
        for (const library of ['save-svg-as-png/lib/saveSvgAsPng.js', 'pptxgenjs/dist/pptxgen.bundle.js']) {
            await page.addScriptTag({ path: path.join(modules, library) });
        }
    }
    const result = await page.evaluate(async () => {
        const png = await svgAsPngUri(document.querySelector('svg'), { scale: 1 });
        const image = new Image();
        image.src = png;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 64;
        const context = canvas.getContext('2d');
        context.drawImage(image, 0, 0);
        const presentation = new PptxGenJS();
        presentation.addSlide().addImage({ data: png, x: 1, y: 1, w: 1, h: 1 });
        return {
            png,
            pixel: [...context.getImageData(32, 32, 1, 1).data],
            pptx: await presentation.write({ outputType: 'base64' }),
        };
    });
    assert.deepEqual(result.pixel, [255, 0, 0, 255]);
    assert.ok(result.png.startsWith('data:image/png;base64,'));
    const png = Buffer.from(result.png.split(',')[1], 'base64');
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    const archive = await JSZip.loadAsync(result.pptx, { base64: true });
    assert.ok(archive.file('ppt/slides/slide1.xml'));
    const images = archive.file(/^ppt\/media\/.*\.png$/);
    assert.equal(images.length, 1);
    assert.deepEqual(await images[0].async('nodebuffer'), png);
});
