'use strict';

const fs = require('fs');
const path = require('path');

const ROOT_DIR = __dirname;
const OUTPUT_FILE = path.join(ROOT_DIR, 'production.html');
const HOSTING_OUTPUT_FILE = path.join(ROOT_DIR, 'public', 'index.html');

function escapeInlineTag(content, tagName) {
  const re = new RegExp(`</${tagName}`, 'gi');
  return content.replace(re, `<\\/${tagName}`);
}

function buildProductionHtml() {
  const indexHtml = fs.readFileSync(path.join(ROOT_DIR, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT_DIR, 'styles.css'), 'utf8').trim();
  const scriptFiles = [
    'charges-config.js',
    'calculator.js',
    'firebase-db.js',
    'app.js',
  ];

  let out = indexHtml;

  const styleTagMarker = '<link rel="stylesheet" href="styles.css" />';
  if (!out.includes(styleTagMarker)) {
    throw new Error('Could not find styles.css link tag in index.html');
  }
  out = out.replace(
    styleTagMarker,
    () => `<style>\n${escapeInlineTag(css, 'style')}\n  </style>`
  );

  for (const file of scriptFiles) {
    const scriptMarker = `<script src="${file}"></script>`;
    if (!out.includes(scriptMarker)) {
      throw new Error(`Could not find script tag for ${file} in index.html`);
    }
    const source = fs.readFileSync(path.join(ROOT_DIR, file), 'utf8').trim();
    out = out.replace(
      scriptMarker,
      () => `<script>\n${escapeInlineTag(source, 'script')}\n  </script>`
    );
  }

  return out;
}

if (require.main === module) {
  const html = buildProductionHtml();
  fs.writeFileSync(OUTPUT_FILE, html, 'utf8');
  fs.mkdirSync(path.dirname(HOSTING_OUTPUT_FILE), { recursive: true });
  fs.writeFileSync(HOSTING_OUTPUT_FILE, html, 'utf8');
  console.log(`Built ${path.basename(OUTPUT_FILE)} and public/index.html (${Buffer.byteLength(html, 'utf8')} bytes)`);
}

module.exports = {
  buildProductionHtml,
  OUTPUT_FILE,
  HOSTING_OUTPUT_FILE,
};
