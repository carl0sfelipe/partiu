/* Partiu — tela do motorista (motorista.html?v=ID_VEICULO).
 * Cabine: o próximo ponto em destaque com o NÚMERO de pessoas esperando (enorme), os ícones de
 * acessibilidade e a lista dos próximos pontos. Nunca mostra quem, só quantos.
 */
(function () {
  'use strict';
  var P = window.Partiu;
  var api = P.api, consulta = P.consulta, aCada = P.aCada, esc = P.esc, status = P.status, toast = P.toast;
  var Relogio = P.Relogio, horaRio = P.horaRio, plural = P.plural;
  var $ = function (s) { return document.querySelector(s); };

  var MS_CICLO = 5000;
  var MS_AVISOS = 10000;       // recado da operação para a linha do veículo
  var ACESS = { rampa: { ic: '♿', nome: 'precisa de rampa' }, carrinho: { ic: '👶', nome: 'com carrinho de bebê' } };
  // O id vem da URL (?v=) como está: ids são texto. Só o que a pessoa digita vai para maiúsculas.
  var id = (new URLSearchParams(window.location.search).get('v') || '').trim();

  var el = {
    busca: $('#busca'), form: $('#form-veiculo'), veiculo: $('#veiculo'),
    tela: $('#tela'), hero: $('#hero'), ghost: $('#driver-ghost'), veiculoId: $('#veiculo-id'), veiculoLinha: $('#veiculo-linha'),
    cabineKicker: $('#cabine-kicker'), driverTitle: $('#driver-title'),
    proximoNome: $('#proximo-ponto-nome'), driverCount: $('#driver-count'), driverCountLabel: $('#driver-count-label'),
    driverPips: $('#driver-pips'), driverAcess: $('#driver-acess'), driverSignal: $('#driver-signal'), driverSignalTexto: $('#driver-signal-texto'),
    driverMin: $('#driver-min'), driverHora: $('#driver-hora'), driverTracado: $('#driver-tracado'),
    status: status($('#status-motorista')),
    semPosicao: $('#sem-posicao'), semPosicaoDetalhe: $('#sem-posicao-detalhe'),
    proximosPontos: $('#proximos-pontos'), driverTotal: $('#driver-total'), pontos: $('#pontos'), atualizado: $('#atualizado'),
    recados: $('#recados'), recadosLista: $('#recados-lista')
  };

  var estado = { servico: null, recados: [] };

  function minTexto(chegada, t) {
    if (chegada === null || chegada === undefined || isNaN(chegada)) return '—';
    var m = Math.round((chegada - t) / 60);
    if (m <= 0) return 'chegando';
    return m + ' min';
  }
  function acessLista(lista) {
    return (Array.isArray(lista) ? lista : []).map(function (a) { return ACESS[a] || null; }).filter(Boolean);
  }
  function pipsHtml(n) {
    var slots = Math.max(4, Math.min(n, 10)), html = '', i;
    for (i = 0; i < slots; i += 1) html += '<span class="d-pip' + (i < n ? '' : ' hollow') + '"></span>';
    return html;
  }

  function render(d, t) {
    estado.servico = d.servico || null;
    var pts = d.proximos_pontos || [];
    var primeiro = pts[0];
    el.veiculoId.textContent = d.id_veiculo || id;
    el.veiculoLinha.textContent = 'linha ' + (d.servico || '?') + (d.no_tracado ? '' : ' · fora do traçado');
    el.ghost.textContent = d.servico || 'partiu';
    el.cabineKicker.textContent = 'cabine · linha ' + (d.servico || '?');
    el.semPosicao.hidden = true;
    el.proximosPontos.hidden = false;
    el.hero.hidden = !primeiro;
    el.driverTracado.textContent = d.no_tracado ? 'no traçado' : 'fora do traçado';

    // Próximo ponto: o número enorme de quem espera.
    if (primeiro) {
      var n = primeiro.esperando || 0;
      var ac = acessLista(primeiro.acessibilidade);
      el.proximoNome.textContent = primeiro.nome;
      el.driverCount.textContent = n;
      el.driverCountLabel.innerHTML = n === 1 ? 'pessoa<br>esperando' : 'pessoas<br>esperando';
      el.driverPips.innerHTML = pipsHtml(n);
      el.driverAcess.innerHTML = ac.map(function (a) {
        return '<span role="img" aria-label="' + esc(a.nome) + '">' + a.ic + ' ' + esc(a.nome) + '</span>';
      }).join('');
      el.driverSignal.hidden = n === 0;
      el.driverSignalTexto.textContent = n === 1 ? '1 recado “tô aqui” neste ponto' : n + ' recados “tô aqui” neste ponto';
      el.driverMin.textContent = minTexto(primeiro.chegada, t);
      el.driverHora.textContent = (primeiro.chegada === null || primeiro.chegada === undefined || isNaN(primeiro.chegada)) ? '—' : horaRio(primeiro.chegada);
      document.title = 'Partiu — motorista ' + (d.id_veiculo || id) + ' · ' + n + ' esperando';
    }

    // Lista dos próximos pontos: nome, minutos até chegar, "N esperando" e ícones.
    if (!pts.length) {
      el.pontos.innerHTML = '<p class="sem-espera">Nenhum ponto à frente no trajeto neste horário.</p>';
    } else {
      el.pontos.innerHTML = pts.map(function (p, i) {
        var n = p.esperando || 0;
        var acs = acessLista(p.acessibilidade);
        var pequeno = n > 0
          ? n + ' ' + plural(n, 'recado “tô aqui”', 'recados “tô aqui”') + (acs.length ? ' · ' + acs.map(function (a) { return a.nome; }).join(' e ') : '')
          : 'ninguém esperando';
        return '<div class="driver-stop-row' + (i === 0 ? ' is-next' : '') + '">' +
          '<span class="ds-time">' + minTexto(p.chegada, t) + '</span>' +
          '<span class="ds-name"><b>' + esc(p.nome) + '</b><small>' + pequeno + '</small></span>' +
          '<span class="ds-acess" role="img" aria-label="' + (acs.length ? esc(acs.map(function (a) { return a.nome; }).join(' e ')) : 'sem pedido de acessibilidade') + '">' +
            acs.map(function (a) { return a.ic; }).join('') + '</span>' +
          '<span class="ds-count' + (n ? '' : ' zero') + '">' + n + '</span></div>';
      }).join('');
    }
    var total = pts.reduce(function (s, p) { return s + (p.esperando || 0); }, 0);
    el.driverTotal.innerHTML = pts.length + ' ' + plural(pts.length, 'ponto', 'pontos') + ' · <b>' + total + '</b> ' + plural(total, 'pessoa', 'pessoas');
    el.atualizado.textContent = 'Atualizado às ' + horaRio(t, { second: '2-digit' }) + ' · horário simulado · atualiza a cada 5 s';
  }

  function mostrarSemPosicao(detalhe) {
    el.semPosicao.hidden = false;
    el.proximosPontos.hidden = true;
    el.hero.hidden = true;
    el.recados.hidden = true;
    el.semPosicaoDetalhe.textContent = detalhe || 'O GPS deste veículo não tem posição no instante simulado. Avance o relógio ou troque o veículo.';
    el.veiculoId.textContent = id;
    el.veiculoLinha.textContent = 'veículo ' + id;
    el.ghost.textContent = id;
    el.atualizado.textContent = '';
  }

  async function atualizar() {
    if (!id) return;
    var t = Relogio.t();
    try {
      var d = await api(consulta('/api/motorista/' + encodeURIComponent(id), { t: t }));
      el.status.ok();
      el.tela.hidden = false;
      render(d, t);
    } catch (e) {
      el.tela.hidden = false;
      if (/ve[ií]culo sem posi|fora do replay/i.test(e.message)) mostrarSemPosicao(e.message);
      else {
        // mantém a última lista na tela e avisa; o próximo ciclo tenta de novo
        el.status.erro('Não foi possível atualizar: ' + e.message);
      }
    }
  }

  // ---------------------------------------------------------------- recado da operação (para a linha do veículo)
  function renderRecados() {
    el.recados.hidden = !estado.recados.length;
    el.recadosLista.innerHTML = estado.recados.map(function (a) {
      return '<p>' + esc(a.texto) + '</p><span class="driver-op-time">recado aceito por um operador do CCO · horário simulado</span>';
    }).join('');
  }
  async function atualizarRecados() {
    if (!estado.servico) return;
    var servico = estado.servico;
    try {
      var lista = await api(consulta('/api/avisos', { servico: servico, t: Relogio.t() }));
      if (estado.servico !== servico) return;
      estado.recados = Array.isArray(lista) ? lista : [];
      renderRecados();
    } catch (e) {
      console.error('avisos:', e.message);
    }
  }

  // ---------------------------------------------------------------- eventos
  el.form.addEventListener('submit', function (ev) {
    ev.preventDefault();
    var codigo = el.veiculo.value.trim().toUpperCase();
    if (!codigo) { el.veiculo.focus(); return; }
    window.location.href = '/static/motorista.html?v=' + encodeURIComponent(codigo);
  });
  // O dock mantém o veículo atual ao "voltar" à Direção.
  var dock = document.querySelector('[data-dock-motorista]');
  if (dock && id) dock.setAttribute('href', '/static/motorista.html?v=' + encodeURIComponent(id));

  P.iniciarPagina(async function () {
    if (!id) {
      el.busca.hidden = false; el.tela.hidden = true;
      el.cabineKicker.textContent = 'cabine';
      el.veiculo.focus();
      return;
    }
    el.busca.hidden = true;
    el.veiculoId.textContent = id;
    el.ghost.textContent = id;
    await atualizar();
    atualizarRecados();            // primeira consulta; depois a cada 10 s
    aCada(MS_CICLO, atualizar);
    aCada(MS_AVISOS, atualizarRecados);
    var tempoMudou = null;
    Relogio.aoMudar(function () { clearTimeout(tempoMudou); tempoMudou = setTimeout(atualizar, 300); });
  });
})();
