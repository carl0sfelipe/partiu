/* Partiu — código comum às três páginas (passageiro, motorista, CCO).
 * Relógio simulado, sessão, chamadas à API e utilidades de tela.
 * JavaScript puro, carregado como script clássico: <script src="/static/app.js"></script>
 */
(function () {
  'use strict';

  // ---------------------------------------------------------------- modo embutido (palco da home)
  // Dentro do palco (index.html) cada tela vem num iframe com ?embed=1: sem pôster, sem dock, sem 1×/10×/30×.
  const EMBED = new URLSearchParams(window.location.search).get('embed') === '1';
  if (EMBED) document.documentElement.classList.add('embed');

  // ---------------------------------------------------------------- armazenamento
  // Strings vão cruas; objetos vão como JSON. Tudo em try/catch: storage pode estar bloqueado.
  function lerTexto(chave, padrao) {
    try { const v = localStorage.getItem(chave); return v === null ? padrao : v; } catch (e) { return padrao; }
  }
  function guardarTexto(chave, valor) {
    try { localStorage.setItem(chave, valor); } catch (e) { /* sem storage: segue sem persistir */ }
  }
  function lerJSON(chave, padrao) {
    try { const v = localStorage.getItem(chave); return v === null ? padrao : JSON.parse(v); } catch (e) { return padrao; }
  }
  function guardarJSON(chave, valor) {
    try { localStorage.setItem(chave, JSON.stringify(valor)); } catch (e) { /* idem */ }
  }

  // ---------------------------------------------------------------- sessão
  // UUID gerado na primeira visita e guardado no localStorage; vai em todo request que pede `sessao`.
  const CHAVE_SESSAO = 'partiu.sessao';
  function uuid() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
    const b = new Uint8Array(16);
    if (window.crypto && typeof window.crypto.getRandomValues === 'function') window.crypto.getRandomValues(b);
    else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
    b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
    const h = Array.prototype.map.call(b, function (x) { return x.toString(16).padStart(2, '0'); }).join('');
    return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20);
  }
  let sessao = lerTexto(CHAVE_SESSAO, '');
  if (!sessao) { sessao = uuid(); guardarTexto(CHAVE_SESSAO, sessao); }

  // ---------------------------------------------------------------- relógio simulado
  // O que fica guardado é uma ÂNCORA: instante simulado `t0` (epoch s) no instante real `r0` (epoch ms),
  // com a velocidade `vel`. Todas as abas calculam "agora" a partir da mesma âncora, então ficam no
  // mesmo horário sem precisar se falar. Mudar a velocidade ou reiniciar só reescreve a âncora.
  const CHAVE_RELOGIO = 'partiu.relogio';
  const VELOCIDADES = [1, 10, 30];
  const Relogio = {
    cfg: null,        // {dia, inicio, fim, fuso, aviso} vindos de GET /api/relogio
    estado: null,     // {t0, r0, vel, inicio}
    _ouvintes: [],

    async iniciar() {
      this.cfg = await api('/api/relogio');
      const e = lerJSON(CHAVE_RELOGIO, null);
      const valido = !!(e && typeof e.t0 === 'number' && typeof e.r0 === 'number' &&
                        (VELOCIDADES.indexOf(e.vel) >= 0 || e.vel === 0) && e.inicio === this.cfg.inicio);
      this.estado = valido ? e : { t0: this.cfg.inicio, r0: Date.now(), vel: 1, inicio: this.cfg.inicio };
      if (!valido) this._gravar();
      else if (this.encerrado() && Date.now() - this.instanteRealDoFim() > 30 * 60 * 1000) {
        // Um replay que terminou há mais de meia hora (tempo real) recomeça do início na próxima visita.
        this.reiniciar();
      }
      return this;
    },
    _gravar() { guardarJSON(CHAVE_RELOGIO, this.estado); },

    // Instante simulado agora, em epoch segundos. Passou de `fim`, para.
    agora() {
      if (!this.cfg) return Date.now() / 1000;
      if (!this.estado) return this.cfg.inicio;
      return Math.min(this.estado.t0 + (Date.now() - this.estado.r0) / 1000 * this.estado.vel, this.cfg.fim);
    },
    // O `t` que vai em toda URL que depende do tempo.
    t() { return Math.floor(this.agora()); },
    encerrado() { return !!(this.cfg && this.estado && this.agora() >= this.cfg.fim - 0.001); },
    velocidade() { return this.estado ? this.estado.vel : 1; },
    // Instante real (ms) em que o replay chegou (ou vai chegar) ao fim.
    instanteRealDoFim() { return this.estado.r0 + (this.cfg.fim - this.estado.t0) / this.estado.vel * 1000; },
    proporcao() {
      if (!this.cfg) return 0;
      return Math.max(0, Math.min(1, (this.agora() - this.cfg.inicio) / (this.cfg.fim - this.cfg.inicio)));
    },
    definirVelocidade(vel) {
      if (!this.cfg || VELOCIDADES.indexOf(vel) < 0) return;
      this.estado = { t0: this.agora(), r0: Date.now(), vel: vel, inicio: this.cfg.inicio };
      this._gravar(); this.avisar();
    },
    // Pula o relógio para um instante simulado (epoch s), já na velocidade `vel`. A mesma âncora vale para as abas.
    irPara(tSeg, vel) {
      if (!this.cfg || VELOCIDADES.indexOf(vel) < 0) return;
      const t = Math.max(this.cfg.inicio, Math.min(this.cfg.fim, tSeg));
      this.estado = { t0: t, r0: Date.now(), vel: vel, inicio: this.cfg.inicio };
      this._gravar(); this.avisar();
    },
    // Pausa da demo: congela o relógio (velocidade 0) e guarda a velocidade para retomar.
    congelar() {
      if (!this.cfg || !this.estado || this.estado.vel === 0) return;
      this._velAntes = this.estado.vel;
      this.estado = { t0: this.agora(), r0: Date.now(), vel: 0, inicio: this.cfg.inicio };
      this._gravar(); this.avisar();
    },
    descongelar() {
      if (!this.estado || this.estado.vel !== 0) return;
      this.estado = { t0: this.agora(), r0: Date.now(), vel: this._velAntes || 1, inicio: this.cfg.inicio };
      this._gravar(); this.avisar();
    },
    reiniciar() {
      if (!this.cfg) return;
      this.estado = { t0: this.cfg.inicio, r0: Date.now(), vel: this.velocidade(), inicio: this.cfg.inicio };
      this._gravar(); this.avisar();
    },
    aoMudar(fn) { this._ouvintes.push(fn); },
    avisar() { this._ouvintes.forEach(function (fn) { try { fn(); } catch (e) { console.error(e); } }); }
  };
  // Outra aba mudou a velocidade ou reiniciou: adota a âncora nova.
  window.addEventListener('storage', function (ev) {
    if (ev.key !== CHAVE_RELOGIO) return;
    const e = lerJSON(CHAVE_RELOGIO, null);
    if (e && typeof e.t0 === 'number') { Relogio.estado = e; Relogio.avisar(); }
  });

  // ---------------------------------------------------------------- cenário de chuva (simulado)
  // O sábado do replay foi seco. A chuva é um cenário escolhido no palco (mm/h), compartilhado entre as telas.
  const CHAVE_CHUVA = 'partiu.chuva';
  const Chuva = {
    _ouvintes: [],
    mm() { const v = Number(lerTexto(CHAVE_CHUVA, '0')); return isFinite(v) && v > 0 ? v : 0; },
    definir(mm) { guardarTexto(CHAVE_CHUVA, String(mm || 0)); this.avisar(); },
    aoMudar(fn) { this._ouvintes.push(fn); },
    avisar() { this._ouvintes.forEach(function (fn) { try { fn(); } catch (e) { console.error(e); } }); }
  };
  window.addEventListener('storage', function (ev) { if (ev.key === CHAVE_CHUVA) Chuva.avisar(); });

  // ---------------------------------------------------------------- horas (sempre hora do Rio)
  function horaRio(tSeg, opcoes) {
    const fuso = (Relogio.cfg && Relogio.cfg.fuso) || 'America/Sao_Paulo';
    const base = { hour: '2-digit', minute: '2-digit' };
    const o = Object.assign({}, base, opcoes || {});
    const d = new Date(tSeg * 1000);
    try {
      return d.toLocaleTimeString('pt-BR', Object.assign({ timeZone: fuso }, o));
    } catch (e) {
      // Fuso desconhecido neste navegador: USA UTC-3 na mão (o Brasil não tem horário de verão).
      const u = new Date(d.getTime() - 3 * 3600 * 1000);
      const hh = String(u.getUTCHours()).padStart(2, '0'), mm = String(u.getUTCMinutes()).padStart(2, '0');
      const ss = String(u.getUTCSeconds()).padStart(2, '0');
      return o.second ? hh + ':' + mm + ':' + ss : hh + ':' + mm;
    }
  }
  // ISO vindo do servidor ("2026-11-21T13:20:30Z") → "10:20".
  function horaIso(iso, opcoes) {
    const ms = Date.parse(iso);
    return isNaN(ms) ? String(iso || '') : horaRio(ms / 1000, opcoes);
  }

  // ---------------------------------------------------------------- chamadas à API
  function consulta(caminho, params) {
    const p = new URLSearchParams();
    Object.keys(params || {}).forEach(function (k) {
      const v = params[k];
      if (v !== null && v !== undefined && v !== '') p.set(k, v);
    });
    const s = p.toString();
    return s ? caminho + '?' + s : caminho;
  }

  function mensagemDeErro(status, dados) {
    let det = dados && typeof dados === 'object' && dados.detail !== undefined ? dados.detail
            : typeof dados === 'string' ? dados : '';
    if (Array.isArray(det)) {
      det = det.map(function (x) { return x && x.msg ? x.msg : String(x); }).join('; ');
    }
    if (typeof det === 'string' && det.trim()) return det.replace(/\s+/g, ' ').slice(0, 160);
    const tabela = { 400: 'Pedido inválido', 404: 'Não encontrado', 500: 'Erro interno no servidor',
                     502: 'Servidor fora do ar', 503: 'Servidor ocupado, tente de novo' };
    return tabela[status] || ('Erro ' + status + ' ao falar com o servidor');
  }

  // fetch com JSON, timeout e mensagem de erro curta em português. Lança Error(mensagem) quando falha.
  async function api(caminho, opcoes) {
    const o = Object.assign({ metodo: 'GET', corpo: null, tempoMaximo: 30000 }, opcoes || {});
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const temporizador = ctl ? setTimeout(function () { ctl.abort(); }, o.tempoMaximo) : null;
    try {
      const temCorpo = o.corpo !== null && o.corpo !== undefined;
      const r = await fetch(caminho, {
        method: o.metodo,
        headers: temCorpo ? { 'Content-Type': 'application/json' } : {},
        body: temCorpo ? JSON.stringify(o.corpo) : undefined,
        signal: ctl ? ctl.signal : undefined
      });
      const texto = await r.text();
      let dados = null;
      if (texto) { try { dados = JSON.parse(texto); } catch (e) { dados = texto; } }
      if (!r.ok) throw new Error(mensagemDeErro(r.status, dados));
      return dados;
    } catch (e) {
      if (e && e.name === 'AbortError') throw new Error('O servidor demorou para responder');
      if (e instanceof TypeError) throw new Error('Sem conexão com o servidor');
      throw e;
    } finally {
      if (temporizador) clearTimeout(temporizador);
    }
  }

  // Roda `funcao` e, quando ela terminar, agenda a próxima em `ms`. Nunca sobrepõe chamadas
  // (o servidor é lento às vezes) e nunca deixa a página quebrar: o erro vai para `aoErro`.
  function aCada(ms, funcao, aoErro) {
    let parado = false;
    async function ciclo() {
      if (parado) return;
      try { await funcao(); } catch (e) { console.error(e); if (aoErro) { try { aoErro(e); } catch (e2) { /* ignora */ } } }
      if (!parado) setTimeout(ciclo, ms);
    }
    ciclo();
    return function () { parado = true; };
  }

  // ---------------------------------------------------------------- utilidades de tela
  function esc(s) {
    return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function plural(n, singular, varios) { return n === 1 ? singular : varios; }
  // Área de status curta: mostra o erro enquanto dá errado e limpa sozinha quando volta a funcionar.
  function status(el) {
    return {
      ok: function () { if (el) { el.textContent = ''; el.classList.remove('erro'); } },
      erro: function (msg) { if (el) { el.textContent = msg; el.classList.add('erro'); } }
    };
  }

  // ---------------------------------------------------------------- topo comum (selo + 1x/10x/30x)
  // Markup, igual nas três páginas:
  //   <button data-vel="1|10|30">, <button data-reiniciar>, <span data-hora>, <div data-progresso>, <span data-fim>
  function montarTopo() {
    const horas = document.querySelectorAll('[data-hora]');
    const barras = document.querySelectorAll('[data-progresso]');
    const botoesVel = Array.prototype.slice.call(document.querySelectorAll('[data-vel]'));
    const fins = document.querySelectorAll('[data-fim]');
    const btnReiniciar = document.querySelector('[data-reiniciar]');
    let jaEstavaNoFim = null;

    function pintarBotoes() {
      const v = Relogio.velocidade();
      botoesVel.forEach(function (b) {
        const ativo = Number(b.getAttribute('data-vel')) === v;
        b.classList.toggle('ativo', ativo);
        b.setAttribute('aria-pressed', ativo ? 'true' : 'false');
      });
      // O ponto do selo pulsa enquanto o replay corre e para quando chega ao fim.
      const rodando = !Relogio.encerrado();
      document.querySelectorAll('[data-sim-dot]').forEach(function (el) { el.classList.toggle('is-playing', rodando); });
      const fim = Relogio.encerrado();
      if (fim !== jaEstavaNoFim) {
        jaEstavaNoFim = fim;
        fins.forEach(function (el) { el.hidden = !fim; });
      }
    }
    function tique() {
      const h = horaRio(Relogio.agora());
      horas.forEach(function (el) { if (el.textContent !== h) el.textContent = h; });
      barras.forEach(function (el) { el.style.width = (Relogio.proporcao() * 100).toFixed(2) + '%'; });
    }
    botoesVel.forEach(function (b) {
      b.addEventListener('click', function () { Relogio.definirVelocidade(Number(b.getAttribute('data-vel'))); });
    });
    if (btnReiniciar) btnReiniciar.addEventListener('click', function () { Relogio.reiniciar(); });
    Relogio.aoMudar(function () { pintarBotoes(); tique(); });
    setInterval(function () { tique(); pintarBotoes(); }, 500);
    pintarBotoes(); tique();
  }

  // ---------------------------------------------------------------- toast
  // Recado curto que aparece acima do dock e some sozinho. Procura #toast na página.
  let toastTempo = null;
  function toast(mensagem, ms) {
    const el = document.getElementById('toast');
    if (!el || !mensagem) return;
    el.textContent = mensagem;
    el.classList.add('is-on');
    clearTimeout(toastTempo);
    toastTempo = setTimeout(function () { el.classList.remove('is-on'); }, ms || 3800);
  }

  // ---------------------------------------------------------------- boot das páginas
  // Espera o relógio (com retry, avisando o usuário), monta o topo e só então chama o corpo da página.
  async function iniciarPagina(corpo) {
    const avisoEl = document.querySelector('[data-status-global]');
    for (;;) {
      try { await Relogio.iniciar(); break; } catch (e) {
        if (avisoEl) { avisoEl.textContent = (e.message || 'Sem conexão com o servidor') + '. Tentando de novo…'; avisoEl.hidden = false; }
        await new Promise(function (r) { setTimeout(r, 2000); });
      }
    }
    if (avisoEl) { avisoEl.hidden = true; avisoEl.textContent = ''; }
    montarTopo();
    // No palco, links para outras telas abrem a página inteira, não dentro do iframe.
    if (EMBED) document.querySelectorAll('a[href^="/"]').forEach(function (a) { a.setAttribute('target', '_parent'); });
    try { await corpo(); } catch (e) { console.error(e); }
  }

  window.Partiu = {
    api: api, consulta: consulta, aCada: aCada, esc: esc, status: status, plural: plural,
    horaRio: horaRio, horaIso: horaIso, Relogio: Relogio, sessao: sessao,
    lerTexto: lerTexto, guardarTexto: guardarTexto, lerJSON: lerJSON, guardarJSON: guardarJSON,
    montarTopo: montarTopo, iniciarPagina: iniciarPagina, toast: toast,
    Chuva: Chuva, embed: EMBED
  };
})();
