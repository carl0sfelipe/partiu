/* Partiu — agenda da semana (agenda.html).
 * Linha → sentido → ponto, dias e hora. Lista, apaga, mostra os avisos da agenda e o progresso.
 */
(function () {
  'use strict';
  var P = window.Partiu;
  var api = P.api, consulta = P.consulta, aCada = P.aCada, esc = P.esc, status = P.status, toast = P.toast;
  var Relogio = P.Relogio, sessao = P.sessao, lerJSON = P.lerJSON, plural = P.plural;
  var $ = function (s) { return document.querySelector(s); };
  var $$ = function (s) { return Array.prototype.slice.call(document.querySelectorAll(s)); };
  var DIAS = { seg: 'seg', ter: 'ter', qua: 'qua', qui: 'qui', sex: 'sex', sab: 'sáb', dom: 'dom' };

  var el = {
    linha: $('#ag-linha'), sentidos: $('#ag-sentidos'), campoPonto: $('#ag-campo-ponto'), ponto: $('#ag-ponto'),
    dias: $('#agenda-dias'), hora: $('#agenda-hora'), lista: $('#agenda-lista'), progresso: $('#agenda-progresso'),
    avisos: document.getElementById('planejador') ? null : $('#avisos-agenda'), st: status($('#status-agenda'))
  };
  var estado = { linhas: [], linha: null, sentido: null, dias: {}, itens: [], nomes: {} };

  async function carregarLinhas() {
    estado.linhas = await api('/api/linhas');
    el.linha.innerHTML = '<option value="">Escolha a linha…</option>' + estado.linhas.map(function (l) {
      return '<option value="' + esc(l.servico) + '">' + esc(l.servico) + ' · ' + esc((l.destinos || []).join(' / ')) + '</option>';
    }).join('');
    var salvo = lerJSON('partiu.selecao', null);   // a mesma linha/ponto que a pessoa usa no app
    if (salvo && salvo.servico) { el.linha.value = salvo.servico; await escolherLinha(salvo.servico, salvo.shape_id, salvo.stop_id); }
  }
  async function escolherLinha(servico, shape, stop) {
    estado.linha = null; estado.sentido = null; el.sentidos.innerHTML = ''; el.campoPonto.hidden = true;
    if (!servico) return;
    estado.linha = await api('/api/linhas/' + encodeURIComponent(servico));
    (estado.linha.sentidos || []).forEach(function (s) { (s.pontos || []).forEach(function (p) { estado.nomes[p.stop_id] = p.nome; }); });
    var ss = estado.linha.sentidos || [];
    el.sentidos.innerHTML = ss.map(function (s) {
      return '<button type="button" class="sentido-btn" data-shape="' + esc(s.shape_id) + '">→ ' + esc(s.destino) + '</button>';
    }).join('');
    var alvo = ss.filter(function (s) { return s.shape_id === shape; })[0] || ss[0];
    if (alvo) escolherSentido(alvo.shape_id, stop);
    renderLista();
  }
  function escolherSentido(shape, stop) {
    var s = (estado.linha.sentidos || []).filter(function (x) { return x.shape_id === shape; })[0];
    if (!s) return;
    estado.sentido = s;
    $$('.sentido-btn').forEach(function (b) { b.classList.toggle('ativo', b.getAttribute('data-shape') === shape); });
    el.ponto.innerHTML = '<option value="">Escolha o ponto…</option>' + (s.pontos || []).map(function (p, i) {
      return '<option value="' + esc(p.stop_id) + '">' + (i + 1) + '. ' + esc(p.nome) + '</option>';
    }).join('');
    if (stop && s.pontos.some(function (p) { return p.stop_id === stop; })) el.ponto.value = stop;
    el.campoPonto.hidden = false;
  }
  function renderDias() {
    $$('#agenda-dias .chip').forEach(function (c) {
      var on = !!estado.dias[c.getAttribute('data-dia')];
      c.classList.toggle('ativo', on); c.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }
  function renderLista() {
    var itens = estado.itens || [];
    el.lista.innerHTML = itens.length ? itens.map(function (a) {
      return '<li><div><div><b>' + esc(DIAS[a.dia] || a.dia) + '</b> · linha ' + esc(a.servico) + ' · ' + esc(a.hora) + '</div>' +
        '<div class="destino">' + esc(estado.nomes[a.stop_id] || a.stop_id) + '</div></div>' +
        '<button type="button" class="btn btn-perigo btn-pequeno" data-apagar="' + esc(a.id) + '">Remover</button></li>';
    }).join('') : '<li class="vazio">Nada na agenda ainda.</li>';
  }
  function renderProgresso(p) {
    var c = p.creditos_jae || {};
    el.progresso.innerHTML = 'Nível: <b>' + esc(p.nivel) + '</b> · Sinais dados: <b>' + esc(p.sinais) + '</b> · Respostas: <b>' + esc(p.respostas) + '</b>' +
      ' · Créditos Jaé (simulado): <b>' + esc(c.confirmado || 0) + '</b> confirmado' + plural(c.confirmado || 0, '', 's') +
      ', <b>' + esc(c.pendente || 0) + '</b> pendente' + plural(c.pendente || 0, '', 's') + (c.aviso ? ' — ' + esc(c.aviso) : '');
  }
  async function carregar() {
    try { estado.itens = await api(consulta('/api/agenda', { sessao: sessao })); renderLista(); } catch (e) { el.st.erro(e.message); }
    try { renderProgresso(await api(consulta('/api/agenda/progresso', { sessao: sessao }))); } catch (e) { console.error(e); }
    await avisos();
  }
  async function avisos() {
    if (!el.avisos) return;   // no app do passageiro os avisos da agenda já aparecem no topo
    if (!estado.itens.length) { el.avisos.innerHTML = ''; return; }
    try {
      var lista = await api(consulta('/api/agenda/avisos', { sessao: sessao, t: Relogio.t() }));
      el.avisos.innerHTML = lista.map(function (a) {
        return '<article class="notice-strip"><span class="notice-mark agenda" aria-hidden="true">i</span>' +
          '<span class="notice-copy"><span class="notice-label">aviso da agenda <b>' + esc(a.hora) + '</b></span>' +
          '<span class="notice-text"><b>Linha ' + esc(a.servico) + ':</b> ' + esc(a.texto) + '</span></span></article>';
      }).join('');
    } catch (e) { console.error(e); }
  }
  async function salvar() {
    var dias = Object.keys(estado.dias).filter(function (d) { return estado.dias[d]; });
    if (!el.linha.value || !el.ponto.value) { el.st.erro('Escolha a linha e o ponto antes de salvar.'); return; }
    if (!dias.length) { el.st.erro('Marque pelo menos um dia da semana.'); return; }
    if (!/^\d{2}:\d{2}$/.test(el.hora.value)) { el.st.erro('Informe a hora (HH:MM).'); return; }
    try {
      await api('/api/agenda', { metodo: 'POST', corpo: { sessao: sessao, dias: dias, servico: el.linha.value, stop_id: el.ponto.value, hora: el.hora.value } });
      estado.dias = {}; renderDias(); el.st.ok();
      toast('Viagem adicionada. Perto da hora, o aviso aparece no app. +pontos!');
      carregar();
    } catch (e) { el.st.erro(e.message); }
  }

  el.linha.addEventListener('change', function () { escolherLinha(el.linha.value).catch(function (e) { el.st.erro(e.message); }); });
  el.sentidos.addEventListener('click', function (ev) { var b = ev.target.closest('[data-shape]'); if (b) escolherSentido(b.getAttribute('data-shape')); });
  el.dias.addEventListener('click', function (ev) {
    var c = ev.target.closest('[data-dia]'); if (!c) return;
    var d = c.getAttribute('data-dia'); estado.dias[d] = !estado.dias[d]; renderDias();
  });
  $('#agenda-salvar').addEventListener('click', salvar);
  el.lista.addEventListener('click', async function (ev) {
    var b = ev.target.closest('[data-apagar]'); if (!b) return;
    try { await api(consulta('/api/agenda/' + encodeURIComponent(b.getAttribute('data-apagar')), { sessao: sessao }), { metodo: 'DELETE' }); carregar(); }
    catch (e) { el.st.erro(e.message); }
  });

  async function boot() {
    try { await carregarLinhas(); } catch (e) { el.st.erro(e.message); }
    await carregar();
    aCada(10000, avisos);
  }
  // Página própria (agenda.html) ou embutido no app do passageiro (o passageiro já iniciou o relógio).
  if (document.getElementById('planejador')) {
    (async function espera() { while (!Relogio.cfg) await new Promise(function (r) { setTimeout(r, 300); }); boot(); })();
    var pl = document.getElementById('planejador');
    pl.addEventListener('toggle', function () { if (pl.open) carregar(); });
  } else P.iniciarPagina(boot);
})();
