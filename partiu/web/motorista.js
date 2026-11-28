/* Partiu — tela do motorista (motorista.html?v=ID_VEICULO).
 * Lista grande dos próximos pontos com "N esperando". Nunca mostra quem, só quantos.
 */
(function () {
  'use strict';
  var P = window.Partiu;
  var api = P.api, consulta = P.consulta, aCada = P.aCada, esc = P.esc, status = P.status;
  var Relogio = P.Relogio, horaRio = P.horaRio, plural = P.plural;
  var $ = function (s) { return document.querySelector(s); };

  var MS_CICLO = 5000;
  // O id vem da URL (?v=) como está: ids são texto. Só o que a pessoa digita vai para maiúsculas.
  var id = (new URLSearchParams(window.location.search).get('v') || '').trim();

  var el = {
    busca: $('#busca'), form: $('#form-veiculo'), veiculo: $('#veiculo'),
    tela: $('#tela'), veiculoId: $('#veiculo-id'), veiculoLinha: $('#veiculo-linha'), veiculoStatus: $('#veiculo-status'),
    status: status($('#status-motorista')),
    semPosicao: $('#sem-posicao'), semPosicaoDetalhe: $('#sem-posicao-detalhe'),
    cartaoPontos: $('#cartao-pontos'), pontos: $('#pontos'), atualizado: $('#atualizado')
  };

  function minTexto(chegada, t) {
    if (chegada === null || chegada === undefined || isNaN(chegada)) return { txt: '—', cls: 'sem-previsao', rot: 'sem previsão' };
    var m = Math.round((chegada - t) / 60);
    if (m <= 0) return { txt: 'chegando', cls: 'chegando', rot: 'ao ponto' };
    return { txt: m + ' min', cls: '', rot: 'para chegar' };
  }

  function render(d, t) {
    el.veiculoId.textContent = d.id_veiculo || id;
    el.veiculoLinha.textContent = 'Linha ' + (d.servico || '?') + (d.no_tracado ? '' : ' · fora do traçado');
    el.semPosicao.hidden = true;
    el.cartaoPontos.hidden = false;
    el.veiculoStatus.innerHTML =
      '<span class="estado-pill ' + (d.no_tracado ? 'ok' : 'fora') + '">' + (d.no_tracado ? 'no traçado' : 'fora do traçado') + '</span>' +
      '<span>Horário simulado: ' + horaRio(t, { second: '2-digit' }) + '</span>' +
      '<span>Atualiza a cada 5 s</span>';

    var pts = d.proximos_pontos || [];
    if (!pts.length) {
      el.pontos.innerHTML = '<li><span class="sem-espera">Nenhum ponto à frente no trajeto neste horário.</span></li>';
    } else {
      el.pontos.innerHTML = pts.map(function (p, i) {
        var n = p.esperando || 0;
        var min = minTexto(p.chegada, t);
        var precisa = [], icones = (p.acessibilidade || []).map(function (a) {
          if (a === 'rampa') { precisa.push('rampa'); return '♿'; }
          if (a === 'carrinho') { precisa.push('carrinho de bebê'); return '👶'; }
          return '';
        }).join(' ');
        var espera = n > 0
          ? '<div class="espera">👥 ' + n + ' esperando' + (icones ? ' <span class="icones" role="img" aria-label="precisa de ' + esc(precisa.join(' e ')) + '">' + icones + '</span>' : '') + '</div>'
          : '<div class="sem-espera">ninguém esperando</div>';
        return '<li class="' + (n > 0 ? 'com-espera' : '') + '">' +
          '<div class="ponto-motorista"><div class="nome">' + (i + 1) + '. ' + esc(p.nome) + '</div>' + espera + '</div>' +
          '<div class="ponto-min"><div class="min ' + min.cls + '">' + min.txt + '</div><div class="rot">' + min.rot + '</div></div>' +
          '</li>';
      }).join('');
    }
    var total = pts.reduce(function (s, p) { return s + (p.esperando || 0); }, 0);
    el.atualizado.textContent = 'Atualizado às ' + horaRio(t, { second: '2-digit' }) +
      (total > 0 ? ' · ' + total + ' ' + plural(total, 'pessoa esperando', 'pessoas esperando') + ' à frente' : '');
  }

  function mostrarSemPosicao(detalhe) {
    el.semPosicao.hidden = false;
    el.cartaoPontos.hidden = true;
    el.semPosicaoDetalhe.textContent = detalhe || 'O GPS deste veículo não tem posição no instante simulado. Avance o relógio ou troque o veículo.';
    el.veiculoId.textContent = id;
    el.veiculoStatus.innerHTML = '<span class="estado-pill fora">sem posição</span>';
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

  el.form.addEventListener('submit', function (ev) {
    ev.preventDefault();
    var codigo = el.veiculo.value.trim().toUpperCase();
    if (!codigo) { el.veiculo.focus(); return; }
    window.location.href = '/static/motorista.html?v=' + encodeURIComponent(codigo);
  });

  P.iniciarPagina(async function () {
    if (!id) { el.busca.hidden = false; el.tela.hidden = true; el.veiculo.focus(); return; }
    el.busca.hidden = true;
    el.veiculoId.textContent = id;
    await atualizar();
    aCada(MS_CICLO, atualizar);
    var tempoMudou = null;
    Relogio.aoMudar(function () { clearTimeout(tempoMudou); tempoMudou = setTimeout(atualizar, 300); });
  });
})();
