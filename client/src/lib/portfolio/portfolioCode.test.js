import assert from 'node:assert/strict';
import test from 'node:test';
import { joinPortfolioCode, splitPortfolioCode } from './portfolioCode.js';

test('splits one code field into HTML, CSS, and inline JavaScript', () => {
  const code = splitPortfolioCode('<main>Olá</main><style>main { color: red; }</style><script>window.ready = true;</script>');

  assert.equal(code.html, '<main>Olá</main>');
  assert.equal(code.css, 'main { color: red; }');
  assert.equal(code.script, 'window.ready = true;');
});

test('does not import external scripts from the combined code field', () => {
  const code = splitPortfolioCode('<script src="https://example.com/app.js"></script><p>Seguro</p>');

  assert.equal(code.html, '<p>Seguro</p>');
  assert.equal(code.script, '');
});

test('formats existing separate code fields into the combined editor format', () => {
  assert.equal(joinPortfolioCode({ html: '<p>Oi</p>', css: 'p { color: blue; }', script: 'window.ready = true;' }),
    '<p>Oi</p>\n\n<style>\np { color: blue; }\n</style>\n\n<script>\nwindow.ready = true;\n</script>');
});
