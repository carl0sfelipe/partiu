/* Partiu — tela do passageiro (index.html).
 * Linha → sentido → ponto (lista ou mapa), previsão, sinal "estou esperando" e perguntas do agente.
 * Tudo que depende do tempo manda t = instante simulado (Partiu.Relogio.t()).
 */
(function () {
  'use strict';
  var P = window.Partiu;
  var api = P.api, consulta = P.consulta, aCada = P.aCada, esc = P.esc, status = P.status;
  var Relogio = P.Relogio, sessao = P.sessao, horaRio = P.horaRio;
  var lerJSON = P.lerJSON, guardarJSON = P.guardarJSON, plural = P.plural;
  var $ = function (s) { return document.querySelector(s); };
  var $$ = function (s) { return Array.prototype.slice.call(document.querySelectorAll(s)); };

  var CHAVE_SELECAO = 'partiu.selecao';   // {servico, shape_id, stop_id}
  var CHAVE_SINAL = 'partiu.sinal';       // {id, servico, stop_id, stop_nome, acessibilidade, t}
  var VALIDADE_SINAL_S = 30 * 60;         // o servidor considera um sinal válido por 30 min simulados
  var MS_CICLO = 5000;

  var el = {
    linha: $('#linha'), sentidos: $('#sentidos'), ponto: $('#ponto'), lblPonto: $('#lbl-ponto'),
    mapa: $('#mapa'), mapaAviso: $('#mapa-aviso'), statusLinha: status($('#status-linha')),
    previsaoCartao: $('#previsao-cartao'), pontoNome: $('#ponto-nome'), esperando: $('#esperando'),
    previsaoLista: $('#previsao-lista'), previsaoAtualizado: $('#previsao-atualizado'), statusPrevisao: status($('#status-previsao')),
    sinalCartao: $('#sinal-cartao'), sinalAcao: $('#sinal-acao'), statusSinal: status($('#status-sinal')),
    perguntas: $('#perguntas'), statusPerguntas: status($('#status-perguntas')),
    agenda: $('#agenda'), agendaDias: $('#agenda-dias'), agendaHora: $('#agenda-hora'), agendaLista: $('#agenda-lista'),
    agendaProgresso: $('#agenda-progresso'), statusAgenda: status($('#status-agenda')), avisosAgenda: $('#avisos-agenda')
  };

  var estado = {
    linhas: [], servico: null, linha: null, sentido: null, stopId: null,
    prefStop: null,                 // ponto salvo, usado ao restaurar a seleção
    sinal: lerJSON(CHAVE_SINAL, null),
    acess: null,                    // null | "rampa" | "carrinho"
    perguntas: [], respondidas: [], // respondidas nesta visita: {id, resposta}
    agenda: [], avisos: [],
    diasAgenda: {}
  };

  // Sinal guardado de outra visita pode já ter vencido: conferido depois que o relógio está pronto.
  function verificarSinal() {
    if (estado.sinal && (typeof estado.sinal.id !== 'number' || Relogio.agora() - (estado.sinal.t || 0) > VALIDADE_SINAL_S)) {
      estado.sinal = null; guardarJSON(CHAVE_SINAL, null);
    }
    estado.acess = (estado.sinal && estado.sinal.acessibilidade) || null;
  }

  // ---------------------------------------------------------------- mapa (Leaflet)
  var Mapa = {
    L: null, mapa: null, tracado: null, grupoPontos: null, grupoOnibus: null,
    pontos: {}, onibus: {}, pronto: false,
    iniciar: function () {
      if (!window.L) { this.aviso('Mapa indisponível: não foi possível carregar o Leaflet (CDN sem conexão).'); return; }
      this.L = window.L;
      this.mapa = this.L.map('mapa', { zoomControl: false, attributionControl: true });
      this.L.control.zoom({ position: 'bottomright' }).addTo(this.mapa);
      this.L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>'
      }).addTo(this.mapa);
      this.mapa.setView([-22.92, -43.25], 11);
      this.grupoTracado = this.L.layerGroup().addTo(this.mapa);
      this.grupoPontos = this.L.layerGroup().addTo(this.mapa);
      this.grupoOnibus = this.L.layerGroup().addTo(this.mapa);
      this.pronto = true;
    },
    aviso: function (msg) { el.mapaAviso.textContent = msg; el.mapaAviso.hidden = false; },
    esconderAviso: function () { el.mapaAviso.hidden = true; },
    limpar: function () {
      if (!this.pronto) return;
      this.grupoTracado.clearLayers(); this.grupoPontos.clearLayers(); this.grupoOnibus.clearLayers();
      this.pontos = {}; this.onibus = {};
    },
    desenharSentido: function (sentido, stopId) {
      if (!this.pronto) return;
      var L = this.L, self = this;
      this.limpar();
      var latlngs = (sentido.tracado || []).map(function (p) { return [p[0], p[1]]; });
      if (latlngs.length > 1) {
        this.tracado = L.polyline(latlngs, { color: '#0b57d0', weight: 4, opacity: 0.85 }).addTo(this.grupoTracado);
      }
      (sentido.pontos || []).forEach(function (p) {
        var m = L.circleMarker([p.lat, p.lon], { radius: 6, color: '#ffffff', weight: 2, fillColor: '#0b57d0', fillOpacity: 0.95 })
          .bindTooltip(esc(p.nome), { direction: 'top', offset: [0, -8] })
          .on('click', function () { aoEscolherPonto(p.stop_id); });
        m.stop_id = p.stop_id;
        m.addTo(self.grupoPontos);
        self.pontos[p.stop_id] = m;
      });
      this.destacarPonto(stopId);
      if (this.tracado) this.mapa.fitBounds(this.tracado.getBounds(), { padding: [14, 14], maxZoom: 14 });
      this.esconderAviso();
    },
    destacarPonto: function (stopId) {
      var self = this;
      Object.keys(this.pontos).forEach(function (sid) {
        var m = self.pontos[sid], sel = sid === stopId;
        m.setStyle(sel ? { radius: 11, fillColor: '#e8710a', color: '#1b1f24', weight: 3, fillOpacity: 1 }
                       : { radius: 6, fillColor: '#0b57d0', color: '#ffffff', weight: 2, fillOpacity: 0.95 });
        if (sel) m.bringToFront();
      });
    },
    irAte: function (stopId) {
      var m = this.pontos[stopId];
      if (m && this.mapa) this.mapa.panTo(m.getLatLng(), { animate: true });
    },
    atualizarOnibus: function (lista) {
      if (!this.pronto) return;
      var L = this.L, self = this, vivos = {};
      (lista || []).forEach(function (v) {
        vivos[v.id_veiculo] = true;
        var m = self.onibus[v.id_veiculo];
        if (!m) {
          m = L.marker([v.lat, v.lon], { icon: iconeOnibus(v.no_tracado), zIndexOffset: 1000, title: v.id_veiculo }).addTo(self.grupoOnibus);
          m.bindPopup(function (layer) { return popupOnibus(layer._dados); });
          self.onibus[v.id_veiculo] = m;
        } else if (m._dados && m._dados.no_tracado !== v.no_tracado) {
          m.setIcon(iconeOnibus(v.no_tracado));
        }
        m.setLatLng([v.lat, v.lon]);
        m._dados = v;
      });
      Object.keys(self.onibus).forEach(function (id) {
        if (!vivos[id]) { self.grupoOnibus.removeLayer(self.onibus[id]); delete self.onibus[id]; }
      });
    }
  };
  function iconeOnibus(noTracado) {
    return Mapa.L.divIcon({
      className: 'onibus-marker',
      html: '<div class="onibus-icone-marker' + (noTracado ? '' : ' erro') + '">🚌</div>',
      iconSize: [30, 30], iconAnchor: [15, 15], popupAnchor: [0, -14]
    });
  }
  function popupOnibus(v) {
    if (!v) return '';
    var href = '/static/motorista.html?v=' + encodeURIComponent(v.id_veiculo);
    return '<b>Ônibus ' + esc(v.id_veiculo) + '</b><br>Linha ' + esc(estado.servico || '') + ' → ' + esc(v.destino || 'sentido desconhecido') +
      '<br><span style="color:#5b6470">posição de há ' + esc(v.idade_s) + ' s' + (v.no_tracado ? '' : ' · fora do traçado') + '</span>' +
      '<div class="popup-rodape"><a href="' + href + '">ver tela do motorista</a></div>';
  }

  // ---------------------------------------------------------------- seleção: linha → sentido → ponto
  function persistirSelecao() {
    guardarJSON(CHAVE_SELECAO, estado.servico ? {
      servico: estado.servico, shape_id: estado.sentido ? estado.sentido.shape_id : null, stop_id: estado.stopId
    } : null);
  }
  function pontoAtual() {
    if (!estado.sentido || !estado.stopId) return null;
    return estado.sentido.pontos.filter(function (p) { return p.stop_id === estado.stopId; })[0] || null;
  }

  async function carregarLinhas() {
    estado.linhas = await api('/api/linhas');
    el.linha.innerHTML = '<option value="">Escolha a linha…</option>' + estado.linhas.map(function (l) {
      return '<option value="' + esc(l.servico) + '">' + esc(l.servico) + ' · ' + esc((l.destinos || []).join(' / ')) + '</option>';
    }).join('');
    el.statusLinha.ok();
    var salvo = lerJSON(CHAVE_SELECAO, null);
    if (salvo && salvo.servico && estado.linhas.some(function (l) { return l.servico === salvo.servico; })) {
      el.linha.value = salvo.servico;
      estado.prefStop = salvo.stop_id || null;
      await aoEscolherLinha(salvo.servico, salvo.shape_id);
    }
  }

  async function aoEscolherLinha(servico, shapePreferido) {
    estado.servico = servico || null;
    estado.linha = null; estado.sentido = null;
    el.sentidos.innerHTML = '';
    el.ponto.innerHTML = ''; el.ponto.hidden = true; el.lblPonto.hidden = true;
    Mapa.limpar();
    setStop(null);
    if (!servico) {
      Mapa.aviso('Escolha uma linha para ver o mapa');
      persistirSelecao();
      return;
    }
    el.sentidos.innerHTML = '<p class="selecao-vazio">Carregando sentidos…</p>';
    try {
      var linha = await api('/api/linhas/' + encodeURIComponent(servico));
      if (estado.servico !== servico) return;   // trocou de linha enquanto carregava
      estado.linha = linha;
      renderSentidos(shapePreferido);
    } catch (e) {
      if (estado.servico !== servico) return;
      el.sentidos.innerHTML = '';
      el.statusLinha.erro(e.message);
      Mapa.aviso('Não foi possível carregar o traçado desta linha.');
    }
    persistirSelecao();
  }

  function renderSentidos(shapePreferido) {
    var sentidos = (estado.linha && estado.linha.sentidos) || [];
    if (!sentidos.length) {
      el.sentidos.innerHTML = '<p class="selecao-vazio">Esta linha não tem trajeto no replay.</p>';
      Mapa.aviso('Esta linha não tem trajeto no replay.');
      return;
    }
    el.sentidos.innerHTML = sentidos.map(function (s) {
      return '<button type="button" class="sentido-btn" data-shape="' + esc(s.shape_id) + '">→ ' + esc(s.destino || 'sentido ' + s.shape_id) + '</button>';
    }).join('');
    var alvo = sentidos.filter(function (s) { return s.shape_id === shapePreferido; })[0] || sentidos[0];
    aoEscolherSentido(alvo.shape_id);
  }

  function aoEscolherSentido(shapeId) {
    var s = ((estado.linha && estado.linha.sentidos) || []).filter(function (x) { return x.shape_id === shapeId; })[0];
    if (!s) return;
    estado.sentido = s;
    $$('.sentido-btn').forEach(function (b) { b.classList.toggle('ativo', b.getAttribute('data-shape') === shapeId); });
    el.ponto.innerHTML = '<option value="">Escolha o ponto…</option>' + (s.pontos || []).map(function (p, i) {
      return '<option value="' + esc(p.stop_id) + '">' + (i + 1) + '. ' + esc(p.nome) + '</option>';
    }).join('');
    el.ponto.hidden = false; el.lblPonto.hidden = false;
    Mapa.desenharSentido(s, estado.stopId);
    if (estado.stopId && !pontoAtual()) setStop(null);
    else if (estado.stopId) el.ponto.value = estado.stopId;
    else if (estado.prefStop && s.pontos.some(function (p) { return p.stop_id === estado.prefStop; })) {
      var alvo = estado.prefStop; estado.prefStop = null; setStop(alvo);
    }
    persistirSelecao();
  }

  function setStop(stopId) {
    estado.stopId = stopId || null;
    if (el.ponto.value !== (estado.stopId || '')) el.ponto.value = estado.stopId || '';
    Mapa.destacarPonto(estado.stopId);
    var mostra = !!estado.stopId;
    el.previsaoCartao.hidden = !mostra;
    el.sinalCartao.hidden = !mostra;
    if (mostra) {
      var p = pontoAtual();
      el.pontoNome.textContent = p ? p.nome : estado.stopId;
      renderSinal();
      atualizarPrevisao();
    } else {
      el.previsaoLista.innerHTML = ''; el.esperando.textContent = ''; el.previsaoAtualizado.textContent = '';
      el.sinalAcao.innerHTML = '';
    }
  }

  function aoEscolherPonto(stopId) {
    if (!estado.sentido || !estado.sentido.pontos.some(function (p) { return p.stop_id === stopId; })) return;
    setStop(stopId);
    persistirSelecao();
    Mapa.irAte(stopId);
  }

  // ---------------------------------------------------------------- ônibus no mapa e previsão
  async function atualizarOnibus() {
    if (!estado.sentido || !estado.servico) return;
    var servico = estado.servico;
    try {
      var lista = await api(consulta('/api/linhas/' + encodeURIComponent(servico) + '/veiculos', { t: Relogio.t() }));
      if (estado.servico !== servico) return;
      Mapa.atualizarOnibus(Array.isArray(lista) ? lista : []);
    } catch (e) {
      // o mapa não é crítico: só registra no console para não poluir a tela
      console.error('veiculos:', e.message);
    }
  }

  function faixaTexto(f) {
    var a = Math.round(f[0]), b = Math.round(f[1]);
    if (b <= 1) return 'chegando agora';
    if (a >= b) return 'chega em ' + a + ' min';
    return 'chega em ' + a + ' a ' + b + ' min';
  }
  function renderPrevisao(d) {
    var n = d.pessoas_esperando || 0;
    el.esperando.textContent = n === 1 ? '👤 1 pessoa esperando neste ponto' : '👤 ' + n + ' pessoas esperando neste ponto';
    el.esperando.classList.toggle('vazio', n === 0);
    var prox = Array.isArray(d.proximos) ? d.proximos : [];
    if (!prox.length) {
      el.previsaoLista.innerHTML = '<li class="vazio">Nenhum ônibus previsto nos próximos 45 min</li>';
    } else {
      el.previsaoLista.innerHTML = prox.map(function (p) {
        var href = '/static/motorista.html?v=' + encodeURIComponent(p.id_veiculo);
        return '<li><span class="onibus-emoji" aria-hidden="true">🚌</span><div class="corpo">' +
          '<div class="chegada">' + faixaTexto(p.faixa_min || [p.min, p.min]) + '</div>' +
          '<div><a class="onibus-id" href="' + href + '" title="ver tela do motorista">' + esc(p.id_veiculo) + '</a> <span class="destino">→ ' + esc(p.destino || '') + '</span></div>' +
          '<div class="pos-idade">posição de há ' + esc(p.idade_posicao_s) + ' s · chegada ' + horaRio(p.chegada) + '</div>' +
          '</div></li>';
      }).join('');
    }
    el.previsaoAtualizado.textContent = 'Atualizado às ' + horaRio(Relogio.agora(), { second: '2-digit' });
  }
  async function atualizarPrevisao() {
    if (!estado.stopId || !estado.servico) return;
    var servico = estado.servico, stopId = estado.stopId;
    try {
      var d = await api(consulta('/api/previsao', { servico: servico, stop_id: stopId, t: Relogio.t() }));
      if (estado.servico !== servico || estado.stopId !== stopId) return;
      renderPrevisao(d);
      el.statusPrevisao.ok();
    } catch (e) {
      el.statusPrevisao.erro(e.message);
    }
  }

  // ---------------------------------------------------------------- sinal "estou esperando"
  function acessTexto(a) {
    if (a === 'rampa') return '<div class="dica">Você pediu rampa (♿). O motorista vê isso na tela dele.</div>';
    if (a === 'carrinho') return '<div class="dica">Você avisou que está com carrinho de bebê (👶).</div>';
    return '';
  }
  function renderSinal() {
    if (!estado.stopId) { el.sinalAcao.innerHTML = ''; return; }
    var s = estado.sinal, aqui = s && s.stop_id === estado.stopId && s.servico === estado.servico;
    $$('.chip[data-acess]').forEach(function (c) {
      var on = c.getAttribute('data-acess') === estado.acess;
      c.classList.toggle('ativo', on); c.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    if (aqui) {
      el.sinalAcao.innerHTML = '<div class="sinal-ativo">' +
        '<div class="mensagem">🚌 O motorista sabe que você está aqui</div>' + acessTexto(s.acessibilidade) +
        '<button type="button" class="btn btn-perigo" data-cancelar>Cancelar</button></div>';
    } else {
      var outro = (s && !(s.stop_id === estado.stopId && s.servico === estado.servico))
        ? '<p class="dica">Você já deu sinal no ponto ' + esc(s.stop_nome || s.stop_id) + ' da linha ' + esc(s.servico) +
          '. <button type="button" class="btn-link" data-cancelar>Cancelar aquele sinal</button></p>'
        : '';
      el.sinalAcao.innerHTML = '<button type="button" class="btn btn-primario btn-grande" data-enviar>Estou esperando</button>' + outro;
    }
  }
  async function enviarSinal() {
    if (!estado.stopId || !estado.servico) return;
    var btn = el.sinalAcao.querySelector('[data-enviar]');
    if (btn) btn.disabled = true;
    el.statusSinal.ok();
    try {
      var r = await api('/api/sinais', {
        metodo: 'POST',
        corpo: { sessao: sessao, servico: estado.servico, stop_id: estado.stopId, t: Relogio.t(), acessibilidade: estado.acess }
      });
      var p = pontoAtual();
      estado.sinal = { id: r.id, servico: estado.servico, stop_id: estado.stopId, stop_nome: p ? p.nome : estado.stopId,
                       acessibilidade: estado.acess, t: Relogio.t() };
      guardarJSON(CHAVE_SINAL, estado.sinal);
      renderSinal();
      atualizarPrevisao();
    } catch (e) {
      el.statusSinal.erro(e.message);
      if (btn) btn.disabled = false;
    }
  }
  async function cancelarSinal(silencioso) {
    var s = estado.sinal;
    if (!s) return;
    try {
      await api(consulta('/api/sinais/' + encodeURIComponent(s.id), { sessao: sessao }), { metodo: 'DELETE' });
    } catch (e) {
      // 404 = o sinal já não estava mais ativo no servidor; para a tela é o mesmo que cancelado
      if (!/não encontrado|not found/i.test(e.message)) { if (!silencioso) el.statusSinal.erro(e.message); return; }
    }
    estado.sinal = null;
    guardarJSON(CHAVE_SINAL, null);
    renderSinal();
    atualizarPrevisao();
  }

  // ---------------------------------------------------------------- perguntas do agente
  function renderPerguntas(forcar) {
    // Só mexe no DOM quando a lista mudou: evita trocar os botões debaixo do dedo.
    var assinatura = JSON.stringify([estado.perguntas, estado.respondidas.slice(0, 3)]);
    if (!forcar && assinatura === renderPerguntas.assinatura) return;
    renderPerguntas.assinatura = assinatura;
    var abertos = estado.perguntas.map(function (p) {
      var ops = Array.isArray(p.opcoes) ? p.opcoes : [];
      return '<div class="pergunta-cartao" role="alertdialog" aria-label="Pergunta do agente">' +
        '<div class="pergunta-rotulo">Pergunta do agente</div>' +
        '<p class="pergunta-texto">' + esc(p.texto) + '</p>' +
        '<div class="pergunta-opcoes">' + ops.map(function (o) {
          return '<button type="button" class="btn btn-secundario" data-responder="' + esc(p.id) + '" data-texto="' + esc(o) + '">' + esc(o) + '</button>';
        }).join('') + '</div></div>';
    }).join('');
    var fechados = estado.respondidas.slice(0, 3).map(function (r) {
      return '<div class="pergunta-cartao fechado">' +
        '<div class="pergunta-rotulo">Resposta enviada</div>' +
        '<p class="resposta-dada">Você respondeu: <b>' + esc(r.resposta) + '</b></p>' +
        '<p class="resposta-dada"><b>Obrigado! Sua resposta ajuda o CCO.</b></p></div>';
    }).join('');
    el.perguntas.innerHTML = fechados + abertos;
  }
  async function atualizarPerguntas() {
    try {
      var lista = await api(consulta('/api/perguntas', { sessao: sessao, t: Relogio.t() }));
      estado.perguntas = Array.isArray(lista) ? lista : [];
      renderPerguntas();
      el.statusPerguntas.ok();
    } catch (e) {
      el.statusPerguntas.erro(e.message);
    }
  }
  async function responder(id, texto) {
    try {
      await api('/api/perguntas/' + encodeURIComponent(id) + '/resposta', { metodo: 'POST', corpo: { sessao: sessao, resposta: texto } });
      estado.perguntas = estado.perguntas.filter(function (p) { return p.id !== id; });
      estado.respondidas.unshift({ id: id, resposta: texto });
      // Ao responder, o servidor encerra o sinal ativo desta sessão (o ônibus já passou).
      if (estado.sinal) { estado.sinal = null; guardarJSON(CHAVE_SINAL, null); renderSinal(); }
      renderPerguntas();
      atualizarPrevisao();
    } catch (e) {
      el.statusPerguntas.erro(e.message);
    }
  }

  // ---------------------------------------------------------------- agenda da semana (opcional)
  function diasMarcados() { return Object.keys(estado.diasAgenda).filter(function (d) { return estado.diasAgenda[d]; }); }
  function renderAgenda() {
    var DIAS = { seg: 'seg', ter: 'ter', qua: 'qua', qui: 'qui', sex: 'sex', sab: 'sáb', dom: 'dom' };
    $$('#agenda-dias .chip').forEach(function (c) {
      var on = !!estado.diasAgenda[c.getAttribute('data-dia')];
      c.classList.toggle('ativo', on); c.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    var itens = estado.agenda || [];
    var nomes = {};
    (estado.linhas.length && estado.sentido ? estado.sentido.pontos : []).forEach(function (p) { nomes[p.stop_id] = p.nome; });
    el.agendaLista.innerHTML = itens.length ? itens.map(function (a) {
      return '<li><div class="corpo"><div class="chegada" style="font-size:15px"><b>' + esc(DIAS[a.dia] || a.dia) + '</b> · linha ' + esc(a.servico) + ' · ' + esc(a.hora) + '</div>' +
        '<div class="destino">' + esc(nomes[a.stop_id] || a.stop_id) + '</div></div>' +
        '<button type="button" class="btn btn-perigo btn-pequeno" data-apagar-agenda="' + esc(a.id) + '" aria-label="Remover">Remover</button></li>';
    }).join('') : '<li class="vazio">Nada na agenda ainda.</li>';
  }
  function renderAvisos() {
    el.avisosAgenda.innerHTML = (estado.avisos || []).map(function (a) {
      return '<div class="aviso"><strong>Linha ' + esc(a.servico) + ' · ' + esc(a.hora) + '</strong>' + esc(a.texto) + '</div>';
    }).join('');
  }
  function renderProgresso(p) {
    var c = p.creditos_jae || {};
    el.agendaProgresso.innerHTML = 'Nível: <b>' + esc(p.nivel) + '</b> · Sinais dados: <b>' + esc(p.sinais) + '</b> · Respostas: <b>' + esc(p.respostas) + '</b>' +
      ' · Créditos Jaé (simulado): <b>' + esc(c.confirmado || 0) + '</b> confirmado' + plural(c.confirmado || 0, '', 's') + ', <b>' + esc(c.pendente || 0) + '</b> pendente' + plural(c.pendente || 0, '', 's') +
      (c.aviso ? ' <span style="color:var(--texto-3)">— ' + esc(c.aviso) + '</span>' : '');
  }
  async function carregarAgenda() {
    try {
      estado.agenda = await api(consulta('/api/agenda', { sessao: sessao }));
      renderAgenda();
    } catch (e) { el.statusAgenda.erro(e.message); }
    try { renderProgresso(await api(consulta('/api/agenda/progresso', { sessao: sessao }))); } catch (e) { console.error(e); }
  }
  async function salvarAgenda() {
    var dias = diasMarcados();
    if (!estado.servico || !estado.stopId) { el.statusAgenda.erro('Escolha a linha e o ponto antes de salvar.'); return; }
    if (!dias.length) { el.statusAgenda.erro('Marque pelo menos um dia da semana.'); return; }
    if (!/^\d{2}:\d{2}$/.test(el.agendaHora.value)) { el.statusAgenda.erro('Informe a hora (HH:MM).'); return; }
    try {
      estado.agenda = await api('/api/agenda', { metodo: 'POST', corpo: { sessao: sessao, dias: dias, servico: estado.servico, stop_id: estado.stopId, hora: el.agendaHora.value } });
      estado.diasAgenda = {};
      renderAgenda(); el.statusAgenda.ok();
      carregarAgenda(); atualizarAvisos();
    } catch (e) { el.statusAgenda.erro(e.message); }
  }
  async function apagarAgenda(id) {
    try {
      await api(consulta('/api/agenda/' + encodeURIComponent(id), { sessao: sessao }), { metodo: 'DELETE' });
      carregarAgenda(); atualizarAvisos();
    } catch (e) { el.statusAgenda.erro(e.message); }
  }
  async function atualizarAvisos() {
    if (!estado.agenda.length) { estado.avisos = []; renderAvisos(); return; }
    try {
      estado.avisos = await api(consulta('/api/agenda/avisos', { sessao: sessao, t: Relogio.t() }));
      renderAvisos();
    } catch (e) { console.error('avisos:', e.message); }
  }

  // ---------------------------------------------------------------- eventos
  el.linha.addEventListener('change', function () { aoEscolherLinha(el.linha.value || null); });
  el.ponto.addEventListener('change', function () { aoEscolherPonto(el.ponto.value); });
  el.sentidos.addEventListener('click', function (ev) {
    var b = ev.target.closest('[data-shape]');
    if (b) aoEscolherSentido(b.getAttribute('data-shape'));
  });
  el.sinalCartao.addEventListener('click', function (ev) {
    var chip = ev.target.closest('[data-acess]');
    if (chip) {
      var a = chip.getAttribute('data-acess');
      estado.acess = estado.acess === a ? null : a;
      renderSinal();
      return;
    }
    if (ev.target.closest('[data-enviar]')) { enviarSinal(); return; }
    if (ev.target.closest('[data-cancelar]')) cancelarSinal(false);
  });
  el.perguntas.addEventListener('click', function (ev) {
    var b = ev.target.closest('[data-responder]');
    if (!b) return;
    b.disabled = true;
    responder(Number(b.getAttribute('data-responder')), b.getAttribute('data-texto'));
  });
  el.agendaDias.addEventListener('click', function (ev) {
    var c = ev.target.closest('[data-dia]');
    if (!c) return;
    var d = c.getAttribute('data-dia');
    estado.diasAgenda[d] = !estado.diasAgenda[d];
    renderAgenda();
  });
  $('#agenda-salvar').addEventListener('click', salvarAgenda);
  el.agendaLista.addEventListener('click', function (ev) {
    var b = ev.target.closest('[data-apagar-agenda]');
    if (b) apagarAgenda(Number(b.getAttribute('data-apagar-agenda')));
  });
  // Mudou a velocidade ou reiniciou o replay (nesta aba ou em outra): atualiza na hora.
  var tempoMudou = null;
  Relogio.aoMudar(function () {
    clearTimeout(tempoMudou);
    tempoMudou = setTimeout(ciclo, 300);
  });

  // ---------------------------------------------------------------- ciclo de atualização (a cada 5 s)
  async function ciclo() {
    var tarefas = [atualizarPerguntas()];
    if (estado.sentido) tarefas.push(atualizarOnibus());
    if (estado.stopId) tarefas.push(atualizarPrevisao());
    if (estado.agenda.length) tarefas.push(atualizarAvisos());
    await Promise.all(tarefas);
  }

  P.iniciarPagina(async function () {
    verificarSinal();
    Mapa.iniciar();
    renderPerguntas();
    carregarAgenda();
    try { await carregarLinhas(); } catch (e) {
      el.linha.innerHTML = '<option value="">Escolha a linha…</option>';
      el.statusLinha.erro(e.message);
    }
    await ciclo();
    aCada(MS_CICLO, ciclo);
  });
})();
