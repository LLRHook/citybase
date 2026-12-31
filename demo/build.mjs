// GitHub Pages only. The desktop app and exported maps keep web/index.html.
import { copyFileSync, cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { preview } from 'linkylib';

const web = fileURLToPath(new URL('../web/', import.meta.url));
const url = 'https://llrhook.github.io/citybase/';

export function publicPage(template) {
  const { html } = preview({
    kind: 'generic',
    url,
    title: 'Watch Git history grow into pixel towns',
    description: 'Explore Linky and Checks in My Head on two islands, commit by commit.',
    image: {
      url: url + 'social.jpg', width: 1200, height: 630,
      alt: 'A pixel town at night with glowing windows, windmills and a clock tower.',
    },
  }, { siteName: 'Citybase', accentColor: '#ffcf5c', strict: true });

  const description = /<meta name="description" content="[^"]*">/g;
  if (template.match(description)?.length !== 1) throw new Error('Expected a single description in web/index.html');
  return template.replace(description, () => html);
}

export function build(output) {
  const page = publicPage(readFileSync(join(web, 'index.html'), 'utf8'));
  // A fresh destination prevents stale files from reaching the Pages artifact.
  mkdirSync(output);
  cpSync(web, output, { recursive: true });
  for (const file of ['world.json', 'social.jpg']) {
    copyFileSync(new URL(file, import.meta.url), join(output, file));
  }
  writeFileSync(join(output, 'index.html'), page);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  build(fileURLToPath(new URL('../site/', import.meta.url)));
}
