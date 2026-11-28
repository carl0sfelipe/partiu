/* Partiu — cabine do motorista (motorista.html), estilo navegador.
 * Mapa com a rota da linha, o ônibus e os pontos à frente; cada ponto mostra QUANTAS pessoas esperam
 * (nunca quem), com ♿ e 👶. Instrução de cima = próximo ponto. Com chuva no cenário, áreas de risco
 * e o alerta de possível alagamento aparecem no caminho.
 * Escolha do ônibus: ?v=ID, ou linha + veículo na folha de baixo. Sem nada escolhido, segue o
 * ônibus que vai chegar primeiro no ponto que o passageiro escolheu (mesmo navegador) — é o que faz
 * o palco da home mostrar a mesma história nas três telas.
 */
(function () {
  'use strict';
  var P = window.Partiu;
  var api = P.api, consulta = P.consulta, aCada = P.aCada, esc = P.esc, status = P.status;
  var Relogio = P.Relogio, horaRio = P.horaRio, plural = P.plural, Chuva = P.Chuva, lerJSON = P.lerJSON;
  var $ = function (s) { return document.querySelector(s); };

  var ACESS = { rampa: { ic: '♿', nome: 'precisa de rampa' }, carrinho: { ic: '👶', nome: 'com carrinho de bebê' } };
  var params = new URLSearchParams(window.location.search);
  var el = {
    mapa: $('#nav-mapa'), dist: $('#nav-dist'), ponto: $('#nav-ponto'), espera: $('#nav-espera'), n: $('#nav-n'), nLbl: $('#nav-n-lbl'),
    acess: $('#nav-acess'), alerta: $('#nav-alerta'), recado: $('#nav-recado'),
    linha: $('#nav-linha'), veiculo: $('#nav-veiculo'), id: $('#nav-id'), servico: $('#nav-servico'),
    min: $('#nav-min'), lotacao: $('#nav-lotacao'), hora: $('#nav-hora'), total: $('#nav-total'), lista: $('#nav-lista'), st: status($('#status-motorista'))
  };
  var estado = {
    id: (params.get('v') || '').trim(), fixo: !!params.get('v'), servico: null,
    linha: null, desenhada: null, areas: [], seguindo: false
  };

  // ---------------------------------------------------------------- mapa
  var mapa = null, camadas = { rota: null, pontos: null, onibus: null, areas: null };
  function iniciarMapa() {
    if (!window.L) { el.mapa.textContent = 'Mapa indisponível (sem conexão com o CDN).'; return; }
    mapa = L.map(el.mapa, { zoomControl: false, attributionControl: true }).setView([-22.9, -43.3], 13);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19, className: 'nav-tiles', attribution: '© OpenStreetMap'
    }).addTo(mapa);
    camadas.pontos = L.layerGroup().addTo(mapa);
    camadas.areas = L.layerGroup().addTo(mapa);
  }
  function desenharRota(sentido) {
    if (!mapa || !sentido || estado.desenhada === sentido.shape_id) return;
    estado.desenhada = sentido.shape_id;
    if (camadas.rota) mapa.removeLayer(camadas.rota);
    camadas.rota = L.polyline(sentido.tracado || [], { color: '#DDF45B', weight: 6, opacity: 0.85 }).addTo(mapa);
  }
  function iconePonto(n, ac, proximo) {
    var cls = 'nav-pin' + (n ? ' tem' : '') + (proximo ? ' proximo' : '');
    return L.divIcon({ className: '', iconSize: null,
      html: '<span class="' + cls + '">' + (n ? n : '') + (ac ? '<i>' + ac + '</i>' : '') + '</span>' });
  }
  function desenharPontos(pts, coords) {
    if (!mapa) return;
    camadas.pontos.clearLayers();
    pts.forEach(function (p, i) {
      var c = coords[p.stop_id]; if (!c) return;
      var ac = acessLista(p.acessibilidade).map(function (a) { return a.ic; }).join('');
      L.marker(c, { icon: iconePonto(p.esperando || 0, ac, i === 0), keyboard: false })
        .bindTooltip(esc(p.nome) + ' · ' + (p.esperando || 0) + ' esperando', { direction: 'top', offset: [0, -10] })
        .addTo(camadas.pontos);
    });
  }
  // Mapa "sempre para frente" (como navegador): gira o mapa pelo rumo do ônibus e o mantém no centro.
  var ultimaPos = null, rumo = 0;
  function girar(lat, lon) {
    if (ultimaPos && (ultimaPos[0] !== lat || ultimaPos[1] !== lon)) {
      var dy = lat - ultimaPos[0], dx = (lon - ultimaPos[1]) * Math.cos(lat * Math.PI / 180);
      if (Math.sqrt(dx * dx + dy * dy) * 111000 > 8) rumo = Math.atan2(dx, dy) * 180 / Math.PI;   // graus a partir do norte
    }
    ultimaPos = [lat, lon];
    el.mapa.style.setProperty('--rot', (-rumo).toFixed(1) + 'deg');
  }
  function moverOnibus(lat, lon) {
    if (!mapa || lat == null) return;
    girar(lat, lon);
    var ic = L.divIcon({ className: '', iconSize: null, html: '<span class="nav-bus" aria-hidden="true">▲</span>' });
    if (!camadas.onibus) camadas.onibus = L.marker([lat, lon], { icon: ic, zIndexOffset: 1000 }).addTo(mapa);
    else camadas.onibus.setLatLng([lat, lon]);
    mapa.setView([lat, lon], Math.max(mapa.getZoom(), 16), { animate: true });
  }
  function desenharAreas() {
    if (!mapa) return;
    camadas.areas.clearLayers();
    if (!Chuva.mm()) return;
    estado.areas.forEach(function (a) {
      L.circle([a.lat, a.lon], { radius: a.raio_m, color: '#FF7A59', weight: 2, fillColor: '#FF7A59', fillOpacity: 0.18 })
        .bindTooltip('Área de risco de alagamento · ' + esc(a.nome)).addTo(camadas.areas);
    });
  }

  // ---------------------------------------------------------------- utilidades
  function acessLista(l) { return (Array.isArray(l) ? l : []).map(function (a) { return ACESS[a]; }).filter(Boolean); }
  function minTexto(chegada, t) {
    if (chegada == null || isNaN(chegada)) return '—';
    var m = Math.round((chegada - t) / 60);
    return m <= 0 ? 'chegando' : m + ' min';
  }
  function distM(a, b, c, d) {
    var R = 6371000, r = Math.PI / 180, x = (d - b) * r * Math.cos((a + c) / 2 * r), y = (c - a) * r;
    return Math.sqrt(x * x + y * y) * R;
  }

  // ---------------------------------------------------------------- escolha do ônibus
  async function carregarLinhas() {
    var linhas = await api('/api/linhas');
    el.linha.innerHTML = '<option value="">Linha…</option>' + linhas.map(function (l) {
      return '<option value="' + esc(l.servico) + '">' + esc(l.servico) + ' · ' + esc((l.destinos || []).join(' / ')) + '</option>';
    }).join('');
  }
  async function carregarVeiculos(servico) {
    if (!servico) { el.veiculo.innerHTML = '<option value="">Ônibus…</option>'; return []; }
    var vs = await api(consulta('/api/linhas/' + encodeURIComponent(servico) + '/veiculos', { t: Relogio.t() }));
    el.veiculo.innerHTML = '<option value="">Ônibus…</option>' + vs.map(function (v) {
      return '<option value="' + esc(v.id_veiculo) + '">' + esc(v.id_veiculo) + ' → ' + esc(v.destino || '') + '</option>';
    }).join('');
    if (estado.id) el.veiculo.value = estado.id;
    return vs;
  }
  async function garantirLinha(servico) {
    if (estado.linha && estado.linha.servico === servico) return;
    estado.linha = await api('/api/linhas/' + encodeURIComponent(servico));
    estado.desenhada = null;
  }
  // Sem ônibus escolhido: segue o próximo a chegar no ponto que o passageiro marcou.
  async function seguirPassageiro() {
    var sel = lerJSON('partiu.selecao', null);
    if (!sel || !sel.servico || !sel.stop_id) return false;
    var d = await api(consulta('/api/previsao', { servico: sel.servico, stop_id: sel.stop_id, t: Relogio.t() }));
    var prox = (d.proximos || [])[0];
    if (!prox) return false;
    estado.id = prox.id_veiculo; estado.seguindo = true;
    el.linha.value = sel.servico;
    await carregarVeiculos(sel.servico);
    return true;
  }

  // ---------------------------------------------------------------- ciclo
  async function atualizar() {
    if (!estado.id && !estado.fixo) {
      try { await seguirPassageiro(); } catch (e) { console.error(e); }
    }
    if (!estado.id) {
      el.ponto.textContent = 'Escolha a linha e o ônibus';
      el.dist.textContent = 'cabine';
      return;
    }
    var t = Relogio.t();
    var d;
    try {
      d = await api(consulta('/api/motorista/' + encodeURIComponent(estado.id), { t: t }));
    } catch (e) {
      if (estado.seguindo) { estado.id = ''; return; }   // o ônibus seguido saiu do replay: escolhe outro
      el.ponto.textContent = 'Veículo sem posição neste horário';
      el.dist.textContent = estado.id;
      el.st.erro(e.message);
      return;
    }
    el.st.ok();
    estado.servico = d.servico;
    var pts = d.proximos_pontos || [];
    // O ônibus seguido já passou do ponto do passageiro: no próximo ciclo pega o seguinte.
    var sel = lerJSON('partiu.selecao', null);
    if (estado.seguindo && sel && !pts.some(function (p) { return p.stop_id === sel.stop_id; })) estado.id = '';

    await garantirLinha(d.servico);
    var coords = {}, sentido = null;
    (estado.linha.sentidos || []).forEach(function (s) {
      var tem = pts.length && s.pontos.some(function (p) { return p.stop_id === pts[0].stop_id; });
      if (tem && !sentido) sentido = s;
      s.pontos.forEach(function (p) { coords[p.stop_id] = [p.lat, p.lon]; });
    });
    desenharRota(sentido || (estado.linha.sentidos || [])[0]);
    desenharPontos(pts, coords);

    // posição do ônibus: vem da lista de veículos da linha
    var pos = null;
    try {
      var vs = await api(consulta('/api/linhas/' + encodeURIComponent(d.servico) + '/veiculos', { t: t }));
      pos = vs.filter(function (v) { return v.id_veiculo === d.id_veiculo; })[0] || null;
    } catch (e) { console.error(e); }
    if (pos) moverOnibus(pos.lat, pos.lon);

    render(d, pts, t);
    alertaChuva(pos, d);
  }

  function render(d, pts, t) {
    var p = pts[0];
    el.id.textContent = d.id_veiculo;
    el.servico.textContent = 'linha ' + d.servico + (estado.seguindo ? ' · indo ao seu ponto' : '');
    if (p) {
      var n = p.esperando || 0, ac = acessLista(p.acessibilidade);
      el.dist.textContent = 'próximo ponto · ' + minTexto(p.chegada, t);
      el.ponto.textContent = p.nome;
      el.espera.hidden = false;
      el.espera.classList.toggle('zero', n === 0);
      el.n.textContent = n;
      el.nLbl.textContent = n === 1 ? 'esperando' : 'esperando';
      el.acess.innerHTML = ac.map(function (a) { return '<span>' + a.ic + ' ' + esc(a.nome) + '</span>'; }).join('');
      el.min.textContent = minTexto(p.chegada, t);
      el.hora.textContent = p.chegada ? horaRio(p.chegada) : '—';
      document.title = 'Partiu — cabine ' + d.id_veiculo + ' · ' + n + ' esperando';
    } else {
      el.ponto.textContent = 'Fim do trajeto';
      el.espera.hidden = true;
      el.acess.innerHTML = '';
    }
    if (d.a_bordo_estimado != null) {
      var pct = d.lotacao_pct || 0;
      el.lotacao.className = 'nav-lotacao' + (pct >= 85 ? ' cheio' : pct >= 60 ? ' medio' : '');
      el.lotacao.innerHTML = '<i style="width:' + pct + '%"></i><b>' + d.a_bordo_estimado + '</b> a bordo · ' + pct + '% <small>Jaé</small>';
    }
    var total = pts.reduce(function (s, x) { return s + (x.esperando || 0); }, 0);
    el.total.textContent = total;
    el.lista.innerHTML = pts.slice(0, 8).map(function (x, i) {
      var n = x.esperando || 0, ac = acessLista(x.acessibilidade).map(function (a) { return a.ic; }).join('');
      return '<li class="' + (i === 0 ? 'proximo' : '') + '"><span class="nl-min">' + minTexto(x.chegada, t) + '</span>' +
        '<span class="nl-nome">' + esc(x.nome) + '</span><span class="nl-ac">' + ac + '</span>' +
        '<span class="nl-n' + (n ? '' : ' zero') + '">' + n + '</span></li>';
    }).join('') || '<li class="vazio">Nenhum ponto à frente.</li>';
  }

  async function alertaChuva(pos, d) {
    var mm = Chuva.mm();
    desenharAreas();
    if (!mm || !pos) { el.alerta.hidden = true; return; }
    var perto = estado.areas.map(function (a) { return { a: a, m: distM(pos.lat, pos.lon, a.lat, a.lon) }; })
      .sort(function (x, y) { return x.m - y.m; })[0];
    var texto = '';
    try {
      var evs = await api(consulta('/api/eventos', { t: Relogio.t(), chuva_mm: mm }));
      var meu = (evs || []).filter(function (e) { return e.tipo === 'possivel_alagamento' && e.id_veiculo === d.id_veiculo; })[0];
      if (meu) texto = '⚠ Possível alagamento no seu trecho. ' + meu.descricao;
    } catch (e) { console.error(e); }
    if (!texto && perto && perto.m < 4000) {
      texto = '🌧 Chuva ' + mm + ' mm/h (cenário). Área de risco ' + perto.a.nome + ' a ' + (perto.m / 1000).toFixed(1) + ' km. Reduza e avalie o trecho.';
    }
    el.alerta.hidden = !texto;
    el.alerta.textContent = texto;
  }

  async function recados() {
    if (!estado.servico) return;
    try {
      var l = await api(consulta('/api/avisos', { servico: estado.servico, t: Relogio.t() }));
      el.recado.hidden = !l.length;
      el.recado.innerHTML = l.slice(0, 1).map(function (a) { return '<b>Operação:</b> ' + esc(a.texto); }).join('');
    } catch (e) { console.error(e); }
  }

  // ---------------------------------------------------------------- eventos
  el.linha.addEventListener('change', function () {
    estado.fixo = true; estado.seguindo = false; estado.id = '';
    carregarVeiculos(el.linha.value).catch(function (e) { el.st.erro(e.message); });
  });
  el.veiculo.addEventListener('change', function () {
    estado.fixo = true; estado.seguindo = false; estado.id = el.veiculo.value;
    if (camadas.onibus && mapa) { mapa.removeLayer(camadas.onibus); camadas.onibus = null; }
    atualizar();
  });
  Chuva.aoMudar(function () { atualizar(); });

  P.iniciarPagina(async function () {
    iniciarMapa();
    try { await carregarLinhas(); } catch (e) { el.st.erro(e.message); }
    try { estado.areas = (await api('/api/chuva')).areas || []; } catch (e) { console.error(e); }
    if (estado.id) {
      try {
        var d = await api(consulta('/api/motorista/' + encodeURIComponent(estado.id), { t: Relogio.t() }));
        el.linha.value = d.servico; await carregarVeiculos(d.servico);
      } catch (e) { /* sem posição agora: atualizar() mostra o aviso */ }
    }
    aCada(5000, atualizar);
    aCada(10000, recados);
    var tm = null;
    Relogio.aoMudar(function () { clearTimeout(tm); tm = setTimeout(atualizar, 300); });
  });
})();
