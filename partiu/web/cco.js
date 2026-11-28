/* Partiu — painel do operador do CCO (cco.html).
 * Alertas do detector com respostas dos passageiros, triagem da IA e decisão humana
 * (aceitar / rejeitar / ajustar). Atualiza a cada 10 s ou no botão "Atualizar".
 */
(function () {
  'use strict';
  var P = window.Partiu;
  var api = P.api, consulta = P.consulta, aCada = P.aCada, esc = P.esc, status = P.status;
  var Relogio = P.Relogio, horaRio = P.horaRio, horaIso = P.horaIso, plural = P.plural;
  var $ = function (s) { return document.querySelector(s); };

  var MS_CICLO = 10000;
  var CHAVE_OPERADOR = 'partiu.operador';
  var ROTULOS = {
    passou_direto: 'Passou direto', parado: 'Parado', buraco: 'Buraco de intervalo',
    comboio: 'Comboio', possivel_alagamento: 'Possível alagamento'
  };
  var NIVEIS = { nenhum: 'Nenhuma comunicação', alerta_generico: 'Alerta genérico', aviso_aos_afetados: 'Aviso aos afetados' };
  var RECOMENDACOES = { avisar: 'Recomenda avisar', nao_avisar: 'Recomenda não avisar' };
  var DECISOES = { aceitou: 'Aceito', rejeitou: 'Rejeitado', ajustou: 'Ajustado' };

  var el = {
    iaSelo: $('#ia-selo'), operador: $('#operador'), filtroTipo: $('#filtro-tipo'), soPendentes: $('#so-pendentes'),
    atualizar: $('#atualizar'), resumo: $('#resumo'), status: status($('#status-cco')), alertas: $('#alertas')
  };

  var estado = {
    alertas: [], iaAtiva: null, tCarregado: null,
    ajustando: null,     // id_evento com o texto sugerido aberto para edição
    rascunho: '',        // texto do ajuste enquanto edita
    renderPendente: false
  };
  el.operador.value = P.lerTexto(CHAVE_OPERADOR, '');

  function pct(x) { return (x === null || x === undefined || isNaN(x)) ? '—' : Math.round(x * 100) + '%'; }
  function lista(a, chave) {
    var v = a[chave];
    if (typeof v === 'string') { try { v = JSON.parse(v); } catch (e) { /* deixa como está */ } }
    return Array.isArray(v) ? v : [];
  }

  // ---------------------------------------------------------------- cartão de um alerta
  function cartaoAlerta(a) {
    var e = (a && a.evento) || {}, tr = a && a.triagem, dec = a && a.decisao, id = e.id_evento || '';
    var tipo = e.tipo || 'evento';
    var html = '<article class="alerta cartao' + (dec && dec.decisao_humana ? ' decidido' : '') + '" data-id="' + esc(id) + '">';

    html += '<div class="alerta__cabeca">' +
      '<span class="rotulo-tipo rotulo-tipo--' + esc(tipo) + '">' + esc(ROTULOS[tipo] || tipo.replace(/_/g, ' ')) + '</span>' +
      '<span class="alerta__titulo">Linha ' + esc(e.servico || '?') + (e.id_veiculo ? ' · ônibus ' + esc(e.id_veiculo) : '') + '</span>' +
      (e.detectado_em ? '<span class="alerta__hora">às ' + esc(horaIso(e.detectado_em)) + '</span>' : '') +
      '</div>';

    html += '<div class="alerta__meta">' +
      '<span>detectado <b>' + esc(e.detectado_em ? horaIso(e.detectado_em) : '—') + '</b></span>' +
      '<span>confiança do detector <b>' + pct(e.confianca) + '</b></span>' +
      '<span>detector <b>' + esc(e.modelo_detector || '') + '</b></span>' +
      (e.stop_id ? '<span>ponto <b>' + esc(e.stop_id) + '</b></span>' : '') +
      (e.id_veiculo ? '<span><a href="/static/motorista.html?v=' + encodeURIComponent(e.id_veiculo) + '">ver tela do motorista</a></span>' : '') +
      '</div>';

    html += '<div class="alerta__corpo">';
    html += '<p class="alerta__descricao">' + esc(e.descricao || '') + '</p>';
    if (e.evidencia) html += '<div class="evidencia">' + esc(e.evidencia) + '</div>';

    // Respostas dos passageiros (texto da pergunta → resposta dada, e o modelo que perguntou)
    var rs = lista(a, 'respostas');
    html += '<div class="bloco-titulo">Respostas dos passageiros</div>';
    html += rs.length
      ? '<ul class="respostas">' + rs.map(function (r) {
          return '<li><div class="pergunta">' + esc(r.texto) + '</div><div class="dada">→ ' + esc(r.resposta) + '</div>' +
                 (r.modelo ? '<div class="modelo">agente que perguntou: ' + esc(r.modelo) + '</div>' : '') + '</li>';
        }).join('') + '</ul>'
      : '<p class="sem-respostas">Nenhuma resposta ainda.</p>';

    // Triagem da IA
    html += '<div class="bloco-titulo">Triagem da IA</div>';
    if (!tr) {
      html += '<div class="triagem aguardando">aguardando triagem</div>';
    } else {
      html += '<div class="triagem"><div class="triagem__grades">' +
        '<span>confiança <b>' + pct(tr.confianca) + '</b></span>' +
        '<span class="' + (tr.recomendacao === 'avisar' ? 'rec-avisar' : 'rec-nao') + '">' + esc(RECOMENDACOES[tr.recomendacao] || tr.recomendacao || '') + '</span>' +
        '<span>' + esc(NIVEIS[tr.nivel_comunicacao] || tr.nivel_comunicacao || '') + '</span>' +
        '</div>' +
        '<div>Justificativa: ' + esc(tr.justificativa || '') + '</div>' +
        (tr.texto_sugerido ? '<div class="texto-sugerido">' + esc(tr.texto_sugerido) + '</div>' : '') +
        '<div class="modelo">modelo de triagem: ' + esc(tr.modelo_triagem || '') +
        (tr.avaliado_em ? ' · avaliado às ' + esc(horaIso(tr.avaliado_em)) : '') +
        (tr.n_respostas !== undefined ? ' · ' + tr.n_respostas + ' ' + plural(tr.n_respostas, 'resposta', 'respostas') : '') + '</div></div>';
    }

    // Decisão humana
    if (dec && dec.decisao_humana) {
      html += '<div class="decisao-tomada' + (dec.decisao_humana === 'rejeitou' ? ' rejeitada' : '') + '">' +
        '<b>' + esc(DECISOES[dec.decisao_humana] || dec.decisao_humana) + '</b> por ' + esc(dec.operador || '?') +
        (dec.decidido_em ? ' às ' + esc(horaIso(dec.decidido_em)) : '') +
        (dec.texto_final ? '<div class="texto-sugerido">' + esc(dec.texto_final) + '</div>' : '') +
        '</div>';
    } else if (tr) {
      html += '<div class="decisao-botoes">' +
        '<button type="button" class="btn btn-sucesso" data-decidir="aceitou" data-id="' + esc(id) + '">Aceitar</button>' +
        '<button type="button" class="btn btn-secundario" data-decidir="rejeitou" data-id="' + esc(id) + '">Rejeitar</button>' +
        '<button type="button" class="btn btn-secundario" data-decidir="ajustou" data-id="' + esc(id) + '">Ajustar</button>' +
        '</div>';
      if (estado.ajustando === id) {
        html += '<div class="ajuste">' +
          '<label class="rotulo-campo" for="ajuste-' + esc(id) + '">Texto ajustado (vai como texto final)</label>' +
          '<textarea class="campo" id="ajuste-' + esc(id) + '" data-ajuste maxlength="400">' + esc(estado.rascunho) + '</textarea>' +
          '<div class="contagem" data-contagem>' + estado.rascunho.length + ' caracteres</div>' +
          '<div class="botoes">' +
          '<button type="button" class="btn btn-primario" data-enviar-ajuste data-id="' + esc(id) + '">Enviar ajuste</button>' +
          '<button type="button" class="btn btn-secundario" data-cancelar-ajuste>Cancelar edição</button>' +
          '</div></div>';
      }
    } else {
      html += '<p class="sem-respostas" style="margin-top:12px">Só é possível decidir depois da triagem.</p>';
    }
    html += '</div></article>';
    return html;
  }

  function filtrados() {
    var tipo = el.filtroTipo.value, soPend = el.soPendentes.checked;
    return estado.alertas.filter(function (a) {
      if (tipo && (!a.evento || a.evento.tipo !== tipo)) return false;
      if (soPend && a.decisao && a.decisao.decisao_humana) return false;
      return true;
    });
  }

  function render() {
    // Não mexe no DOM enquanto o operador está digitando num campo da lista (adianta assim que sair).
    if (el.alertas.contains(document.activeElement) && document.activeElement.tagName === 'TEXTAREA') {
      estado.renderPendente = true; return;
    }
    estado.renderPendente = false;
    var visiveis = filtrados();
    var y = window.scrollY;
    el.alertas.innerHTML = visiveis.length
      ? visiveis.map(cartaoAlerta).join('')
      : '<div class="cartao vazio-carteira">' + (estado.alertas.length ? 'Nenhum alerta com este filtro.' : 'Nenhum alerta neste instante do replay. Avance o relógio.') + '</div>';
    window.scrollTo(0, y);

    var n = estado.alertas.length;
    var pend = estado.alertas.filter(function (a) { return !(a.decisao && a.decisao.decisao_humana); }).length;
    var semTri = estado.alertas.filter(function (a) { return !a.triagem; }).length;
    el.resumo.innerHTML = '<b>' + n + '</b> ' + plural(n, 'alerta', 'alertas') +
      ' · <b>' + pend + '</b> aguardando decisão' +
      (semTri ? ' · <b>' + semTri + '</b> aguardando triagem' : '') +
      ' · atualizado às ' + esc(horaRio(estado.tCarregado || Relogio.agora(), { second: '2-digit' })) +
      (visiveis.length !== n ? ' · mostrando ' + visiveis.length : '');
  }

  async function carregar() {
    try {
      var t = Relogio.t();
      var d = await api(consulta('/api/cco/alertas', { t: t }));
      estado.alertas = Array.isArray(d.alertas) ? d.alertas : [];
      estado.iaAtiva = !!d.ia_ativa;
      estado.tCarregado = t;
      el.iaSelo.hidden = estado.iaAtiva;
      render();
      el.status.ok();
    } catch (e) {
      el.status.erro('Não foi possível atualizar: ' + e.message);
    }
  }

  async function decidir(idEvento, decisao, textoFinal) {
    var operador = el.operador.value.trim();
    if (!operador) { el.status.erro('Informe o nome do operador antes de decidir.'); el.operador.focus(); return; }
    try {
      await api('/api/cco/alertas/' + encodeURIComponent(idEvento) + '/decisao', {
        metodo: 'POST',
        corpo: { decisao: decisao, operador: operador, texto_final: textoFinal || null }
      });
      estado.ajustando = null; estado.rascunho = '';
      await carregar();
    } catch (e) {
      el.status.erro(e.message);
    }
  }

  function alertaPorId(id) {
    return estado.alertas.filter(function (a) { return a.evento && a.evento.id_evento === id; })[0] || null;
  }

  // ---------------------------------------------------------------- eventos
  el.atualizar.addEventListener('click', function () { el.atualizar.disabled = true; carregar().then(function () { el.atualizar.disabled = false; }); });
  el.filtroTipo.addEventListener('change', render);
  el.soPendentes.addEventListener('change', render);
  el.operador.addEventListener('input', function () { P.guardarTexto(CHAVE_OPERADOR, el.operador.value.trim()); });

  el.alertas.addEventListener('click', function (ev) {
    var b = ev.target.closest('[data-decidir]');
    if (b) {
      var id = b.getAttribute('data-id'), a = alertaPorId(id);
      var sug = a && a.triagem && a.triagem.texto_sugerido ? a.triagem.texto_sugerido : '';
      var d = b.getAttribute('data-decidir');
      if (d === 'ajustou') { estado.ajustando = id; estado.rascunho = sug; render(); var ta = document.getElementById('ajuste-' + id); if (ta) ta.focus(); return; }
      decidir(id, d, d === 'aceitou' ? (sug || null) : null);
      return;
    }
    b = ev.target.closest('[data-enviar-ajuste]');
    if (b) { decidir(b.getAttribute('data-id'), 'ajustou', estado.rascunho.trim()); return; }
    if (ev.target.closest('[data-cancelar-ajuste]')) { estado.ajustando = null; estado.rascunho = ''; render(); }
  });
  el.alertas.addEventListener('input', function (ev) {
    var ta = ev.target.closest('[data-ajuste]');
    if (!ta) return;
    estado.rascunho = ta.value;
    var cont = el.alertas.querySelector('[data-contagem]');
    if (cont) cont.textContent = estado.rascunho.length + ' caracteres';
  });
  el.alertas.addEventListener('focusout', function () {
    // saiu do campo: se uma atualização ficou pendente, aplica agora (deixa o blur terminar antes)
    setTimeout(function () { if (estado.renderPendente && !el.alertas.contains(document.activeElement)) render(); }, 0);
  });
  Relogio.aoMudar(function () { setTimeout(carregar, 300); });

  P.iniciarPagina(async function () {
    await carregar();
    aCada(MS_CICLO, carregar);
  });
})();
