import { cleanGrapesCss } from './grapesCss.js';
import { cleanGrapesHtml } from './grapesPreview.js';

export function joinPortfolioCode(code = {}) {
  return [
    code.html || '',
    code.css ? `<style>\n${code.css}\n</style>` : '',
    code.script ? `<script>\n${code.script}\n</script>` : '',
  ].filter(Boolean).join('\n\n');
}

export function splitPortfolioCode(source) {
  const css = [];
  const script = [];
  const html = String(source || '').replace(/<(style|script)\b([^>]*)>([\s\S]*?)<\/\1\s*>/gi, (_match, tag, attributes, content) => {
    if (tag.toLowerCase() === 'style') css.push(content);
    else if (!/\bsrc\s*=/i.test(attributes)) script.push(content);
    return '';
  });
  return { html, css: css.join('\n'), script: script.join('\n') };
}

function protectHtml(html) {
  return String(html || '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, '');
}

export function preparePortfolioCode(code = {}) {
  return {
    html: cleanGrapesHtml(protectHtml(code.html || '')),
    css: cleanGrapesCss(code.css || ''),
    script: typeof code.script === 'string' ? code.script : '',
  };
}
