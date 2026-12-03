// Leitura dos arquivos de pontos exportados da coletora (CSV/TXT) e montagem do arquivo de saída.
(function (RTK) {
  'use strict';

  const SEPARADORES = {
    virgula: { rotulo: 'Vírgula ( , )', car: ',' },
    pontoevirgula: { rotulo: 'Ponto e vírgula ( ; )', car: ';' },
    tab: { rotulo: 'Tabulação', car: '\t' },
    espaco: { rotulo: 'Espaço', car: ' ' },
  };

  const PAPEIS = {
    ignorar: 'Descartar',
    nome: 'Nome do ponto',
    codigo: 'Código / descrição',
    norte: 'Norte (N)',
    leste: 'Leste (E)',
    altura: 'Altura (h)',
    latitude: 'Latitude',
    longitude: 'Longitude',
    status: 'Status da solução',
    atributo: 'Atributo (copiar)',
  };

  // Papéis que só podem estar em uma coluna.
  const UNICOS = ['nome', 'codigo', 'norte', 'leste', 'altura', 'latitude', 'longitude', 'status'];

  // Graus, minutos e segundos com qualquer separador, sinal ou letra do hemisfério
  // (ex.: "-22:33:44.12345", "-22 33 44,1", "022°33′44.12345″S").
  const RE_GMS = /^([-+]?)(\d{1,3})\s*([:°\s])\s*(\d{1,2})\s*([:\s´'′])\s*(\d{1,2})(?:[.,](\d+))?\s*(["˝″]?)\s*([NSEWLO]?)$/i;
  const RE_STATUS = /^(rtk[\s_-]*)?(fix(ed|o)?|float(ing)?|flutuante|single|aut[oô]nom[oa]|dgps|dgnss|sbas|ppp|nenhum[ao]?|none|invalid[oa]?)$/i;

  /** Texto do arquivo: tenta UTF-8 e cai para Windows-1252 se houver caracteres inválidos. */
  function decodificar(bytes) {
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^﻿/, '');
    } catch (e) {
      return new TextDecoder('windows-1252').decode(bytes);
    }
  }

  function dividir(linha, sep) {
    if (sep === 'espaco') return linha.trim().split(/\s+/);
    return linha.split(SEPARADORES[sep].car).map((c) => c.trim());
  }

  function detectarSeparador(linhas) {
    const amostra = linhas.slice(0, 30);
    let melhor = 'virgula', melhorNota = -1;
    for (const sep of Object.keys(SEPARADORES)) {
      const contagens = amostra.map((l) => dividir(l, sep).length);
      const freq = new Map();
      contagens.forEach((c) => freq.set(c, (freq.get(c) || 0) + 1));
      const [moda, consistentes] = [...freq.entries()].sort((a, b) => b[1] - a[1])[0] || [0, 0];
      const nota = moda >= 3 ? consistentes * 10 + moda : 0;
      if (nota > melhorNota) { melhor = sep; melhorNota = nota; }
    }
    return melhor;
  }

  function lerNumero(texto, decimal) {
    let t = String(texto ?? '').trim();
    if (decimal === 'virgula') t = t.replace(/\./g, '').replace(',', '.');
    if (!/^[-+]?\d+(\.\d+)?$/.test(t)) return NaN;
    return Number(t);
  }

  function detectarDecimal(linhas, sep) {
    let virgulas = 0, pontos = 0;
    for (const l of linhas.slice(0, 30)) {
      for (const c of dividir(l, sep)) {
        if (/^[-+]?\d+,\d+$/.test(c)) virgulas++;
        if (/^[-+]?\d+\.\d+$/.test(c)) pontos++;
      }
    }
    return virgulas > pontos ? 'virgula' : 'ponto';
  }

  /** Interpreta o texto com as opções dadas (as ausentes são detectadas). */
  function interpretar(texto, opcoes = {}) {
    const quebra = texto.includes('\r\n') ? '\r\n' : '\n';
    const linhas = texto.split(/\r?\n/);
    while (linhas.length && !linhas[linhas.length - 1].trim()) linhas.pop();
    const separador = opcoes.separador || detectarSeparador(linhas.filter((l) => l.trim()));
    const decimal = opcoes.decimal || detectarDecimal(linhas, separador);
    const tabela = linhas.map((l) => (l.trim() ? dividir(l, separador) : []));
    const primeira = tabela[0] || [];
    const cabecalho = opcoes.cabecalho ?? (primeira.length > 0 && primeira.every((c) => Number.isNaN(lerNumero(c, decimal)) && !RE_GMS.test(c)));
    const nColunas = Math.max(0, ...tabela.map((r) => r.length));
    return { linhas: tabela, separador, decimal, cabecalho, quebra, nColunas };
  }

  /** Sugere o papel de cada coluna olhando os valores. */
  function sugerirColunas(dados) {
    const inicio = dados.cabecalho ? 1 : 0;
    const amostra = dados.linhas.slice(inicio, inicio + 50).filter((r) => r.length);
    const nCol = dados.nColunas;
    const papeis = new Array(nCol).fill('ignorar');
    const valores = (c) => amostra.map((r) => r[c]).filter((v) => v !== undefined && v !== '');
    const fracao = (c, teste) => { const v = valores(c); return v.length ? v.filter(teste).length / v.length : 0; };
    const mediana = (c) => {
      const v = amostra.map((r) => lerNumero(r[c], dados.decimal)).filter(Number.isFinite).sort((a, b) => a - b);
      return v.length >= amostra.length * 0.5 ? v[Math.floor(v.length / 2)] : NaN;
    };
    const medianas = [...Array(nCol).keys()].map(mediana);
    const livre = (i) => papeis[i] === 'ignorar';
    const usar = (papel, cond) => {
      const c = medianas.findIndex((m, i) => livre(i) && cond(m, i));
      if (c >= 0) papeis[c] = papel;
      return c;
    };

    usar('norte', (m) => m >= 1000000 && m <= 10000000);
    usar('leste', (m) => m >= 100000 && m < 1000000);
    const ultimaCoord = Math.max(papeis.indexOf('norte'), papeis.indexOf('leste'));
    // Altura: a primeira coluna numérica depois de N e E.
    usar('altura', (m, i) => i > ultimaCoord && Number.isFinite(m) && m > -500 && m < 9000);

    // Latitude e longitude (GMS ou graus decimais com muitas casas).
    const geo = [...Array(nCol).keys()].filter((i) => livre(i) && (
      fracao(i, (v) => RE_GMS.test(v)) > 0.8 ||
      (fracao(i, (v) => /^[-+]?\d{1,3}\.\d{6,}$/.test(v)) > 0.8 && Math.abs(medianas[i]) <= 180)));
    if (geo.length >= 2) { papeis[geo[0]] = 'latitude'; papeis[geo[1]] = 'longitude'; }

    // Status da solução (FIX, FLOAT...).
    const iStatus = [...Array(nCol).keys()].find((i) => livre(i) && fracao(i, (v) => RE_STATUS.test(v.trim())) > 0.8);
    if (iStatus !== undefined) papeis[iStatus] = 'status';

    // Nome e código: colunas de texto antes das coordenadas.
    const textos = [...Array(nCol).keys()].filter((i) => livre(i) && i < ultimaCoord);
    if (textos.length >= 1) papeis[textos[0]] = 'nome';
    if (textos.length >= 2) papeis[textos[1]] = 'codigo';
    // Código depois das coordenadas, se ainda não houver: coluna de texto não numérica.
    if (!papeis.includes('codigo')) {
      const c = [...Array(nCol).keys()].find((i) => livre(i) && i > ultimaCoord && !Number.isFinite(medianas[i]) && fracao(i, (v) => /[A-Za-zÀ-ú]/.test(v)) > 0.5);
      if (c !== undefined) papeis[c] = 'codigo';
    }
    // Precisões (números pequenos) viram atributo.
    medianas.forEach((m, i) => { if (livre(i) && Number.isFinite(m) && Math.abs(m) < 10 && fracao(i, (v) => /\.\d/.test(v) || /,\d/.test(v)) > 0.5) papeis[i] = 'atributo'; });
    return papeis;
  }

  /** A linha parece ser a base gravada pela coletora? */
  function pareceBase(linha) {
    return linha.some((c) => /base/i.test(c));
  }

  /** Índices de todas as linhas da base: a primeira linha de dados e as que repetem seu nome ou têm "set_base". */
  function linhasDaBase(dados, papeis, primeira) {
    if (primeira < 0) return [];
    const iNome = papeis.indexOf('nome');
    const nomeBase = iNome >= 0 ? dados.linhas[primeira][iNome] : undefined;
    const inicio = dados.cabecalho ? 1 : 0;
    const lista = [];
    dados.linhas.forEach((l, i) => {
      if (i < inicio || !l.length) return;
      if (i === primeira || (nomeBase && l[iNome] === nomeBase) || l.some((c) => /^set_?base$/i.test(c))) lista.push(i);
    });
    return lista;
  }

  // ---------- Saída ----------

  const RE_GMS_PARTES = RE_GMS;
  const OPOSTA = { S: 'N', N: 'S', W: 'E', E: 'W', O: 'L', L: 'O' };

  /** Formato padrão para GMS quando a entrada não traz latitude/longitude. */
  const GMS_PADRAO = { tipo: 'gms', sepG: ':', sepM: ':', sepS: '', larguraGraus: 0, casas: 5, letra: null };

  /** Formato da latitude/longitude de entrada, para repetir na saída. */
  function detectarFormatoGeo(dados, papeis) {
    const c = papeis.indexOf('latitude');
    if (c < 0) return { tipo: 'decimal' };
    const inicio = dados.cabecalho ? 1 : 0;
    const exemplo = (col) => ((dados.linhas.slice(inicio).find((l) => l[col]) || [])[col] || '').trim();
    const m = exemplo(c).match(RE_GMS_PARTES);
    if (!m) return { tipo: 'decimal' };
    const formato = {
      tipo: 'gms',
      sepG: m[3] === ' ' ? ' ' : m[3],
      sepM: m[5] === ' ' ? ' ' : m[5],
      sepS: m[8] || '',
      larguraGraus: m[2].length > 1 && m[2].startsWith('0') ? m[2].length : 0,
      casas: m[7] ? m[7].length : 0,
      letra: null,
    };
    if (m[9]) {
      // Hemisfério em letra: guarda as letras usadas (ex.: S/N e W/E, ou O/L).
      const lat = m[9].toUpperCase();
      const mLon = exemplo(papeis.indexOf('longitude')).match(RE_GMS_PARTES);
      const lon = mLon && mLon[9] ? mLon[9].toUpperCase() : 'W';
      formato.letra = {
        lat: { neg: lat === 'N' ? 'S' : lat, pos: lat === 'N' ? 'N' : OPOSTA[lat] },
        lon: { neg: lon === 'E' || lon === 'L' ? OPOSTA[lon] : lon, pos: lon === 'E' || lon === 'L' ? lon : OPOSTA[lon] },
      };
      // Para longitude: largura dos graus pela própria coluna (ex.: "048").
      if (mLon && mLon[2].length > 1 && mLon[2].startsWith('0')) formato.larguraGrausLon = mLon[2].length;
    }
    return formato;
  }

  /** Escreve latitude (eixo 'lat') ou longitude (eixo 'lon') no formato dado. */
  function formatarGeo(valor, formato, decimal, eixo = 'lat') {
    let t;
    if (formato.tipo === 'gms') {
      const f = { ...GMS_PADRAO, ...formato };
      if (formato.separador && !formato.sepG) { f.sepG = formato.separador; f.sepM = formato.separador; }
      let total = Math.abs(valor) * 3600;
      const fator = 10 ** f.casas;
      total = Math.round(total * fator) / fator;
      const g = Math.floor(total / 3600);
      const m = Math.floor((total - g * 3600) / 60);
      const s = total - g * 3600 - m * 60;
      const ss = s.toFixed(f.casas).padStart(f.casas ? f.casas + 3 : 2, '0');
      const mm = String(m).padStart(2, '0');
      const largura = eixo === 'lon' && f.larguraGrausLon ? f.larguraGrausLon : f.larguraGraus;
      const gg = String(g).padStart(largura, '0');
      const corpo = `${gg}${f.sepG}${mm}${f.sepM}${ss}${f.sepS}`;
      if (f.letra) {
        const letras = f.letra[eixo];
        t = corpo + (valor < 0 ? letras.neg : letras.pos);
      } else {
        t = (valor < 0 ? '-' : '') + corpo;
      }
    } else {
      t = valor.toFixed(9);
    }
    return decimal === 'virgula' ? t.replace('.', ',') : t;
  }

  /**
   * Monta o texto de saída só com o que foi calculado (e os atributos marcados).
   * op: { ordem: 'NE'|'EN', separador, decimal, cabecalho, codigo, geo, formatoGeo,
   *       outraAltura, nomeAltura, nomeOutraAltura, mc, hemisferio, casas }
   */
  function montarSaida(dados, papeis, saida, op) {
    const sep = SEPARADORES[op.separador].car;
    const casas = op.casas ?? 3;
    const num = (v) => {
      if (!Number.isFinite(v)) return '';
      const t = v.toFixed(casas);
      return op.decimal === 'virgula' ? t.replace('.', ',') : t;
    };
    const idx = (p) => papeis.indexOf(p);
    const nomeColuna = (i, padrao) => (dados.cabecalho && dados.linhas[0][i] ? dados.linhas[0][i] : padrao);
    const atributos = papeis.map((p, i) => (p === 'atributo' || p === 'status' ? i : -1)).filter((i) => i >= 0);

    const colunas = [];
    colunas.push({ titulo: 'Nome', valor: (s) => (idx('nome') >= 0 ? s.colunas[idx('nome')] ?? '' : '') });
    if (op.codigo && idx('codigo') >= 0) colunas.push({ titulo: 'Codigo', valor: (s) => s.colunas[idx('codigo')] ?? '' });
    const cN = { titulo: 'Norte', valor: (s) => num(s.norte) };
    const cE = { titulo: 'Leste', valor: (s) => num(s.leste) };
    colunas.push(...(op.ordem === 'EN' ? [cE, cN] : [cN, cE]));
    colunas.push({ titulo: op.nomeAltura, valor: (s) => num(s.altura) });
    if (op.outraAltura) colunas.push({ titulo: op.nomeOutraAltura, valor: (s) => num(s.outraAltura) });
    if (op.geo) {
      const geo = (s) => s._geo || (s._geo = RTK.geodesia.utmParaGeo(s.leste, s.norte, op.mc, op.hemisferio));
      colunas.push({ titulo: 'Latitude', valor: (s) => formatarGeo(geo(s).lat, op.formatoGeo, op.decimal, 'lat') });
      colunas.push({ titulo: 'Longitude', valor: (s) => formatarGeo(geo(s).lon, op.formatoGeo, op.decimal, 'lon') });
    }
    atributos.forEach((i, k) => colunas.push({
      titulo: nomeColuna(i, papeis[i] === 'status' ? 'Status' : `Atributo${k + 1}`),
      valor: (s) => (s.ehBase ? '' : s.colunas[i] ?? ''),
    }));

    const linhas = [];
    if (op.cabecalho) linhas.push(colunas.map((c) => c.titulo).join(sep));
    for (const s of saida) {
      if (!s.corrigido) continue;
      linhas.push(colunas.map((c) => c.valor(s)).join(sep));
    }
    return linhas.join(dados.quebra) + dados.quebra;
  }

  RTK.pontos = {
    SEPARADORES, PAPEIS, UNICOS, decodificar, interpretar, sugerirColunas, pareceBase, linhasDaBase,
    lerNumero, detectarFormatoGeo, formatarGeo, montarSaida, GMS_PADRAO,
  };
})(globalThis.RTK || (globalThis.RTK = {}));
