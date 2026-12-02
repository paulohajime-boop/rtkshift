// Leitura e escrita dos arquivos de pontos exportados da coletora (CSV/TXT).
(function (RTK) {
  'use strict';

  const SEPARADORES = {
    virgula: { rotulo: 'Vírgula ( , )', car: ',' },
    pontoevirgula: { rotulo: 'Ponto e vírgula ( ; )', car: ';' },
    tab: { rotulo: 'Tabulação', car: '\t' },
    espaco: { rotulo: 'Espaços', car: ' ' },
  };

  const PAPEIS = {
    ignorar: 'Manter como está',
    nome: 'Nome do ponto',
    codigo: 'Código / descrição',
    norte: 'Norte (N)',
    leste: 'Leste (E)',
    altura: 'Altura (h)',
  };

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
      const moda = contagens.sort((a, b) => contagens.filter((v) => v === b).length - contagens.filter((v) => v === a).length)[0];
      const consistentes = contagens.filter((c) => c === moda).length;
      const nota = moda >= 3 ? consistentes * 10 + moda : 0;
      if (nota > melhorNota) { melhor = sep; melhorNota = nota; }
    }
    return melhor;
  }

  function lerNumero(texto, decimal) {
    let t = String(texto).trim();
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
    const cabecalho = opcoes.cabecalho ?? (primeira.length > 0 && primeira.every((c) => Number.isNaN(lerNumero(c, decimal))));
    const nColunas = Math.max(0, ...tabela.map((r) => r.length));
    return { linhas: tabela, separador, decimal, cabecalho, quebra, nColunas };
  }

  /** Sugere o papel de cada coluna olhando os valores. */
  function sugerirColunas(dados) {
    const inicio = dados.cabecalho ? 1 : 0;
    const amostra = dados.linhas.slice(inicio, inicio + 50).filter((r) => r.length);
    const papeis = new Array(dados.nColunas).fill('ignorar');
    const mediana = (c) => {
      const v = amostra.map((r) => lerNumero(r[c], dados.decimal)).filter(Number.isFinite).sort((a, b) => a - b);
      return v.length >= amostra.length * 0.5 ? v[Math.floor(v.length / 2)] : NaN;
    };
    const medianas = [...Array(dados.nColunas).keys()].map(mediana);
    const usar = (papel, cond) => {
      const c = medianas.findIndex((m, i) => papeis[i] === 'ignorar' && cond(m));
      if (c >= 0) papeis[c] = papel;
    };
    usar('norte', (m) => m >= 1000000 && m <= 10000000);
    usar('leste', (m) => m >= 100000 && m < 1000000);
    // Altura: a primeira coluna numérica restante depois de N e E.
    const ultimaCoord = Math.max(papeis.indexOf('norte'), papeis.indexOf('leste'));
    const cAltura = medianas.findIndex((m, i) => i > ultimaCoord && papeis[i] === 'ignorar' && Number.isFinite(m) && m > -500 && m < 9000);
    if (cAltura >= 0) papeis[cAltura] = 'altura';
    const textos = medianas.map((m, i) => i).filter((i) => papeis[i] === 'ignorar' && i < ultimaCoord);
    if (textos.length >= 1) papeis[textos[0]] = 'nome';
    if (textos.length >= 2) papeis[textos[1]] = 'codigo';
    return papeis;
  }

  /** A linha parece ser a base gravada pela coletora? */
  function pareceBase(linha) {
    return linha.some((c) => /base/i.test(c));
  }

  /** Monta o texto de saída. ordem: 'entrada' | 'EN' | 'NE' (troca as colunas de N e E). */
  function escrever(dados, linhasSaida, papeis, ordem, casas = 3) {
    const sep = SEPARADORES[dados.separador].car === ' ' ? ' ' : SEPARADORES[dados.separador].car;
    const iN = papeis.indexOf('norte'), iE = papeis.indexOf('leste');
    const formatar = (v) => {
      const t = v.toFixed(casas);
      return dados.decimal === 'virgula' ? t.replace('.', ',') : t;
    };
    const trocar = (ordem === 'EN' && iN < iE) || (ordem === 'NE' && iE < iN);
    const texto = linhasSaida.map((s) => {
      const r = s.colunas.slice();
      if (s.corrigido) {
        r[iN] = formatar(s.norte);
        r[iE] = formatar(s.leste);
        r[papeis.indexOf('altura')] = formatar(s.altura);
      }
      if (trocar) [r[iN], r[iE]] = [r[iE], r[iN]];
      return r.join(sep);
    });
    return texto.join(dados.quebra) + dados.quebra;
  }

  RTK.pontos = { SEPARADORES, PAPEIS, decodificar, interpretar, sugerirColunas, pareceBase, lerNumero, escrever };
})(globalThis.RTK || (globalThis.RTK = {}));
