// Formatos de exportação além do texto: Google Earth (KML), AutoCAD (.scr) e Shapefile.
(function (RTK) {
  'use strict';

  const escaparXml = (t) => String(t ?? '').replace(/[<>&"']/g, (c) =>
    ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));

  /**
   * Monta o KML do levantamento corrigido.
   *
   * saida: lista de pontos de RTK.correcao.corrigir (só os `corrigido` entram; a base vem com `ehBase`).
   * op: {
   *   nome: nome do documento,
   *   mc, hemisferio: fuso das coordenadas UTM de saída,
   *   altura: 'terreno' (colado no relevo) ou 'absoluta' (acima do geoide),
   *   campoAltura: 'altura' ou 'outraAltura', o campo que guarda a altitude normal/ortométrica,
   *   rotuloAltura: nome da altura mostrada no balão,
   *   nomeNoMapa, pastaPorCodigo, balao: opções da tela,
   *   casas: casas decimais de N, E e altura (padrão 3)
   * }
   *
   * O Google Earth usa WGS84; a diferença para o SIRGAS 2000 é de poucos centímetros e não é convertida.
   */
  function kml(dados, papeis, saida, op) {
    const casas = op.casas ?? 3;
    const num = (v) => (Number.isFinite(v) ? v.toFixed(casas) : '');
    const iNome = papeis.indexOf('nome'), iCod = papeis.indexOf('codigo');
    const atributos = papeis.map((p, i) => (p === 'atributo' || p === 'status' ? i : -1)).filter((i) => i >= 0);
    const tituloAtributo = (i, k) => (dados.cabecalho && dados.linhas[0][i]
      ? dados.linhas[0][i] : (papeis[i] === 'status' ? 'Status' : `Atributo ${k + 1}`));
    const absoluta = op.altura === 'absoluta';
    const pontos = saida.filter((s) => s.corrigido);

    const placemark = (s, recuo) => {
      const g = RTK.geodesia.utmParaGeo(s.leste, s.norte, op.mc, op.hemisferio);
      const nome = iNome >= 0 ? s.colunas[iNome] ?? '' : '';
      const cod = iCod >= 0 ? s.colunas[iCod] ?? '' : '';
      const r = recuo;
      const L = [`${r}<Placemark>`, `${r}  <name>${escaparXml(nome || (s.ehBase ? 'Base' : ''))}</name>`];
      L.push(`${r}  <styleUrl>#${s.ehBase ? 'base' : 'ponto'}</styleUrl>`);
      if (op.balao) {
        const campos = [];
        if (s.ehBase) campos.push(['Tipo', 'Base corrigida']);
        if (iCod >= 0) campos.push(['Código', cod]);
        campos.push(['Norte', num(s.norte)], ['Leste', num(s.leste)], [op.rotuloAltura || 'Altura', num(s.altura)]);
        if (!s.ehBase) atributos.forEach((i, k) => campos.push([tituloAtributo(i, k), s.colunas[i] ?? '']));
        L.push(`${r}  <ExtendedData>`);
        for (const [n, v] of campos) L.push(`${r}    <Data name="${escaparXml(n)}"><value>${escaparXml(v)}</value></Data>`);
        L.push(`${r}  </ExtendedData>`);
      }
      const alt = absoluta ? num(s[op.campoAltura]) || '0' : '0';
      L.push(`${r}  <Point>${absoluta ? '<altitudeMode>absolute</altitudeMode>' : ''}` +
        `<coordinates>${g.lon.toFixed(9)},${g.lat.toFixed(9)},${alt}</coordinates></Point>`);
      L.push(`${r}</Placemark>`);
      return L.join('\n');
    };

    // Cores no formato do KML: aabbggrr.
    const escalaRotulo = op.nomeNoMapa ? '0.8' : '0';
    const L = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<kml xmlns="http://www.opengis.net/kml/2.2">',
      '<Document>',
      `  <name>${escaparXml(op.nome)}</name>`,
      '  <description>Levantamento corrigido pelo RTKShift (SIRGAS 2000).</description>',
      '  <Style id="ponto"><IconStyle><color>ff00d7ff</color><scale>0.7</scale>' +
        '<Icon><href>http://maps.google.com/mapfiles/kml/shapes/placemark_circle.png</href></Icon></IconStyle>' +
        `<LabelStyle><scale>${escalaRotulo}</scale></LabelStyle></Style>`,
      '  <Style id="base"><IconStyle><color>ff0000ff</color><scale>1.1</scale>' +
        '<Icon><href>http://maps.google.com/mapfiles/kml/shapes/triangle.png</href></Icon></IconStyle>' +
        `<LabelStyle><scale>${op.nomeNoMapa ? '0.9' : '0'}</scale></LabelStyle></Style>`,
    ];
    const bases = pontos.filter((s) => s.ehBase);
    const demais = pontos.filter((s) => !s.ehBase);
    if (op.pastaPorCodigo && iCod >= 0) {
      if (bases.length) L.push('  <Folder><name>Base corrigida</name>', ...bases.map((s) => placemark(s, '    ')), '  </Folder>');
      const grupos = new Map();
      for (const s of demais) {
        const cod = s.colunas[iCod] || 'Sem código';
        if (!grupos.has(cod)) grupos.set(cod, []);
        grupos.get(cod).push(s);
      }
      for (const [cod, lista] of grupos) {
        L.push(`  <Folder><name>${escaparXml(cod)}</name>`, ...lista.map((s) => placemark(s, '    ')), '  </Folder>');
      }
    } else {
      L.push(...bases.map((s) => placemark(s, '  ')), ...demais.map((s) => placemark(s, '  ')));
    }
    L.push('</Document>', '</kml>');
    return L.join('\n') + '\n';
  }

  /**
   * Scripts do AutoCAD, no formato pedido pelos clientes:
   *   PONTOS_POINT.SCR  →  point E,N,h
   *   PONTOS_TEXTO.SCR  →  text E,N,h <altura do texto> 0 <rótulo>
   * Comandos em minúsculas, 3 casas com ponto decimal (a vírgula separa X, Y e Z),
   * fim de linha do Windows e uma quebra depois da última linha.
   * Ponto sem rótulo (código ou nome vazio) não ganha linha de texto: um texto vazio
   * encerraria o comando no meio do script.
   *
   * op: { rotulo: 'codigo' | 'nome', alturaTexto: '1', casas: 3 }
   */
  function scr(dados, papeis, saida, op) {
    const casas = op.casas ?? 3;
    const iNome = papeis.indexOf('nome'), iCod = papeis.indexOf('codigo');
    const iRotulo = op.rotulo === 'codigo' && iCod >= 0 ? iCod : iNome;
    const pontos = [], textos = [];
    for (const s of saida) {
      if (!s.corrigido) continue;
      const xyz = `${s.leste.toFixed(casas)},${s.norte.toFixed(casas)},${s.altura.toFixed(casas)}`;
      pontos.push(`point ${xyz}`);
      const rotulo = String(iRotulo >= 0 ? s.colunas[iRotulo] ?? '' : '').trim();
      if (rotulo) textos.push(`text ${xyz} ${op.alturaTexto} 0 ${rotulo}`);
    }
    const juntar = (l) => (l.length ? l.join('\r\n') + '\r\n' : '');
    return { pontos: juntar(pontos), textos: juntar(textos), semRotulo: pontos.length - textos.length };
  }

  // ---------- Shapefile ----------
  // Especificação: "ESRI Shapefile Technical Description" (1998) e dBASE III para o .dbf.

  /** Nome de coluna do .dbf: até 10 letras, sem acento, maiúsculas, único na tabela. */
  function nomeColunaDbf(texto, usados) {
    let base = String(texto).normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase()
      .replace(/[^A-Z0-9_]+/g, '_').replace(/^_+|_+$/g, '') || 'CAMPO';
    if (/^[0-9]/.test(base)) base = 'C' + base;
    base = base.slice(0, 10);
    let nome = base, n = 1;
    while (usados.has(nome)) { const suf = String(++n); nome = base.slice(0, 10 - suf.length) + suf; }
    usados.add(nome);
    return nome;
  }

  /** Texto do .prj (formato ESRI) para SIRGAS 2000 / UTM no fuso do meridiano central `mc`. */
  function prjSirgasUtm(mc, hemisferio) {
    const fuso = Math.round((mc + 183) / 6);
    const sul = hemisferio !== 'N';
    return `PROJCS["SIRGAS_2000_UTM_Zone_${fuso}${sul ? 'S' : 'N'}",GEOGCS["GCS_SIRGAS_2000",DATUM["D_SIRGAS_2000",` +
      'SPHEROID["GRS_1980",6378137.0,298.257222101]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],' +
      'PROJECTION["Transverse_Mercator"],PARAMETER["False_Easting",500000.0],' +
      `PARAMETER["False_Northing",${sul ? '10000000.0' : '0.0'}],PARAMETER["Central_Meridian",${mc.toFixed(1)}],` +
      'PARAMETER["Scale_Factor",0.9996],PARAMETER["Latitude_Of_Origin",0.0],UNIT["Meter",1.0]]';
  }

  /**
   * Monta o shapefile de pontos do levantamento corrigido.
   * op: {
   *   nome: nome dos arquivos de dentro (sem extensão),
   *   mc, hemisferio: fuso das coordenadas UTM de saída (vai para o .prj),
   *   z: true = ponto com cota (PointZ), false = ponto 2D (a altura fica só na tabela),
   *   atributos: incluir as colunas marcadas como atributo ou status,
   *   casas: casas decimais (padrão 3)
   * }
   * Devolve { arquivos: [{ nome, conteudo }], tabela: { colunas, linhas } } (a tabela é a do .dbf, para a prévia).
   */
  function shapefile(dados, papeis, saida, op) {
    const casas = op.casas ?? 3;
    const utf8 = new TextEncoder();
    const pontos = saida.filter((s) => s.corrigido);
    const iNome = papeis.indexOf('nome'), iCod = papeis.indexOf('codigo');
    const atributos = op.atributos ? papeis.map((p, i) => (p === 'atributo' || p === 'status' ? i : -1)).filter((i) => i >= 0) : [];
    const tituloAtributo = (i, k) => (dados.cabecalho && dados.linhas[0][i]
      ? dados.linhas[0][i] : (papeis[i] === 'status' ? 'STATUS' : `ATRIB${k + 1}`));

    // Colunas do .dbf
    const usados = new Set();
    const texto = (titulo, valor) => ({ nome: nomeColunaDbf(titulo, usados), tipo: 'C', valor });
    const numero = (titulo, valor, largura) => ({ nome: nomeColunaDbf(titulo, usados), tipo: 'N', largura, decimais: casas, valor });
    const colunas = [texto('NOME', (s) => (iNome >= 0 ? s.colunas[iNome] ?? '' : ''))];
    if (iCod >= 0) colunas.push(texto('CODIGO', (s) => (s.ehBase ? '' : s.colunas[iCod] ?? '')));
    colunas.push(texto('TIPO', (s) => (s.ehBase ? 'BASE' : 'PONTO')));
    colunas.push(numero('E', (s) => s.leste, 16), numero('N', (s) => s.norte, 16), numero('H', (s) => s.altura, 12));
    atributos.forEach((i, k) => colunas.push(texto(tituloAtributo(i, k), (s) => (s.ehBase ? '' : s.colunas[i] ?? ''))));

    const valores = pontos.map((s) => colunas.map((c) => {
      if (c.tipo === 'N') return Number.isFinite(c.valor(s)) ? c.valor(s).toFixed(c.decimais) : '';
      return String(c.valor(s) ?? '');
    }));
    // Texto: largura pelo maior valor em bytes (UTF-8), de 1 a 254; corta sem quebrar letra.
    const cortar = (t, max) => { let b = utf8.encode(t); while (b.length > max) { t = t.slice(0, -1); b = utf8.encode(t); } return b; };
    colunas.forEach((c, k) => {
      if (c.tipo === 'C') c.largura = Math.min(254, Math.max(1, ...valores.map((v) => utf8.encode(v[k]).length)));
    });

    // .dbf
    const tamCab = 32 + 32 * colunas.length + 1;
    const tamReg = 1 + colunas.reduce((t, c) => t + c.largura, 0);
    const dbf = new Uint8Array(tamCab + tamReg * pontos.length + 1);
    const dvDbf = new DataView(dbf.buffer);
    const hoje = new Date();
    dbf[0] = 0x03;
    dbf[1] = hoje.getFullYear() - 1900; dbf[2] = hoje.getMonth() + 1; dbf[3] = hoje.getDate();
    dvDbf.setUint32(4, pontos.length, true);
    dvDbf.setUint16(8, tamCab, true);
    dvDbf.setUint16(10, tamReg, true);
    colunas.forEach((c, k) => {
      const p = 32 + 32 * k;
      dbf.set(utf8.encode(c.nome), p);
      dbf[p + 11] = c.tipo.charCodeAt(0);
      dbf[p + 16] = c.largura;
      dbf[p + 17] = c.tipo === 'N' ? c.decimais : 0;
    });
    dbf[tamCab - 1] = 0x0d;
    valores.forEach((v, r) => {
      let p = tamCab + r * tamReg;
      dbf[p++] = 0x20; // registro não apagado
      colunas.forEach((c, k) => {
        const campo = new Uint8Array(c.largura).fill(0x20);
        if (c.tipo === 'C') campo.set(cortar(v[k], c.largura), 0);
        else { const b = utf8.encode(v[k].slice(-c.largura)); campo.set(b, c.largura - b.length); }
        dbf.set(campo, p);
        p += c.largura;
      });
    });
    dbf[dbf.length - 1] = 0x1a;

    // .shp e .shx
    const tipo = op.z ? 11 : 1;
    const tamConteudo = op.z ? 36 : 20; // bytes de cada registro, sem o cabeçalho de 8
    const shp = new Uint8Array(100 + pontos.length * (8 + tamConteudo));
    const shx = new Uint8Array(100 + pontos.length * 8);
    const dvShp = new DataView(shp.buffer), dvShx = new DataView(shx.buffer);
    const xs = pontos.map((s) => s.leste), ys = pontos.map((s) => s.norte), zs = pontos.map((s) => s.altura);
    const caixa = pontos.length
      ? [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys), Math.min(...zs), Math.max(...zs)]
      : [0, 0, 0, 0, 0, 0];
    for (const [dv, bytes] of [[dvShp, shp.length], [dvShx, shx.length]]) {
      dv.setInt32(0, 9994, false);
      dv.setInt32(24, bytes / 2, false);   // tamanho em palavras de 16 bits
      dv.setInt32(28, 1000, true);
      dv.setInt32(32, tipo, true);
      caixa.slice(0, 4).forEach((v, k) => dv.setFloat64(36 + 8 * k, v, true));
      if (op.z) { dv.setFloat64(68, caixa[4], true); dv.setFloat64(76, caixa[5], true); }
    }
    pontos.forEach((s, k) => {
      const p = 100 + k * (8 + tamConteudo);
      dvShp.setInt32(p, k + 1, false);
      dvShp.setInt32(p + 4, tamConteudo / 2, false);
      dvShp.setInt32(p + 8, tipo, true);
      dvShp.setFloat64(p + 12, s.leste, true);
      dvShp.setFloat64(p + 20, s.norte, true);
      // M (medida) sem dado: a especificação trata valores abaixo de -1e38 como "sem dado", e a camada fica PointZ.
      if (op.z) { dvShp.setFloat64(p + 28, s.altura, true); dvShp.setFloat64(p + 36, -1e39, true); }
      dvShx.setInt32(100 + 8 * k, p / 2, false);
      dvShx.setInt32(100 + 8 * k + 4, tamConteudo / 2, false);
    });

    return {
      arquivos: [
        { nome: `${op.nome}.shp`, conteudo: shp },
        { nome: `${op.nome}.shx`, conteudo: shx },
        { nome: `${op.nome}.dbf`, conteudo: dbf },
        { nome: `${op.nome}.prj`, conteudo: prjSirgasUtm(op.mc, op.hemisferio) },
        { nome: `${op.nome}.cpg`, conteudo: 'UTF-8' },
      ],
      tabela: { colunas: colunas.map((c) => ({ nome: c.nome, numero: c.tipo === 'N' })), linhas: valores },
    };
  }

  RTK.exportar = { kml, scr, shapefile, prjSirgasUtm, nomeColunaDbf, escaparXml };
})(globalThis.RTK || (globalThis.RTK = {}));
