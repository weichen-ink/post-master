const esbuild = require('esbuild');
const options = require('./build-config.cjs');

function build() {
  esbuild.buildSync(options);
  console.log('[build] Built Obsidian CommonJS entry: main.js');
}

if (require.main === module) build();
module.exports = { build };
