// Formatos de exportação além do texto: Google Earth (KML).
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

  RTK.exportar = { kml, scr, escaparXml };
})(globalThis.RTK || (globalThis.RTK = {}));
