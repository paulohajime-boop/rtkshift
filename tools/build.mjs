// Gera docs/index.html: um único arquivo com HTML, CSS, JavaScript e as grades embutidas.
// Uso: node tools/build.mjs

import { readFileSync, writeFileSync, readdirSync, mkdirSync } from 'node:fs';

const raiz = new URL('../', import.meta.url);
const ler = (caminho) => readFileSync(new URL(caminho, raiz), 'utf8');
const pacote = JSON.parse(ler('package.json'));

// Ordem importa: cada módulo usa os anteriores.
const MODULOS = ['geodesia.js', 'grade.js', 'arquivos.js', 'pontos.js', 'ppp.js', 'correcao.js', 'exportar.js', 'app.js'];

const js = MODULOS.map((m) => `// ---- ${m} ----\n${ler(`src/js/${m}`)}`).join('\n');
const css = ler('src/styles.css');
const grades = readdirSync(new URL('src/grades/', raiz))
  .filter((f) => f.endsWith('.grd'))
  .map((f) => `<script type="application/octet-stream" id="grade-${f.replace(/\.grd$/, '')}">\n${ler(`src/grades/${f}`)}</script>`)
  .join('\n');

const substituir = (texto, marcador, valor) => {
  if (!texto.includes(marcador)) throw new Error(`Marcador ${marcador} não encontrado em src/index.html`);
  return texto.split(marcador).join(valor);
};

let html = ler('src/index.html');
html = substituir(html, '/*@@CSS@@*/', css);
html = substituir(html, '/*@@JS@@*/', js.replace(/<\/script/gi, '<\\/script'));
html = substituir(html, '<!--@@GRADES@@-->', grades);
html = substituir(html, '@@VERSAO@@', pacote.version);

mkdirSync(new URL('docs/', raiz), { recursive: true });
writeFileSync(new URL('docs/index.html', raiz), html);
console.log(`docs/index.html gerado (${(html.length / 1024).toFixed(0)} KB, versão ${pacote.version})`);
