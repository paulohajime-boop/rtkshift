// Leitura do resultado do IBGE-PPP: arquivo .zip completo, o .txt de resumo ou o relatório .pdf.
(function (RTK) {
  'use strict';

  /**
   * Número escrito pelo IBGE: "4,123", "-10,456", "1.234,56" (ponto de milhar) ou "7500000.123".
   * Com vírgula, a vírgula é o decimal e os pontos são separadores de milhar.
   */
  function numero(t) {
    let s = String(t ?? '').replace(/[^\d,.\-]/g, '');
    if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
    return s === '' || s === '-' ? NaN : Number(s);
  }

  /**
   * Resultado padronizado:
   * { origem, marco, processado, orbita, modelo, latitude, longitude, norte, leste, mc,
   *   hemisferio, alturaElipsoidal, alturaConvertida, tipoAltura ('normal'|'ortometrica'),
   *   fator, incerteza }
   */
  function novoResultado(origem) {
    return { origem, modelo: '', tipoAltura: 'normal' };
  }

  function completar(r) {
    if (Number.isFinite(r.latitude)) r.hemisferio = r.latitude < 0 ? 'S' : 'N';
    if (!Number.isFinite(r.fator) && Number.isFinite(r.alturaElipsoidal) && Number.isFinite(r.alturaConvertida)) {
      r.fator = r.alturaElipsoidal - r.alturaConvertida;
    }
    const faltando = ['norte', 'leste', 'mc', 'alturaElipsoidal'].filter((k) => !Number.isFinite(r[k]));
    if (faltando.length) throw new Error('Não foi possível ler do relatório: ' + faltando.join(', '));
    return r;
  }

  /** Arquivo .txt do zip do PPP (linhas "CAMPO valor"). */
  function lerTxt(texto) {
    const r = novoResultado('txt');
    const campos = {};
    for (const linha of texto.split(/\r?\n/)) {
      const m = linha.match(/^([A-Z]+)\s+(.*)$/);
      if (m) campos[m[1]] = m[2].trim();
    }
    if (!campos.UTMN && !campos.LAT) throw new Error('O arquivo de texto não parece ser o resumo do IBGE-PPP.');
    r.marco = campos.MARCO;
    r.processado = campos.PROCES;
    r.orbita = campos.ORBITA;
    r.modelo = campos.MODELO || '';
    r.latitude = RTK.geodesia.gmsParaGraus(campos.LAT);
    r.longitude = RTK.geodesia.gmsParaGraus(campos.LON);
    r.norte = numero(campos.UTMN);
    r.leste = numero(campos.UTME);
    r.mc = numero(campos.MC);
    r.alturaElipsoidal = numero(campos.HGEO);
    if (campos.HNOR) {
      r.alturaConvertida = numero(campos.HNOR);
      r.tipoAltura = 'normal';
    } else if (campos.HORT) {
      r.alturaConvertida = numero(campos.HORT);
      r.tipoAltura = 'ortometrica';
    }
    r.fator = numero(campos.FATCOR ?? campos.ONDGEO ?? NaN);
    r.incerteza = numero(campos.INCERT ?? NaN);
    return completar(r);
  }

  /** Relatório .pdf do PPP: extrai o texto das páginas e procura os campos. */
  async function lerPdf(bytes) {
    const tokens = await RTK.pdf.extrairTexto(bytes);
    const r = novoResultado('pdf');
    const achar = (re, de = 0) => tokens.findIndex((t, i) => i >= de && re.test(t));
    const depois = (re) => { const i = achar(re); return i >= 0 ? tokens[i + 1] : undefined; };

    const inicio = achar(/^Em 2000\.4/);
    if (inicio < 0) throw new Error('O PDF não parece ser um relatório do IBGE-PPP.');
    const fim = achar(/^Na data do levantamento/, inicio);
    const trecho = tokens.slice(inicio, fim > 0 ? fim : inicio + 40);
    const iNorte = trecho.findIndex((t) => /^\d{6,8}\.\d+$/.test(t));
    if (iNorte < 0) throw new Error('Coordenadas UTM não encontradas no PDF.');
    r.norte = numero(trecho[iNorte]);
    r.leste = numero(trecho[iNorte + 1]);
    r.mc = numero(trecho[iNorte + 2]);
    r.alturaElipsoidal = numero(trecho[iNorte - 1]);
    const gms = trecho.slice(0, iNorte - 1).join(' ').match(/-?\d+\s*°\s*\d+\s*´\s*\d+,\d+/g) || [];
    r.latitude = RTK.geodesia.gmsParaGraus(gms[0]);
    r.longitude = RTK.geodesia.gmsParaGraus(gms[1]);

    r.modelo = (depois(/^Modelo:?$/) || '').trim();
    const orb = achar(/^Órbitas dos satélites/);
    if (orb >= 0) r.orbita = tokens.slice(orb + 1, orb + 3).find((t) => /[A-Z]{4,}/.test(t));
    const proc = tokens.find((t) => /Processado em:/.test(t));
    if (proc) r.processado = proc.replace(/.*Processado em:\s*/, '');
    const fator = depois(/^Fator para Convers/) ?? depois(/^Ondula/);
    r.fator = numero(fator ?? NaN);
    r.incerteza = numero(depois(/^Incerteza/) ?? NaN);
    const hn = achar(/^Altitude Normal/);
    const ho = achar(/^Altitude Ortom/);
    if (hn >= 0) { r.alturaConvertida = numero(tokens[hn + 1]); r.tipoAltura = 'normal'; }
    else if (ho >= 0) { r.alturaConvertida = numero(tokens[ho + 1]); r.tipoAltura = 'ortometrica'; }
    return completar(r);
  }

  /** Zip do PPP: usa o .txt de resumo; se não houver, o .pdf. */
  async function lerZip(bytes) {
    const arquivos = await RTK.zip.listar(bytes);
    const txt = arquivos.find((a) => /\.\d\d[oO]\.txt$|\.txt$/i.test(a.nome) && !/LEIAME/i.test(a.nome));
    if (txt) {
      const r = lerTxt(RTK.pontos.decodificar(await txt.ler()));
      r.origem = 'zip';
      return r;
    }
    const pdf = arquivos.find((a) => /\.pdf$/i.test(a.nome));
    if (pdf) {
      const r = await lerPdf(await pdf.ler());
      r.origem = 'zip';
      return r;
    }
    throw new Error('O zip não tem o resumo (.txt) nem o relatório (.pdf) do PPP.');
  }

  /** Decide pelo conteúdo do arquivo. */
  async function lerArquivo(nome, bytes) {
    const assinatura = String.fromCharCode(...bytes.subarray(0, 4));
    if (assinatura.startsWith('PK')) return lerZip(bytes);
    if (assinatura === '%PDF') return lerPdf(bytes);
    return lerTxt(RTK.pontos.decodificar(bytes));
  }

  /** Nome do modelo → grade embutida que corresponde a ele (ou null). */
  function gradeDoModelo(modelo) {
    const m = String(modelo || '').toUpperCase();
    if (!m.includes('HGEOHNOR')) return null;
    if (m.includes('SANTANA')) return null;
    if (m.includes('2025')) return 'hgeoHNOR2025_IMBITUBA';
    return 'hgeoHNOR2020_IMBITUBA'; // "hgeoHNOR_IMBITUBA" sem ano: versão 2020
  }

  RTK.ppp = { lerTxt, lerPdf, lerZip, lerArquivo, gradeDoModelo };
})(globalThis.RTK || (globalThis.RTK = {}));
