import test from 'node:test';
import assert from 'node:assert/strict';
import {sanitizeRichText} from '../lib/rich-text.ts';

test('keeps basic formatting and strips attributes', () => {
  assert.equal(sanitizeRichText('<b class="x">a</b> <STRIKE>b</STRIKE><ul><li onclick="y">c</li></ul>'), '<b>a</b> <s>b</s><ul><li>c</li></ul>');
});

test('markup cannot be rebuilt across a removed tag', () => {
  for (const evil of [
    '<<img>img src=x onerror=alert(1)>',
    '<<script>script>alert(1)<</script>/script>',
    '<b title="a>"><img src=x onerror=alert(1)>',
    '<svg/onload=alert(1)>',
    '<a href="javascript:alert(1)">x</a>',
    '<img src=x onerror=alert(1)',
  ]) {
    const out = sanitizeRichText(evil);
    assert.doesNotMatch(out, /<(?!\/?(?:b|s|ul|li)>)/, `${evil} -> ${out}`);
  }
});

test('plain text with angle brackets survives as text', () => {
  assert.equal(sanitizeRichText('<b>2 < 3 && 5 > 4</b>'), '<b>2 &lt; 3 && 5 &gt; 4</b>');
});

test("the description editor only ever receives cleaned markup", async () => {
  const { readFile } = await import("node:fs/promises");
  const editor = await readFile(new URL("../components/tasks/rich-text-editor.tsx", import.meta.url), "utf8");
  for (const [, value] of editor.matchAll(/innerHTML = ([^;]+);/g)) assert.match(value, /^sanitizeRichText\(/);
  assert.equal(sanitizeRichText('<b>hi</b><img src=x onerror="x()">'), "<b>hi</b>");
});
