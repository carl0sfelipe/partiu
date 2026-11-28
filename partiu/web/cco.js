/* Partiu — painel do operador do CCO (cco.html).
 * Alertas do detector com respostas dos passageiros, triagem da IA e decisão humana
 * (aceitar / rejeitar / ajustar). Atualiza a cada 10 s ou no botão "Atualizar".
 */
(function () {
  'use strict';
  var P = window.Partiu;
  var api = P.api, consulta = P.consulta, aCada = P.aCada, esc = P.esc, status = P.status, toast = P.toast;
  var Relogio = P.Relogio, horaRio = P.horaRio, horaIso = P.horaIso, plural = P.plural;
  var $ = function (s) { return document.querySelector(s); };
  var $$ = function (s) { return Array.prototype.slice.call(document.querySelectorAll(s)); };

  var MS_CICLO = 10000;
  // Tela de depois do login: não há campo de nome; a sessão da operação assina a decisão.
  var OPERADOR = 'sessão da operação (CCO)';
  var ROTULOS = {
    passou_direto: 'Passou direto', relato_passageiro: 'Relato de passageiro', parado: 'Parado', buraco: 'Buraco de intervalo',
    comboio: 'Comboio', possivel_alagamento: 'Possível alagamento'
  };
  var NIVEIS = { nenhum: 'sem comunicação', alerta_generico: 'alerta genérico', aviso_aos_afetados: 'aviso aos afetados' };
  var RECOMENDACOES = { avisar: 'recomenda avisar', nao_avisar: 'recomenda não avisar' };
  var DECISOES = { aceitou: 'Aceito', rejeitou: 'Rejeitado', ajustou: 'Ajustado' };
  // O que a triagem não viu, por tipo de alerta (texto genérico: não afirma nada sobre o evento).
  var DUVIDAS = {
    passou_direto: 'Ela não viu a porta. Pode ter sido lotação, falha de GPS ou uma passada de verdade. Por isso a decisão não é dela.',
    parado: 'Ela não sabe por que o ônibus parou: ponto, trânsito, embarque ou problema mecânico. Por isso a decisão não é dela.',
    buraco: 'Ela viu a distância entre ônibus, não a rua. Um intervalo largo pode ser acúmulo, reserva ou desvio. Por isso a decisão não é dela.',
    comboio: 'Ela viu ônibus juntos no traçado, não o motivo. Por isso a decisão não é dela.',
    relato_passageiro: 'Veio de quem está no ponto, sem confirmação do GPS. Mais relatos no mesmo ponto aumentam a confiança.',
    possivel_alagamento: 'Ela viu o veículo sumir do traçado numa área de risco, não a chuva nem a rua. Por isso a decisão não é dela.'
  };
  var ICON_ARROW = '<svg class="icon" aria-hidden="true"><use href="#i-arrow"/></svg>';

  var el = {
    iaSelo: $('#ia-selo'), filtroTipo: $('#filtro-tipo'), agrupar: $('#agrupar-cco'), atualizar: $('#atualizar'),
    metricTotal: $('#metric-total'), metricPend: $('#metric-pend'), metricSemTri: $('#metric-semtri'),
    revisarCount: $('#revisar-count'), decididosCount: $('#decididos-count'),
    painelRevisar: $('#op-painel-revisar'), painelDecididos: $('#op-painel-decididos'),
    status: status($('#status-cco')), appBody: $('#app-body'),
    tabs: $$('[data-op-tab]')
  };

  var estado = {
    alertas: [], iaAtiva: null, tCarregado: null,
    aba: 'revisar',
    ajustando: null,     // id_evento com o texto sugerido aberto para edição
    rascunho: '',        // texto do ajuste enquanto edita
    renderPendente: false,
    ocupado: false,
    gruposAbertos: {}     // chave do grupo -> mostra todos os cartões (sem isso, só os 3 primeiros)
  };

  function pct(x) { return (x === null || x === undefined || isNaN(x)) ? '—' : Math.round(x * 100) + '%'; }
  function lista(a, chave) {
    var v = a[chave];
    if (typeof v === 'string') { try { v = JSON.parse(v); } catch (e) { /* deixa como está */ } }
    return Array.isArray(v) ? v : [];
  }
  function decidido(a) { return !!(a && a.decisao && a.decisao.decisao_humana); }
  // Só vai ao ar o que foi aceito ou ajustado com triagem recomendando avisar (mesma regra do servidor).
  function noAr(a) { return decidido(a) && a.decisao.decisao_humana !== 'rejeitou' && !!(a.triagem && a.triagem.recomendacao === 'avisar'); }
  var RESPOSTAS = 3;   // cartões visíveis por grupo antes do "ver mais"
  function temResposta(a) { return lista(a, 'respostas').some(function (r) { return !!r.resposta; }); }
  function chaveGrupo(a, modo) {
    var e = a.evento || {};
    if (modo === 'linha') return 'linha ' + (e.servico || '?');
    if (modo === 'tipo') return rotulo(e.tipo);
    return 'linha ' + (e.servico || '?') + ' · ' + rotulo(e.tipo);
  }
  function rotulo(tipo) { return ROTULOS[tipo] || String(tipo || 'evento').replace(/_/g, ' '); }
  function vazio(titulo, copy) {
    return '<div class="op-empty"><b>' + esc(titulo) + '</b><p>' + esc(copy) + '</p></div>';
  }
  function evRow(chave, valor) {
    return '<div class="ev-row"><span class="ev-key">' + chave + '</span><span class="ev-val">' + valor + '</span></div>';
  }

  // ---------------------------------------------------------------- cartão de um alerta a revisar
  function cartaoAlerta(a) {
    var e = (a && a.evento) || {}, tr = a && a.triagem, id = e.id_evento || '';
    var tipo = e.tipo || 'evento';
    var html = '<article class="flag-card" data-id="' + esc(id) + '">';

    html += '<header class="flag-head">' +
      '<span class="ai-chip"><span class="ai-spark" aria-hidden="true">✳</span>a IA levantou · ' +
      '<span class="rotulo-tipo rotulo-tipo--' + esc(tipo) + '">' + esc(rotulo(tipo)) + '</span></span>' +
      '<span class="flag-time">' + esc(e.detectado_em ? horaIso(e.detectado_em) + ' · simulado' : '') + '</span></header>';

    html += '<div class="flag-body">';
    html += '<p class="flag-kicker"><span>linha <b>' + esc(e.servico || '?') + '</b></span>' +
      (e.id_veiculo ? '<span>ônibus <a href="/static/motorista.html?v=' + encodeURIComponent(e.id_veiculo) + '" title="ver tela do motorista">' + esc(e.id_veiculo) + '</a></span>' : '') +
      (e.stop_id ? '<span>ponto ' + esc(e.stop_nome || e.stop_id) + '</span>' : '') + '</p>';
    html += '<h2>' + esc(rotulo(tipo)) + '</h2>';
    html += '<p class="flag-lede">' + esc(e.descricao || '') + '</p>';

    // Evidência do GPS e respostas de quem espera
    var rs = lista(a, 'respostas');
    html += '<div class="evidence">';
    html += evRow('evidência', '<b>' + esc(e.evidencia || 'sem evidência textual') + '</b>' +
      '<small>detector ' + esc(e.modelo_detector || '') + ' · confiança ' + pct(e.confianca) + '</small>');
    html += evRow('quem<br>espera', rs.length
      ? '<ul>' + rs.map(function (r) {
          return '<li>' + esc(r.texto) + '<span class="dada">→ ' + esc(r.resposta) + '</span>' +
            (r.modelo ? '<span class="modelo">agente que perguntou: ' + esc(r.modelo) + '</span>' : '') + '</li>';
        }).join('') + '</ul>'
      : '<b>Nenhuma resposta ainda.</b><small>Ninguém no ponto respondeu à pergunta da IA.</small>');
    html += '</div>';

    // Triagem da IA
    html += '<p class="eyebrow" style="margin-top:10px">triagem da IA</p>';
    if (!tr) {
      html += '<div class="triagem aguardando">aguardando triagem</div>';
      html += '<p class="sem-respostas" style="margin-top:8px;font-size:12px;color:var(--muted)">Só é possível decidir depois da triagem.</p>';
    } else {
      var rec = RECOMENDACOES[tr.recomendacao] || tr.recomendacao || '';
      html += '<div class="triagem"><div class="triagem__grades">' +
        '<span>confiança <b>' + pct(tr.confianca) + '</b></span>' +
        '<span class="' + (tr.recomendacao === 'avisar' ? 'rec-avisar' : 'rec-nao') + '">' + esc(rec) + '</span>' +
        '<span>' + esc(NIVEIS[tr.nivel_comunicacao] || tr.nivel_comunicacao || '') + '</span></div>' +
        '<p class="justificativa">' + esc(tr.justificativa || '') + '</p>' +
        '<p class="modelo">modelo de triagem: ' + esc(tr.modelo_triagem || '') +
        (tr.n_respostas !== undefined ? ' · ' + tr.n_respostas + ' ' + plural(tr.n_respostas, 'resposta considerada', 'respostas consideradas') : '') + '</p></div>';

      html += '<div class="ai-doubt"><div class="doubt-head"><span aria-hidden="true">?</span><b>o que a IA não sabe</b></div><p>' +
        esc(DUVIDAS[tipo] || DUVIDAS.parado) + '</p></div>';

      // O que o público vai ler (texto sugerido; editável pelo Ajustar)
      var sug = tr.texto_sugerido || '';
      html += '<div class="public-preview"><div class="pp-head"><span class="eyebrow">o que o público vai ler</span><span class="pp-edit">sugerido pela IA</span></div>';
      html += sug
        ? '<div class="mini-public"><span class="mp-label">recado da operação <b>' + esc(NIVEIS[tr.nivel_comunicacao] || 'aviso') + '</b></span><p>' + esc(sug) + '</p></div>'
        : '<div class="mini-public sem-texto"><p>A triagem não sugeriu texto. Dá para rejeitar ou ajustar escrevendo o aviso.</p></div>';
      html += '<p class="pp-hint">A sugestão da IA não vai ao ar sozinha. Se aceitar, seu turno fica registrado.</p></div>';

      if (estado.ajustando === id) {
        html += '<div class="ajuste">' +
          '<label class="rotulo-campo" for="ajuste-' + esc(id) + '">Texto ajustado (vai como texto final)</label>' +
          '<textarea class="campo" id="ajuste-' + esc(id) + '" data-ajuste maxlength="400">' + esc(estado.rascunho) + '</textarea>' +
          '<div class="contagem" data-contagem>' + estado.rascunho.length + ' caracteres</div>' +
          '<div class="botoes-inline"><button type="button" class="btn btn-primario" data-enviar-ajuste data-id="' + esc(id) + '">Enviar ajuste</button>' +
          '<button type="button" class="btn btn-secundario" data-cancelar-ajuste>Cancelar edição</button></div></div>';
      }

      if (a.pergunta_proposta) {
        var pp = a.pergunta_proposta;
        html += '<div class="proposta"><p class="proposta-tit">A IA sugere perguntar a quem esperava no ponto (' + pp.destinatarios + ' ' + P.plural(pp.destinatarios, 'pessoa', 'pessoas') + ')</p>' +
          '<p class="proposta-txt">“' + esc(pp.texto) + '”</p><p class="proposta-ops">' + pp.opcoes.map(esc).join(' · ') + '</p>' +
          '<button type="button" class="btn btn-primario" data-perguntar="' + esc(id) + '">Aprovar e enviar a pergunta</button></div>';
      }
      html += '<div class="decision-buttons">' +
        '<button type="button" class="decision-primary" data-decidir="aceitou" data-id="' + esc(id) + '">Aceitar' + ICON_ARROW + '</button>' +
        '<div class="botoes-inline">' +
        '<button type="button" class="decision-secondary" data-decidir="rejeitou" data-id="' + esc(id) + '">Rejeitar</button>' +
        '<button type="button" class="decision-secondary" data-decidir="ajustou" data-id="' + esc(id) + '">Ajustar</button>' +
        '</div></div>';
      html += '<p class="flag-sign">' + esc(rec) + ' · confiança ' + pct(tr.confianca) + ' · ' + esc(tr.modelo_triagem || '') + '</p>';
    }
    html += '</div></article>';
    return html;
  }

  // ---------------------------------------------------------------- linha de um alerta já decidido
  function linhaDecisao(a) {
    var e = (a && a.evento) || {}, dec = a.decisao || {}, tr = a.triagem, tipo = e.tipo || 'evento';
    var texto = dec.texto_final || (tr && tr.texto_sugerido) || '';
    var badge = dec.decisao_humana === 'rejeitou'
      ? '<span class="dr-badge held">sem aviso</span>'
      : (noAr(a) ? '<span class="dr-badge published">no ar</span>' : '<span class="dr-badge ajustou">' + esc(DECISOES[dec.decisao_humana] || '') + '</span>');
    return '<article class="decision-row">' +
      '<div class="dr-top"><span class="dr-time">' + esc(e.detectado_em ? horaIso(e.detectado_em) : '') + ' · simulado</span>' + badge + '</div>' +
      '<p class="dr-title">' + esc(rotulo(tipo)) + ' · linha ' + esc(e.servico || '?') + (e.id_veiculo ? ' · ' + esc(e.id_veiculo) : '') + '</p>' +
      '<p class="dr-copy">' + esc(e.descricao || '') + '</p>' +
      (texto && dec.decisao_humana !== 'rejeitou' ? '<p class="dr-notice">' + esc(texto) + '</p>' : '') +
      '<div class="dr-actions"><span class="tiny">' + esc(DECISOES[dec.decisao_humana] || dec.decisao_humana) + ' por ' + esc(dec.operador || '?') +
      (dec.decidido_em ? ' · registrado ' + esc(horaIso(dec.decidido_em)) : '') + '</span>' +
      (e.id_veiculo ? '<a class="text-btn" style="min-height:0" href="/static/motorista.html?v=' + encodeURIComponent(e.id_veiculo) + '">ver tela do motorista ' + ICON_ARROW + '</a>' : '') +
      '</div></article>';
  }

  // ---------------------------------------------------------------- render
  function render() {
    // Não mexe no DOM enquanto o operador está digitando num campo da lista (adianta assim que sair).
    if (el.painelRevisar.contains(document.activeElement) && document.activeElement.tagName === 'TEXTAREA') {
      estado.renderPendente = true; return;
    }
    estado.renderPendente = false;
    var tipo = el.filtroTipo.value;
    var visiveis = estado.alertas.filter(function (a) { return !tipo || (a.evento && a.evento.tipo === tipo); });
    var pendentes = visiveis.filter(function (a) { return !decidido(a); });
    var feitos = visiveis.filter(decidido);
    var n = estado.alertas.length;

    el.metricTotal.textContent = n;
    el.metricPend.textContent = estado.alertas.filter(function (a) { return !decidido(a); }).length;
    el.metricSemTri.textContent = estado.alertas.filter(function (a) { return !a.triagem; }).length;
    el.revisarCount.textContent = pendentes.length;
    el.decididosCount.textContent = feitos.length;

    el.tabs.forEach(function (tab) {
      var on = tab.getAttribute('data-op-tab') === estado.aba;
      tab.classList.toggle('is-active', on);
      tab.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    el.painelRevisar.hidden = estado.aba !== 'revisar';
    el.painelDecididos.hidden = estado.aba !== 'decididos';

    var y = el.appBody.scrollTop;
    // Ordem: primeiro os que têm resposta de passageiro (o diferencial), depois os mais recentes.
    pendentes.sort(function (x, y) {
      return (temResposta(y) - temResposta(x)) || (String(y.evento.detectado_em || '') > String(x.evento.detectado_em || '') ? 1 : -1);
    });
    var modo = el.agrupar.value;
    el.painelRevisar.innerHTML = pendentes.length
      ? (modo ? htmlGrupos(pendentes, modo) : pendentes.map(cartaoAlerta).join(''))
      : vazio('Nada para revisar.', n ? 'Todos os alertas deste filtro já têm decisão — veja em “decididos”.' : 'Nenhum alerta neste instante do replay. Avance o relógio (1×, 10× ou 30×) para a IA levantar sinais.');
    el.painelDecididos.innerHTML = feitos.length
      ? feitos.map(linhaDecisao).join('')
      : vazio('Nenhuma decisão ainda.', 'O histórico começa quando alguém revisar o primeiro sinal.');
    el.appBody.scrollTop = y;
  }

  // Cartões por grupo (linha e tipo, ou só um deles). O primeiro grupo com resposta de passageiro vem aberto.
  function htmlGrupos(pendentes, modo) {
    var grupos = [], indice = {};
    pendentes.forEach(function (a) {
      var k = chaveGrupo(a, modo);
      if (!(k in indice)) { indice[k] = grupos.length; grupos.push({ chave: k, itens: [], comResposta: 0 }); }
      var g = grupos[indice[k]];
      g.itens.push(a);
      if (temResposta(a)) g.comResposta++;
    });
    Object.keys(estado.gruposAbertos).forEach(function (k) { if (!(k in indice)) delete estado.gruposAbertos[k]; });
    return grupos.map(function (g, i) {
      var aberto = !!estado.gruposAbertos[g.chave] || (i === 0 && g.comResposta > 0);
      var visiveis = aberto ? g.itens : g.itens.slice(0, RESPOSTAS);
      return '<section class="grupo" data-grupo="' + esc(g.chave) + '">' +
        '<header class="grupo-head"><b>' + esc(g.chave) + '</b>' +
        '<span class="grupo-contagem">' + g.itens.length + ' ' + plural(g.itens.length, 'alerta', 'alertas') +
        (g.comResposta ? ' · <em>' + g.comResposta + ' com ' + plural(g.comResposta, 'resposta de passageiro', 'respostas de passageiro') + '</em>' : '') +
        '</span></header>' +
        visiveis.map(cartaoAlerta).join('') +
        (g.itens.length > RESPOSTAS
          ? '<button type="button" class="grupo-mais" data-grupo-toggle="' + esc(g.chave) + '">' + (aberto ? 'ver menos' : 'ver mais ' + (g.itens.length - RESPOSTAS)) + '</button>'
          : '') +
        '</section>';
    }).join('');
  }

  async function carregar() {
    try {
      var t = Relogio.t();
      var d = await api(consulta('/api/cco/alertas', { t: t, chuva_mm: P.Chuva.mm() || null }));
      estado.alertas = Array.isArray(d.alertas) ? d.alertas : [];
      document.dispatchEvent(new CustomEvent('partiu:alertas', { detail: d }));
      estado.iaAtiva = !!d.ia_ativa;
      estado.tCarregado = t;
      el.iaSelo.hidden = estado.iaAtiva;
      render();
      el.status.ok();
    } catch (e) {
      el.status.erro('Não foi possível atualizar: ' + e.message);
    }
  }

  // ---------------------------------------------------------------- Jaé simulado
  async function carregarJae() {
    try {
      var j = await api(consulta('/api/jae/painel', { t: Relogio.t() }));
      var q = function (id) { return document.getElementById(id); };
      q('jae-hora').textContent = j.embarques_ultima_hora;
      q('jae-espera').textContent = j.espera_real_min == null ? '—' : j.espera_real_min + ' min';
      q('jae-conv').textContent = j.sinais_ultima_hora ? j.sinais_que_embarcaram + ' de ' + j.sinais_ultima_hora : '—';
      q('jae-cheios').innerHTML = (j.mais_cheios || []).map(function (v) {
        return '<li><span>' + esc(v.id_veiculo) + ' · linha ' + esc(v.servico) + '</span><span class="jae-barra"><i style="width:' + v.lotacao_pct + '%"></i></span><b>' + v.lotacao_pct + '%</b></li>';
      }).join('') || '<li>Sem embarques ainda.</li>';
      q('jae-pontos').innerHTML = (j.pontos_mais_demandados || []).map(function (p) {
        return '<li><span>' + esc(p.nome) + ' <small>linha ' + esc(p.servico) + '</small></span><b>' + p.n + '</b></li>';
      }).join('') || '<li>Sem embarques ainda.</li>';
    } catch (e) { console.error('jaé:', e.message); }
  }

  P.ccoCarregar = function () { return carregar(); };
  P.ccoDecidir = function (a, b, c) { return decidir(a, b, c); };
  async function decidir(idEvento, decisao, textoFinal) {
    var operador = OPERADOR;
    if (estado.ocupado) return;
    estado.ocupado = true;
    try {
      await api('/api/cco/alertas/' + encodeURIComponent(idEvento) + '/decisao', {
        metodo: 'POST',
        corpo: { decisao: decisao, operador: operador, texto_final: textoFinal || null }
      });
      estado.ajustando = null; estado.rascunho = '';
      toast('Decisão registrada: ' + (DECISOES[decisao] || decisao).toLowerCase() + ' por ' + operador + '.');
      await carregar();
    } catch (e) {
      el.status.erro(e.message);
    } finally {
      estado.ocupado = false;
    }
  }

  function alertaPorId(id) {
    return estado.alertas.filter(function (a) { return a.evento && a.evento.id_evento === id; })[0] || null;
  }

  // ---------------------------------------------------------------- eventos
  el.atualizar.addEventListener('click', function () { el.atualizar.disabled = true; carregar().then(function () { el.atualizar.disabled = false; }); });
  el.filtroTipo.addEventListener('change', render);
  el.agrupar.addEventListener('change', function () { estado.gruposAbertos = {}; render(); });
  el.tabs.forEach(function (tab) {
    tab.addEventListener('click', function () {
      estado.aba = tab.getAttribute('data-op-tab');
      render();
    });
  });

  el.painelRevisar.addEventListener('click', async function (ev) {
    var pq = ev.target.closest('[data-perguntar]');
    if (pq) {
      pq.disabled = true;
      try { await api('/api/cco/alertas/' + encodeURIComponent(pq.getAttribute('data-perguntar')) + '/perguntar', { metodo: 'POST', corpo: {} });
            toast('Pergunta enviada a quem esperava no ponto.'); carregar(); }
      catch (e) { el.status.erro(e.message); pq.disabled = false; }
      return;
    }
    var gt = ev.target.closest('[data-grupo-toggle]');
    if (gt) { var kg = gt.getAttribute('data-grupo-toggle'); estado.gruposAbertos[kg] = !estado.gruposAbertos[kg]; render(); return; }
    var b = ev.target.closest('[data-decidir]');
    if (b) {
      var id = b.getAttribute('data-id'), a = alertaPorId(id);
      var sug = a && a.triagem && a.triagem.texto_sugerido ? a.triagem.texto_sugerido : '';
      var d = b.getAttribute('data-decidir');
      if (d === 'ajustou') {
        estado.ajustando = id; estado.rascunho = sug; render();
        var ta = document.getElementById('ajuste-' + id);
        if (ta) ta.focus();
        return;
      }
      decidir(id, d, d === 'aceitou' ? (sug || null) : null);
      return;
    }
    b = ev.target.closest('[data-enviar-ajuste]');
    if (b) {
      var texto = estado.rascunho.trim();
      if (!texto) { el.status.erro('Escreva o texto do ajuste antes de enviar.'); return; }
      decidir(b.getAttribute('data-id'), 'ajustou', texto);
      return;
    }
    if (ev.target.closest('[data-cancelar-ajuste]')) { estado.ajustando = null; estado.rascunho = ''; render(); }
  });
  el.painelRevisar.addEventListener('input', function (ev) {
    var ta = ev.target.closest('[data-ajuste]');
    if (!ta) return;
    estado.rascunho = ta.value;
    var cont = el.painelRevisar.querySelector('[data-contagem]');
    if (cont) cont.textContent = estado.rascunho.length + ' caracteres';
  });
  el.painelRevisar.addEventListener('focusout', function () {
    // saiu do campo: se uma atualização ficou pendente, aplica agora (deixa o blur terminar antes)
    setTimeout(function () { if (estado.renderPendente && !el.painelRevisar.contains(document.activeElement)) render(); }, 0);
  });
  Relogio.aoMudar(function () { setTimeout(carregar, 300); });
  P.Chuva.aoMudar(function () { carregar(); });

  P.iniciarPagina(async function () {
    await carregar();
    aCada(MS_CICLO, carregar);
    aCada(10000, carregarJae);
  });
})();
