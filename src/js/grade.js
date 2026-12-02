// Grades do modelo hgeoHNOR do IBGE (fator de conversão entre altitude geométrica e normal)
// e interpolação por spline bicúbica, como recomenda o IBGE.
(function (RTK) {
  'use strict';

  const JANELA = 12; // pontos por eixo usados na spline (12 x 12)

  /** Lê o texto de uma grade (.grd): cabeçalho JSON + base64 de gzip(Int32 em diferenças). */
  async function carregarGrade(texto, descompactarGzip) {
    const [linhaCabecalho, base64] = texto.trim().split('\n');
    const cab = JSON.parse(linhaCabecalho);
    const bytes = await descompactarGzip(base64ParaBytes(base64.trim()));
    const diferencas = new Int32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
    const valores = new Float64Array(cab.nLon * cab.nLat);
    for (let r = 0; r < cab.nLat; r++) {
      let acumulado = 0;
      for (let c = 0; c < cab.nLon; c++) {
        const k = r * cab.nLon + c;
        acumulado = c === 0 ? diferencas[k] : acumulado + diferencas[k];
        valores[k] = acumulado / cab.escala;
      }
    }
    return { ...cab, valores };
  }

  function base64ParaBytes(b64) {
    if (typeof atob === 'function') {
      const bin = atob(b64);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    }
    return new Uint8Array(Buffer.from(b64, 'base64'));
  }

  async function descompactarGzipNavegador(bytes) {
    const fluxo = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Uint8Array(await new Response(fluxo).arrayBuffer());
  }

  /** Spline cúbica natural pelos pontos y[0..n-1] (x = 0..n-1), avaliada em t. */
  function splineNatural(y, t) {
    const n = y.length;
    const b = new Float64Array(n), r = new Float64Array(n), c = new Float64Array(n);
    b[0] = b[n - 1] = 1;
    for (let i = 1; i < n - 1; i++) {
      b[i] = 4; c[i] = 1;
      r[i] = 6 * (y[i + 1] - 2 * y[i] + y[i - 1]);
    }
    for (let i = 1; i < n; i++) {
      const a = i < n - 1 ? 1 : 0;
      const m = a / b[i - 1];
      b[i] -= m * c[i - 1];
      r[i] -= m * r[i - 1];
    }
    const M = new Float64Array(n);
    M[n - 1] = r[n - 1] / b[n - 1];
    for (let i = n - 2; i >= 0; i--) M[i] = (r[i] - c[i] * M[i + 1]) / b[i];
    const k = Math.min(Math.max(Math.floor(t), 0), n - 2);
    const u = t - k;
    return (1 - u) * y[k] + u * y[k + 1] +
      (((1 - u) ** 3 - (1 - u)) * M[k]) / 6 + ((u ** 3 - u) * M[k + 1]) / 6;
  }

  /** Valor da grade em (lat, lon) em graus decimais. Retorna NaN fora da grade. */
  function interpolar(grade, lat, lon) {
    const gx = ((lon % 360) + 360) % 360 * grade.passo - 0.5 - grade.i0;
    const gy = lat * grade.passo - 0.5 - grade.j0;
    if (gx < 0 || gy < 0 || gx > grade.nLon - 1 || gy > grade.nLat - 1) return NaN;
    const meio = JANELA / 2;
    const c0 = Math.min(Math.max(Math.floor(gx) - meio + 1, 0), grade.nLon - JANELA);
    const r0 = Math.min(Math.max(Math.floor(gy) - meio + 1, 0), grade.nLat - JANELA);
    const colunas = new Float64Array(JANELA);
    const linha = new Float64Array(JANELA);
    for (let r = 0; r < JANELA; r++) {
      const base = (r0 + r) * grade.nLon + c0;
      for (let c = 0; c < JANELA; c++) linha[c] = grade.valores[base + c];
      colunas[r] = splineNatural(linha, gx - c0);
    }
    return splineNatural(colunas, gy - r0);
  }

  RTK.grade = { carregarGrade, descompactarGzipNavegador, interpolar, splineNatural };
})(globalThis.RTK || (globalThis.RTK = {}));
