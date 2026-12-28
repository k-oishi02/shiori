import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC_DIR = path.join(ROOT, 'src');
const LAYER_DECL = '@layer reset, legacy, tokens, base, components, expressive, themes, utilities;';

const CSS_FILES = [
  'participant-v2.css',
  'recap.css',
  'enhancements.css',
  'discussion.css',
  'admin.css',
  'theme-v31.css',
  'design-v31.css',
  'admin-v2.css',
  'expressive-v32.css',
];

function checkBalancedBraces(css, label) {
  let depth = 0;
  let i = 0;
  while (i < css.length) {
    if (css[i] === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2);
      assert.notEqual(end, -1, `Unclosed CSS comment in ${label}`);
      i = end + 2;
      continue;
    }
    if (css[i] === '"' || css[i] === "'") {
      const q = css[i++];
      while (i < css.length) {
        if (css[i] === '\\') { i += 2; continue; }
        if (css[i] === q) { i++; break; }
        i++;
      }
      continue;
    }
    if (css[i] === '{') depth++;
    else if (css[i] === '}') {
      depth--;
      assert.ok(depth >= 0, `Unexpected closing brace in ${label} at offset ${i}`);
    }
    i++;
  }
  assert.equal(depth, 0, `Unbalanced braces in ${label}: final depth=${depth}`);
}

describe('CSS Cascade Layers & Semantic Token Architecture', () => {
  it('declares unified @layer order and has balanced braces across all src/*.css files', () => {
    for (const file of CSS_FILES) {
      const css = fs.readFileSync(path.join(SRC_DIR, file), 'utf8');
      checkBalancedBraces(css, `src/${file}`);
      assert.ok(
        css.startsWith(LAYER_DECL),
        `src/${file} must start with "${LAYER_DECL}"`,
      );
    }
  });

  it('declares unified @layer order in index.html inline <style> and wraps * reset in @layer reset', () => {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    const styleMatch = html.match(/<style>([\s\S]*?)<\/style>/);
    assert.ok(styleMatch, 'index.html must contain inline <style>');
    const style = styleMatch[1];
    checkBalancedBraces(style, 'index.html <style>');
    assert.ok(style.includes(LAYER_DECL), 'index.html inline <style> must declare unified @layer order');
    assert.match(style, /@layer\s+reset\s*\{[\s\S]*?\*\s*\{[^}]*margin:\s*0;\s*padding:\s*0;[\s\S]*?\}/, '* reset must live inside @layer reset');
    assert.match(style, /@layer\s+utilities\s*\{[\s\S]*?\.j-tab-panel\s*\{[\s\S]*?display:\s*none\s*!important;/, '.j-tab-panel visibility guard must live inside @layer utilities');
  });

  it('eliminates cascade-war !important declarations across src/*.css', () => {
    let total = 0;
    for (const file of CSS_FILES) {
      const css = fs.readFileSync(path.join(SRC_DIR, file), 'utf8');
      const count = (css.match(/!important/gi) || []).length;
      total += count;
      if (file !== 'expressive-v32.css') {
        assert.equal(count, 0, `src/${file} must have 0 !important declarations (got ${count})`);
      }
    }
    assert.ok(total <= 25, `Total !important across src/*.css must be <= 25 (got ${total})`);
  });

  it('defines light-surface and dark-ink tokens for all 5 atmospheres in @layer themes', () => {
    const css = fs.readFileSync(path.join(SRC_DIR, 'expressive-v32.css'), 'utf8');
    const themesMatch = css.match(/@layer\s+themes\s*\{([\s\S]*?)\r?\n\}\s*\r?\n\s*@layer\s+utilities/);
    assert.ok(themesMatch, 'expressive-v32.css must define @layer themes before @layer utilities');
    const themesBlock = themesMatch[1];
    for (const atm of ['autumn', 'ocean', 'islands', 'night', 'classic']) {
      const blockMatch = themesBlock.match(new RegExp(`html\\[data-shiori-atmosphere="${atm}"\\]\\s*\\{([^}]*)\\}`));
      assert.ok(blockMatch, `@layer themes must configure atmosphere "${atm}"`);
      const body = blockMatch[1];
      assert.match(body, /--sh-surface:\s*#ffffff/i, `"${atm}" must use light --sh-surface`);
      const inkMatch = body.match(/--sh-ink:\s*(#[0-9a-fA-F]{6})/);
      assert.ok(inkMatch, `"${atm}" must define hex --sh-ink`);
      assert.notEqual(inkMatch[1].toLowerCase(), '#f8fafc', `"${atm}" must not use light ink #f8fafc`);
      assert.notEqual(inkMatch[1].toLowerCase(), '#ffffff', `"${atm}" must not use white ink #ffffff`);
    }
  });

  it('uses semantic glass surface tokens instead of hardcoded white glass card backgrounds in expressive-v32.css', () => {
    const css = fs.readFileSync(path.join(SRC_DIR, 'expressive-v32.css'), 'utf8');
    const expressiveMatch = css.match(/@layer\s+expressive\s*\{([\s\S]*?)\r?\n\}\s*\r?\n\s*@layer\s+themes/);
    assert.ok(expressiveMatch, 'expressive-v32.css must wrap main styles in @layer expressive');
    assert.doesNotMatch(
      expressiveMatch[1],
      /(?:background(?:-color)?|border(?:-color)?|--talk-card)\s*:[^;]*rgba\(\s*255\s*,\s*255\s*,\s*255\s*,\s*0?\.[789]/,
      '@layer expressive must not contain hardcoded rgba(255,255,255,0.7-0.9*) glass backgrounds or borders',
    );
  });

  it('defines semantic glass, input, and glass-border tokens for both light and dark modes in theme-v31.css', () => {
    const css = fs.readFileSync(path.join(SRC_DIR, 'theme-v31.css'), 'utf8');
    const required = [
      '--sh-surface-glass',
      '--sh-surface-glass-strong',
      '--sh-surface-glass-soft',
      '--sh-input-bg',
      '--sh-border-glass',
    ];
    const rootBlock = css.match(/:root\s*\{([^}]*)\}/)?.[1] || '';
    const darkAttrBlock = css.match(/html\[data-trip-theme="dark"\]\s*\{([^}]*)\}/)?.[1] || '';
    const darkMediaBlock = css.match(/@media\s*\(prefers-color-scheme:\s*dark\)\s*\{[\s\S]*?\{([^}]*)\}/)?.[1] || '';
    for (const token of required) {
      assert.ok(rootBlock.includes(`${token}:`), `:root must define ${token}`);
      assert.ok(darkAttrBlock.includes(`${token}:`), `html[data-trip-theme="dark"] must define ${token}`);
      assert.ok(darkMediaBlock.includes(`${token}:`), `@media (prefers-color-scheme: dark) must define ${token}`);
    }
  });

  it('places recap.css @media print light token overrides in @layer themes and keeps dark primary button contrast >= 4.5:1', () => {
    const recapCss = fs.readFileSync(path.join(SRC_DIR, 'recap.css'), 'utf8');
    assert.match(recapCss, /@layer\s+themes\s*\{[\s\S]*?@media\s+print[\s\S]*?--sh-surface:\s*#ffffff/i);

    const themeCss = fs.readFileSync(path.join(SRC_DIR, 'theme-v31.css'), 'utf8');
    const relLum = (hex) => {
      const n = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
        .map(v => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
      return 0.2126 * n[0] + 0.7152 * n[1] + 0.0722 * n[2];
    };
    const contrast = (a, b) => {
      const [hi, lo] = [relLum(a), relLum(b)].sort((x, y) => y - x);
      return (hi + 0.05) / (lo + 0.05);
    };
    const darkBlock = themeCss.match(/html\[data-trip-theme="dark"\]\s*\{([^}]*)\}/)?.[1] || '';
    const strong = darkBlock.match(/--sh-accent-strong:\s*(#[0-9a-f]{6})/i)?.[1];
    const onAccent = darkBlock.match(/--sh-on-accent:\s*(#[0-9a-f]{6})/i)?.[1];
    assert.ok(strong && onAccent, 'dark block must define hex --sh-accent-strong and --sh-on-accent');
    assert.ok(contrast(strong, onAccent) >= 4.5, `dark button contrast must be >= 4.5 (got ${contrast(strong, onAccent).toFixed(2)})`);
  });
});
