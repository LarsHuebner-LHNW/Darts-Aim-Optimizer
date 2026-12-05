// SPDX-License-Identifier: MPL-2.0
// Package the offline application, including the code used by the search worker.
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, 'src', name), 'utf8');

function script(name, id) {
  const source = read(name);
  if (/<\/script/i.test(source)) throw new Error('Unescaped script ending in ' + name);
  return '<script id="' + id + '">\n' + source + '\n</script>';
}

function buildPage() {
  const scripts = [
    script('model.js', 'model-source'),
    script('fit.js', 'fit-source'),
    script('visit.js', 'visit-source'),
    script('checkout.js', 'checkout-source'),
    '<script type="application/json" id="preset-data">' +
      JSON.stringify(JSON.parse(read('presets.json'))) + '</script>',
    '<script type="text/plain" id="rank-source">\n' + read('rank.js') + '\n</script>',
    script('board.js', 'board-source'),
    script('recording.js', 'recording-source'),
    script('autodarts.js', 'autodarts-source'),
    script('jobs.js', 'jobs-source'),
    script('checkout-ui.js', 'checkout-ui-source'),
    script('comparison.js', 'comparison-source'),
    script('practice.js', 'practice-source'),
    script('app.js', 'app-source')
  ].join('\n');
  let template = read('template.html');
  for (const fragment of ['comparison', 'practice', 'checkout']) {
    const marker = '<!--' + fragment.toUpperCase() + '-->';
    if (!template.includes(marker)) throw new Error('Missing template marker ' + marker);
    template = template.replace(marker, () => read(fragment + '.html'));
  }
  const license = fs.readFileSync(path.join(root, 'LICENSE'), 'utf8');
  for (const marker of ['<!--STYLE-->', '<!--SCRIPTS-->', '<!--LICENSE-->']) {
    if (!template.includes(marker)) throw new Error('Missing template marker ' + marker);
  }
  return template.replace('<!--STYLE-->', () => '<style>\n' + read('style.css') + '\n' + read('comparison.css') + '\n</style>')
    .replace('<!--LICENSE-->', () => license.replaceAll('&', '&amp;').replaceAll('<', '&lt;'))
    .replace('<!--SCRIPTS-->', () => scripts);
}

module.exports = buildPage;
if (require.main === module) {
  const output = path.join(root, 'index.html');
  const html = buildPage();
  if (process.argv.includes('--check')) {
    if (fs.readFileSync(output, 'utf8') !== html) {
      throw new Error('index.html differs from its sources. Run node scripts/build.cjs.');
    }
  } else {
    fs.writeFileSync(output, html);
  }
}
