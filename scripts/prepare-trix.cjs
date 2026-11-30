const { createHash } = require('node:crypto');

// Trix 2.1.18 publishes a browser bundle containing DOMPurify 3.2.7, but not
// the complete editor source tree. Keep the editor code and its sanitizer hooks;
// replace only the embedded DOMPurify module during frontend assembly.
// Reinspect this transformation when upgrading Trix instead of accepting new code silently.
const trixBundleHash = '6c36af5cc8cffe9ecd1926666be1014b47b4c7cfc5ec72e6258724cb30d5256b';
const startMarker = '  /*! @license DOMPurify 3.2.7 |';
const endMarker = '  var purify = createDOMPurify();';

module.exports = function prepareTrix(source) {
    if (createHash('sha256').update(source).digest('hex') !== trixBundleHash) {
        throw new Error('Trix bundle changed: review the DOMPurify replacement before building.');
    }
    const expectedVersion = require('../package.json').dependencies.dompurify;
    const installedVersion = require('../node_modules/dompurify/package.json').version;
    if (installedVersion !== expectedVersion) {
        throw new Error('DOMPurify does not match package.json; run npm ci before building.');
    }
    const start = source.indexOf(startMarker);
    const end = source.indexOf(endMarker, start);
    if (start < 0 || end < 0) {
        throw new Error('Cannot identify the embedded Trix sanitizer.');
    }
    // A separate instance preserves Trix's private hooks/configuration without
    // modifying the global DOMPurify instance used by any other consumer.
    const replacement = `  var purify = globalThis.DOMPurify();
  if (purify.version !== ${JSON.stringify(expectedVersion)}) {
    throw new Error("Trix requires the assembled DOMPurify version.");
  }`;
    return source.slice(0, start) + replacement + source.slice(end + endMarker.length);
};
