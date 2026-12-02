// Cálculo da correção: delta entre a base provisória e a base processada no PPP,
// aplicado a cada ponto; altura opcionalmente ajustada ponto a ponto pela grade hgeoHNOR.
(function (RTK) {
  'use strict';

  const LIMITE_ERRO_UTM = 0.001;  // m
  const LIMITE_DELTA_GRANDE = 10; // m
  const LIMITE_DISTANCIA = 50000; // m

  /**
   * @param {object} p
   *   base: resultado de RTK.ppp (ou digitado)
   *   provisoria: { norte, leste, altura }
   *   dados, papeis: de RTK.pontos
   *   linhaBase: índice da linha da base provisória no arquivo (ou -1)
   *   tipoAltura: 'convertida' | 'elipsoidal'
   *   grade: grade carregada para o cálculo ponto a ponto (ou null)
   *   nomeGrade: nome da grade usada
   *   incluirBase: escrever a base corrigida na saída
   */
  function corrigir(p) {
    const { base, provisoria, dados, papeis } = p;
    const avisos = [];
    const iN = papeis.indexOf('norte'), iE = papeis.indexOf('leste'), iH = papeis.indexOf('altura');
    if (iN < 0 || iE < 0 || iH < 0) throw new Error('Indique as colunas de Norte, Leste e Altura.');
    for (const k of ['norte', 'leste', 'altura']) {
      if (!Number.isFinite(provisoria[k])) throw new Error('Base provisória incompleta.');
    }
    const usarConvertida = p.tipoAltura === 'convertida';
    const alturaBase = usarConvertida ? base.alturaConvertida : base.alturaElipsoidal;
    if (!Number.isFinite(alturaBase)) {
      throw new Error(usarConvertida
        ? 'O relatório não traz a altitude convertida (normal ou ortométrica). Escolha a altura elipsoidal ou digite a base.'
        : 'Altura elipsoidal da base não informada.');
    }

    const delta = {
      norte: base.norte - provisoria.norte,
      leste: base.leste - provisoria.leste,
      altura: alturaBase - provisoria.altura,
      alturaElipsoidal: base.alturaElipsoidal - provisoria.altura,
    };

    // Altura convertida (normal/ortométrica), calculada sempre que o relatório a tiver.
    const temConvertida = Number.isFinite(base.alturaConvertida);
    const deltaConvertida = temConvertida ? base.alturaConvertida - provisoria.altura : NaN;

    // Ponto a ponto: a grade corrige só a variação do fator em relação à base.
    const pontoAPonto = temConvertida && !!p.grade;
    let fatorBase = NaN;
    if (pontoAPonto) {
      const geoBase = Number.isFinite(base.latitude)
        ? { lat: base.latitude, lon: base.longitude }
        : RTK.geodesia.utmParaGeo(base.leste, base.norte, base.mc, base.hemisferio);
      fatorBase = RTK.grade.interpolar(p.grade, geoBase.lat, geoBase.lon);
      if (!Number.isFinite(fatorBase)) throw new Error('A base está fora da área coberta pela grade.');
    }

    const inicio = dados.cabecalho ? 1 : 0;
    const linhasBase = new Set(p.linhasBase ?? (Number.isInteger(p.linhaBase) && p.linhaBase >= 0 ? [p.linhaBase] : []));
    const iStatus = papeis.indexOf('status');
    const saida = [];
    const invalidas = [];
    const foraGrade = [];
    const naoFix = [];
    let distanciaMax = 0, variacaoMin = Infinity, variacaoMax = -Infinity, nCorrigidos = 0, baseIncluida = false;
    const outra = (eleita, elip, conv) => (usarConvertida ? elip : conv);

    dados.linhas.forEach((colunas, i) => {
      if (!colunas.length || i < inicio) return;
      if (linhasBase.has(i)) {
        if (p.incluirBase && !baseIncluida) {
          baseIncluida = true;
          saida.push({
            colunas, corrigido: true, ehBase: true, norte: base.norte, leste: base.leste,
            altura: alturaBase, outraAltura: outra(alturaBase, base.alturaElipsoidal, base.alturaConvertida),
          });
        }
        return;
      }
      const n = RTK.pontos.lerNumero(colunas[iN], dados.decimal);
      const e = RTK.pontos.lerNumero(colunas[iE], dados.decimal);
      const h = RTK.pontos.lerNumero(colunas[iH], dados.decimal);
      if (![n, e, h].every(Number.isFinite)) {
        invalidas.push(i + 1);
        saida.push({ colunas, corrigido: false });
        return;
      }
      const norte = n + delta.norte;
      const leste = e + delta.leste;
      const alturaElipsoidal = h + delta.alturaElipsoidal;
      let alturaConvertida = h + deltaConvertida;
      if (pontoAPonto) {
        const geo = RTK.geodesia.utmParaGeo(leste, norte, base.mc, base.hemisferio);
        const variacao = RTK.grade.interpolar(p.grade, geo.lat, geo.lon) - fatorBase;
        if (Number.isFinite(variacao)) {
          alturaConvertida -= variacao;
          variacaoMin = Math.min(variacaoMin, variacao);
          variacaoMax = Math.max(variacaoMax, variacao);
        } else {
          foraGrade.push(i + 1);
        }
      }
      const altura = usarConvertida ? alturaConvertida : alturaElipsoidal;
      if (iStatus >= 0 && colunas[iStatus] && !/fix/i.test(colunas[iStatus])) {
        naoFix.push(`${colunas[papeis.indexOf('nome')] ?? i + 1} (${colunas[iStatus]})`);
      }
      distanciaMax = Math.max(distanciaMax, Math.hypot(norte - base.norte, leste - base.leste));
      nCorrigidos++;
      saida.push({ colunas, corrigido: true, norte, leste, altura, outraAltura: outra(altura, alturaElipsoidal, alturaConvertida) });
    });

    // ---------- Avisos ----------
    const deslocamento3d = Math.hypot(delta.norte, delta.leste, delta.alturaElipsoidal);
    const erroUtm = RTK.geodesia.erroEstimadoDeltaUtm(deslocamento3d, distanciaMax);
    if (erroUtm > LIMITE_ERRO_UTM) {
      avisos.push({ nivel: 'atencao', texto: `Erro estimado por aplicar o delta em UTM: até ${(erroUtm * 1000).toFixed(1)} mm no ponto mais distante (${(distanciaMax / 1000).toFixed(2)} km da base).` });
    }
    if (Math.hypot(delta.norte, delta.leste) > LIMITE_DELTA_GRANDE) {
      avisos.push({ nivel: 'atencao', texto: `O deslocamento horizontal da base é grande (${Math.hypot(delta.norte, delta.leste).toFixed(2)} m). Confira se a base provisória e o relatório PPP são da mesma base.` });
    }
    if (distanciaMax > LIMITE_DISTANCIA) {
      avisos.push({ nivel: 'atencao', texto: `Há pontos a ${(distanciaMax / 1000).toFixed(1)} km da base. Confira se estão no mesmo fuso UTM.` });
    }
    if (invalidas.length) {
      avisos.push({ nivel: 'erro', texto: `${invalidas.length} linha(s) sem coordenadas válidas não foram exportadas: ${resumirLista(invalidas)}.` });
    }
    if (naoFix.length) {
      avisos.push({ nivel: 'atencao', texto: `${naoFix.length} ponto(s) sem solução FIX: ${resumirLista(naoFix)}.` });
    }
    if (linhasBase.size > 1) {
      avisos.push({ nivel: 'info', texto: `A base aparece ${linhasBase.size} vezes no arquivo; todas foram tratadas como base.` });
    }
    if (foraGrade.length) {
      avisos.push({ nivel: 'erro', texto: `${foraGrade.length} ponto(s) fora da grade ficaram com o fator da base: ${resumirLista(foraGrade)}.` });
    }
    if (pontoAPonto) {
      const esperada = RTK.ppp.gradeDoModelo(base.modelo);
      if (!base.modelo) {
        avisos.push({ nivel: 'info', texto: `Modelo do PPP não informado. A variação ponto a ponto usa a grade ${p.nomeGrade}.` });
      } else if (esperada !== p.nomeGrade) {
        avisos.push({ nivel: 'atencao', texto: `O PPP usou o modelo ${base.modelo}, mas a variação ponto a ponto está usando a grade ${p.nomeGrade}. A altura da base continua a do relatório.` });
      }
    }

    return {
      delta,
      saida,
      avisos,
      estatisticas: {
        nCorrigidos,
        distanciaMax,
        erroUtm,
        fatorBase,
        variacaoMin: Number.isFinite(variacaoMin) ? variacaoMin : null,
        variacaoMax: Number.isFinite(variacaoMax) ? variacaoMax : null,
      },
    };
  }

  function resumirLista(lista, max = 10) {
    const t = lista.slice(0, max).join(', ');
    return lista.length > max ? `${t} e mais ${lista.length - max}` : t;
  }

  RTK.correcao = { corrigir };
})(globalThis.RTK || (globalThis.RTK = {}));
