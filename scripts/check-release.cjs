// The release version is bumped after review. Editors suggest this example.
const { version } = require('../package.json');
const { agentic } = require('../schema/agentic.v0.1.json').properties;
if (agentic.examples[0] !== version) {
  throw new Error(`Expected the agentic example to match the npm release ${version}`);
}
