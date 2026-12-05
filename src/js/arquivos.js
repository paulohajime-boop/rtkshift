// Leitura e criação de .zip e extração simples de texto de .pdf, sem bibliotecas externas.
(function (RTK) {
  'use strict';

  async function descompactar(bytes, formato) {
    const fluxo = new Blob([bytes]).stream().pipeThrough(new DecompressionStream(formato));
    return new Uint8Array(await new Response(fluxo).arrayBuffer());
  }

  // Pode ser trocado nos testes (Node).
  RTK.compactacao = RTK.compactacao || {
    inflarRaw: (b) => descompactar(b, 'deflate-raw'),
    inflarZlib: (b) => descompactar(b, 'deflate'),
  };

  const latin1 = (bytes) => new TextDecoder('windows-1252').decode(bytes);

  // ---------- ZIP ----------
  async function listar(bytes) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let fimDir = -1;
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { fimDir = i; break; }
    }
    if (fimDir < 0) throw new Error('Arquivo .zip inválido.');
    const total = dv.getUint16(fimDir + 10, true);
    let p = dv.getUint32(fimDir + 16, true);
    const arquivos = [];
    for (let k = 0; k < total; k++) {
      if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('Arquivo .zip inválido.');
      const metodo = dv.getUint16(p + 10, true);
      const tamanho = dv.getUint32(p + 20, true);
      const nLen = dv.getUint16(p + 28, true), xLen = dv.getUint16(p + 30, true), cLen = dv.getUint16(p + 32, true);
      const local = dv.getUint32(p + 42, true);
      const nome = latin1(bytes.subarray(p + 46, p + 46 + nLen));
      p += 46 + nLen + xLen + cLen;
      if (nome.endsWith('/')) continue;
      arquivos.push({
        nome: nome.split('/').pop(),
        async ler() {
          const inicio = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
          const dados = bytes.subarray(inicio, inicio + tamanho);
          if (metodo === 0) return dados;
          if (metodo === 8) return RTK.compactacao.inflarRaw(dados);
          throw new Error(`Compactação não suportada no arquivo ${nome}.`);
        },
      });
    }
    return arquivos;
  }

  // ---------- PDF ----------
  const desescapar = (s) => s.replace(/\\([nrtbf()\\]|[0-7]{1,3})/g, (a, b) =>
    /[0-7]/.test(b) ? String.fromCharCode(parseInt(b, 8)) : ({ n: '\n', r: '', t: '\t', b: '', f: '' }[b] ?? b));

  /** Devolve as linhas de texto das páginas, na ordem em que aparecem. */
  async function extrairTexto(bytes) {
    const bruto = latin1(bytes);
    const re = /stream\r?\n/g;
    const conteudos = [];
    let m;
    while ((m = re.exec(bruto))) {
      const inicio = m.index + m[0].length;
      let fim = bruto.indexOf('endstream', inicio);
      if (fim < 0) break;
      while (fim > inicio && (bruto[fim - 1] === '\n' || bruto[fim - 1] === '\r')) fim--;
      const dicionario = bruto.slice(Math.max(0, m.index - 400), m.index);
      if (!/FlateDecode/.test(dicionario.slice(dicionario.lastIndexOf('<<')))) continue;
      try {
        const texto = latin1(await RTK.compactacao.inflarZlib(bytes.subarray(inicio, fim)));
        if (/\bBT\b/.test(texto) && /T[Jj]/.test(texto)) conteudos.push(texto);
      } catch (e) { /* fluxo que não é texto */ }
      re.lastIndex = fim;
    }
    const linhas = [];
    const tok = /\[((?:[^\]\\]|\\.)*)\]\s*TJ|\(((?:[^()\\]|\\.)*)\)\s*(?:Tj|'|")|(T\*|Td|TD|Tm|ET)\b/g;
    for (const c of conteudos) {
      let atual = '';
      let k;
      while ((k = tok.exec(c))) {
        if (k[1] !== undefined) {
          atual += k[1].replace(/\(((?:[^()\\]|\\.)*)\)|(-?\d+\.?\d*)/g, (a, s, num) =>
            s !== undefined ? desescapar(s) : (Number(num) < -200 ? ' ' : ''));
        } else if (k[2] !== undefined) {
          atual += desescapar(k[2]);
        } else {
          if (atual.trim()) linhas.push(atual.trim());
          atual = '';
        }
      }
      if (atual.trim()) linhas.push(atual.trim());
    }
    return linhas;
  }

  // Tabela do CRC-32 (o mesmo polinômio do zip).
  let tabelaCrc = null;
  function crc32(bytes) {
    if (!tabelaCrc) {
      tabelaCrc = new Uint32Array(256);
      for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        tabelaCrc[n] = c >>> 0;
      }
    }
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) c = tabelaCrc[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  /**
   * Monta um .zip sem compressão ("stored"): os arquivos ficam byte a byte como foram passados.
   * arquivos: [{ nome, conteudo }], com conteudo em texto (gravado em UTF-8) ou Uint8Array.
   * data: momento gravado nos arquivos (padrão: agora).
   */
  function criar(arquivos, data = new Date()) {
    const utf8 = new TextEncoder();
    const hora = (data.getHours() << 11) | (data.getMinutes() << 5) | (data.getSeconds() >> 1);
    const dia = (Math.max(0, data.getFullYear() - 1980) << 9) | ((data.getMonth() + 1) << 5) | data.getDate();
    const locais = [], centrais = [];
    let deslocamento = 0;
    for (const a of arquivos) {
      const nome = utf8.encode(a.nome);
      const dados = typeof a.conteudo === 'string' ? utf8.encode(a.conteudo) : a.conteudo;
      const crc = crc32(dados);
      const cab = new DataView(new ArrayBuffer(30));
      cab.setUint32(0, 0x04034b50, true);
      cab.setUint16(4, 20, true);            // versão necessária
      cab.setUint16(6, 0x0800, true);        // nomes em UTF-8
      cab.setUint16(8, 0, true);             // sem compressão
      cab.setUint16(10, hora, true);
      cab.setUint16(12, dia, true);
      cab.setUint32(14, crc, true);
      cab.setUint32(18, dados.length, true);
      cab.setUint32(22, dados.length, true);
      cab.setUint16(26, nome.length, true);
      locais.push(new Uint8Array(cab.buffer), nome, dados);
      const cen = new DataView(new ArrayBuffer(46));
      cen.setUint32(0, 0x02014b50, true);
      cen.setUint16(4, 20, true);
      cen.setUint16(6, 20, true);
      cen.setUint16(8, 0x0800, true);
      cen.setUint16(10, 0, true);
      cen.setUint16(12, hora, true);
      cen.setUint16(14, dia, true);
      cen.setUint32(16, crc, true);
      cen.setUint32(20, dados.length, true);
      cen.setUint32(24, dados.length, true);
      cen.setUint16(28, nome.length, true);
      cen.setUint32(42, deslocamento, true);
      centrais.push(new Uint8Array(cen.buffer), nome);
      deslocamento += 30 + nome.length + dados.length;
    }
    const tamanhoCentral = centrais.reduce((t, b) => t + b.length, 0);
    const fim = new DataView(new ArrayBuffer(22));
    fim.setUint32(0, 0x06054b50, true);
    fim.setUint16(8, arquivos.length, true);
    fim.setUint16(10, arquivos.length, true);
    fim.setUint32(12, tamanhoCentral, true);
    fim.setUint32(16, deslocamento, true);
    const partes = [...locais, ...centrais, new Uint8Array(fim.buffer)];
    const saida = new Uint8Array(partes.reduce((t, b) => t + b.length, 0));
    let p = 0;
    for (const b of partes) { saida.set(b, p); p += b.length; }
    return saida;
  }

  RTK.zip = { listar, criar, crc32 };
  RTK.pdf = { extrairTexto };
})(globalThis.RTK || (globalThis.RTK = {}));
