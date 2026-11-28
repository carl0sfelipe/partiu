/* Partiu — planejamento da semana: demanda das agendas x frota do GTFS, recomendações e decisão humana. */
(function () {
  'use strict';
  var P = window.Partiu, api = P.api, consulta = P.consulta, esc = P.esc;
  var $ = function (s) { return document.querySelector(s); };
  var dia = 'util', dados = null, linhaSel = null;
  var ACOES = { aumentar: 'Aumentar', criar: 'Criar viagem', reduzir: 'Reduzir' };
  var DEC = { aceitou: 'Aceita', ajustou: 'Ajustada', rejeitou: 'Rejeitada' };

  function num(n) { return Number(n) % 1 ? Number(n).toFixed(1).replace('.', ',') : String(n); }

  async function carregar(comIA) {
    if (comIA) $('#ia-resumo').innerHTML = '<span class="ia-lendo" role="status"><span class="ia-olho" aria-hidden="true"><i></i><i></i><i></i></span>' +
      '<span class="ia-lendo-txt">A IA está lendo as recomendações</span>' +
      '<span class="ia-linhas" aria-hidden="true"><i></i><i></i><i></i></span></span>';
    try {
      dados = await api(consulta('/api/planejamento-semana', { dia: dia, ia: comIA ? 'true' : 'false' }), { tempoMaximo: 90000 });
    } catch (e) { P.toast(e.message); if (comIA) $('#ia-resumo').textContent = 'Não foi possível ler agora. Os números ao lado continuam valendo.'; return; }
    if (comIA) {
      $('#ia-resumo').textContent = dados.resumo;
      $('#ia-modelo').textContent = dados.modelo_resumo === dados.regras ? 'resumo por regras (' + dados.regras + ')' : 'resumo da IA · ' + dados.modelo_resumo + ' · números calculados por ' + dados.regras;
    }
    $('#aviso').textContent = dados.aviso;
    var sel = $('#f-linha'), atual = sel.value;
    sel.innerHTML = '<option value="">Todas as linhas</option>' + dados.linhas.map(function (l) {
      return '<option value="' + esc(l.servico) + '">Linha ' + esc(l.servico) + ' (' + l.n_recomendacoes + ')</option>'; }).join('');
    sel.value = atual;
    if (!linhaSel || !dados.linhas.some(function (l) { return l.servico === linhaSel; }))
      linhaSel = (dados.recomendacoes[0] || dados.linhas[0] || {}).servico;
    render();
  }

  function render() {
    var r = dados.recomendacoes, pend = r.filter(function (x) { return !x.decisao; });
    $('#k-pend').textContent = pend.length;
    $('#k-aum').textContent = r.filter(function (x) { return x.acao !== 'reduzir'; }).length;
    $('#k-red').textContent = r.filter(function (x) { return x.acao === 'reduzir'; }).length;
    $('#k-pass').textContent = dados.passageiros_com_agenda;
    // dia sem nenhuma agenda: não é "zero demanda", é falta de dado
    var semDado = !dados.passageiros_com_agenda;
    ['#k-pend', '#k-aum', '#k-red', '#k-pass'].forEach(function (k) { if (semDado) $(k).textContent = '—'; });
    var aviso = document.getElementById('sem-dado');
    if (!aviso) { aviso = document.createElement('p'); aviso.id = 'sem-dado'; aviso.className = 'sem-dado'; $('.plan-kpis').after(aviso); }
    aviso.hidden = !semDado;
    aviso.textContent = 'Ainda não há agendas de passageiros para este dia. Sem dado, o planejamento mantém a frota no mínimo legal da concessão.';
    renderRecs(); renderHeat(); renderDetalhe();
  }

  function renderRecs() {
    var fl = $('#f-linha').value, fa = $('#f-acao').value, fe = $('#f-estado').value;
    var lista = dados.recomendacoes.filter(function (x) {
      return (!fl || x.servico === fl) && (!fa || (fa === 'reduzir' ? x.acao === 'reduzir' : x.acao !== 'reduzir')) &&
        (!fe || (fe === 'pend' ? !x.decisao : !!x.decisao));
    });
    if (!lista.length) { $('#recs').innerHTML = '<p class="vazio">Nada aqui com esses filtros. ✓</p>'; return; }
    $('#recs').innerHTML = lista.slice(0, 80).map(function (x) {
      var d = x.decisao, sinal = x.delta > 0 ? '+' : '';
      var acoes = d
        ? '<span class="rec-feita"><b>' + DEC[d.decisao] + '</b>' + (d.decisao !== 'rejeitou' ? ' · ' + num(d.viagens_decididas) + ' viagens' : '') +
          '</span> <button type="button" class="btn btn-secundario btn-pequeno" data-desfazer="' + esc(x.chave) + '">desfazer</button>'
        : '<button type="button" class="btn btn-primario btn-pequeno" data-dec="aceitou" data-k="' + esc(x.chave) + '">Aceitar</button>' +
          '<button type="button" class="btn btn-secundario btn-pequeno" data-dec="ajustou" data-k="' + esc(x.chave) + '" data-sug="' + x.viagens_sugeridas + '">Ajustar</button>' +
          '<button type="button" class="btn btn-secundario btn-pequeno" data-dec="rejeitou" data-k="' + esc(x.chave) + '">Rejeitar</button>';
      return '<article class="rec' + (d ? ' is-decidida' : '') + '">' +
        '<div><span class="rec-tag t-' + x.acao + '">' + ACOES[x.acao] + '</span>' +
        '<span class="rec-num">Linha ' + esc(x.servico) + ' · ' + String(x.hora).padStart(2, '0') + 'h · <s>' + num(x.viagens_atuais) + '</s> → ' + num(x.viagens_sugeridas) +
        ' viagens (' + sinal + num(x.delta) + ')</span><small>' + esc(x.motivo) + ' Demanda declarada: ' + num(x.demanda) + ' pessoas.</small></div>' +
        '<div class="rec-acoes">' + acoes + '</div></article>';
    }).join('');
  }

  function cor(ppv, med) {
    if (ppv === null || ppv === undefined) return 'var(--sand2)';
    var k = med ? ppv / med : 1, t = Math.max(0, Math.min(1, (k - 0.3) / 1.7));
    var a = [169, 224, 211], b = [242, 103, 76];
    return 'rgb(' + a.map(function (v, i) { return Math.round(v + (b[i] - v) * t); }).join(',') + ')';
  }
  function renderHeat() {
    var horas = (dados.linhas[0] || { horas: [] }).horas.map(function (h) { return h.hora; });
    $('#heat').innerHTML = '<tr><th></th>' + horas.map(function (h) { return '<th>' + h + '</th>'; }).join('') + '</tr>' +
      dados.linhas.map(function (l) {
        return '<tr class="' + (l.servico === linhaSel ? 'sel' : '') + '" data-linha="' + esc(l.servico) + '"><th class="l">' + esc(l.servico) + '</th>' +
          l.horas.map(function (h) {
            return '<td style="background:' + cor(h.pessoas_por_viagem, l.mediana_pessoas_por_viagem) + '" title="' + esc(l.servico) + ' às ' + h.hora + 'h: ' +
              num(h.viagens_programadas) + ' viagens, ' + num(h.demanda_declarada_real + h.demanda_declarada_simulada) + ' pessoas">' +
              (h.pessoas_por_viagem === null ? '' : num(Math.round(h.pessoas_por_viagem * 10) / 10)) + '</td>';
          }).join('') + '</tr>';
      }).join('');
  }
  function renderDetalhe() {
    var l = dados.linhas.filter(function (x) { return x.servico === linhaSel; })[0];
    if (!l) return;
    $('#det-tit').textContent = 'Linha ' + l.servico + ' · ' + num(l.viagens_dia) + ' viagens, ' + num(l.demanda_dia) + ' pessoas no dia · mediana ' + num(l.mediana_pessoas_por_viagem) + ' por viagem';
    var mv = Math.max.apply(null, l.horas.map(function (h) { return h.viagens_programadas; }).concat([1]));
    var md = Math.max.apply(null, l.horas.map(function (h) { return h.demanda_declarada_real + h.demanda_declarada_simulada; }).concat([1]));
    $('#barras').innerHTML = l.horas.map(function (h) {
      var d = h.demanda_declarada_real + h.demanda_declarada_simulada;
      return '<div title="' + h.hora + 'h: ' + num(h.viagens_programadas) + ' viagens, ' + num(d) + ' pessoas"><i class="v" style="height:' + (h.viagens_programadas / mv * 88) + '%"></i>' +
        '<i class="d" style="bottom:calc(' + (d / md * 88) + '% + 14px)"></i><span>' + h.hora + '</span></div>';
    }).join('');
  }

  async function decidir(chave, decisao, viagens) {
    try {
      await api('/api/planejamento-semana/decisao', { metodo: 'POST', corpo: { chave: chave, decisao: decisao, viagens_decididas: viagens } });
      P.toast('Decisão registrada. Nada muda na programação sem essa confirmação.');
      await carregar(false);
    } catch (e) { P.toast(e.message); }
  }

  $('#recs').addEventListener('click', async function (ev) {
    var b = ev.target.closest('[data-dec]'), u = ev.target.closest('[data-desfazer]');
    if (u) { await api(consulta('/api/planejamento-semana/decisao', { chave: u.getAttribute('data-desfazer') }), { metodo: 'DELETE' }); return carregar(false); }
    if (!b) return;
    var dec = b.getAttribute('data-dec'), v = null;
    if (dec === 'ajustou') {
      var r = prompt('Quantas viagens nessa hora?', b.getAttribute('data-sug'));
      if (r === null) return; v = Number(String(r).replace(',', '.'));
      if (!(v >= 0)) return P.toast('Número inválido.');
    }
    b.disabled = true; decidir(b.getAttribute('data-k'), dec, v);
  });
  $('#heat').addEventListener('click', function (ev) {
    var tr = ev.target.closest('[data-linha]'); if (!tr) return;
    linhaSel = tr.getAttribute('data-linha'); renderHeat(); renderDetalhe();
  });
  ['#f-linha', '#f-acao', '#f-estado'].forEach(function (s) { $(s).addEventListener('change', renderRecs); });
  document.querySelectorAll('[data-dia]').forEach(function (b) {
    b.addEventListener('click', function () {
      dia = b.getAttribute('data-dia');
      document.querySelectorAll('[data-dia]').forEach(function (x) { x.setAttribute('aria-pressed', String(x === b)); });
      carregar(true);
    });
  });
  carregar(true);
})();
