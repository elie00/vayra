// Exporte le comparatif pour une consultation hors ligne, sans serveur ni dépendance.
import { readFile, writeFile } from 'node:fs/promises';

const read = (file, encoding = 'utf8') => readFile(new URL(file, import.meta.url), encoding);
const [html, css, js, image] = await Promise.all([
  read('index.html'),
  read('identites.css'),
  read('maquettes.js'),
  read('photogrammes.png', 'base64')
]);
const standalone = html
  .replace('<link rel="stylesheet" href="identites.css">', () =>
    `<style>\n${css.replaceAll('photogrammes.png', 'data:image/png;base64,' + image)}</style>`)
  .replace('<script defer src="maquettes.js"></script>', '')
  .replace('</body>', () => `<script>\n${js}</script>\n</body>`);

if (process.argv[2]) {
  await writeFile(process.argv[2], standalone, { flag: 'wx' });
} else {
  process.stdout.write(standalone);
}
