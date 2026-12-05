// Testes com dados fictícios. Rodar com: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const raiz = new URL('../', import.meta.url);
const ler = (c) => readFileSync(new URL(c, raiz), 'utf8');
for (const m of ['geodesia.js', 'grade.js', 'arquivos.js', 'pontos.js', 'ppp.js', 'correcao.js', 'exportar.js']) {
  vm.runInThisContext(ler(`src/js/${m}`), { filename: m });
}
const { RTK } = globalThis;
const perto = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} ${a} ≠ ${b} (tol ${tol})`);

// ---------------- Geodésia ----------------
test('UTM ida e volta com erro abaixo de 0,1 mm', () => {
  const casos = [[-25.5, -49.3, -51], [-3.1, -60.0, -63], [-15.8, -47.9, -45], [-30.0, -51.2, -51], [2.8, -60.7, -63]];
  for (const [lat, lon, mc] of casos) {
    const u = RTK.geodesia.geoParaUtm(lat, lon, mc);
    const g = RTK.geodesia.utmParaGeo(u.leste, u.norte, mc, lat < 0 ? 'S' : 'N');
    perto(g.lat, lat, 1e-9, 'lat');
    perto(g.lon, lon, 1e-9, 'lon');
  }
});

test('meridiano central no ponto dá leste = 500000 m', () => {
  const u = RTK.geodesia.geoParaUtm(-20, -51, -51);
  perto(u.leste, 500000, 1e-6);
});

test('graus, minutos e segundos', () => {
  perto(RTK.geodesia.gmsParaGraus('-25 30 36,0000'), -25.51, 1e-12);
  perto(RTK.geodesia.gmsParaGraus('-49° 15´ 00,0000˝'), -49.25, 1e-12);
  perto(RTK.geodesia.gmsParaGraus('2 30 00,0'), 2.5, 1e-12);
});

test('fuso e meridiano central', () => {
  assert.equal(RTK.geodesia.meridianoCentral(22), -51);
  assert.equal(RTK.geodesia.fusoDoMeridiano(-45), 23);
});

// ---------------- Grades ----------------
test('spline natural reproduz uma reta', () => {
  const y = [...Array(12).keys()].map((x) => 3 + 2 * x);
  perto(RTK.grade.splineNatural(y, 5.37), 3 + 2 * 5.37, 1e-12);
});

test('grades embutidas: descompactam e interpolam no Brasil', async () => {
  for (const nome of ['hgeoHNOR2020_IMBITUBA', 'hgeoHNOR2025_IMBITUBA']) {
    const g = await RTK.grade.carregarGrade(ler(`src/grades/${nome}.grd`), RTK.grade.descompactarGzipNavegador);
    assert.equal(g.valores.length, g.nLon * g.nLat);
    // Brasília: fator positivo, de alguns metros.
    const v = RTK.grade.interpolar(g, -15.8, -47.9);
    assert.ok(v > -20 && v < 20, `${nome}: ${v}`);
    // Num nó da grade, a spline devolve o próprio valor.
    const c = 200, r = 300;
    const lat = (g.j0 + r + 0.5) / g.passo, lon = (g.i0 + c + 0.5) / g.passo;
    perto(RTK.grade.interpolar(g, lat, lon), g.valores[r * g.nLon + c], 1e-9, nome);
    // Fora da grade
    assert.ok(Number.isNaN(RTK.grade.interpolar(g, 40, 10)));
  }
});

// ---------------- Arquivo de pontos ----------------
const PONTOS_VIRGULA = [
  'BASE01,set_base,7500010.0000,300020.0000,800.0000',
  '1,TN,7500100.1234,300200.5678,801.1111',
  '2,CERCA,7500200.0000,300300.0000,799.9999',
  '3,TN,x,300300.0000,799.9999',
].join('\r\n');

test('detecta vírgula, sem cabeçalho, e sugere colunas', () => {
  const d = RTK.pontos.interpretar(PONTOS_VIRGULA);
  assert.equal(d.separador, 'virgula');
  assert.equal(d.decimal, 'ponto');
  assert.equal(d.cabecalho, false);
  assert.equal(d.quebra, '\r\n');
  assert.deepEqual(RTK.pontos.sugerirColunas(d), ['nome', 'codigo', 'norte', 'leste', 'altura']);
  assert.ok(RTK.pontos.pareceBase(d.linhas[0]));
});

test('detecta ponto e vírgula com decimal vírgula e cabeçalho', () => {
  const t = 'Nome;E;N;Cota\nP1;300200,567;7500100,123;801,111\nP2;300300,000;7500200,000;799,999\n';
  const d = RTK.pontos.interpretar(t);
  assert.equal(d.separador, 'pontoevirgula');
  assert.equal(d.decimal, 'virgula');
  assert.equal(d.cabecalho, true);
  assert.deepEqual(RTK.pontos.sugerirColunas(d), ['nome', 'leste', 'norte', 'altura']);
});

test('detecta tabulação e espaços', () => {
  assert.equal(RTK.pontos.interpretar('P1\t300200.5\t7500100.1\t801.1\nP2\t300300.0\t7500200.0\t799.9').separador, 'tab');
  assert.equal(RTK.pontos.interpretar('P1   300200.5  7500100.1  801.1\nP2  300300.0   7500200.0 799.9').separador, 'espaco');
});

// ---------------- Correção ----------------
const BASE_PPP = { norte: 7500009.0000, leste: 300019.9000, mc: -51, hemisferio: 'S', alturaElipsoidal: 798.5, alturaConvertida: 794.0, tipoAltura: 'normal', modelo: 'hgeoHNOR2025_IMBITUBA' };

function corrigirExemplo(extra = {}) {
  const dados = RTK.pontos.interpretar(PONTOS_VIRGULA);
  const papeis = RTK.pontos.sugerirColunas(dados);
  const provisoria = { norte: 7500010, leste: 300020, altura: 800 };
  const r = RTK.correcao.corrigir({ base: BASE_PPP, provisoria, dados, papeis, linhaBase: 0, tipoAltura: 'convertida', grade: null, incluirBase: false, ...extra });
  return { r, dados, papeis };
}

test('aplica o delta e ignora a linha da base', () => {
  const { r } = corrigirExemplo();
  perto(r.delta.norte, -1, 1e-9);
  perto(r.delta.leste, -0.1, 1e-9);
  perto(r.delta.altura, -6, 1e-9);
  perto(r.delta.alturaElipsoidal, -1.5, 1e-9);
  const p1 = r.saida[0];
  perto(p1.norte, 7500099.1234, 1e-6);
  perto(p1.leste, 300200.4678, 1e-6);
  perto(p1.altura, 795.1111, 1e-6);
  assert.equal(r.estatisticas.nCorrigidos, 2);
});

test('linha inválida sai sem correção e gera aviso', () => {
  const { r } = corrigirExemplo();
  const invalida = r.saida.find((s) => s.colunas[0] === '3');
  assert.equal(invalida.corrigido, false);
  assert.ok(r.avisos.some((a) => a.nivel === 'erro' && a.texto.includes('4')));
});

test('altura elipsoidal usa o delta elipsoidal', () => {
  const { r } = corrigirExemplo({ tipoAltura: 'elipsoidal' });
  perto(r.saida[0].altura, 801.1111 - 1.5, 1e-6);
});

const SAIDA_PADRAO = { ordem: 'EN', separador: 'virgula', decimal: 'ponto', cabecalho: false, codigo: true, geo: false, outraAltura: false, nomeAltura: 'AltitudeNormal', nomeOutraAltura: 'AlturaElipsoidal', mc: -51, hemisferio: 'S' };

test('saída: só valores calculados, 3 casas, E/N trocados, sem linhas inválidas', () => {
  const { r, dados, papeis } = corrigirExemplo({ incluirBase: true });
  const linhas = RTK.pontos.montarSaida(dados, papeis, r.saida, SAIDA_PADRAO).trim().split('\r\n');
  assert.deepEqual(linhas, [
    'BASE01,set_base,300019.900,7500009.000,794.000',
    '1,TN,300200.468,7500099.123,795.111',
    '2,CERCA,300299.900,7500199.000,794.000',
  ]);
});

test('saída: cabeçalho, ponto e vírgula, decimal vírgula e outra altura', () => {
  const { r, dados, papeis } = corrigirExemplo();
  const op = { ...SAIDA_PADRAO, ordem: 'NE', separador: 'pontoevirgula', decimal: 'virgula', cabecalho: true, codigo: false, outraAltura: true };
  const linhas = RTK.pontos.montarSaida(dados, papeis, r.saida, op).trim().split('\r\n');
  assert.equal(linhas[0], 'Nome;Norte;Leste;AltitudeNormal;AlturaElipsoidal');
  assert.equal(linhas[1], '1;7500099,123;300200,468;795,111;799,611');
});

const PONTOS_COMPLETOS = [
  'B1,7500010.0000,300020.0000,800.0000,-22:33:44.12345,-48:55:01.54321,800.0000,set_base,FIXED,0.000',
  '1,7500100.0000,300200.0000,801.0000,-22:33:41.20000,-48:54:55.30000,801.0000,cerca,FIXED,0.012',
  '2,7500200.0000,300300.0000,802.0000,-22:33:38.00000,-48:54:51.90000,802.0000,cota,FLOAT,0.210',
  'B1,7500010.0000,300020.0000,800.0000,-22:33:44.12345,-48:55:01.54321,800.0000,set_base,FIXED,0.000',
].join('\n');

test('detecta lat/lon, código depois das coordenadas, status e precisão', () => {
  const d = RTK.pontos.interpretar(PONTOS_COMPLETOS);
  const p = RTK.pontos.sugerirColunas(d);
  assert.deepEqual(p, ['nome', 'norte', 'leste', 'altura', 'latitude', 'longitude', 'ignorar', 'codigo', 'status', 'atributo']);
  assert.deepEqual(RTK.pontos.detectarFormatoGeo(d, p), { tipo: 'gms', sepG: ':', sepM: ':', sepS: '', larguraGraus: 0, casas: 5, letra: null });
  assert.deepEqual(RTK.pontos.linhasDaBase(d, p, 0), [0, 3]);
});

test('base repetida, aviso de FLOAT, lat/lon recalculadas e atributos copiados', () => {
  const dados = RTK.pontos.interpretar(PONTOS_COMPLETOS);
  const papeis = RTK.pontos.sugerirColunas(dados);
  const linhasBase = RTK.pontos.linhasDaBase(dados, papeis, 0);
  const r = RTK.correcao.corrigir({ base: { ...BASE_PPP, mc: -51 }, provisoria: { norte: 7500010, leste: 300020, altura: 800 }, dados, papeis, linhasBase, tipoAltura: 'convertida', grade: null, incluirBase: true });
  assert.equal(r.saida.filter((s) => s.ehBase).length, 1);
  assert.equal(r.estatisticas.nCorrigidos, 2);
  assert.ok(r.avisos.some((a) => a.texto.includes('sem solução FIX') && a.texto.includes('2 (FLOAT)')));
  assert.ok(r.avisos.some((a) => a.texto.includes('2 vezes')));
  const op = { ...SAIDA_PADRAO, ordem: 'NE', geo: true, formatoGeo: RTK.pontos.detectarFormatoGeo(dados, papeis) };
  const linhas = RTK.pontos.montarSaida(dados, papeis, r.saida, op).trim().split('\n');
  assert.equal(linhas.length, 3);
  const p1 = linhas[1].split(',');
  assert.deepEqual([p1[0], p1[1], p1[2], p1[3]], ['1', 'cerca', '7500099.000', '300199.900']);
  // Latitude recalculada do UTM corrigido, no mesmo formato da entrada.
  const geo = RTK.geodesia.utmParaGeo(300199.9, 7500099, -51, 'S');
  assert.equal(p1[5], RTK.pontos.formatarGeo(geo.lat, { tipo: 'gms', separador: ':', casas: 5 }, 'ponto'));
  assert.match(p1[5], /^-22:\d\d:\d\d\.\d{5}$/);
  assert.deepEqual(p1.slice(7), ['FIXED', '0.012']);
  // A linha da base não leva atributos.
  assert.deepEqual(linhas[0].split(',').slice(7), ['', '']);
});

test('formato de graus, minutos e segundos', () => {
  assert.equal(RTK.pontos.formatarGeo(-25.5, { tipo: 'gms', separador: ':', casas: 5 }, 'ponto'), '-25:30:00.00000');
  assert.equal(RTK.pontos.formatarGeo(-49.999999999, { tipo: 'gms', separador: ':', casas: 3 }, 'ponto'), '-50:00:00.000');
  assert.equal(RTK.pontos.formatarGeo(-25.123456789, { tipo: 'decimal' }, 'virgula'), '-25,123456789');
});

test('ponto a ponto: a altura da base continua a do relatório', async () => {
  const g = await RTK.grade.carregarGrade(ler('src/grades/hgeoHNOR2025_IMBITUBA.grd'), RTK.grade.descompactarGzipNavegador);
  const { r } = corrigirExemplo({ grade: g, nomeGrade: 'hgeoHNOR2025_IMBITUBA', incluirBase: true });
  const base = r.saida.find((s) => s.colunas[0] === 'BASE01');
  perto(base.altura, 794.0, 1e-9);
  // Pontos a poucas centenas de metros: variação de milímetros.
  assert.ok(Math.abs(r.estatisticas.variacaoMax) < 0.02 && Math.abs(r.estatisticas.variacaoMin) < 0.02);
  assert.ok(!r.avisos.some((a) => a.texto.includes('modelo')));
});

test('avisa quando a grade não é a do modelo do PPP', async () => {
  const g = await RTK.grade.carregarGrade(ler('src/grades/hgeoHNOR2020_IMBITUBA.grd'), RTK.grade.descompactarGzipNavegador);
  const { r } = corrigirExemplo({ grade: g, nomeGrade: 'hgeoHNOR2020_IMBITUBA' });
  assert.ok(r.avisos.some((a) => a.texto.includes('hgeoHNOR2025_IMBITUBA')));
});

test('avisa o erro do delta em UTM quando é relevante', () => {
  const dados = RTK.pontos.interpretar('B,base,7500000,300000,800\n1,TN,7530000,330000,800');
  const papeis = RTK.pontos.sugerirColunas(dados);
  const base = { ...BASE_PPP, norte: 7499990, leste: 299990 };
  const r = RTK.correcao.corrigir({ base, provisoria: { norte: 7500000, leste: 300000, altura: 800 }, dados, papeis, linhaBase: 0, tipoAltura: 'elipsoidal', grade: null });
  assert.ok(r.avisos.some((a) => a.texto.includes('Erro estimado')));
  assert.ok(r.avisos.some((a) => a.texto.includes('deslocamento horizontal')));
});

// ---------------- PPP ----------------
const PPP_TXT = [
  'PROCES 2026/01/10 10:00:00', 'MARCO  TESTE', 'ORBITA RÁPIDA', 'DATUM  SIRGAS2000, época 2000.4',
  'LAT    -22 30 00,0000', 'LON    -47 15 00,0000', 'HGEO   650,12 m',
  'UTMN   7511234,567 m', 'UTME   265432,100 m', 'MC     -45',
  'MODELO hgeoHNOR2025_IMBITUBA', 'FATCOR -5,432 m', 'INCERT 0,06 m', 'HNOR   655,55 m',
].join('\n');

test('lê o .txt do PPP', () => {
  const r = RTK.ppp.lerTxt(PPP_TXT);
  assert.equal(r.norte, 7511234.567);
  assert.equal(r.leste, 265432.1);
  assert.equal(r.mc, -45);
  assert.equal(r.hemisferio, 'S');
  assert.equal(r.alturaElipsoidal, 650.12);
  assert.equal(r.alturaConvertida, 655.55);
  assert.equal(r.tipoAltura, 'normal');
  assert.equal(r.fator, -5.432);
  perto(r.latitude, -22.5, 1e-12);
  assert.equal(RTK.ppp.gradeDoModelo(r.modelo), 'hgeoHNOR2025_IMBITUBA');
});

test('lê alturas acima de 1000 m com ponto de milhar', () => {
  const t = PPP_TXT.replace('HGEO   650,12 m', 'HGEO   1.234,56 m').replace('FATCOR -5,432 m', 'FATCOR -10,456 m').replace('HNOR   655,55 m', 'HNOR   1.245,02 m');
  const r = RTK.ppp.lerTxt(t);
  assert.equal(r.alturaElipsoidal, 1234.56);
  assert.equal(r.alturaConvertida, 1245.02);
  assert.equal(r.fator, -10.456);
  assert.equal(r.norte, 7511234.567);
});

test('lê o .txt do PPP com MAPGEO2015', () => {
  const t = PPP_TXT.replace('MODELO hgeoHNOR2025_IMBITUBA', 'MODELO MAPGEO2015').replace('FATCOR', 'ONDGEO').replace('HNOR ', 'HORT ');
  const r = RTK.ppp.lerTxt(t);
  assert.equal(r.tipoAltura, 'ortometrica');
  assert.equal(RTK.ppp.gradeDoModelo(r.modelo), null);
});

test('modelo sem ano é o hgeoHNOR2020', () => {
  assert.equal(RTK.ppp.gradeDoModelo('hgeoHNOR_IMBITUBA'), 'hgeoHNOR2020_IMBITUBA');
  assert.equal(RTK.ppp.gradeDoModelo('hgeoHNOR2025_SANTANA'), null);
});

/** Zip mínimo sem compactação, só para testar a leitura. */
function zipSimples(arquivos) {
  const partes = [], central = [];
  let pos = 0;
  for (const [nome, texto] of arquivos) {
    const n = Buffer.from(nome), d = Buffer.from(texto);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(0, 8);
    local.writeUInt32LE(d.length, 18); local.writeUInt32LE(d.length, 22); local.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(0, 10);
    c.writeUInt32LE(d.length, 20); c.writeUInt32LE(d.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(pos, 42);
    partes.push(local, n, d); central.push(c, n);
    pos += 30 + n.length + d.length;
  }
  const dir = Buffer.concat(central);
  const fim = Buffer.alloc(22);
  fim.writeUInt32LE(0x06054b50, 0); fim.writeUInt16LE(arquivos.length, 8); fim.writeUInt16LE(arquivos.length, 10);
  fim.writeUInt32LE(dir.length, 12); fim.writeUInt32LE(pos, 16);
  return new Uint8Array(Buffer.concat([...partes, dir, fim]));
}

test('lê o zip do PPP pelo .txt de resumo', async () => {
  const zip = zipSimples([['TESTE.26o_LEIAME.txt', 'leia-me'], ['TESTE.26o.txt', PPP_TXT]]);
  const r = await RTK.ppp.lerArquivo('teste.zip', zip);
  assert.equal(r.origem, 'zip');
  assert.equal(r.norte, 7511234.567);
});

// ---------------- Fuso UTM ----------------
function casoFuso() {
  // Base perto da divisa: longitude -48,05° fica no fuso 22 (MC -51°); a coletora usou o fuso 23 (MC -45°).
  const lat = -16, lon = -48.05;
  const b22 = RTK.geodesia.geoParaUtm(lat, lon, -51);
  const b23 = RTK.geodesia.geoParaUtm(lat, lon, -45);
  const base = { norte: b22.norte, leste: b22.leste, mc: -51, hemisferio: 'S', latitude: lat, longitude: lon, alturaElipsoidal: 1000, alturaConvertida: 1012, tipoAltura: 'normal', modelo: 'hgeoHNOR2025_IMBITUBA' };
  const provisoria = { norte: b23.norte + 0.4, leste: b23.leste - 0.3, altura: 999 };
  const p1 = { norte: b23.norte + 50, leste: b23.leste + 80 };
  const texto = `BASE,set_base,${provisoria.norte.toFixed(4)},${provisoria.leste.toFixed(4)},999.0000\n` +
    `1,TN,${(p1.norte + 0.4).toFixed(4)},${(p1.leste - 0.3).toFixed(4)},1001.0000`;
  const dados = RTK.pontos.interpretar(texto);
  const papeis = RTK.pontos.sugerirColunas(dados);
  return { base, provisoria, p1, dados, papeis, lat, lon };
}

test('detecta o fuso dos pontos diferente do fuso da base', () => {
  const { base, provisoria } = casoFuso();
  const d = RTK.correcao.detectarFusoPontos(base, provisoria);
  assert.equal(d.mc, -45);
  assert.equal(d.detectado, true);
  // Mesmo fuso: continua o da base.
  assert.equal(RTK.correcao.detectarFusoPontos(BASE_PPP, { norte: 7500010, leste: 300020 }).mc, -51);
});

test('corrige no fuso dos pontos e exporta no fuso da base', () => {
  const { base, provisoria, p1, dados, papeis } = casoFuso();
  const comum = { base, provisoria, dados, papeis, linhasBase: [0], tipoAltura: 'convertida', grade: null, incluirBase: true, mcPontos: -45 };
  const r = RTK.correcao.corrigir(comum);
  perto(r.delta.norte, -0.4, 1e-6);
  perto(r.delta.leste, 0.3, 1e-6);
  assert.deepEqual(r.fusos, { base: -51, pontos: -45, saida: -51 });
  const baseSaida = r.saida.find((s) => s.ehBase);
  perto(baseSaida.norte, base.norte, 1e-6);
  perto(baseSaida.leste, base.leste, 1e-6);
  // O ponto corrigido no fuso 23 (p1) aparece convertido para o fuso 22.
  const g = RTK.geodesia.utmParaGeo(p1.leste, p1.norte, -45, 'S');
  const esperado = RTK.geodesia.geoParaUtm(g.lat, g.lon, -51);
  const ponto = r.saida.find((s) => s.corrigido && !s.ehBase);
  perto(ponto.norte, esperado.norte, 1e-4); // entrada arredondada em 4 casas
  perto(ponto.leste, esperado.leste, 1e-4);
  perto(ponto.altura, 1014, 1e-9);
  assert.ok(r.avisos[0].texto.includes('fuso 23') && r.avisos[0].texto.includes('fuso 22 (fuso da base)'));
  // Opção de manter no fuso dos pontos.
  const r23 = RTK.correcao.corrigir({ ...comum, manterFusoPontos: true });
  assert.equal(r23.fusos.saida, -45);
  const p23 = r23.saida.find((s) => s.corrigido && !s.ehBase);
  perto(p23.norte, p1.norte, 1e-4);
  perto(p23.leste, p1.leste, 1e-4);
});

// ---------------- Latitude/longitude no estilo da coletora CHC ----------------
test('reconhece e repete o formato 022°33′44.12345″S / 048°55′01.54321″W', () => {
  const texto = [
    'Nome,Codigo,n,e,h,Lat,Lon',
    'B1,,7500010.0000,300020.0000,800.0000,022°33′44.12345″S,048°55′01.54321″W',
    '1,TN,7500100.0000,300200.0000,801.0000,022°33′41.20000″S,048°54′55.30000″W',
  ].join('\n');
  const d = RTK.pontos.interpretar(texto);
  const p = RTK.pontos.sugerirColunas(d);
  assert.equal(p[5], 'latitude');
  assert.equal(p[6], 'longitude');
  const f = RTK.pontos.detectarFormatoGeo(d, p);
  assert.equal(f.sepG, '°');
  assert.equal(f.sepM, '′');
  assert.equal(f.sepS, '″');
  assert.equal(f.casas, 5);
  assert.equal(RTK.pontos.formatarGeo(-22.5, f, 'ponto', 'lat'), '022°30′00.00000″S');
  assert.equal(RTK.pontos.formatarGeo(-48.25, f, 'ponto', 'lon'), '048°15′00.00000″W');
  assert.equal(RTK.pontos.formatarGeo(2.5, f, 'ponto', 'lat'), '002°30′00.00000″N');
});

test('aceita letra O (oeste) e graus sem zero à esquerda', () => {
  const texto = 'P1,7500100.0,300200.0,801.0,22°33\'41.2"S,48°54\'55.3"O\nP2,7500200.0,300300.0,802.0,22°33\'38.0"S,48°54\'51.9"O';
  const d = RTK.pontos.interpretar(texto);
  const p = RTK.pontos.sugerirColunas(d);
  const f = RTK.pontos.detectarFormatoGeo(d, p);
  assert.equal(RTK.pontos.formatarGeo(-48.25, f, 'ponto', 'lon'), '48°15\'00.0"O');
  assert.equal(RTK.pontos.formatarGeo(-22.5, f, 'ponto', 'lat'), '22°30\'00.0"S');
});

// ---------------- Google Earth (KML) ----------------
const opKml = (extra = {}) => ({ nome: 'teste_corrigido', mc: -51, hemisferio: 'S', altura: 'terreno', campoAltura: 'altura',
  rotuloAltura: 'Altitude normal', nomeNoMapa: true, pastaPorCodigo: false, balao: true, casas: 3, ...extra });

test('KML: um Placemark por ponto corrigido, com longitude antes da latitude', () => {
  const { r, dados, papeis } = corrigirExemplo({ incluirBase: true });
  const k = RTK.exportar.kml(dados, papeis, r.saida, opKml());
  assert.match(k, /^<\?xml version="1.0" encoding="UTF-8"\?>\n<kml xmlns="http:\/\/www.opengis.net\/kml\/2.2">/);
  const corrigidos = r.saida.filter((s) => s.corrigido);
  assert.equal((k.match(/<Placemark>/g) || []).length, corrigidos.length);
  assert.equal((k.match(/<Placemark>/g) || []).length, (k.match(/<\/Placemark>/g) || []).length);
  // A base vem primeiro, com o estilo próprio.
  assert.ok(k.indexOf('#base') < k.indexOf('#ponto'));
  const coords = [...k.matchAll(/<coordinates>([^<]+)<\/coordinates>/g)].map((m) => m[1].split(',').map(Number));
  const p1 = corrigidos.find((s) => !s.ehBase);
  const g = RTK.geodesia.utmParaGeo(p1.leste, p1.norte, -51, 'S');
  perto(coords[1][0], g.lon, 1e-9, 'lon');
  perto(coords[1][1], g.lat, 1e-9, 'lat');
  assert.equal(coords[1][2], 0); // colado no terreno
  assert.ok(!k.includes('altitudeMode'));
});

test('KML: altura absoluta usa o campo da altitude normal', () => {
  const { r, dados, papeis } = corrigirExemplo({ tipoAltura: 'elipsoidal' });
  const k = RTK.exportar.kml(dados, papeis, r.saida, opKml({ altura: 'absoluta', campoAltura: 'outraAltura' }));
  const p1 = r.saida.find((s) => s.corrigido && !s.ehBase);
  assert.ok(k.includes('<altitudeMode>absolute</altitudeMode>'));
  assert.ok(k.includes(`,${p1.outraAltura.toFixed(3)}</coordinates>`));
  assert.ok(!k.includes(`,${p1.altura.toFixed(3)}</coordinates>`));
});

test('KML: pastas por código, balão e caracteres especiais', () => {
  const texto = ['B,set_base,7500010.000,300020.000,800.000', 'P&1,<MURO>,7500100.000,300200.000,801.000',
    'P2,cerca,7500200.000,300300.000,802.000', 'P3,<MURO>,7500150.000,300250.000,801.500'].join('\n');
  const dados = RTK.pontos.interpretar(texto);
  const papeis = RTK.pontos.sugerirColunas(dados);
  const r = RTK.correcao.corrigir({ base: BASE_PPP, provisoria: { norte: 7500010, leste: 300020, altura: 800 }, dados, papeis,
    linhasBase: RTK.pontos.linhasDaBase(dados, papeis, 0), tipoAltura: 'convertida', grade: null, incluirBase: true });
  const k = RTK.exportar.kml(dados, papeis, r.saida, opKml({ pastaPorCodigo: true }));
  assert.ok(k.includes('<name>P&amp;1</name>'));
  assert.ok(k.includes('<Folder><name>&lt;MURO&gt;</name>'));
  assert.equal((k.match(/<Folder>/g) || []).length, 3); // base, <MURO>, cerca
  assert.ok(k.includes('<Data name="Código"><value>cerca</value></Data>'));
  assert.ok(!/<(?![A-Za-z/?])/.test(k), 'nenhum < solto no texto');
  assert.ok(!k.includes('<MURO>'));
  // Sem balão e sem nome no mapa
  const k2 = RTK.exportar.kml(dados, papeis, r.saida, opKml({ balao: false, nomeNoMapa: false }));
  assert.ok(!k2.includes('ExtendedData'));
  assert.ok(k2.includes('<LabelStyle><scale>0</scale></LabelStyle>'));
});

// ---------------- AutoCAD (.scr) ----------------
test('AutoCAD: point E,N,h e text E,N,h 1 0 código, com CRLF', () => {
  const { r, dados, papeis } = corrigirExemplo();
  const { pontos, textos, semRotulo } = RTK.exportar.scr(dados, papeis, r.saida, { rotulo: 'codigo', alturaTexto: '1', casas: 3 });
  const ok = r.saida.filter((s) => s.corrigido);
  const p = pontos.split('\r\n'), t = textos.split('\r\n');
  assert.equal(p.pop(), ''); assert.equal(t.pop(), ''); // uma quebra depois da última linha
  assert.equal(p.length, ok.length);
  assert.ok(!pontos.replace(/\r\n/g, '').includes('\n'));
  const s1 = ok[0];
  const xyz = `${s1.leste.toFixed(3)},${s1.norte.toFixed(3)},${s1.altura.toFixed(3)}`;
  assert.equal(p[0], `point ${xyz}`);
  assert.equal(t[0], `text ${xyz} 1 0 ${s1.colunas[papeis.indexOf('codigo')]}`);
  assert.equal(semRotulo, 0);
  assert.ok(!r.saida.some((s) => s.ehBase)); // sem a base por padrão no exemplo
});

test('AutoCAD: rótulo pelo nome, altura do texto e ponto sem rótulo', () => {
  const texto = ['B,set_base,7500010.000,300020.000,800.000', 'P1,,7500100.000,300200.000,801.000', 'P2,TN,7500200.000,300300.000,802.000'].join('\n');
  const dados = RTK.pontos.interpretar(texto);
  const papeis = ['nome', 'codigo', 'norte', 'leste', 'altura'];
  const r = RTK.correcao.corrigir({ base: BASE_PPP, provisoria: { norte: 7500010, leste: 300020, altura: 800 }, dados, papeis,
    linhasBase: RTK.pontos.linhasDaBase(dados, papeis, 0), tipoAltura: 'convertida', grade: null, incluirBase: true });
  const porCodigo = RTK.exportar.scr(dados, papeis, r.saida, { rotulo: 'codigo', alturaTexto: '0.5' });
  assert.equal(porCodigo.pontos.split('\r\n').length - 1, 3);       // base + 2 pontos
  assert.equal(porCodigo.textos.split('\r\n').length - 1, 2);       // P1 sem código não ganha texto
  assert.equal(porCodigo.semRotulo, 1);
  assert.match(porCodigo.textos, / 0\.5 0 TN\r\n$/);
  const porNome = RTK.exportar.scr(dados, papeis, r.saida, { rotulo: 'nome', alturaTexto: '2' });
  assert.match(porNome.textos, /^text [\d.,]+ 2 0 B\r\ntext [\d.,]+ 2 0 P1\r\ntext [\d.,]+ 2 0 P2\r\n$/);
});

// ---------------- Criação de zip ----------------
test('zip: CRC-32 do valor de referência', () => {
  assert.equal(RTK.zip.crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
});

test('zip: os arquivos voltam byte a byte pelo leitor do app', async () => {
  const a = 'point 300180.468,7500099.123,795.111\r\n', b = 'text 300180.468,7500099.123,795.111 1 0 TN\r\n';
  const zip = RTK.zip.criar([{ nome: 'PONTOS_POINT.SCR', conteudo: a }, { nome: 'PONTOS_TEXTO.SCR', conteudo: b }], new Date(2026, 0, 2, 3, 4, 6));
  assert.deepEqual([...zip.subarray(0, 4)], [0x50, 0x4b, 0x03, 0x04]);
  const lista = await RTK.zip.listar(zip);
  assert.deepEqual(lista.map((x) => x.nome), ['PONTOS_POINT.SCR', 'PONTOS_TEXTO.SCR']);
  assert.equal(new TextDecoder().decode(await lista[0].ler()), a);
  assert.equal(new TextDecoder().decode(await lista[1].ler()), b);
});

// ---------------- Shapefile ----------------
const PONTOS_SHP = ['nome,codigo,n,e,h,status,precisão horizontal,precisão vertical',
  'B1,set_base,7500010.000,300020.000,800.000,FIXED,0.000,0.000',
  'P1,Muro ç,7500100.000,300200.000,801.000,FIXED,0.012,0.018',
  'P2,TN,7500200.000,300300.000,802.000,FLOAT,0.210,0.330'].join('\n');

function shpExemplo(op = {}) {
  const dados = RTK.pontos.interpretar(PONTOS_SHP);
  const papeis = ['nome', 'codigo', 'norte', 'leste', 'altura', 'status', 'atributo', 'atributo'];
  const r = RTK.correcao.corrigir({ base: BASE_PPP, provisoria: { norte: 7500010, leste: 300020, altura: 800 }, dados, papeis,
    linhasBase: RTK.pontos.linhasDaBase(dados, papeis, 1), tipoAltura: 'convertida', grade: null, incluirBase: true });
  const shp = RTK.exportar.shapefile(dados, papeis, r.saida, { nome: 'teste_corrigido', mc: -51, hemisferio: 'S', z: true, atributos: true, ...op });
  const arq = Object.fromEntries(shp.arquivos.map((a) => [a.nome.split('.').pop(), a.conteudo]));
  return { r, shp, arq, pontos: r.saida.filter((s) => s.corrigido) };
}

test('shapefile: .shp e .shx PointZ conforme a especificação', () => {
  const { arq, pontos } = shpExemplo();
  const shp = new DataView(arq.shp.buffer), shx = new DataView(arq.shx.buffer);
  assert.equal(shp.getInt32(0, false), 9994);
  assert.equal(shp.getInt32(24, false) * 2, arq.shp.length);
  assert.equal(shx.getInt32(24, false) * 2, arq.shx.length);
  assert.equal(shp.getInt32(28, true), 1000);
  assert.equal(shp.getInt32(32, true), 11);
  assert.equal(arq.shp.length, 100 + pontos.length * 44);
  perto(shp.getFloat64(36, true), Math.min(...pontos.map((s) => s.leste)), 1e-9, 'xmin');
  perto(shp.getFloat64(60, true), Math.max(...pontos.map((s) => s.norte)), 1e-9, 'ymax');
  pontos.forEach((s, k) => {
    const off = shx.getInt32(100 + 8 * k, false) * 2;
    assert.equal(shp.getInt32(off, false), k + 1);
    assert.equal(shp.getInt32(off + 4, false), 18);
    assert.equal(shp.getInt32(off + 8, true), 11);
    assert.equal(shp.getFloat64(off + 12, true), s.leste);
    assert.equal(shp.getFloat64(off + 20, true), s.norte);
    assert.equal(shp.getFloat64(off + 28, true), s.altura);
  });
});

test('shapefile: ponto 2D quando a altura fica só na tabela', () => {
  const { arq, pontos } = shpExemplo({ z: false });
  const shp = new DataView(arq.shp.buffer);
  assert.equal(shp.getInt32(32, true), 1);
  assert.equal(arq.shp.length, 100 + pontos.length * 28);
});

test('shapefile: tabela .dbf com nomes de até 10 letras e acentos em UTF-8', () => {
  const { arq, pontos } = shpExemplo();
  const dbf = new DataView(arq.dbf.buffer);
  assert.equal(arq.dbf[0], 0x03);
  assert.equal(dbf.getUint32(4, true), pontos.length);
  const tamCab = dbf.getUint16(8, true), tamReg = dbf.getUint16(10, true);
  const n = (tamCab - 33) / 32;
  const campos = [...Array(n).keys()].map((k) => {
    const p = 32 + 32 * k;
    return { nome: new TextDecoder().decode(arq.dbf.subarray(p, p + 11)).replace(/\0+$/, ''), tipo: String.fromCharCode(arq.dbf[p + 11]), largura: arq.dbf[p + 16] };
  });
  assert.deepEqual(campos.map((c) => c.nome), ['NOME', 'CODIGO', 'TIPO', 'E', 'N', 'H', 'STATUS', 'PRECISAO_H', 'PRECISAO_V']);
  assert.equal(arq.dbf[tamCab - 1], 0x0d);
  assert.equal(arq.dbf[arq.dbf.length - 1], 0x1a);
  assert.equal(arq.dbf.length, tamCab + tamReg * pontos.length + 1);
  // Segundo registro (P1): código com acento em UTF-8 e altura com 3 casas.
  const reg = arq.dbf.subarray(tamCab + tamReg, tamCab + 2 * tamReg);
  let p = 1; const val = {};
  for (const c of campos) { val[c.nome] = new TextDecoder().decode(reg.subarray(p, p + c.largura)).trim(); p += c.largura; }
  assert.equal(val.CODIGO, 'Muro ç');
  assert.equal(val.TIPO, 'PONTO');
  assert.equal(val.H, pontos[1].altura.toFixed(3));
  assert.equal(val.PRECISAO_H, '0.012');
  assert.equal(arq.cpg, 'UTF-8');
});

test('shapefile: .prj SIRGAS 2000 / UTM no fuso de saída', () => {
  assert.match(RTK.exportar.prjSirgasUtm(-51, 'S'), /^PROJCS\["SIRGAS_2000_UTM_Zone_22S".*"False_Northing",10000000\.0\].*"Central_Meridian",-51\.0\]/);
  assert.match(RTK.exportar.prjSirgasUtm(-45, 'S'), /Zone_23S/);
  assert.match(RTK.exportar.prjSirgasUtm(-63, 'N'), /Zone_20N.*"False_Northing",0\.0\]/);
  const usados = new Set();
  assert.equal(RTK.exportar.nomeColunaDbf('Ângulo horizontal', usados), 'ANGULO_HOR');
  assert.equal(RTK.exportar.nomeColunaDbf('Ângulo horizontal', usados), 'ANGULO_HO2');
  assert.equal(RTK.exportar.nomeColunaDbf('3D', usados), 'C3D');
});
