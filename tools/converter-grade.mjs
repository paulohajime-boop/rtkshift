// Converte uma grade do IBGE (texto: longitude 0-360, latitude, valor em metros)
// para o formato compacto usado pelo app: inteiros em milímetros, diferenças ao
// longo de cada linha, compactados com gzip e codificados em base64.
//
// Uso: node tools/converter-grade.mjs <arquivo-ibge.txt> <nome> <descrição>
// Exemplo: node tools/converter-grade.mjs ibge/hgeoHNOR2025_IMBITUBA.txt hgeoHNOR2025_IMBITUBA "hgeoHNOR2025 - Imbituba"

import { readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

const [arquivo, nome, descricao] = process.argv.slice(2);
if (!arquivo || !nome) {
  console.error('Uso: node tools/converter-grade.mjs <arquivo-ibge.txt> <nome> [descrição]');
  process.exit(1);
}

const PASSO = 12; // 5' = 1/12 de grau; os centros das células ficam em (i + 0,5) / 12
const valores = new Map();
let iMin = Infinity, iMax = -Infinity, jMin = Infinity, jMax = -Infinity;

for (const linha of readFileSync(arquivo, 'latin1').split(/\r?\n/)) {
  const p = linha.trim().split(/\s+/);
  if (p.length !== 3) continue;
  const lon = Number(p[0]), lat = Number(p[1]), v = Number(p[2]);
  if (![lon, lat, v].every(Number.isFinite)) throw new Error(`Linha inválida: ${linha}`);
  const i = Math.round(lon * PASSO - 0.5);
  const j = Math.round(lat * PASSO - 0.5);
  valores.set(`${i},${j}`, Math.round(v * 1000));
  iMin = Math.min(iMin, i); iMax = Math.max(iMax, i);
  jMin = Math.min(jMin, j); jMax = Math.max(jMax, j);
}

const nLon = iMax - iMin + 1, nLat = jMax - jMin + 1;
if (valores.size !== nLon * nLat) {
  throw new Error(`Grade incompleta: ${valores.size} pontos, esperado ${nLon * nLat}`);
}

// Linhas de sul para norte (j crescente), colunas de oeste para leste (i crescente).
const dados = new Int32Array(nLon * nLat);
for (let r = 0; r < nLat; r++) {
  let anterior = 0;
  for (let c = 0; c < nLon; c++) {
    const v = valores.get(`${iMin + c},${jMin + r}`);
    dados[r * nLon + c] = c === 0 ? v : v - anterior;
    anterior = v;
  }
}

const cabecalho = { nome, descricao: descricao || nome, passo: PASSO, i0: iMin, j0: jMin, nLon, nLat, escala: 1000 };
const conteudo = JSON.stringify(cabecalho) + '\n' +
  gzipSync(Buffer.from(dados.buffer), { level: 9 }).toString('base64') + '\n';
writeFileSync(new URL(`../src/grades/${nome}.grd`, import.meta.url), conteudo);
console.log(`${nome}: ${nLon} x ${nLat} pontos, ${(conteudo.length / 1024).toFixed(0)} KB`);
