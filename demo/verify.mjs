import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { checkHtml } from 'linkylib/check';
import { build, publicPage } from './build.mjs';

const desktop = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');
const url = 'https://llrhook.github.io/citybase/';

test('the public page has one preview, with all destinations under /citybase/', () => {
  const page = publicPage(desktop);
  const [head, body] = page.split('</head>');
  assert.equal(body, desktop.split('</head>')[1]);
  for (const marker of ['name="description"', 'rel="canonical"', 'property="og:title"',
    'property="og:url"', 'property="og:image"', 'name="twitter:card"', 'id="discord:component-embed"']) {
    assert.equal(head.split(marker).length, 2, marker);
  }
  assert.ok(head.includes('rel="canonical" href="' + url + '"'));
  assert.ok(head.includes('property="og:url" content="' + url + '"'));
  assert.ok(head.includes('name="twitter:card" content="summary_large_image"'));
  const { findings, seen } = checkHtml(page, { url });
  assert.deepEqual(findings, []);
  assert.ok(seen.card);
  assert.equal(seen.image, url + 'social.jpg');
  const json = head.match(/<script id="discord:component-embed" type="application\/json">(.+?)<\/script>/)[1];
  const { components } = JSON.parse(json).component;
  assert.equal(components.find(c => c.type === 12).items[0].media.url, seen.image);
  assert.ok(components.some(c => c.content?.includes('(' + url + ')')));
  assert.match(seen.title, /Git history/);
  assert.ok(head.includes('property="og:site_name" content="Citybase"'));
});

test('a missing or duplicated description stops the build', () => {
  assert.throws(() => publicPage('<head></head>'), /single description/);
  assert.throws(() => publicPage(desktop + desktop), /single description/);
});

test('only the public web assets, fixed map and JPEG are published', t => {
  const root = mkdtempSync(join(tmpdir(), 'citybase-pages-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const site = join(root, 'site');
  build(site);
  assert.throws(() => build(site), { code: 'EEXIST' });
  const assets = readdirSync(new URL('../web/', import.meta.url));
  assert.deepEqual(readdirSync(site).sort(), [...assets, 'world.json', 'social.jpg'].sort());
  for (const asset of assets.filter(file => file !== 'index.html')) {
    assert.deepEqual(readFileSync(join(site, asset)), readFileSync(new URL('../web/' + asset, import.meta.url)));
  }
  assert.deepEqual(readFileSync(join(site, 'world.json')), readFileSync(new URL('world.json', import.meta.url)));
  assert.equal(readFileSync(join(site, 'index.html'), 'utf8'), publicPage(desktop));
  assert.equal(readFileSync(new URL('../web/index.html', import.meta.url), 'utf8'), desktop);
  const image = readFileSync(join(site, 'social.jpg'));
  assert.equal(image.readUInt16BE(), 0xffd8);
  assert.ok(image.length < 600000);
  const frame = image.indexOf(Buffer.from([0xff, 0xc0]));
  assert.ok(frame > 0, 'expected the baseline JPEG used by the demo');
  assert.equal(image.readUInt16BE(frame + 5), 630);
  assert.equal(image.readUInt16BE(frame + 7), 1200);
});
