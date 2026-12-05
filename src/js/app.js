// Interface: liga os campos da página aos módulos de cálculo.
(function (RTK) {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const estado = {
    ppp: null,          // resultado lido do arquivo do PPP
    nomePontos: '',
    textoPontos: '',
    dados: null,
    papeis: [],
    resultado: null,
    grades: {},         // grades já carregadas
    aba: 'txt',         // aba da caixa Exportar
    arquivoScr: 'pontos', // arquivo do AutoCAD mostrado na prévia
  };

  const GRADES = {
    hgeoHNOR2025_IMBITUBA: 'hgeoHNOR2025 (Imbituba)',
    hgeoHNOR2020_IMBITUBA: 'hgeoHNOR2020 (Imbituba)',
  };

  // ---------- utilidades ----------
  const numeroCampo = (id) => {
    // Aceita "1234.56", "1234,56" e "1.234,56".
    let t = $(id).value.trim().replace(/\s/g, '');
    if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
    return t === '' ? NaN : Number(t);
  };
  const LIMITE_EXEMPLO = 6; // linhas de exemplo nas tabelas e prévias
  const fmt = (v, casas = 3) => (Number.isFinite(v) ? v.toFixed(casas) : '—');
  const fmtSinal = (v, casas = 4) => (Number.isFinite(v) ? (v >= 0 ? '+' : '') + v.toFixed(casas) : '—');
  const escapar = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  async function lerBytes(arquivo) {
    return new Uint8Array(await arquivo.arrayBuffer());
  }

  function baixar(nome, conteudo, tipo = 'text/plain;charset=utf-8') {
    const url = URL.createObjectURL(new Blob([conteudo], { type: tipo }));
    const a = Object.assign(document.createElement('a'), { href: url, download: nome });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function prepararSoltar(rotulo, input, aoEscolher) {
    input.addEventListener('change', () => input.files[0] && aoEscolher(input.files[0]));
    ['dragenter', 'dragover'].forEach((ev) => rotulo.addEventListener(ev, (e) => { e.preventDefault(); rotulo.classList.add('sobre'); }));
    ['dragleave', 'drop'].forEach((ev) => rotulo.addEventListener(ev, (e) => { e.preventDefault(); rotulo.classList.remove('sobre'); }));
    rotulo.addEventListener('drop', (e) => e.dataTransfer.files[0] && aoEscolher(e.dataTransfer.files[0]));
  }

  async function obterGrade(nome) {
    if (!estado.grades[nome]) {
      const texto = document.getElementById('grade-' + nome).textContent;
      estado.grades[nome] = await RTK.grade.carregarGrade(texto, RTK.grade.descompactarGzipNavegador);
    }
    return estado.grades[nome];
  }

  // ---------- 1. Base PPP ----------
  async function carregarPpp(arquivo) {
    const origem = $('origem-ppp');
    origem.hidden = false;
    try {
      const r = await RTK.ppp.lerArquivo(arquivo.name, await lerBytes(arquivo));
      estado.ppp = r;
      $('base-norte').value = fmt(r.norte);
      $('base-leste').value = fmt(r.leste);
      $('base-fuso').value = String(RTK.geodesia.fusoDoMeridiano(r.mc));
      $('base-hemisferio').value = r.hemisferio || 'S';
      $('base-h').value = Number.isFinite(r.alturaElipsoidal) ? String(r.alturaElipsoidal) : '';
      $('base-H').value = Number.isFinite(r.alturaConvertida) ? String(r.alturaConvertida) : '';
      $('base-tipo').value = r.tipoAltura;
      $('base-modelo').value = r.modelo || '';
      const partes = [`<strong>${escapar(arquivo.name)}</strong>`];
      if (r.marco) partes.push(`marco ${escapar(r.marco)}`);
      if (r.processado) partes.push(`processado em ${escapar(r.processado)}`);
      if (r.orbita) partes.push(`órbita ${escapar(r.orbita.toLowerCase())}`);
      if (Number.isFinite(r.fator)) partes.push(`fator ${r.fator.toFixed(3).replace(".", ",")} m`);
      origem.innerHTML = 'Lido de ' + partes.join(' · ') + '. Coordenadas SIRGAS2000, época 2000,4.';
      origem.classList.remove('erro-msg');
      const grade = RTK.ppp.gradeDoModelo(r.modelo);
      if (grade) $('op-grade').value = grade;
    } catch (e) {
      estado.ppp = null;
      origem.textContent = e.message;
      origem.classList.add('erro-msg');
    }
    atualizarRotulos();
    recalcular();
  }

  function baseAtual() {
    const fuso = Number($('base-fuso').value);
    const b = {
      norte: numeroCampo('base-norte'),
      leste: numeroCampo('base-leste'),
      mc: RTK.geodesia.meridianoCentral(fuso),
      hemisferio: $('base-hemisferio').value,
      alturaElipsoidal: numeroCampo('base-h'),
      alturaConvertida: numeroCampo('base-H'),
      tipoAltura: $('base-tipo').value,
      modelo: $('base-modelo').value.trim(),
    };
    // A latitude/longitude do relatório só vale se as coordenadas não foram editadas.
    const p = estado.ppp;
    if (p && Math.abs(p.norte - b.norte) < 0.0005 && Math.abs(p.leste - b.leste) < 0.0005 && p.mc === b.mc) {
      b.latitude = p.latitude;
      b.longitude = p.longitude;
    }
    return b;
  }

  function atualizarRotulos() {
    const ort = $('base-tipo').value === 'ortometrica';
    $('rotulo-base-H').textContent = ort ? 'Altitude ortométrica (m)' : 'Altitude normal (m)';
    $('rotulo-convertida').textContent = ort ? 'Altitude ortométrica' : 'Altitude normal';
  }

  // ---------- 2. Pontos ----------
  async function carregarPontos(arquivo) {
    estado.nomePontos = arquivo.name;
    estado.textoPontos = RTK.pontos.decodificar(await lerBytes(arquivo));
    interpretarPontos({});
    $('painel-pontos').hidden = false;
    const n = estado.dados.linhas.filter((l) => l.length).length;
    $('origem-pontos').innerHTML = `<strong>${escapar(arquivo.name)}</strong> · ${n} linhas · ${estado.dados.nColunas} colunas`;
  }

  function interpretarPontos(opcoes) {
    estado.dados = RTK.pontos.interpretar(estado.textoPontos, opcoes);
    if (!opcoes.manterPapeis) estado.papeis = RTK.pontos.sugerirColunas(estado.dados);
    $('op-separador').value = estado.dados.separador;
    $('op-decimal').value = estado.dados.decimal;
    $('op-cabecalho').checked = estado.dados.cabecalho;
    const primeira = estado.dados.linhas[indicePrimeiraLinha()] || [];
    if (!opcoes.manterBase) $('op-linha-base').checked = RTK.pontos.pareceBase(primeira);
    desenharPrevia();
    preencherBaseProvisoria();
    if (!opcoes.manterPapeis) padroesExportacao(true);
    recalcular();
  }

  /** Linhas da base provisória no arquivo (todas as repetições). */
  function linhasBase() {
    if (!estado.dados || !$('op-linha-base').checked) return [];
    return RTK.pontos.linhasDaBase(estado.dados, estado.papeis, indicePrimeiraLinha());
  }

  /** Ajusta a caixa Exportar ao arquivo de entrada. */
  function padroesExportacao(novoArquivo = false) {
    const p = estado.papeis;
    const temCodigo = p.includes('codigo');
    const temGeo = p.includes('latitude') && p.includes('longitude');
    $('exp-codigo').disabled = !temCodigo;
    $('kml-pastas').disabled = !temCodigo;
    $('scr-rotulo').querySelector('option[value=codigo]').disabled = !temCodigo;
    if (novoArquivo || !temCodigo) $('scr-rotulo').value = temCodigo ? 'codigo' : 'nome';
    const temAtributos = p.some((x) => x === 'atributo' || x === 'status');
    $('shp-atributos').disabled = !temAtributos;
    if (novoArquivo) {
      const iN = p.indexOf('norte'), iE = p.indexOf('leste');
      $('exp-ordem').value = iE >= 0 && iN >= 0 && iE < iN ? 'EN' : 'NE';
      $('exp-separador').value = estado.dados.separador;
      $('exp-decimal').value = estado.dados.decimal;
      $('exp-codigo').checked = temCodigo;
      $('exp-geo').checked = temGeo;
      $('exp-cabecalho').checked = estado.dados.cabecalho;
      $('exp-manter-fuso').checked = false;
      $('exp-extensao').value = /\.csv$/i.test(estado.nomePontos) ? 'csv' : 'txt';
      $('op-fuso-pontos').value = 'auto';
      $('fuso-seletor').hidden = true;
    }
    if (!temCodigo) $('exp-codigo').checked = false;
    const formato = RTK.pontos.detectarFormatoGeo(estado.dados, p);
    estado.formatoGeoEntrada = formato.tipo === 'gms' ? formato : RTK.pontos.GMS_PADRAO;
    if (novoArquivo || !temGeo) $('exp-formato-geo').value = temGeo ? formato.tipo : 'decimal';
    evitarConflitoDecimal();
  }

  /** Vírgula não pode ser separador e decimal ao mesmo tempo. */
  function evitarConflitoDecimal() {
    const decimalVirgula = $('exp-decimal').value === 'virgula';
    const opcaoVirgula = [...$('exp-separador').options].find((o) => o.value === 'virgula');
    opcaoVirgula.disabled = decimalVirgula;
    if (decimalVirgula && $('exp-separador').value === 'virgula') $('exp-separador').value = 'pontoevirgula';
  }

  // ---------- botões de escolha ----------
  // Cada <select> escondido continua guardando o valor (e as opções desativadas);
  // os botões só o mostram e o alteram.
  const ESCOLHAS = ['exp-extensao', 'exp-ordem', 'exp-separador', 'exp-decimal', 'exp-formato-geo', 'kml-altura', 'scr-rotulo', 'scr-altura-texto', 'shp-altura'];

  function prepararEscolhas() {
    for (const id of ESCOLHAS) {
      const sel = $(id);
      const grupo = document.createElement('div');
      grupo.className = 'escolha';
      grupo.setAttribute('role', 'radiogroup');
      grupo.setAttribute('aria-label', sel.parentElement.querySelector('span')?.textContent || 'Formato da latitude/longitude');
      for (const op of sel.options) {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = op.textContent;
        b.dataset.valor = op.value;
        b.setAttribute('role', 'radio');
        b.addEventListener('click', () => {
          if (sel.value === op.value || op.disabled) return;
          sel.value = op.value;
          sel.dispatchEvent(new Event('change'));
        });
        grupo.appendChild(b);
      }
      sel.after(grupo);
    }
  }

  function sincronizarEscolhas() {
    for (const id of ESCOLHAS) {
      const sel = $(id);
      for (const b of sel.nextElementSibling.children) {
        const op = [...sel.options].find((o) => o.value === b.dataset.valor);
        const on = sel.value === b.dataset.valor;
        b.classList.toggle('on', on);
        b.setAttribute('aria-checked', String(on));
        b.disabled = !!op?.disabled;
      }
    }
    // O formato da lat/lon só aparece quando a lat/lon vai para a saída.
    $('campo-formato-geo').hidden = !$('exp-geo').checked;
  }

  function indicePrimeiraLinha() {
    const d = estado.dados;
    const inicio = d.cabecalho ? 1 : 0;
    const i = d.linhas.findIndex((l, k) => k >= inicio && l.length);
    return i;
  }

  function desenharPrevia() {
    const d = estado.dados;
    const tabela = $('previa');
    const opcoesPapel = (sel) => Object.entries(RTK.pontos.PAPEIS)
      .map(([v, t]) => `<option value="${v}"${v === sel ? ' selected' : ''}>${t}</option>`).join('');
    let html = '<thead><tr>' + [...Array(d.nColunas).keys()].map((c) =>
      `<th><select data-coluna="${c}">${opcoesPapel(estado.papeis[c])}</select></th>`).join('') + '</tr>';
    if (d.cabecalho) {
      html += '<tr>' + [...Array(d.nColunas).keys()].map((c) => `<th>${escapar(d.linhas[0][c])}</th>`).join('') + '</tr>';
    }
    html += '</thead><tbody>';
    const bases = new Set(linhasBase());
    const inicio = d.cabecalho ? 1 : 0;
    d.linhas.slice(inicio).filter((l) => l.length).slice(0, LIMITE_EXEMPLO).forEach((l) => {
      const ehBase = bases.has(d.linhas.indexOf(l));
      html += `<tr${ehBase ? ' class="linha-base"' : ''}>` +
        [...Array(d.nColunas).keys()].map((c) => `<td>${escapar(l[c])}</td>`).join('') + '</tr>';
    });
    tabela.innerHTML = html + '</tbody>';
    tabela.querySelectorAll('select').forEach((s) => s.addEventListener('change', () => {
      const c = Number(s.dataset.coluna);
      // Papéis de coordenada, nome, código e status só podem estar em uma coluna.
      if (RTK.pontos.UNICOS.includes(s.value)) estado.papeis = estado.papeis.map((p) => (p === s.value ? 'ignorar' : p));
      estado.papeis[c] = s.value;
      desenharPrevia();
      preencherBaseProvisoria();
      padroesExportacao();
      recalcular();
    }));
  }

  function preencherBaseProvisoria() {
    const usarLinha = $('op-linha-base').checked;
    ['prov-norte', 'prov-leste', 'prov-h'].forEach((id) => { $(id).readOnly = usarLinha; });
    if (!usarLinha || !estado.dados) return;
    const linha = estado.dados.linhas[indicePrimeiraLinha()] || [];
    const valor = (papel) => {
      const c = estado.papeis.indexOf(papel);
      const v = c >= 0 ? RTK.pontos.lerNumero(linha[c], estado.dados.decimal) : NaN;
      return Number.isFinite(v) ? String(v) : '';
    };
    $('prov-norte').value = valor('norte');
    $('prov-leste').value = valor('leste');
    $('prov-h').value = valor('altura');
  }

  /** Linha (ou quadro) do fuso dos pontos na seção 2 e a opção de exportação. */
  function atualizarFuso(base, deteccao, manterFusoPontos) {
    const fuso = (mc) => RTK.geodesia.fusoDoMeridiano(mc);
    const mcTexto = (mc) => `MC ${String(mc).replace('-', '−')}°`;
    const diferente = deteccao.mc !== base.mc;
    const caixa = $('fuso-pontos');
    caixa.hidden = false;
    caixa.classList.toggle('diferente', diferente);
    const alterar = ' · <a href="#" id="fuso-alterar">alterar</a>';
    let html;
    if (!diferente) {
      const obs = deteccao.manual ? ' (escolhido)' : (deteccao.detectado === false ? ' (não foi possível confirmar pela base provisória)' : '');
      html = `Fuso dos pontos: <strong>${fuso(deteccao.mc)}</strong>, igual ao da base${obs}`;
    } else {
      const como = deteccao.manual ? 'Você indicou que os pontos foram gravados' : 'Os pontos foram gravados';
      const saida = manterFusoPontos
        ? `o resultado sai no <strong>fuso ${fuso(deteccao.mc)}</strong>, como escolhido na exportação`
        : `o resultado sai no <strong>fuso ${fuso(base.mc)}</strong>`;
      html = `<strong>Pontos em outro fuso UTM.</strong> ${como} no <strong>fuso ${fuso(deteccao.mc)}</strong> (${mcTexto(deteccao.mc)}), ` +
        `mas a base do PPP está no <strong>fuso ${fuso(base.mc)}</strong> (${mcTexto(base.mc)}), que é o fuso correto para a longitude da base. ` +
        `A correção leva isso em conta, e ${saida}.`;
    }
    $('fuso-texto').innerHTML = html + alterar;
    $('fuso-alterar').addEventListener('click', (e) => {
      e.preventDefault();
      $('fuso-seletor').hidden = !$('fuso-seletor').hidden;
    });
    $('caixa-manter-fuso').hidden = !diferente;
    $('rotulo-manter-fuso').textContent = `Manter no fuso dos pontos (${fuso(deteccao.mc)})`;
  }

  // ---------- 3/4. Cálculo e resultado ----------
  let versaoCalculo = 0;
  async function recalcular() {
    const minhaVersao = ++versaoCalculo;
    sincronizarEscolhas();
    const tipoAltura = document.querySelector('input[name=tipo-altura]:checked').value;
    const pontoAPonto = document.querySelector('input[name=conversao]:checked').value === 'ponto';
    const usaConvertida = tipoAltura === 'convertida' || $('exp-outra-altura').checked;
    $('fs-conversao').disabled = !usaConvertida;
    const ort = $('base-tipo').value === 'ortometrica';
    $('rotulo-outra-altura').textContent = tipoAltura === 'convertida' ? 'Altura elipsoidal' : (ort ? 'Altitude ortométrica' : 'Altitude normal');

    const vazio = $('resultado-vazio'), painel = $('resultado');
    const mostrarVazio = (msg, erro = false) => {
      painel.hidden = true;
      vazio.hidden = false;
      vazio.textContent = msg;
      vazio.classList.toggle('erro-msg', erro);
      estado.resultado = null;
    };

    const base = baseAtual();
    // "Absoluta" no Google Earth precisa da altitude normal/ortométrica.
    const opAbsoluta = $('kml-altura').querySelector('option[value=absoluta]');
    opAbsoluta.disabled = !Number.isFinite(base.alturaConvertida);
    if (opAbsoluta.disabled && $('kml-altura').value === 'absoluta') $('kml-altura').value = 'terreno';
    sincronizarEscolhas();
    if (!estado.dados) return mostrarVazio('Carregue o arquivo de pontos para ver o resultado.');
    if (![base.norte, base.leste, base.alturaElipsoidal].every(Number.isFinite)) {
      return mostrarVazio('Preencha a base corrigida (Norte, Leste e altura elipsoidal) ou carregue o arquivo do PPP.');
    }
    try {
      const nomeGrade = $('op-grade').value;
      const grade = usaConvertida && pontoAPonto && Number.isFinite(base.alturaConvertida) ? await obterGrade(nomeGrade) : null;
      if (minhaVersao !== versaoCalculo) return;
      const provisoria = { norte: numeroCampo('prov-norte'), leste: numeroCampo('prov-leste'), altura: numeroCampo('prov-h') };
      const escolhaFuso = $('op-fuso-pontos').value;
      const deteccao = escolhaFuso === 'auto'
        ? RTK.correcao.detectarFusoPontos(base, provisoria)
        : { mc: RTK.geodesia.meridianoCentral(Number(escolhaFuso)), manual: true };
      const manterFusoPontos = deteccao.mc !== base.mc && $('exp-manter-fuso').checked;
      atualizarFuso(base, deteccao, manterFusoPontos);
      const r = RTK.correcao.corrigir({
        base,
        provisoria,
        dados: estado.dados,
        papeis: estado.papeis,
        linhasBase: linhasBase(),
        tipoAltura,
        grade,
        nomeGrade,
        incluirBase: true, // cada formato decide se a base sai (caixas "Base corrigida")
        mcPontos: deteccao.mc,
        manterFusoPontos,
      });
      r.opcoes = { tipoAltura, pontoAPonto: !!grade, nomeGrade, base };
      estado.resultado = r;
      desenharResultado(r);
      desenharPreviaSaida(r);
      vazio.hidden = true;
      painel.hidden = false;
    } catch (e) {
      mostrarVazio(e.message, true);
    }
  }

  function desenharResultado(r) {
    const ort = r.opcoes.base.tipoAltura === 'ortometrica';
    const nomeAltura = r.opcoes.tipoAltura === 'elipsoidal' ? 'Δh elipsoidal' : (ort ? 'ΔH ortométrica' : 'ΔH normal');
    const cartoes = [
      ['ΔN (m)', fmtSinal(r.delta.norte)],
      ['ΔE (m)', fmtSinal(r.delta.leste)],
      [nomeAltura + ' (m)', fmtSinal(r.delta.altura)],
      ['Pontos corrigidos', String(r.estatisticas.nCorrigidos)],
      ['Maior distância à base', (r.estatisticas.distanciaMax / 1000).toFixed(2) + ' km'],
    ];
    if (r.opcoes.pontoAPonto && r.estatisticas.variacaoMin !== null) {
      cartoes.push(['Variação da grade', `${(r.estatisticas.variacaoMin * 1000).toFixed(1)} a ${(r.estatisticas.variacaoMax * 1000).toFixed(1)} mm`]);
    }
    $('cartoes').innerHTML = cartoes.map(([t, v]) =>
      `<div class="cartao"><div class="rotulo">${t}</div><div class="valor">${v}</div></div>`).join('');

    const avisos = r.avisos.slice();
    if (!avisos.length) avisos.push({ nivel: 'info', texto: 'Nenhum problema encontrado.' });
    $('avisos').innerHTML = avisos.map((a) => `<li class="${a.nivel}">${escapar(a.texto)}</li>`).join('');

    // Prévia: antes → depois
    const d = estado.dados, p = estado.papeis;
    const iN = p.indexOf('norte'), iE = p.indexOf('leste'), iH = p.indexOf('altura');
    const iNome = p.indexOf('nome');
    const linhas = r.saida.filter((s) => s.corrigido && !s.ehBase).slice(0, LIMITE_EXEMPLO);
    let html = '<thead><tr><th>Ponto</th><th>N antes</th><th>N depois</th><th>E antes</th><th>E depois</th><th>h antes</th><th>h depois</th></tr></thead><tbody>';
    for (const s of linhas) {
      const c = s.colunas;
      const antes = (i) => escapar(c[i]);
      html += `<tr><td>${escapar(iNome >= 0 ? c[iNome] : '')}</td>` +
        `<td class="num-col antes">${antes(iN)}</td><td class="num-col">${fmt(s.norte)}</td>` +
        `<td class="num-col antes">${antes(iE)}</td><td class="num-col">${fmt(s.leste)}</td>` +
        `<td class="num-col antes">${antes(iH)}</td><td class="num-col">${fmt(s.altura)}</td></tr>`;
    }
    $('tabela-resultado').innerHTML = html + '</tbody>';
    const total = r.saida.filter((s) => s.corrigido && !s.ehBase).length;
    $('nota-tabela').textContent = total > linhas.length ? `Mostrando ${linhas.length} de ${total} pontos.` : '';
    void d;
  }

  function nomeAlturaSaida(tipo, ort) {
    if (tipo === 'elipsoidal') return 'AlturaElipsoidal';
    return ort ? 'AltitudeOrtometrica' : 'AltitudeNormal';
  }

  function textoSaida(r) {
    const ort = r.opcoes.base.tipoAltura === 'ortometrica';
    const principal = r.opcoes.tipoAltura;
    const formatoGeo = $('exp-formato-geo').value === 'gms' ? estado.formatoGeoEntrada : { tipo: 'decimal' };
    const saida = $('op-incluir-base').checked ? r.saida : r.saida.filter((s) => !s.ehBase);
    return RTK.pontos.montarSaida(estado.dados, estado.papeis, saida, {
      ordem: $('exp-ordem').value,
      separador: $('exp-separador').value,
      decimal: $('exp-decimal').value,
      cabecalho: $('exp-cabecalho').checked,
      codigo: $('exp-codigo').checked,
      geo: $('exp-geo').checked,
      formatoGeo,
      outraAltura: $('exp-outra-altura').checked,
      nomeAltura: nomeAlturaSaida(principal, ort),
      nomeOutraAltura: nomeAlturaSaida(principal === 'convertida' ? 'elipsoidal' : 'convertida', ort),
      mc: r.fusos.saida,
      hemisferio: r.opcoes.base.hemisferio,
      casas: 3,
    });
  }

  /** Nome do arquivo de pontos, sem a extensão. */
  function nomeEntrada() {
    const nome = estado.nomePontos || 'pontos.txt';
    const i = nome.lastIndexOf('.');
    return i > 0 ? nome.slice(0, i) : nome;
  }

  function nomeSaida(ext = $('exp-extensao').value) {
    return nomeEntrada() + '_corrigido.' + ext;
  }

  function textoKml(r) {
    const ort = r.opcoes.base.tipoAltura === 'ortometrica';
    const convertida = r.opcoes.tipoAltura === 'convertida';
    const saida = $('kml-base').checked ? r.saida : r.saida.filter((s) => !s.ehBase);
    return RTK.exportar.kml(estado.dados, estado.papeis, saida, {
      nome: nomeSaida('kml').replace(/\.kml$/, ''),
      mc: r.fusos.saida,
      hemisferio: r.opcoes.base.hemisferio,
      altura: $('kml-altura').value,
      campoAltura: convertida ? 'altura' : 'outraAltura',
      rotuloAltura: convertida ? (ort ? 'Altitude ortométrica' : 'Altitude normal') : 'Altura elipsoidal',
      nomeNoMapa: $('kml-nome').checked,
      pastaPorCodigo: $('kml-pastas').checked && !$('kml-pastas').disabled,
      balao: $('kml-balao').checked,
      casas: 3,
    });
  }

  const NOMES_SCR = { pontos: 'PONTOS_POINT.SCR', textos: 'PONTOS_TEXTO.SCR' };
  function scriptsAutocad(r) {
    const saida = $('scr-base').checked ? r.saida : r.saida.filter((s) => !s.ehBase);
    return RTK.exportar.scr(estado.dados, estado.papeis, saida, {
      rotulo: $('scr-rotulo').value,
      alturaTexto: $('scr-altura-texto').value,
      casas: 3,
    });
  }

  function shapefileAtual(r) {
    const saida = $('shp-base').checked ? r.saida : r.saida.filter((s) => !s.ehBase);
    return RTK.exportar.shapefile(estado.dados, estado.papeis, saida, {
      nome: nomeEntrada() + '_corrigido',
      mc: r.fusos.saida,
      hemisferio: r.opcoes.base.hemisferio,
      z: $('shp-altura').value === 'z',
      atributos: $('shp-atributos').checked && !$('shp-atributos').disabled,
      casas: 3,
    });
  }

  /** Arquivo da aba ativa: nome, conteúdo, tipo e texto do botão (AutoCAD e Shapefile saem em zip). */
  function arquivoAtual(r) {
    if (estado.aba === 'shp') {
      const shp = shapefileAtual(r);
      return { nome: nomeEntrada() + '_shapefile.zip', tabela: shp.tabela, botao: 'Baixar shapefile (.zip)',
        arquivos: shp.arquivos, nomeZip: nomeEntrada() + '_shapefile.zip' };
    }
    if (estado.aba === 'scr') {
      const scr = scriptsAutocad(r);
      const arquivos = Object.entries(NOMES_SCR).map(([k, nome]) => ({ nome, conteudo: scr[k] }));
      return { nome: NOMES_SCR[estado.arquivoScr], conteudo: scr[estado.arquivoScr], tipo: 'text/plain;charset=utf-8',
        botao: 'Baixar zip com os 2 arquivos (.zip)', arquivos, nomeZip: nomeEntrada() + '_autocad.zip' };
    }
    if (estado.aba === 'kml') {
      return { nome: nomeSaida('kml'), conteudo: textoKml(r), tipo: 'application/vnd.google-earth.kml+xml', botao: 'Baixar KML (.kml)' };
    }
    const ext = $('exp-extensao').value;
    return { nome: nomeSaida(ext), conteudo: textoSaida(r), tipo: 'text/plain;charset=utf-8', botao: `Baixar arquivo de texto (.${ext})` };
  }

  /** Prévia da exportação: só as primeiras linhas (ou pontos) de exemplo. */
  function desenharPreviaSaida(r) {
    const arq = arquivoAtual(r);
    const linhas = (arq.conteudo ?? "").split(/\r?\n/);
    if (linhas[linhas.length - 1] === '') linhas.pop();
    const de = (mostrados, total, nome) => (total > mostrados ? `${mostrados} de ${total} ${nome}` : `${total} ${total === 1 ? nome.replace(/s$/, '') : nome}`);
    let texto, contagem = '';
    $('previa-contagem').hidden = estado.aba === 'scr' || estado.aba === 'shp';
    $('scr-arquivos').hidden = estado.aba !== 'scr';
    $('shp-extensoes').hidden = estado.aba !== 'shp';
    $('previa-saida').hidden = estado.aba === 'shp';
    $('previa-tabela').hidden = estado.aba !== 'shp';
    if (estado.aba === 'shp') {
      // Prévia: a tabela de atributos, como o QGIS mostra.
      const { colunas, linhas } = arq.tabela;
      const mostradas = linhas.slice(0, LIMITE_EXEMPLO);
      $('previa-tabela').innerHTML = '<table><thead><tr>' +
        colunas.map((c) => `<th${c.numero ? ' class="num-col"' : ''}>${escapar(c.nome)}</th>`).join('') + '</tr></thead><tbody>' +
        mostradas.map((l) => '<tr>' + l.map((v, k) => `<td${colunas[k].numero ? ' class="num-col"' : ''}>${escapar(v)}</td>`).join('') + '</tr>').join('') +
        '</tbody></table>';
      $('previa-nome').textContent = `${arq.nome} · tabela de atributos (${de(mostradas.length, linhas.length, 'pontos')})`;
      $('baixar-pontos').textContent = arq.botao;
      return;
    }
    if (estado.aba === 'kml') {
      // Cabeçalho do KML e os primeiros pontos completos.
      const fins = [...arq.conteudo.matchAll(/<\/Placemark>\n/g)];
      const corte = fins.length > LIMITE_EXEMPLO ? fins[LIMITE_EXEMPLO - 1].index + fins[LIMITE_EXEMPLO - 1][0].length : arq.conteudo.length;
      texto = arq.conteudo.slice(0, corte).replace(/\n$/, '') + (corte < arq.conteudo.length ? '\n…' : '');
      contagem = de(Math.min(LIMITE_EXEMPLO, fins.length), fins.length, 'pontos');
    } else {
      const cab = estado.aba === 'txt' && $('exp-cabecalho').checked ? 1 : 0;
      const nDados = linhas.length - cab;
      texto = linhas.slice(0, cab + LIMITE_EXEMPLO).join('\n') + (nDados > LIMITE_EXEMPLO ? '\n…' : '');
      if (estado.aba === 'txt') contagem = de(Math.min(LIMITE_EXEMPLO, nDados), nDados, 'linhas');
      else {
        $('scr-arquivos').querySelectorAll('.chip').forEach((c) => {
          const ativa = c.dataset.arquivo === estado.arquivoScr;
          c.classList.toggle('ativa', ativa);
          c.setAttribute('aria-selected', String(ativa));
        });
      }
    }
    $('previa-saida').textContent = texto;
    $('previa-nome').textContent = arq.nome;
    $('previa-contagem').textContent = contagem;
    $('baixar-pontos').textContent = arq.botao;
  }

  function prepararAbas() {
    $('scr-arquivos').querySelectorAll('.chip').forEach((c) => c.addEventListener('click', () => {
      estado.arquivoScr = c.dataset.arquivo;
      if (estado.resultado) desenharPreviaSaida(estado.resultado);
    }));
    document.querySelectorAll('.aba[data-formato]').forEach((aba) => aba.addEventListener('click', () => {
      if (aba.disabled || estado.aba === aba.dataset.formato) return;
      estado.aba = aba.dataset.formato;
      document.querySelectorAll('.aba[data-formato]').forEach((a) => {
        const ativa = a === aba;
        a.classList.toggle('ativa', ativa);
        a.setAttribute('aria-selected', String(ativa));
        $(a.getAttribute('aria-controls')).hidden = !ativa;
      });
      if (estado.resultado) desenharPreviaSaida(estado.resultado);
    }));
  }

  function textoRelatorio(r) {
    const b = r.opcoes.base;
    const ppp = estado.ppp;
    const ort = b.tipoAltura === 'ortometrica';
    const L = [];
    L.push('RTKShift – Relatório de correção');
    L.push('Gerado em: ' + new Date().toLocaleString('pt-BR'));
    L.push('');
    L.push('BASE CORRIGIDA (SIRGAS2000, época 2000,4)');
    if (ppp) L.push(`  Origem: IBGE-PPP (${ppp.origem})${ppp.processado ? ', processado em ' + ppp.processado : ''}${ppp.orbita ? ', órbita ' + ppp.orbita.toLowerCase() : ''}`);
    else L.push('  Origem: digitada pelo usuário');
    L.push(`  Norte: ${fmt(b.norte)}   Leste: ${fmt(b.leste)}   Fuso: ${RTK.geodesia.fusoDoMeridiano(b.mc)}${b.hemisferio} (MC ${b.mc}°)`);
    L.push(`  Altura elipsoidal: ${fmt(b.alturaElipsoidal)}   Altitude ${ort ? 'ortométrica' : 'normal'}: ${fmt(b.alturaConvertida)}   Modelo: ${b.modelo || 'não informado'}`);
    L.push('');
    L.push('BASE PROVISÓRIA');
    L.push(`  Norte: ${$('prov-norte').value}   Leste: ${$('prov-leste').value}   Altura: ${$('prov-h').value}`);
    L.push('');
    L.push('DELTA APLICADO');
    L.push(`  ΔN: ${fmtSinal(r.delta.norte)} m   ΔE: ${fmtSinal(r.delta.leste)} m   Δaltura: ${fmtSinal(r.delta.altura)} m`);
    L.push('');
    L.push('OPÇÕES');
    L.push('  Altura de saída: ' + (r.opcoes.tipoAltura === 'elipsoidal' ? 'elipsoidal' : (ort ? 'altitude ortométrica' : 'altitude normal')));
    if (r.opcoes.tipoAltura === 'convertida') {
      L.push('  Conversão: ' + (r.opcoes.pontoAPonto
        ? `ponto a ponto, grade ${GRADES[r.opcoes.nomeGrade]} (fator na base pela grade: ${r.estatisticas.fatorBase.toFixed(4)} m; variação de ${(r.estatisticas.variacaoMin * 1000).toFixed(1)} a ${(r.estatisticas.variacaoMax * 1000).toFixed(1)} mm)`
        : 'mesmo fator da base para todos os pontos'));
    }
    L.push('');
    L.push('RESUMO');
    L.push(`  Arquivo de pontos: ${estado.nomePontos}`);
    const fz = (mc) => RTK.geodesia.fusoDoMeridiano(mc);
    if (r.fusos.pontos === r.fusos.saida && r.fusos.pontos === r.fusos.base) {
      L.push(`  Fuso UTM: ${fz(r.fusos.base)} (pontos e base no mesmo fuso)`);
    } else {
      L.push(`  Fuso UTM: pontos gravados no fuso ${fz(r.fusos.pontos)}; resultado no fuso ${fz(r.fusos.saida)}${r.fusos.saida === r.fusos.base ? ' (fuso da base)' : ` (a base está no fuso ${fz(r.fusos.base)})`}`);
    }
    L.push(`  Pontos corrigidos: ${r.estatisticas.nCorrigidos}`);
    L.push(`  Maior distância à base: ${(r.estatisticas.distanciaMax / 1000).toFixed(3)} km`);
    L.push(`  Erro estimado do delta em UTM: ${(r.estatisticas.erroUtm * 1000).toFixed(2)} mm`);
    if (r.avisos.length) {
      L.push('');
      L.push('AVISOS');
      r.avisos.forEach((a) => L.push('  - ' + a.texto));
    }
    return L.join('\r\n') + '\r\n';
  }

  // ---------- inicialização ----------
  function prepararAjuda() {
    const dialogo = $('ajuda');
    $('abrir-ajuda').addEventListener('click', () => dialogo.showModal());
    $('fechar-ajuda').addEventListener('click', () => dialogo.close());
    // Clicar fora do painel fecha.
    dialogo.addEventListener('click', (e) => { if (e.target === dialogo) dialogo.close(); });
    // Índice: rola dentro do painel, sem mexer no endereço da página.
    dialogo.querySelectorAll('a[href^="#aj-"]').forEach((a) => a.addEventListener('click', (e) => {
      e.preventDefault();
      dialogo.querySelector(a.getAttribute('href')).scrollIntoView({ behavior: 'smooth', block: 'start' });
    }));
  }

  function iniciar() {
    prepararAjuda();
    for (let f = 18; f <= 25; f++) $('base-fuso').add(new Option(`${f} (MC ${RTK.geodesia.meridianoCentral(f)}°)`, String(f)));
    $('base-fuso').value = '22';
    for (const [v, t] of Object.entries(RTK.pontos.SEPARADORES)) {
      $('op-separador').add(new Option(t.rotulo, v));
      $('exp-separador').add(new Option(t.rotulo.replace(/\s*\(.*\)$/, ''), v));
    }
    for (const [v, t] of Object.entries(GRADES)) $('op-grade').add(new Option(t, v));
    $('op-fuso-pontos').add(new Option('Automático (pela base provisória)', 'auto'));
    for (let f = 18; f <= 25; f++) $('op-fuso-pontos').add(new Option(`${f} (MC ${RTK.geodesia.meridianoCentral(f)}°)`, String(f)));

    prepararEscolhas();
    prepararAbas();
    prepararSoltar($('soltar-ppp'), $('arquivo-ppp'), carregarPpp);
    prepararSoltar($('soltar-pontos'), $('arquivo-pontos'), carregarPontos);

    ['base-norte', 'base-leste', 'base-h', 'base-H', 'base-modelo', 'prov-norte', 'prov-leste', 'prov-h']
      .forEach((id) => $(id).addEventListener('input', recalcular));
    ['base-fuso', 'base-hemisferio', 'op-grade', 'op-incluir-base', 'exp-extensao', 'exp-ordem', 'exp-separador',
      'exp-formato-geo', 'exp-cabecalho', 'exp-codigo', 'exp-geo', 'exp-outra-altura', 'exp-manter-fuso', 'op-fuso-pontos',
      'kml-altura', 'kml-base', 'kml-nome', 'kml-pastas', 'kml-balao', 'scr-rotulo', 'scr-altura-texto', 'scr-base',
      'shp-altura', 'shp-base', 'shp-atributos']
      .forEach((id) => $(id).addEventListener('change', recalcular));
    $('exp-decimal').addEventListener('change', () => { evitarConflitoDecimal(); recalcular(); });
    $('base-tipo').addEventListener('change', () => { atualizarRotulos(); recalcular(); });
    document.querySelectorAll('input[name=tipo-altura], input[name=conversao]').forEach((r) => r.addEventListener('change', recalcular));
    $('op-separador').addEventListener('change', () => interpretarPontos({ separador: $('op-separador').value }));
    $('op-decimal').addEventListener('change', () => interpretarPontos({ separador: $('op-separador').value, decimal: $('op-decimal').value, cabecalho: $('op-cabecalho').checked, manterPapeis: true, manterBase: true }));
    $('op-cabecalho').addEventListener('change', () => interpretarPontos({ separador: $('op-separador').value, decimal: $('op-decimal').value, cabecalho: $('op-cabecalho').checked, manterPapeis: true }));
    $('op-linha-base').addEventListener('change', () => { desenharPrevia(); preencherBaseProvisoria(); recalcular(); });

    $('baixar-pontos').addEventListener('click', () => {
      const r = estado.resultado;
      if (!r) return;
      const arq = arquivoAtual(r);
      // AutoCAD e Shapefile: vários arquivos num zip só (um download).
      if (arq.arquivos) baixar(arq.nomeZip, RTK.zip.criar(arq.arquivos), 'application/zip');
      else baixar(arq.nome, arq.conteudo, arq.tipo);
    });
    $('baixar-relatorio').addEventListener('click', () => {
      const r = estado.resultado;
      if (r) baixar(nomeSaida('txt').replace(/\.txt$/, '') + '_relatorio.txt', textoRelatorio(r));
    });

    if (location.protocol.startsWith('http')) {
      const link = $('link-offline');
      link.href = location.pathname.endsWith('/') ? 'index.html' : location.pathname.split('/').pop();
      link.hidden = false;
    }
    atualizarRotulos();
  }

  document.addEventListener('DOMContentLoaded', iniciar);
})(globalThis.RTK || (globalThis.RTK = {}));
