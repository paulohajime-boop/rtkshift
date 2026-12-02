// Conversões UTM ↔ geográficas no elipsoide GRS80 (SIRGAS2000), pelas séries de Krüger.
// Coeficientes até n⁴: precisão bem abaixo de 0,1 mm dentro do fuso.
(function (RTK) {
  'use strict';

  const A = 6378137.0;
  const F = 1 / 298.257222101;
  const K0 = 0.9996;
  const FALSO_LESTE = 500000;
  const FALSO_NORTE_SUL = 10000000;
  const RAIO_MEDIO = 6371000;

  const n = F / (2 - F);
  const AA = (A / (1 + n)) * (1 + n * n / 4 + n ** 4 / 64);
  const E = (2 * Math.sqrt(n)) / (1 + n); // excentricidade
  // Coeficientes de Krüger até n⁴ (Karney, 2011).
  const alfa = [0,
    n / 2 - (2 / 3) * n ** 2 + (5 / 16) * n ** 3 + (41 / 180) * n ** 4,
    (13 / 48) * n ** 2 - (3 / 5) * n ** 3 + (557 / 1440) * n ** 4,
    (61 / 240) * n ** 3 - (103 / 140) * n ** 4,
    (49561 / 161280) * n ** 4];
  const beta = [0,
    n / 2 - (2 / 3) * n ** 2 + (37 / 96) * n ** 3 - (1 / 360) * n ** 4,
    (1 / 48) * n ** 2 + (1 / 15) * n ** 3 - (437 / 1440) * n ** 4,
    (17 / 480) * n ** 3 - (37 / 840) * n ** 4,
    (4397 / 161280) * n ** 4];
  const ORDEM = 4;

  /** Latitude conforme a partir da geodésica. */
  function conforme(fi) {
    return Math.atan(Math.sinh(Math.atanh(Math.sin(fi)) - E * Math.atanh(E * Math.sin(fi))));
  }

  const rad = (g) => (g * Math.PI) / 180;
  const grau = (r) => (r * 180) / Math.PI;

  function meridianoCentral(fuso) {
    return fuso * 6 - 183;
  }

  function fusoDoMeridiano(mc) {
    return Math.round((mc + 183) / 6);
  }

  /** UTM → latitude/longitude em graus decimais. */
  function utmParaGeo(leste, norte, mc, hemisferio = 'S') {
    const x = (norte - (hemisferio === 'S' ? FALSO_NORTE_SUL : 0)) / (K0 * AA);
    const y = (leste - FALSO_LESTE) / (K0 * AA);
    let xi = x, eta = y;
    for (let j = 1; j <= ORDEM; j++) {
      xi -= beta[j] * Math.sin(2 * j * x) * Math.cosh(2 * j * y);
      eta -= beta[j] * Math.cos(2 * j * x) * Math.sinh(2 * j * y);
    }
    const chi = Math.asin(Math.sin(xi) / Math.cosh(eta));
    // Latitude geodésica: inverte a latitude conforme por iteração (converge em poucos passos).
    let lat = chi;
    for (let k = 0; k < 20; k++) {
      const passo = chi - conforme(lat);
      lat += passo;
      if (Math.abs(passo) < 1e-15) break;
    }
    const lon = rad(mc) + Math.atan2(Math.sinh(eta), Math.cos(xi));
    return { lat: grau(lat), lon: grau(lon) };
  }

  /** Latitude/longitude em graus decimais → UTM. */
  function geoParaUtm(lat, lon, mc) {
    const fi = rad(lat);
    const dl = rad(lon - mc);
    const t = Math.tan(conforme(fi));
    const xiL = Math.atan2(t, Math.cos(dl));
    const etaL = Math.atanh(Math.sin(dl) / Math.sqrt(1 + t * t));
    let xi = xiL, eta = etaL;
    for (let j = 1; j <= ORDEM; j++) {
      xi += alfa[j] * Math.sin(2 * j * xiL) * Math.cosh(2 * j * etaL);
      eta += alfa[j] * Math.cos(2 * j * xiL) * Math.sinh(2 * j * etaL);
    }
    const leste = FALSO_LESTE + K0 * AA * eta;
    const norte = K0 * AA * xi + (lat < 0 ? FALSO_NORTE_SUL : 0);
    return { leste, norte };
  }

  /** Converte "-25 33 21,2711" ou "-25° 33´ 21,2711˝" para graus decimais. */
  function gmsParaGraus(texto) {
    const partes = String(texto).replace(/,/g, '.').match(/-?\d+(?:\.\d+)?/g);
    if (!partes || partes.length < 3) return NaN;
    const [g, m, s] = partes.map(Number);
    const negativo = String(texto).trim().startsWith('-') || g < 0;
    const valor = Math.abs(g) + m / 60 + s / 3600;
    return negativo ? -valor : valor;
  }

  /**
   * Erro estimado de aplicar o mesmo delta em UTM para todos os pontos, em vez de
   * deslocar a base no espaço (X, Y, Z). Cresce com o tamanho do deslocamento e
   * com a distância até a base (rotação do plano local e variação da escala).
   */
  function erroEstimadoDeltaUtm(deslocamento3d, distanciaMaxima) {
    return (deslocamento3d * distanciaMaxima) / RAIO_MEDIO;
  }

  RTK.geodesia = {
    meridianoCentral,
    fusoDoMeridiano,
    utmParaGeo,
    geoParaUtm,
    gmsParaGraus,
    erroEstimadoDeltaUtm,
  };
})(globalThis.RTK || (globalThis.RTK = {}));
