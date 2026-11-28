/* Partiu — mesa de decisão do CCO: 3 números, o mapa vivo e a fila (no máximo 3 cartões) do que precisa de um humano. */
(function () {
  'use strict';
  var P = window.Partiu;
  var api = P.api, consulta = P.consulta, esc = P.esc, Relogio = P.Relogio;
  var $ = function (s) { return document.querySelector(s); };
  var NOMES = { passou_direto: 'Passou direto', relato_passageiro: 'Relato de passageiro', possivel_alagamento: 'Possível alagamento',
    parado: 'Ônibus parado', buraco: 'Intervalo grande', comboio: 'Ônibus em comboio' };
  var linhas = {}, pontos = {}, mapa = null, camadaBus = null, camadaAlerta = null, camadaRisco = null, ultimos = [], areas = [];

  // ---------------------------------------------------------------- números que contam até o valor
  function contar(el, alvo) {
    var de = Number(el.getAttribute('data-v') || 0); el.setAttribute('data-v', alvo);
    if (de === alvo) { el.textContent = alvo; return; }
    var t0 = performance.now();
    (function q(t) { var k = Math.min(1, (t - t0) / 700); el.textContent = Math.round(de + (alvo - de) * (1 - Math.pow(1 - k, 3))); if (k < 1) requestAnimationFrame(q); })(t0);
  }

  // ---------------------------------------------------------------- mapa
  function iniciarMapa() {
    if (!window.L || mapa) return;
    mapa = L.map('mesa-mapa', { zoomControl: false, attributionControl: true }).setView([-22.88, -43.36], 11);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, className: 'mesa-tiles', attribution: '© OpenStreetMap' }).addTo(mapa);
    camadaRisco = L.layerGroup().addTo(mapa); camadaBus = L.layerGroup().addTo(mapa); camadaAlerta = L.layerGroup().addTo(mapa);
  }
  async function garantirLinha(s) {
    if (linhas[s]) return;
    linhas[s] = await api('/api/linhas/' + encodeURIComponent(s));
    (linhas[s].sentidos || []).forEach(function (se) { se.pontos.forEach(function (p) { pontos[p.stop_id] = p; }); });
  }
  async function desenhar(alertas, jae) {
    if (!mapa) return;
    var t = Relogio.t();
    var cheios = {}; (jae.mais_cheios || []).forEach(function (v) { cheios[v.id_veiculo] = v.lotacao_pct; });
    var lista = await api('/api/linhas');
    var pos = {};
    camadaBus.clearLayers();
    await Promise.all(lista.map(async function (l) {
      try {
        var vs = await api(consulta('/api/linhas/' + l.servico + '/veiculos', { t: t }));
        vs.forEach(function (v) {
          pos[v.id_veiculo] = [v.lat, v.lon];
          var c = cheios[v.id_veiculo];
          L.circleMarker([v.lat, v.lon], { radius: c ? 6 : 3.5, weight: c ? 2 : 0, color: '#fff', fillOpacity: .9,
            fillColor: c >= 40 ? '#F2674C' : c ? '#FFC94A' : '#0C4A41' })
            .bindTooltip(v.id_veiculo + ' · linha ' + l.servico + (c ? ' · ' + c + '% (Jaé)' : '')).addTo(camadaBus);
        });
      } catch (e) { /* linha sem ônibus agora */ }
    }));
    camadaAlerta.clearLayers();
    for (var i = 0; i < alertas.length; i++) {
      var a = alertas[i], e = a.evento, ll = null;
      if (e.stop_id) { try { await garantirLinha(e.servico); } catch (x) { /* ignora */ } var p = pontos[e.stop_id]; if (p) ll = [p.lat, p.lon]; }
      if (!ll && e.id_veiculo && pos[e.id_veiculo]) ll = pos[e.id_veiculo];
      if (!ll) continue;
      var cls = e.tipo === 'relato_passageiro' ? 'relato' : e.tipo === 'possivel_alagamento' ? 'agua' : 'alerta';
      L.marker(ll, { icon: L.divIcon({ className: '', html: '<span class="pino ' + cls + '"></span>' }), zIndexOffset: 500 })
        .bindTooltip((NOMES[e.tipo] || e.tipo) + ' · linha ' + esc(e.servico)).addTo(camadaAlerta)
        .on('click', function (id) { return function () { var c = document.querySelector('[data-cartao="' + id + '"]'); if (c) { c.classList.add('brilho'); setTimeout(function () { c.classList.remove('brilho'); }, 1500); } }; }(e.id_evento));
    }
    camadaRisco.clearLayers();
    if (P.Chuva.mm()) areas.forEach(function (r) {
      L.circle([r.lat, r.lon], { radius: r.raio_m, color: '#3B82F6', weight: 1, fillOpacity: .15 }).bindTooltip('Área de risco · ' + esc(r.nome)).addTo(camadaRisco);
    });
  }

  // ---------------------------------------------------------------- fila de decisão
  function fontes(a) {
    var f = [], e = a.evento;
    if (e.tipo !== 'relato_passageiro') f.push('GPS');
    var np = e.tipo === 'relato_passageiro' ? (e.n || 1) : (a.respostas || []).length;
    if (np) f.push(np + ' passageiro' + (np > 1 ? 's' : ''));
    if (a.triagem) f.push('triagem ' + (a.triagem.modelo_triagem === 'regras' || /fallback/.test(a.triagem.modelo_triagem || '') ? 'por regras' : 'IA'));
    return f;
  }
  function peso(a) {
    var e = a.evento;
    var idade = Math.max(0, Relogio.t() - (Date.parse(e.detectado_em) / 1000 || 0));
    return Math.max(0, 30 - idade / 30) + (a.pergunta_proposta ? 50 : 0) + ((a.respostas || []).length ? 40 : 0) + (e.tipo === 'relato_passageiro' ? 30 + (e.n || 1) * 5 : 0) +
      (e.tipo === 'possivel_alagamento' ? 35 : 0) + (e.tipo === 'passou_direto' ? 20 : 0) + (a.triagem ? a.triagem.confianca * 10 : 0);
  }
  function renderFila(alertas) {
    // Só o que é de agora (últimos 15 min do replay): alertas velhos de outras sessões não entram na fila.
    var t = Relogio.t();
    var quando = function (a) { return Date.parse(a.evento.detectado_em) / 1000 || 0; };
    var pend = alertas.filter(function (a) { var q = quando(a); return !a.decisao && q <= t + 5 && q >= t - 15 * 60; })
      .sort(function (x, y) { return (peso(y) - peso(x)) || (quando(y) - quando(x)); }).slice(0, 3);
    var el = $('#mesa-fila');
    if (!pend.length) { el.innerHTML = '<p class="fila-vazia">Nada precisa de você agora. ✓</p>'; return; }
    el.innerHTML = pend.map(function (a) {
      var e = a.evento, tr = a.triagem, f = fontes(a), conf = Math.round(((tr && tr.confianca) || e.confianca || 0.5) * 100);
      var acao = a.pergunta_proposta
        ? '<p class="fila-q">IA sugere perguntar: “' + esc(a.pergunta_proposta.texto) + '”</p><button type="button" class="btn btn-primario" data-perguntar="' + esc(e.id_evento) + '">Aprovar pergunta</button>'
        : '<button type="button" class="btn btn-primario decision-primary" data-mesa-decidir="aceitou" data-id="' + esc(e.id_evento) + '">Aceitar</button>' +
          '<button type="button" class="btn btn-secundario" data-mesa-decidir="rejeitou" data-id="' + esc(e.id_evento) + '">Rejeitar</button>';
      return '<article class="fila-card t-' + esc(e.tipo) + '" data-cartao="' + esc(e.id_evento) + '">' +
        '<div class="fila-top"><span class="fila-tipo">' + esc(NOMES[e.tipo] || e.tipo) + '</span><span class="fila-linha">linha ' + esc(e.servico) + '</span></div>' +
        '<p class="fila-desc">' + esc((e.descricao || '').slice(0, 140)) + '</p>' +
        '<div class="fila-conf"><span style="width:' + conf + '%"></span></div>' +
        '<p class="fila-fontes"><b>' + f.length + ' fontes</b> · ' + f.map(esc).join(' + ') + ' · confiança ' + conf + '%</p>' +
        (tr && !a.pergunta_proposta ? '<p class="fila-rec">' + (tr.recomendacao === 'avisar' ? 'Recomenda avisar: ' : 'Recomenda não avisar. ') + (tr.recomendacao === 'avisar' ? '“' + esc(tr.texto_sugerido) + '”' : '') + '</p>' : '') +
        '<div class="fila-acoes">' + acao + '</div></article>';
    }).join('');
  }
  $('#mesa-fila').addEventListener('click', async function (ev) {
    var pq = ev.target.closest('[data-perguntar]');
    if (pq) {
      pq.disabled = true;
      try { await api('/api/cco/alertas/' + encodeURIComponent(pq.getAttribute('data-perguntar')) + '/perguntar', { metodo: 'POST', corpo: {} }); P.toast('Pergunta enviada a quem esperava no ponto.'); P.ccoCarregar(); }
      catch (e) { P.toast(e.message); pq.disabled = false; }
      return;
    }
    var b = ev.target.closest('[data-mesa-decidir]');
    if (b) {
      var id = b.getAttribute('data-id'), a = ultimos.filter(function (x) { return x.evento.id_evento === id; })[0];
      b.disabled = true;
      await P.ccoDecidir(id, b.getAttribute('data-mesa-decidir'), (a && a.triagem && a.triagem.texto_sugerido) || '');
    }
  });

  // ---------------------------------------------------------------- ciclo
  var jaeCache = {};
  async function atualizar(d) {
    ultimos = d.alertas || [];
    renderFila(ultimos);
    try { jaeCache = await api(consulta('/api/jae/painel', { t: Relogio.t() })); } catch (e) { /* segue */ }
    if (typeof d.total_pendentes === 'number') contar(document.querySelector('[data-kpi="decidir"]'), d.total_pendentes); else contar(document.querySelector('[data-kpi="decidir"]'), ultimos.filter(function (a) { return !a.decisao && (a.pergunta_proposta || (a.respostas || []).length || a.evento.tipo === 'relato_passageiro' || a.evento.tipo === 'possivel_alagamento' || a.evento.tipo === 'passou_direto'); }).length);
    contar(document.querySelector('[data-kpi="jae"]'), jaeCache.embarques_ultima_hora || 0);
    contar(document.querySelector('[data-kpi="esperando"]'), jaeCache.sinais_ativos || 0);
    desenhar(ultimos.slice(0, 25), jaeCache).catch(function (e) { console.error(e); });
  }
  document.addEventListener('partiu:alertas', function (ev) { atualizar(ev.detail); });

  // ---------------------------------------------------------------- planejamento da semana (destaque)
  var ACOES = { aumentar: 'Linha extra', criar: 'Linha extra', reduzir: 'Voltar ao mínimo' };
  async function carregarPlano(ia) {
    var q = function (k) { return document.querySelector('[data-plan="' + k + '"]'); };
    try {
      var d = await api(consulta('/api/planejamento-semana', { dia: 'util', ia: ia ? 'true' : 'false' }));
      var pend = (d.recomendacoes || []).filter(function (r) { return !r.decisao; });
      contar(q('pend'), pend.length); contar(q('pend2'), pend.length);
      contar(q('viagens'), Math.round(pend.reduce(function (s, r) { return s + Math.max(0, r.delta); }, 0)));
      contar(q('pessoas'), d.passageiros_com_agenda || 0);
      if (ia || !q('resumo').getAttribute('data-ia')) {
        q('resumo').textContent = d.resumo || '';
        if (ia && d.modelo_resumo) q('resumo').setAttribute('data-ia', d.modelo_resumo);
      }
      q('recs').innerHTML = pend.slice(0, 3).map(function (r) {
        return '<article class="plan-rec">' +
          '<div class="plan-rec-top"><b>Linha ' + esc(r.servico) + ' · ' + r.hora + 'h</b><span class="plan-acao">' + esc(ACOES[r.acao] || r.acao) + '</span></div>' +
          '<div class="plan-barra"><span class="min" style="flex:' + r.minimo_legal + '">' + r.minimo_legal + ' mínimo</span>' +
          (r.delta > 0 ? '<span class="extra" style="flex:' + r.delta + '">+' + r.delta + '</span>' : '') + '</div>' +
          '<p>' + esc(r.motivo) + '</p>' +
          '<div class="fila-acoes"><button type="button" class="btn btn-primario" data-plan-dec="aceitou" data-k="' + esc(r.chave) + '">Aceitar</button>' +
          '<button type="button" class="btn btn-secundario" data-plan-dec="rejeitou" data-k="' + esc(r.chave) + '">Rejeitar</button></div></article>';
      }).join('') || '<p class="fila-vazia">Tudo decidido para os dias úteis. ✓</p>';
    } catch (e) { q('resumo').textContent = 'Planejamento indisponível: ' + e.message; }
  }
  document.querySelector('[data-plan="recs"]').addEventListener('click', async function (ev) {
    var b = ev.target.closest('[data-plan-dec]'); if (!b) return;
    b.disabled = true;
    try {
      await api('/api/planejamento-semana/decisao', { metodo: 'POST', corpo: { chave: b.getAttribute('data-k'), decisao: b.getAttribute('data-plan-dec') } });
      P.toast(b.getAttribute('data-plan-dec') === 'aceitou' ? 'Linha extra aceita e registrada.' : 'Recomendação rejeitada e registrada.');
      carregarPlano(false);
    } catch (e) { P.toast(e.message); b.disabled = false; }
  });
  carregarPlano(false).then(function () { var r = document.querySelector('[data-plan="resumo"]'); if (!r.getAttribute('data-ia')) r.innerHTML = '<span class="ia-lendo" role="status"><span class="ia-olho" aria-hidden="true"><i></i><i></i><i></i></span>' +
      '<span class="ia-lendo-txt">A IA está lendo as recomendações</span>' +
      '<span class="ia-linhas" aria-hidden="true"><i></i><i></i><i></i></span></span>'; carregarPlano(true); });   // números na hora; o resumo da IA chega depois
  (async function () {
    while (!Relogio.cfg) await new Promise(function (r) { setTimeout(r, 300); });
    iniciarMapa();
    try { areas = (await api('/api/chuva')).areas || []; } catch (e) { /* segue */ }
    setTimeout(function () { if (mapa) mapa.invalidateSize(); }, 600);
  })();
})();
