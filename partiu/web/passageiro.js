/* Partiu — tela de quem espera (passageiro.html).
 * Linha → sentido → ponto (lista ou mapa), a previsão como JANELA, sinal "tô aqui",
 * perguntas da IA, os próximos ônibus e o recado da operação.
 * Tudo que depende do tempo manda t = instante simulado (Partiu.Relogio.t()).
 */
(function () {
  'use strict';
  var P = window.Partiu;
  var api = P.api, consulta = P.consulta, aCada = P.aCada, esc = P.esc, status = P.status, toast = P.toast;
  var Relogio = P.Relogio, sessao = P.sessao, horaRio = P.horaRio;
  var lerJSON = P.lerJSON, guardarJSON = P.guardarJSON, plural = P.plural;
  var $ = function (s) { return document.querySelector(s); };
  var $$ = function (s) { return Array.prototype.slice.call(document.querySelectorAll(s)); };

  var CHAVE_SELECAO = 'partiu.selecao';   // {servico, shape_id, stop_id}
  var CHAVE_SINAL = 'partiu.sinal';       // {id, servico, stop_id, stop_nome, acessibilidade, t}
  var VALIDADE_SINAL_S = 30 * 60;         // o servidor considera um sinal válido por 30 min simulados
  var MS_CICLO = 5000;
  var MS_AVISOS = 10000;                  // recado da operação: consulta a cada 10 s
  var ESCALA_JANELA = 20;                 // a régua da janela vai de 0 a 20 min
  var TIPOS = { passou_direto: 'Passou direto', parado: 'Parado', buraco: 'Buraco de intervalo',
    comboio: 'Comboio', possivel_alagamento: 'Possível alagamento' };
  var NIVEIS = { nenhum: 'sem comunicação', alerta_generico: 'alerta genérico', aviso_aos_afetados: 'aviso aos afetados' };
  var ICON_CHECK = '<svg class="icon" aria-hidden="true"><use href="#i-check"/></svg>';
  var ICON_ARROW = '<svg class="icon" aria-hidden="true"><use href="#i-arrow"/></svg>';

  var el = {
    linha: $('#linha'), sentidos: $('#sentidos'), campoPonto: $('#campo-ponto'), ponto: $('#ponto'), lblPonto: $('#lbl-ponto'),
    listaPontos: $('#lista-pontos'), mapa: $('#mapa'), mapaAviso: $('#mapa-aviso'), statusLinha: status($('#status-linha')),
    verLinha: $('#ver-linha'), linhaCorpo: $('#linha-corpo'),
    gpsBtn: $('#gps-btn'), gpsNota: $('#gps-nota'),
    riderKicker: $('#rider-kicker'), riderTitle: $('#rider-title'), riderSub: $('#rider-sub'), appBody: $('#app-body'),
    chegada: $('#chegada'), routeNum: $('#route-num'), routeDestino: $('#route-destino'),
    arrivalKicker: $('#arrival-kicker'), arrivalBig: $('#arrival-big'), arrivalLow: $('#arrival-low'), arrivalHigh: $('#arrival-high'),
    arrivalClosed: $('#arrival-closed'), closedTitle: $('#closed-title'), closedCopy: $('#closed-copy'), arrivalClock: $('#arrival-clock'),
    arrivalAnnouncer: $('#arrival-announcer'), windowWrap: $('#window-wrap'), arrivalWindow: $('#arrival-window'),
    windowBand: $('#window-band'), tickLow: $('#tick-low'), tickHigh: $('#tick-high'),
    tickLowLabel: $('#tick-low-label'), tickHighLabel: $('#tick-high-label'), tickEndLabel: $('#tick-end-label'),
    updatedAt: $('#updated-at'), whyToggle: $('#why-toggle'), whyPanel: $('#why-panel'), whyList: $('#why-list'),
    verMotorista: $('#ver-motorista'), statusPrevisao: status($('#status-previsao')),
    avisos: $('#avisos'), avisosAgenda: $('#avisos-agenda'),
    hereCard: $('#here-card'), hereStamp: $('#here-stamp'), hereTitle: $('#here-title'),
    riderPips: $('#rider-pips'), riderWaitingCount: $('#rider-waiting-count'), riderWaitingSub: $('#rider-waiting-sub'),
    acessibilidade: $('#acessibilidade'), sinalAcao: $('#sinal-acao'), statusSinal: status($('#status-sinal')),
    perguntas: $('#perguntas'), statusPerguntas: status($('#status-perguntas')),
    proximos: $('#proximos'), busList: $('#bus-list'), teaserDriver: $('#teaser-driver'),
    agenda: $('#agenda'), agendaDias: $('#agenda-dias'), agendaHora: $('#agenda-hora'), agendaLista: $('#agenda-lista'),
    agendaProgresso: $('#agenda-progresso'), statusAgenda: status($('#status-agenda')),
    poster: $('.poster')
  };

  var estado = {
    linhas: [], servico: null, linha: null, sentido: null, stopId: null,
    prefStop: null,                  // ponto salvo, usado ao restaurar a seleção
    sinal: lerJSON(CHAVE_SINAL, null),
    acess: null,                     // null | "rampa" | "carrinho"
    perguntas: [], respondidas: [],  // respondidas nesta visita: {id, resposta}
    ignoradas: [],                   // ids fechados com "agora não" nesta visita
    recados: [],                     // /api/avisos
    ultimaPrevisao: null,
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

  // ---------------------------------------------------------------- mapa (Leaflet) na paleta do Partiu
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
    // Depois de abrir a seção "ver linha" o container muda de tamanho: o Leaflet precisa saber.
    redimensionar: function () {
      if (!this.pronto) return;
      var self = this;
      requestAnimationFrame(function () {
        self.mapa.invalidateSize();
        if (self.tracado) self.mapa.fitBounds(self.tracado.getBounds(), { padding: [14, 14], maxZoom: 14 });
      });
    },
    limpar: function () {
      if (!this.pronto) return;
      this.grupoTracado.clearLayers(); this.grupoPontos.clearLayers(); this.grupoOnibus.clearLayers();
      this.pontos = {}; this.onibus = {}; this.tracado = null;
    },
    desenharSentido: function (sentido, stopId) {
      if (!this.pronto) return;
      var L = this.L, self = this;
      this.limpar();
      var latlngs = (sentido.tracado || []).map(function (p) { return [p[0], p[1]]; });
      if (latlngs.length > 1) {
        this.tracado = L.polyline(latlngs, { color: '#062E2B', weight: 5, opacity: 0.9 }).addTo(this.grupoTracado);
      }
      (sentido.pontos || []).forEach(function (p) {
        var m = L.circleMarker([p.lat, p.lon], { radius: 6, color: '#FFFCF4', weight: 2, fillColor: '#062E2B', fillOpacity: 0.95 })
          .bindTooltip(esc(p.nome), { direction: 'top', offset: [0, -8] })
          .on('click', function () { aoEscolherPonto(p.stop_id, true); });
        m.stop_id = p.stop_id;
        m.addTo(self.grupoPontos);
        self.pontos[p.stop_id] = m;
      });
      this.destacarPonto(stopId);
      if (!el.linhaCorpo.hidden && this.tracado) this.mapa.fitBounds(this.tracado.getBounds(), { padding: [14, 14], maxZoom: 14 });
      this.esconderAviso();
    },
    destacarPonto: function (stopId) {
      var self = this;
      Object.keys(this.pontos).forEach(function (sid) {
        var m = self.pontos[sid], sel = sid === stopId;
        m.setStyle(sel ? { radius: 11, fillColor: '#F2674C', color: '#062E2B', weight: 3, fillOpacity: 1 }
                       : { radius: 6, fillColor: '#062E2B', color: '#FFFCF4', weight: 2, fillOpacity: 0.95 });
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
      html: '<div class="onibus-pin' + (noTracado ? '' : ' fora') + '" aria-hidden="true">🚌</div>',
      iconSize: [30, 30], iconAnchor: [15, 15], popupAnchor: [0, -16]
    });
  }
  function popupOnibus(v) {
    if (!v) return '';
    var href = '/static/motorista.html?v=' + encodeURIComponent(v.id_veiculo);
    return '<b>Ônibus ' + esc(v.id_veiculo) + '</b><br>Linha ' + esc(estado.servico || '') + ' → ' + esc(v.destino || 'sentido desconhecido') +
      '<br><span class="muted">posição de há ' + esc(v.idade_s) + ' s' + (v.no_tracado ? '' : ' · fora do traçado') + '</span>' +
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

  // A seção "ver linha" abre e fecha (o mapa aprende o tamanho novo ao abrir).
  function alternarLinha(abrir) {
    var abrirDeVez = abrir === undefined ? el.linhaCorpo.hidden : !!abrir;
    el.linhaCorpo.hidden = !abrirDeVez;
    $$('[data-toggle-linha]').forEach(function (b) { b.setAttribute('aria-expanded', abrirDeVez ? 'true' : 'false'); });
    $$('[data-toggle-linha-texto]').forEach(function (s) { s.textContent = abrirDeVez ? 'fechar' : 'ver linha'; });
    if (abrirDeVez) Mapa.redimensionar();
  }
  function rolarAteLinha() {
    el.verLinha.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function renderTitulo() {
    var p = pontoAtual();
    if (estado.servico && estado.sentido) {
      var tem = !!(estado.ultimaPrevisao && estado.ultimaPrevisao.proximos && estado.ultimaPrevisao.proximos.length);
      el.riderKicker.textContent = 'linha ' + estado.servico + (p ? ' · hoje' : ' · escolha o ponto');
      el.riderTitle.innerHTML = p
        ? (tem ? 'O <span class="hl">' + esc(estado.servico) + '</span> vem aí.' : 'O <span class="hl">' + esc(estado.servico) + '</span> ainda não aparece.')
        : 'Linha <span class="hl">' + esc(estado.servico) + '</span>.';
      el.riderSub.hidden = false;
      el.riderSub.innerHTML = '<span class="dest">→ ' + esc(estado.sentido.destino || 'destino desconhecido') + '</span>' +
        (p ? '<span class="dot-sep" aria-hidden="true"></span><span>' + esc(p.nome) + '</span>' : '');
      if (el.poster) el.poster.style.setProperty('--ghost', '"' + esc(estado.servico) + '"');
    } else {
      el.riderKicker.textContent = 'escolha a linha e o ponto';
      el.riderTitle.innerHTML = 'Para onde <span class="hl">você vai?</span>';
      el.riderSub.hidden = true;
    }
  }

  function renderListaPontos() {
    var pts = (estado.sentido && estado.sentido.pontos) || [];
    el.listaPontos.innerHTML = pts.map(function (p, i) {
      var aqui = p.stop_id === estado.stopId;
      return '<li><button type="button" class="rota-item' + (aqui ? ' aqui' : '') + '" data-stop="' + esc(p.stop_id) + '"' +
        (aqui ? ' aria-current="true"' : '') + '><span class="rs-n">' + (i + 1) + '</span><span class="rs-nome">' + esc(p.nome) + '</span>' +
        (aqui ? '<span class="rs-aqui">você está aqui</span>' : '') + '</button></li>';
    }).join('');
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
    estado.ultimaPrevisao = null;
    el.sentidos.innerHTML = '';
    el.campoPonto.hidden = true;
    el.ponto.innerHTML = '';
    el.listaPontos.innerHTML = '';
    Mapa.limpar();
    setStop(null);
    renderTitulo();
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
    el.campoPonto.hidden = false;
    renderListaPontos();
    Mapa.desenharSentido(s, estado.stopId);
    if (estado.stopId && !pontoAtual()) setStop(null);
    else if (estado.stopId) el.ponto.value = estado.stopId;
    else if (estado.prefStop && s.pontos.some(function (p) { return p.stop_id === estado.prefStop; })) {
      var alvo = estado.prefStop; estado.prefStop = null; setStop(alvo);
    }
    renderTitulo();
    persistirSelecao();
  }

  // Escolheu o ponto: mostra a janela, o sinal e fecha a seção "ver linha" para dar lugar ao app.
  function setStop(stopId, peloUsuario) {
    estado.stopId = stopId || null;
    if (el.ponto.value !== (estado.stopId || '')) el.ponto.value = estado.stopId || '';
    Mapa.destacarPonto(estado.stopId);
    renderListaPontos();
    var mostra = !!estado.stopId;
    el.chegada.hidden = !mostra;
    el.hereCard.hidden = !mostra;
    el.proximos.hidden = true;
    el.busList.innerHTML = '';
    if (mostra) {
      renderSinal();
      atualizarPrevisao();
      atualizarRecados();
      if (peloUsuario) {
        alternarLinha(false);
        el.appBody.scrollTo({ top: 0, behavior: 'smooth' });
      }
    } else {
      estado.ultimaPrevisao = null;
      el.sinalAcao.innerHTML = '';
      estado.recados = [];
      renderRecados();
    }
    renderTitulo();
  }

  function aoEscolherPonto(stopId, peloUsuario) {
    if (!estado.sentido || !estado.sentido.pontos.some(function (p) { return p.stop_id === stopId; })) return;
    setStop(stopId, peloUsuario);
    persistirSelecao();
    if (peloUsuario) Mapa.irAte(stopId);
  }

  // ---------------------------------------------------------------- ônibus no mapa e previsão (a janela)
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

  // ---------------------------------------------------------------- usar minha localização (GPS simulado)
  // Não pede a geolocalicação de verdade (o jurado pode estar longe do Rio): o "GPS" devolve uma posição
  // simulada e o app escolhe a linha e o ponto mais próximos dela, consultando a API.
  var GPS_SIMULADO = { lat: -22.8286, lon: -43.3447 };   // posição simulada, perto de Acari
  function distanciaM(a, b, c, d) {
    var r = Math.PI / 180, x = (d - b) * r * Math.cos((a + c) / 2 * r), y = (c - a) * r;
    return Math.sqrt(x * x + y * y) * 6371000;
  }
  async function usarLocalizacao() {
    if (el.gpsBtn.disabled) return;
    el.gpsBtn.disabled = true;
    el.gpsNota.textContent = 'Localizando… (GPS simulado)';
    try {
      var linhas = await api('/api/linhas');
      var detalhes = await Promise.all(linhas.map(function (l) {
        return api('/api/linhas/' + encodeURIComponent(l.servico)).catch(function () { return null; });
      }));
      var melhor = null;
      detalhes.forEach(function (linha) {
        (linha && linha.sentidos || []).forEach(function (s) {
          (s.pontos || []).forEach(function (p) {
            var d = distanciaM(GPS_SIMULADO.lat, GPS_SIMULADO.lon, p.lat, p.lon);
            if (!melhor || d < melhor.d) melhor = { d: d, servico: linha.servico, shape: s.shape_id, stop: p };
          });
        });
      });
      if (!melhor) throw new Error('nenhum ponto encontrado');
      el.linha.value = melhor.servico;
      await aoEscolherLinha(melhor.servico, melhor.shape);
      if (estado.sentido) { setStop(melhor.stop.stop_id, true); persistirSelecao(); Mapa.irAte(melhor.stop.stop_id); }
      el.gpsNota.textContent = 'GPS simulado: ' + (melhor.d < 50 ? 'você está em' : 'a ' + Math.round(melhor.d) + ' m de') +
        ' ' + melhor.stop.nome + ' · linha ' + melhor.servico + '.';
      toast('Ponto mais próximo: ' + melhor.stop.nome + ' (localização simulada).');
    } catch (e) {
      el.gpsNota.textContent = 'GPS simulado: não deu para localizar. ' + e.message;
    } finally {
      el.gpsBtn.disabled = false;
    }
  }
  el.gpsBtn.addEventListener('click', usarLocalizacao);

  // A faixa arredondada: nunca um minuto exato (largura mínima de 1 min).
  function faixaArredondada(p) {
    var f = Array.isArray(p.faixa_min) && p.faixa_min.length === 2 ? p.faixa_min : [p.min, p.min];
    var a = Math.max(0, Math.round(f[0])), b = Math.max(0, Math.round(f[1]));
    if (b <= a) b = a + 1;
    return [a, b];
  }
  function faixaTexto(a, b) {
    if (b <= 1) return 'chegando agora';
    if (a <= 0) return 'chega a qualquer momento';
    return 'chega em ' + a + ' a ' + b + ' min';
  }
  function porQue(n, titulo, texto) {
    return '<li><span class="wn" aria-hidden="true">' + n + '</span><span><b>' + titulo + '</b>' + texto + '</span></li>';
  }
  function renderPrevisao(d) {
    estado.ultimaPrevisao = d;
    var prox = Array.isArray(d.proximos) ? d.proximos : [];
    var t = Relogio.t();
    var n = d.pessoas_esperando || 0;
    var primeiro = prox[0];
    el.routeNum.textContent = estado.servico || '—';
    el.routeDestino.textContent = primeiro ? ('→ ' + (primeiro.destino || 'destino desconhecido')) : ('linha ' + (estado.servico || ''));

    if (!primeiro) {
      el.arrivalBig.hidden = true; el.windowWrap.hidden = true; el.arrivalClosed.hidden = false;
      el.arrivalKicker.textContent = 'sem previsão agora';
      el.arrivalClock.innerHTML = '';
      el.verMotorista.hidden = true; el.whyToggle.hidden = true;
      el.whyPanel.hidden = true; el.whyToggle.setAttribute('aria-expanded', 'false');
      el.arrivalAnnouncer.textContent = 'Nenhum ônibus previsto nos próximos 45 minutos. Horário simulado.';
    } else {
      var f = faixaArredondada(primeiro), a = f[0], b = f[1];
      var h1 = horaRio(t + a * 60), h2 = horaRio(t + b * 60);
      var href = '/static/motorista.html?v=' + encodeURIComponent(primeiro.id_veiculo);
      el.arrivalBig.hidden = false; el.windowWrap.hidden = false; el.arrivalClosed.hidden = true;
      el.whyToggle.hidden = false; el.verMotorista.hidden = false;
      el.verMotorista.href = href;
      el.arrivalKicker.textContent = a <= 0 ? 'chega a qualquer momento' : 'chega entre';
      el.arrivalLow.textContent = a; el.arrivalHigh.textContent = b;
      el.arrivalClock.innerHTML = 'entre <b>' + h1 + '</b> e <b>' + h2 + '</b> · ônibus <a href="' + href + '" title="ver tela do motorista">' +
        esc(primeiro.id_veiculo) + '</a> → ' + esc(primeiro.destino || '');
      el.arrivalAnnouncer.textContent = 'Chega entre ' + a + ' e ' + b + ' minutos, isto é, entre ' + h1 + ' e ' + h2 + '. Horário simulado.';

      // Régua de 0 a 20 min (alarga só se a janela passar de 20).
      var escala = ESCALA_JANELA;
      if (b > escala) escala = Math.ceil(b / 10) * 10;
      el.tickEndLabel.textContent = escala + ' min';
      var left = Math.min(97, (a / escala) * 100);
      var width = Math.max(5, Math.min(100 - left, ((b - a) / escala) * 100));
      var fim = Math.min(100, left + width);
      el.windowBand.style.left = left + '%'; el.windowBand.style.width = width + '%';
      el.tickLow.style.left = left + '%'; el.tickHigh.style.left = fim + '%';
      el.tickLowLabel.style.left = left + '%'; el.tickHighLabel.style.left = fim + '%';
      el.tickLowLabel.textContent = a; el.tickHighLabel.textContent = b;
      el.arrivalWindow.setAttribute('aria-label', 'Janela de chegada numa régua de ' + escala + ' minutos: entre ' + a + ' e ' + b + ' minutos a partir de agora.');

      // "Por que essa janela?" só com dados que a resposta traz.
      el.whyList.innerHTML =
        porQue(1, 'Posição do GPS', 'A última posição do ônibus ' + esc(primeiro.id_veiculo) + ' no replay é de há ' + esc(primeiro.idade_posicao_s) + ' s.') +
        porQue(2, 'Tempo do caminho', 'Somamos o tempo típico dos trechos até aqui. Quanto mais longe ele está, mais larga a faixa: hoje, de ' + a + ' a ' + b + ' min.') +
        porQue(3, 'Gente no ponto', n === 1 ? '1 pessoa deu sinal “tô aqui” neste ponto agora.' : n + ' pessoas deram sinal “tô aqui” neste ponto agora.') +
        porQue(4, 'Destino', 'Este ônibus segue para ' + esc(primeiro.destino || 'destino desconhecido') + '.');
    }
    el.updatedAt.textContent = 'atualizado ' + horaRio(Relogio.agora());

    // Depois dele: os próximos, com a janela de cada um (e o relógio dela).
    var resto = prox.slice(1);
    el.proximos.hidden = !resto.length;
    if (resto.length) {
      var base = primeiro ? b - a : 0;
      el.busList.innerHTML = resto.map(function (p) {
        var fr = faixaArredondada(p), ra = fr[0], rb = fr[1], w = rb - ra;
        var tag = w - base >= 4 ? 'janela larga' : (w - base >= 2 ? 'menos dados' : 'mesma certeza');
        return '<div class="bus-row" aria-label="' + esc(faixaTexto(ra, rb)) + '">' +
          '<span class="bus-time">' + ra + '–' + rb + '<small>min</small></span>' +
          '<span class="bus-info"><b>' + esc(estado.servico) + '</b><a href="/static/motorista.html?v=' + encodeURIComponent(p.id_veiculo) + '" title="ver tela do motorista">' +
          esc(p.id_veiculo) + '</a><span>→ ' + esc(p.destino || '') + ' · entre ' + horaRio(t + ra * 60) + ' e ' + horaRio(t + rb * 60) + '</span></span>' +
          '<span class="bus-tag">' + tag + '</span></div>';
      }).join('');
    }
    renderAqui(n);
    renderTitulo();
    el.statusPrevisao.ok();
  }
  // O GPS histórico tem buracos: um ônibus some por alguns registros e a previsão "pula" (4 → 20 min) ou
  // some. Aqui o app segue cada ônibus até ele passar: mantém a contagem regressiva quando o GPS some
  // por pouco tempo e amortece mudanças bruscas. Nada é inventado: só segura a última estimativa.
  var memoPrev = { chave: null, veic: {} };
  function suavizar(d, chave) {
    var t = Relogio.t();
    if (memoPrev.chave !== chave) memoPrev = { chave: chave, veic: {} };
    var vistos = {};
    (d.proximos || []).forEach(function (p) {
      var ant = memoPrev.veic[p.id_veiculo];
      if (ant && Math.abs(p.chegada - ant.chegada) < 10 * 60) p.chegada = ant.chegada * 0.6 + p.chegada * 0.4;
      p.visto = t; vistos[p.id_veiculo] = 1;
      memoPrev.veic[p.id_veiculo] = p;
    });
    Object.keys(memoPrev.veic).forEach(function (id) {
      var p = memoPrev.veic[id];
      if (vistos[id]) return;
      if (p.chegada < t - 30 || t - p.visto > 6 * 60) { delete memoPrev.veic[id]; return; }
      (d.proximos = d.proximos || []).push(p);     // GPS sumiu há pouco: segura a última estimativa
    });
    d.proximos.forEach(function (p) {
      var largura = (p.faixa_min[1] - p.faixa_min[0]) || 2, m = Math.max(0, (p.chegada - t) / 60);
      p.min = Math.round(m * 10) / 10;
      p.faixa_min = [Math.max(0, Math.round((m - largura * 0.35) * 10) / 10), Math.round((m + largura * 0.65) * 10) / 10];
    });
    d.proximos.sort(function (a, b) { return a.chegada - b.chegada; });
    d.proximos = d.proximos.slice(0, 3);
    return d;
  }
  async function atualizarPrevisao() {
    if (!estado.stopId || !estado.servico) return;
    var servico = estado.servico, stopId = estado.stopId;
    try {
      var d = await api(consulta('/api/previsao', { servico: servico, stop_id: stopId, t: Relogio.t() }));
      if (estado.servico !== servico || estado.stopId !== stopId) return;
      renderPrevisao(suavizar(d, servico + '|' + stopId));
    } catch (e) {
      el.statusPrevisao.erro(e.message);
    }
  }

  // ---------------------------------------------------------------- recado da operação (/api/avisos)
  function renderRecados() {
    el.avisos.innerHTML = estado.recados.map(function (a) {
      var nivel = NIVEIS[a.nivel_comunicacao] || '';
      var tipo = TIPOS[a.tipo] || '';
      return '<article class="notice-strip"><span class="notice-mark" aria-hidden="true">!</span>' +
        '<span class="notice-copy"><span class="notice-label">recado da operação' + (nivel ? ' <b>' + esc(nivel) + '</b>' : '') + '</span>' +
        '<span class="notice-text">' + esc(a.texto) + '</span>' +
        '<span class="notice-foot">' + (tipo ? esc(tipo) + ' · ' : '') + 'aceito por um operador do CCO</span></span></article>';
    }).join('');
  }
  async function atualizarRecados() {
    if (!estado.servico) { estado.recados = []; renderRecados(); return; }
    var servico = estado.servico;
    try {
      var lista = await api(consulta('/api/avisos', { servico: servico, t: Relogio.t() }));
      if (estado.servico !== servico) return;
      estado.recados = Array.isArray(lista) ? lista : [];
      renderRecados();
    } catch (e) {
      // não é crítico: a faixa só não aparece até a próxima consulta
      console.error('avisos:', e.message);
    }
  }

  // ---------------------------------------------------------------- tô aqui (sinal ao motorista)
  function acessTexto(a) {
    if (a === 'rampa') return '<p class="dica">Você pediu <b>rampa (♿)</b>. O motorista vê isso na tela dele.</p>';
    if (a === 'carrinho') return '<p class="dica">Você avisou que está com <b>carrinho de bebê (👶)</b>. O motorista vê isso na tela dele.</p>';
    return '';
  }
  function renderAqui(n) {
    if (!estado.stopId) return;
    var s = estado.sinal, meu = !!(s && s.stop_id === estado.stopId && s.servico === estado.servico);
    var p = pontoAtual(), nomePonto = p ? p.nome : estado.stopId;
    el.hereTitle.textContent = n > 0 ? 'Tem gente esperando. Diz que você também.' : 'Ninguém sinalizou ainda. Se você está aqui, diga.';
    el.riderWaitingCount.textContent = n === 1 ? '1 pessoa' : n + ' pessoas';
    el.riderWaitingSub.textContent = 'esperando em ' + nomePonto;
    var pips = '', mostrar = Math.min(n, 6), i;
    if (!mostrar) pips = '<span class="pip vazio">0</span>';
    for (i = 1; i <= mostrar; i += 1) {
      var voce = meu && i === mostrar;
      pips += '<span class="pip' + (voce ? ' is-you' : '') + '">' + (voce ? 'v' : i) + '</span>';
    }
    if (n > mostrar) pips += '<span class="pip">+' + (n - mostrar) + '</span>';
    el.riderPips.innerHTML = pips;
    el.teaserDriver.textContent = n > 0
      ? 'vê ' + n + ' ' + plural(n, 'pessoa', 'pessoas') + ' esperando no próximo ponto'
      : 'vê quantas pessoas esperam no próximo ponto';
    renderSinal();
  }
  function renderSinal() {
    if (!estado.stopId) { el.sinalAcao.innerHTML = ''; return; }
    var s = estado.sinal, aqui = s && s.stop_id === estado.stopId && s.servico === estado.servico;
    $$('#acessibilidade .chip').forEach(function (c) {
      var on = c.getAttribute('data-acess') === estado.acess;
      c.classList.toggle('ativo', on); c.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    if (aqui) {
      el.hereStamp.hidden = false;
      el.sinalAcao.innerHTML = '<div class="sinal-ativo" aria-live="polite">' +
        '<div class="mensagem"><span class="here-check">' + ICON_CHECK + '</span>O motorista sabe que você está aqui</div>' +
        acessTexto(s.acessibilidade) +
        '<p class="dica">A cabine vê a contagem deste ponto — nunca o seu nome.</p></div>' +
        '<button type="button" class="jae-btn" data-jae><span class="jae-logo" aria-hidden="true">Jaé</span>' +
          '<span><strong>Entrei: paguei com Jaé</strong><small>simulado · o toque do cartão avisa o sistema</small></span></button>' +
        '<button type="button" class="undo-btn" data-cancelar>desfazer meu sinal</button>';
    } else if (estado.embarque) {
      el.hereStamp.hidden = true;
      var m = estado.embarque;
      el.sinalAcao.innerHTML = '<div class="jae-ok" aria-live="polite"><span class="jae-logo" aria-hidden="true">Jaé</span><div>' +
        '<b>Você entrou no ' + esc(m.id_veiculo) + '</b>' +
        (m.espera_min != null ? '<small>esperou ' + esc(m.espera_min) + ' min no ponto (medido pelo toque)</small>' : '') +
        '<small>' + esc(m.a_bordo_estimado) + ' a bordo agora (estimativa pelo Jaé) · seu sinal saiu da cabine</small>' +
        (m.perguntas_respondidas ? '<small>o toque já respondeu à IA: o ônibus parou</small>' : '') +
        '</div></div><button type="button" class="undo-btn" data-novo-sinal>dar sinal de novo</button>';
    } else {
      el.hereStamp.hidden = true;
      var outro = (s && !(s.stop_id === estado.stopId && s.servico === estado.servico))
        ? '<p class="sinal-outro">Você já deu sinal em ' + esc(s.stop_nome || s.stop_id) + ' (linha ' + esc(s.servico) + '). ' +
          '<button type="button" class="undo-btn" data-cancelar style="margin-top:0;min-height:0">desfazer aquele sinal</button></p>'
        : '';
      el.sinalAcao.innerHTML = '<button type="button" class="here-btn" data-enviar aria-pressed="false" aria-describedby="here-feedback">' +
        '<span class="here-ico"><svg class="icon" aria-hidden="true"><use href="#i-hand"/></svg></span>' +
        '<span class="here-btn-copy"><strong>Tô aqui</strong><small>avisa o motorista. sem nome, sem exposição.</small></span></button>' +
        '<p class="here-feedback" id="here-feedback">O motorista vê o número no painel antes de chegar.</p>' + outro;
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
      await atualizarPrevisao();
      var n = (estado.ultimaPrevisao && estado.ultimaPrevisao.pessoas_esperando) || 0;
      toast('Pronto. O motorista vê ' + n + ' ' + plural(n, 'pessoa', 'pessoas') + ' neste ponto — nenhum dado seu.');
    } catch (e) {
      el.statusSinal.erro(e.message);
      if (btn) btn.disabled = false;
    }
  }
  // ---------------------------------------------------------------- a bordo: foco no destino
  var aBordo = document.createElement('article');
  aBordo.className = 'arrival a-bordo'; aBordo.hidden = true;
  el.chegada.parentNode.insertBefore(aBordo, el.chegada);
  aBordo.addEventListener('change', function (ev) {
    if (ev.target.id === 'destino') { estado.embarque.destino = ev.target.value || null; atualizarViagem(); }
  });
  aBordo.addEventListener('click', function (ev) {
    if (ev.target.closest('[data-desci]')) {
      estado.embarque = null; aBordo.hidden = true; el.chegada.hidden = false;
      renderSinal(); atualizarPrevisao(); toast('Boa viagem! Até a próxima.');
    }
  });
  function pontosDoSentido() { return (estado.sentido && estado.sentido.pontos) || []; }
  async function atualizarViagem() {
    var m = estado.embarque; if (!m) return;
    el.chegada.hidden = true; aBordo.hidden = false;
    var pts = pontosDoSentido(), t = Relogio.t();
    var iOrig = pts.findIndex(function (p) { return p.stop_id === m.stop_id; });
    var futuros = pts.slice(iOrig + 1);
    var info = null, prox = null;
    try {
      var d = await api(consulta('/api/motorista/' + encodeURIComponent(m.id_veiculo), { t: t }));
      prox = (d.proximos_pontos || [])[0] || null;
      m.a_bordo_estimado = d.a_bordo_estimado; m.lotacao_pct = d.lotacao_pct;
      if (m.destino) {
        var hit = (d.proximos_pontos || []).filter(function (p) { return p.stop_id === m.destino; })[0];
        if (hit) info = hit.chegada;
        if (!info) {
          var pv = await api(consulta('/api/previsao', { servico: estado.servico, stop_id: m.destino, t: t }));
          var meu = (pv.proximos || []).filter(function (p) { return p.id_veiculo === m.id_veiculo; })[0];
          if (meu) info = meu.chegada;
        }
      }
    } catch (e) { /* mantém o último */ }
    var iProx = prox ? pts.findIndex(function (p) { return p.stop_id === prox.stop_id; }) : -1;
    var iDest = m.destino ? pts.findIndex(function (p) { return p.stop_id === m.destino; }) : -1;
    if (iProx < 0 || iProx <= iOrig) iProx = iOrig + 1;   // ainda saindo do ponto de embarque
    var faltam = iDest >= 0 ? Math.max(0, iDest - iProx + 1) : null;
    var minutos = info ? Math.max(0, Math.round((info - t) / 60)) : null;
    var chegou = iDest >= 0 && iProx > iDest;
    var opts = '<option value="">Para onde você vai?</option>' + futuros.map(function (p) {
      return '<option value="' + esc(p.stop_id) + '"' + (p.stop_id === m.destino ? ' selected' : '') + '>' + esc(p.nome) + '</option>';
    }).join('');
    aBordo.innerHTML =
      '<div class="arrival-top"><span class="route-pill"><b>' + esc(estado.servico) + '</b><span>' + esc(m.id_veiculo) + '</span></span>' +
      '<span class="replay-pill is-playing"><span class="rp-dot" aria-hidden="true"></span>a bordo · Jaé</span></div>' +
      '<h2 class="arrival-kicker">' + (chegou ? 'você chegou' : m.destino ? 'chega ao destino em' : 'você está a bordo') + '</h2>' +
      (m.destino && !chegou
        ? '<div class="arrival-big"><span>' + (minutos == null ? '—' : minutos) + '</span><span class="unit">min</span></div>' +
          '<p class="arrival-clock">' + (faltam == null ? '' : '<b>' + faltam + '</b> ' + plural(faltam, 'parada', 'paradas') + ' até descer') +
          (info ? ' · por volta de <b>' + horaRio(info) + '</b>' : '') + '</p>'
        : '') +
      (prox ? '<p class="a-bordo-prox">próxima parada: <b>' + esc(prox.nome) + '</b></p>' : '') +
      '<label class="rotulo-campo a-bordo-lbl" for="destino">Destino</label><select id="destino" class="campo">' + opts + '</select>' +
      '<p class="a-bordo-lot">' + (m.a_bordo_estimado != null ? m.a_bordo_estimado + ' a bordo · ' + (m.lotacao_pct || 0) + '% (estimativa pelo Jaé)' : '') + '</p>' +
      '<button type="button" class="ghost-on-dark" data-desci>desci do ônibus</button>';
  }

  // Jaé simulado: o toque do cartão no validador do ônibus que está chegando.
  async function embarcarJae() {
    var prox = estado.ultimaPrevisao && (estado.ultimaPrevisao.proximos || [])[0];
    if (!prox) { el.statusSinal.erro('Nenhum ônibus chegando para validar o Jaé.'); return; }
    try {
      var r = await api('/api/embarques', { metodo: 'POST',
        corpo: { sessao: sessao, id_veiculo: prox.id_veiculo, t: Relogio.t(), stop_id: estado.stopId } });
      estado.embarque = Object.assign({ id_veiculo: prox.id_veiculo }, r);
      estado.sinal = null; guardarJSON(CHAVE_SINAL, null);
      renderSinal(); atualizarPerguntas(); atualizarViagem();
      toast('Jaé: embarque no ' + prox.id_veiculo + (r.espera_min != null ? ' após ' + r.espera_min + ' min de espera' : '') + '. Seu sinal saiu da cabine.');
    } catch (e) { el.statusSinal.erro(e.message); }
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
    await atualizarPrevisao();
    if (!silencioso) toast('Sinal desfeito. A cabine não vê mais a sua contagem.');
  }

  // ---------------------------------------------------------------- perguntas da IA ("a IA pergunta")
  // ---------------------------------------------------------------- gamificação (pontos)
  function pontosHtml() {
    var g = estado.progresso; if (!g || !g.pontos) return '';
    var pt = g.pontos;
    return '<div class="pontos-card"><span class="pontos-mais">+' + pt.por_resposta + '</span><div>' +
      '<b>' + (pt.pendentes ? pt.pendentes + ' pontos aguardando a operação validar' : 'Pontos validados pela operação!') + '</b>' +
      '<small>Saldo: <b>' + pt.confirmados + ' pts</b> · nível ' + esc(g.nivel) + ' · resposta validada vale ' + pt.por_resposta + ', “tô aqui” vale ' + pt.por_sinal + '</small>' +
      '<small>Ideia: pontos viram crédito no cartão Jaé (simulado).</small></div></div>';
  }
  async function atualizarProgresso() {
    try {
      var g = await api(consulta('/api/agenda/progresso', { sessao: sessao }));
      var antes = estado.progresso && estado.progresso.pontos ? estado.progresso.pontos.confirmados : null;
      var mudou = JSON.stringify(g.pontos) !== JSON.stringify(estado.progresso && estado.progresso.pontos);
      estado.progresso = g;
      if (antes !== null && g.pontos.confirmados > antes && estado.respondidas.length)
        toast('A operação validou sua resposta: +' + (g.pontos.confirmados - antes) + ' pontos!');
      if (mudou) renderPerguntas(true);
    } catch (e) { /* sem gamificação nesta rodada */ }
  }
  function renderPerguntas(forcar) {
    // Só mexe no DOM quando a lista mudou: evita trocar os botões debaixo do dedo.
    var assinatura = JSON.stringify([estado.perguntas, estado.respondidas.slice(0, 3), estado.ignoradas]);
    if (!forcar && assinatura === renderPerguntas.assinatura) return;
    renderPerguntas.assinatura = assinatura;
    var fechados = estado.respondidas.slice(0, 3).map(function (r) {
      return '<article class="question">' +
        '<div class="q-thanks"><span class="thanks-check" aria-hidden="true">' + ICON_CHECK + '</span><div>' +
        '<p class="eyebrow q-overline">anotado · obrigado</p><h2>Você viu o que o GPS não viu.</h2>' +
        '<p class="q-thanks-copy"><b>Obrigado! Sua resposta ajuda o CCO.</b><br>Você respondeu: “' + esc(r.resposta) + '”</p>' +
        pontosHtml() +
        '<div class="q-thanks-actions"><a class="text-btn" href="/static/cco.html">ver a operação decidir ' + ICON_ARROW + '</a></div>' +
        '</div></div></article>';
    }).join('');
    var vivos = estado.perguntas.map(function (p) { return p.id; });
    estado.ignoradas = estado.ignoradas.filter(function (id) { return vivos.indexOf(id) >= 0; });
    var abertos = estado.perguntas.filter(function (p) { return estado.ignoradas.indexOf(p.id) < 0; }).map(function (p) {
      var ops = Array.isArray(p.opcoes) ? p.opcoes : [];
      return '<article class="question" role="alertdialog" aria-label="Pergunta da IA">' +
        '<div class="question-top"><span class="tag"><span class="q-pulse" aria-hidden="true"></span>a IA pergunta</span>' +
        '<span class="q-time">' + horaRio(Relogio.agora()) + ' · horário simulado</span></div>' +
        '<div class="q-body"><span class="q-mark" aria-hidden="true">?</span>' +
        '<p class="eyebrow q-overline">só quem está no ponto viu</p>' +
        '<h2>' + esc(p.texto) + '</h2>' +
        '<div class="q-options" role="group" aria-label="Opções de resposta">' + ops.map(function (o, i) {
          return '<button type="button" data-responder="' + esc(p.id) + '" data-texto="' + esc(o) + '"><span class="qnum">' + (i + 1) + '</span>' + esc(o) + '</button>';
        }).join('') + '</div>' +
        '<button type="button" class="q-skip" data-ignorar="' + esc(p.id) + '">agora não, valeu</button></div></article>';
    }).join('');
    var guardadas = estado.ignoradas.length
      ? '<div class="q-guardada"><p>' + estado.ignoradas.length + ' ' + plural(estado.ignoradas.length, 'pergunta guardada', 'perguntas guardadas') +
        ' · volta se fizer diferença</p><button type="button" class="text-btn" data-reabrir>responder agora ' + ICON_ARROW + '</button></div>'
      : '';
    var n = estado.perguntas.filter(function (p) { return estado.ignoradas.indexOf(p.id) < 0; }).length;
    el.perguntas.classList.toggle('notif-on', n > 0);
    el.perguntas.innerHTML = (n ? '<div class="notif-head"><span class="notif-sino" aria-hidden="true">🔔</span>' + n + ' ' + plural(n, 'notificação', 'notificações') + ' · responda em 1 toque</div>' : '') +
      abertos + guardadas + fechados;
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
      await atualizarProgresso();
      toast('Resposta guardada: +' + ((estado.progresso && estado.progresso.pontos && estado.progresso.pontos.por_resposta) || 10) + ' pontos quando a operação validar.');
    } catch (e) {
      el.statusPerguntas.erro(e.message);
    }
  }

  // ---------------------------------------------------------------- agenda da semana (opcional)
  function diasMarcados() { return Object.keys(estado.diasAgenda).filter(function (d) { return estado.diasAgenda[d]; }); }
  function renderAgenda() {
    if (!el.agendaLista) return;   // a agenda agora tem página própria (agenda.html)
    var DIAS = { seg: 'seg', ter: 'ter', qua: 'qua', qui: 'qui', sex: 'sex', sab: 'sáb', dom: 'dom' };
    $$('#agenda-dias .chip').forEach(function (c) {
      var on = !!estado.diasAgenda[c.getAttribute('data-dia')];
      c.classList.toggle('ativo', on); c.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    var itens = estado.agenda || [];
    var nomes = {};
    if (estado.sentido) (estado.sentido.pontos || []).forEach(function (p) { nomes[p.stop_id] = p.nome; });
    el.agendaLista.innerHTML = itens.length ? itens.map(function (a) {
      return '<li><div><div><b>' + esc(DIAS[a.dia] || a.dia) + '</b> · linha ' + esc(a.servico) + ' · ' + esc(a.hora) + '</div>' +
        '<div class="destino">' + esc(nomes[a.stop_id] || a.stop_id) + '</div></div>' +
        '<button type="button" class="btn btn-perigo btn-pequeno" data-apagar-agenda="' + esc(a.id) + '" aria-label="Remover">Remover</button></li>';
    }).join('') : '<li class="vazio">Nada na agenda ainda.</li>';
  }
  function renderAvisosAgenda() {
    el.avisosAgenda.innerHTML = (estado.avisos || []).map(function (a) {
      return '<article class="notice-strip"><span class="notice-mark agenda" aria-hidden="true">i</span>' +
        '<span class="notice-copy"><span class="notice-label">aviso da agenda <b>' + esc(a.hora) + '</b></span>' +
        '<span class="notice-text"><b>Linha ' + esc(a.servico) + ':</b> ' + esc(a.texto) + '</span></span></article>';
    }).join('');
  }
  function renderProgresso(p) {
    if (!el.agendaProgresso) return;
    var c = p.creditos_jae || {};
    el.agendaProgresso.innerHTML = 'Nível: <b>' + esc(p.nivel) + '</b> · Sinais dados: <b>' + esc(p.sinais) + '</b> · Respostas: <b>' + esc(p.respostas) + '</b>' +
      ' · Créditos Jaé (simulado): <b>' + esc(c.confirmado || 0) + '</b> confirmado' + plural(c.confirmado || 0, '', 's') + ', <b>' + esc(c.pendente || 0) + '</b> pendente' + plural(c.pendente || 0, '', 's') +
      (c.aviso ? ' — ' + esc(c.aviso) : '');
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
      carregarAgenda(); atualizarAvisosAgenda();
    } catch (e) { el.statusAgenda.erro(e.message); }
  }
  async function apagarAgenda(id) {
    try {
      await api(consulta('/api/agenda/' + encodeURIComponent(id), { sessao: sessao }), { metodo: 'DELETE' });
      carregarAgenda(); atualizarAvisosAgenda();
    } catch (e) { el.statusAgenda.erro(e.message); }
  }
  async function atualizarAvisosAgenda() {
    if (!estado.agenda.length) { estado.avisos = []; renderAvisosAgenda(); return; }
    try {
      estado.avisos = await api(consulta('/api/agenda/avisos', { sessao: sessao, t: Relogio.t() }));
      renderAvisosAgenda();
    } catch (e) { console.error('avisos da agenda:', e.message); }
  }

  // ---------------------------------------------------------------- eventos
  el.linha.addEventListener('change', function () { aoEscolherLinha(el.linha.value || null); });
  el.ponto.addEventListener('change', function () { aoEscolherPonto(el.ponto.value, true); });
  el.sentidos.addEventListener('click', function (ev) {
    var b = ev.target.closest('[data-shape]');
    if (b) aoEscolherSentido(b.getAttribute('data-shape'));
  });
  el.listaPontos.addEventListener('click', function (ev) {
    var b = ev.target.closest('[data-stop]');
    if (b) aoEscolherPonto(b.getAttribute('data-stop'), true);
  });
  document.addEventListener('click', function (ev) {
    var t = ev.target.closest('[data-toggle-linha]');
    if (t) { alternarLinha(); if (!el.linhaCorpo.hidden) rolarAteLinha(); return; }
    var a = ev.target.closest('[data-abrir-linha]');
    if (a) { alternarLinha(true); rolarAteLinha(); }
  });
  el.whyToggle.addEventListener('click', function () {
    var abrir = el.whyPanel.hidden;
    el.whyPanel.hidden = !abrir;
    el.whyToggle.setAttribute('aria-expanded', abrir ? 'true' : 'false');
  });
  el.hereCard.addEventListener('click', function (ev) {
    var chip = ev.target.closest('[data-acess]');
    if (chip) {
      var a = chip.getAttribute('data-acess');
      estado.acess = estado.acess === a ? null : a;
      renderSinal();
      return;
    }
    if (ev.target.closest('[data-enviar]')) { enviarSinal(); return; }
    if (ev.target.closest('[data-jae]')) { embarcarJae(); return; }
    if (ev.target.closest('[data-novo-sinal]')) { estado.embarque = null; renderSinal(); return; }
    if (ev.target.closest('[data-cancelar]')) cancelarSinal(false);
  });
  el.perguntas.addEventListener('click', function (ev) {
    var b = ev.target.closest('[data-responder]');
    if (b) {
      b.disabled = true;
      responder(Number(b.getAttribute('data-responder')), b.getAttribute('data-texto'));
      return;
    }
    var ign = ev.target.closest('[data-ignorar]');
    if (ign) {
      var id = Number(ign.getAttribute('data-ignorar'));
      if (estado.ignoradas.indexOf(id) < 0) estado.ignoradas.push(id);
      renderPerguntas();
      toast('Tudo bem. A pergunta fica guardada e volta se fizer diferença.');
      return;
    }
    if (ev.target.closest('[data-reabrir]')) { estado.ignoradas = []; renderPerguntas(); }
  });
  if (el.agendaDias) el.agendaDias.addEventListener('click', function (ev) {
    var c = ev.target.closest('[data-dia]');
    if (!c) return;
    var d = c.getAttribute('data-dia');
    estado.diasAgenda[d] = !estado.diasAgenda[d];
    renderAgenda();
  });
  if ($('#agenda-salvar')) $('#agenda-salvar').addEventListener('click', salvarAgenda);
  if (el.agendaLista) el.agendaLista.addEventListener('click', function (ev) {
    var b = ev.target.closest('[data-apagar-agenda]');
    if (b) apagarAgenda(Number(b.getAttribute('data-apagar-agenda')));
  });
  // Relato por iniciativa do passageiro
  var elRelatar = $('#relatar');
  if (elRelatar) elRelatar.addEventListener('click', async function (ev) {
    var b = ev.target.closest('[data-relato]');
    if (!b || !estado.servico || !estado.stopId) return;
    b.disabled = true;
    try {
      var r = await api('/api/relatos', { metodo: 'POST', corpo: { sessao: sessao, servico: estado.servico, stop_id: estado.stopId, tipo: b.getAttribute('data-relato'), t: Relogio.t() } });
      toast('Relato enviado à operação' + (r.relatos_no_ponto > 1 ? ' (' + r.relatos_no_ponto + ' pessoas relataram aqui)' : '') + '. Obrigado!');
    } catch (e) { toast(e.message); }
    setTimeout(function () { b.disabled = false; }, 4000);
  });
  setInterval(function () { if (elRelatar) elRelatar.hidden = !estado.stopId; }, 1000);

  // Mudou a velocidade ou reiniciou o replay (nesta aba ou em outra): atualiza na hora.
  var tempoMudou = null;
  Relogio.aoMudar(function () {
    clearTimeout(tempoMudou);
    tempoMudou = setTimeout(function () { ciclo(); atualizarRecados(); }, 300);
  });

  // ---------------------------------------------------------------- ciclo de atualização (a cada 5 s)
  async function ciclo() {
    var tarefas = [atualizarPerguntas()];
    if (estado.respondidas.length) tarefas.push(atualizarProgresso());
    if (estado.embarque) tarefas.push(atualizarViagem());
    if (estado.sentido) tarefas.push(atualizarOnibus());
    if (estado.stopId && !estado.embarque) tarefas.push(atualizarPrevisao());
    if (estado.agenda.length) tarefas.push(atualizarAvisosAgenda());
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
    // Sem ponto escolhido, a seção "ver linha" fica aberta para a escolha; com ponto, fechada.
    alternarLinha(!estado.stopId);
    renderTitulo();
    await ciclo();
    aCada(MS_CICLO, ciclo);
    aCada(MS_AVISOS, atualizarRecados);
  });
})();
