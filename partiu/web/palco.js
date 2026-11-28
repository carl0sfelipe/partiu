/* Partiu — palco da home: passageiro, motorista e CCO lado a lado, no mesmo relógio e no mesmo cenário de chuva.
 * Também roda a "demo guiada": um clique leva as três telas pela história inteira, com legendas curtas. */
(function () {
  'use strict';
  var P = window.Partiu;
  var api = P.api, consulta = P.consulta, esc = P.esc;
  var Relogio = P.Relogio, Chuva = P.Chuva;
  var botoes = Array.prototype.slice.call(document.querySelectorAll('[data-chuva]'));
  var $ = function (s) { return document.querySelector(s); };
  function pintar() {
    var mm = Chuva.mm();
    botoes.forEach(function (b) {
      var on = Number(b.getAttribute('data-chuva')) === mm;
      b.classList.toggle('ativo', on); b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }
  botoes.forEach(function (b) { b.addEventListener('click', function () { Chuva.definir(Number(b.getAttribute('data-chuva'))); }); });
  Chuva.aoMudar(pintar);
  // Tela estreita: abas.
  document.querySelector('.palco-abas').addEventListener('click', function (ev) {
    var b = ev.target.closest('[data-aba]'); if (!b) return;
    trocarAba(b.getAttribute('data-aba'));
  });
  function trocarAba(aba) {
    document.querySelectorAll('[data-aba]').forEach(function (x) { x.classList.toggle('ativo', x.getAttribute('data-aba') === aba); });
    document.querySelectorAll('[data-col]').forEach(function (c) { c.classList.toggle('ativo', c.getAttribute('data-col') === aba); });
  }

  // ---------------------------------------------------------------- demo guiada
  // A história acontece na linha 388, num ponto perto de Acari. O relógio começa pouco antes de um ônibus
  // chegar (dá tempo do "Tô aqui"); o ônibus seguinte entra na área de risco de Acari quando a chuva forte liga.
  var DEMO = {
    servico: '388', shape_id: 'gaaz', stop_id: 'zxpw',
    inicio_min: 18,      // minutos depois do início do replay (10:38 no Rio)
    chuva_min: 25.5,     // liga a chuva forte a partir daqui (o próximo ônibus já está em Acari)
    limite_min: 36,      // até aqui a demo espera o alerta de alagamento
    passos: 7
  };
  var TOTAL = DEMO.passos;
  var pagina = $('.palco-pagina');
  var botao = $('[data-demo]');
  var barra = $('[data-demo-barra]');
  var elN = $('[data-demo-n]'), elTexto = $('[data-demo-texto]');
  var demo = { token: 0, rodando: false };   // token muda a cada início/pular: os passos antigos se encerram sozinhos

  function tela(nome) { return document.querySelector('[data-tela="' + nome + '"]'); }
  function doc(nome) { try { return tela(nome).contentDocument; } catch (e) { return null; } }
  function ativo(tk) { return demo.rodando && demo.token === tk; }
  function pausa(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  // Espera `condicao` devolver algo, consultando a cada `passo` ms. Devolve null se estourar o tempo.
  async function esperar(tk, condicao, msMax, passo) {
    var fim = Date.now() + msMax;
    while (ativo(tk) && Date.now() < fim) {
      try { var v = await condicao(); if (v) return v; } catch (e) { /* tenta de novo */ }
      await pausa(passo || 400);
    }
    return null;
  }
  function foco(nome) {
    pagina.setAttribute('data-foco', nome);
    if (getComputedStyle($('.palco-abas')).display !== 'none') trocarAba(nome);
  }
  // Rola só o contêiner de dentro do iframe (scrollIntoView também rolaria a página do palco e escondia a barra da demo).
  function centralizar(el) {
    var c = el.parentElement;
    while (c && !(c.scrollHeight > c.clientHeight + 4 && /(auto|scroll)/.test(getComputedStyle(c).overflowY))) c = c.parentElement;
    if (!c) return;
    var r = el.getBoundingClientRect(), rc = c.getBoundingClientRect();
    c.scrollTo({ top: c.scrollTop + (r.top - rc.top) - (c.clientHeight - r.height) / 2, behavior: 'smooth' });
  }
  // Auto-scroll: leva a página até a tela do passo e, dentro dela, até o elemento onde a coisa acontece.
  function rolar(onde, seletor) {
    if (!seletor) return;
    var tentativas = 0;
    (function vai() {
      var d = doc(onde), el = null;
      if (d) seletor.split(',').some(function (s) { el = d.querySelector(s.trim()); return el && el.offsetParent !== null; });
      if (el) centralizar(el);
      if (++tentativas < 4) setTimeout(vai, 1200);   // o conteúdo é redesenhado a cada ciclo: insiste um pouco
    })();
  }
  // Antes de um toque: rola até o botão, acende um anel nele e espera o público ver.
  async function mostrarToque(onde, seletor, ms) {
    var d = doc(onde); if (!d) return;
    if (!d.getElementById('demo-alvo-css')) {
      var st = d.createElement('style'); st.id = 'demo-alvo-css';
      st.textContent = '.demo-alvo{outline:4px solid #F2674C!important;outline-offset:3px;border-radius:14px;animation:demoPulso 0.9s ease-in-out infinite}' +
        '@keyframes demoPulso{50%{outline-color:rgba(242,103,76,.25);outline-offset:8px}}';
      d.head.appendChild(st);
    }
    var el = d.querySelector(seletor);
    if (!el) return;
    centralizar(el);
    el.classList.add('demo-alvo');
    await pausa(ms || 2500);
    el.classList.remove('demo-alvo');
  }
  var ALVO = {
    1: ['passageiro', '#chegada'],
    2: ['passageiro', '#here-card'],
    3: ['motorista', null],
    4: ['passageiro', '#perguntas .q-card, #perguntas > *'],
    5: ['operacao', '.op-panel:not([hidden]) > *, .op-tabs'],
    6: ['motorista', null],
    7: ['operacao', '.op-panel:not([hidden]) > *']
  };
  function legenda(n, texto, onde) {
    elN.textContent = n + '/' + TOTAL;
    elTexto.innerHTML = texto;
    barra.hidden = false;
    foco(onde);
    var a = ALVO[n];
    if (a) rolar(a[0], a[1]);
  }
  function encerrar(rotulo) {
    demo.rodando = false;
    barra.hidden = true;
    pagina.removeAttribute('data-foco');
    botao.disabled = false;
    botao.textContent = rotulo;
  }
  // Olha alguns minutos à frente no replay (é uma simulação) para saber qual ônibus da linha vai receber
  // o alerta de alagamento. Serve só para a cabine seguir esse ônibus desde o começo da chuva.
  async function veiculoDoAlagamento(tBase) {
    for (var i = 0; i < 6; i++) {
      var evs = await api(consulta('/api/eventos', { t: tBase + 30 + i * 60, chuva_mm: 30, servico: DEMO.servico }));
      var e = (evs || []).filter(function (x) { return x.tipo === 'possivel_alagamento'; })[0];
      if (e) return e.id_veiculo;
    }
    return null;
  }
  // A cabine, sem ?v=, segue o ônibus que vai chegar no ponto do passageiro; com ?v=ID segue um ônibus fixo.
  var SRC_CABINE = '/static/motorista.html?embed=1';
  function recarregar(frame, src) { frame.setAttribute('src', src || frame.getAttribute('src')); }

  async function cancelarSinalAntigo() {
    var s = P.lerJSON('partiu.sinal', null);
    if (!s || typeof s.id !== 'number') return;
    try { await api(consulta('/api/sinais/' + s.id, { sessao: P.sessao }), { metodo: 'DELETE' }); } catch (e) { /* já tinha vencido */ }
    P.guardarJSON('partiu.sinal', null);
  }
  async function pontoDaDemo() {
    var linha = await api('/api/linhas/' + encodeURIComponent(DEMO.servico));
    var s = (linha.sentidos || []).filter(function (x) { return x.shape_id === DEMO.shape_id; })[0];
    var p = s && (s.pontos || []).filter(function (x) { return x.stop_id === DEMO.stop_id; })[0];
    return p ? p.nome : null;
  }
  // O primeiro alerta de alagamento da linha da demo no instante atual (com chuva forte).
  async function alagamentoDaLinha() {
    var t = Relogio.t();
    var evs = await api(consulta('/api/eventos', { t: t, chuva_mm: 30, servico: DEMO.servico }));
    return (evs || []).filter(function (e) { return e.tipo === 'possivel_alagamento'; })[0] || null;
  }

  async function clicarTogAqui(tk) {
    for (var i = 0; i < 4 && ativo(tk); i++) {
      var b = doc('passageiro').querySelector('[data-enviar]');
      if (!b) break;
      b.click();
      if (await esperar(tk, function () { return !doc('passageiro').querySelector('[data-enviar]'); }, 4000, 300)) return;
    }
  }

  async function rodarDemo() {
    var tk = ++demo.token;
    demo.rodando = true;
    botao.disabled = true;
    botao.textContent = 'demo rodando…';
    pagina.classList.add('palco-demo-on');
    var inicio = Relogio.cfg.inicio;
    try {
      // 1. linha e ponto escolhidos, relógio num instante em que um ônibus está a poucos minutos
      Chuva.definir(0);
      await cancelarSinalAntigo();
      if (!ativo(tk)) return;
      var nome = await pontoDaDemo();
      if (!nome) throw new Error('não achei o ponto da demo na linha ' + DEMO.servico);
      Relogio.irPara(inicio + DEMO.inicio_min * 60, 1);
      P.guardarJSON('partiu.selecao', { servico: DEMO.servico, shape_id: DEMO.shape_id, stop_id: DEMO.stop_id });
      recarregar(tela('motorista'), SRC_CABINE);
      recarregar(tela('passageiro'));
      legenda(1, 'Linha ' + esc(DEMO.servico) + ' · ponto <b>' + esc(nome) + '</b>. A previsão é uma <b>janela</b>, não um minuto exato.', 'passageiro');
      var pronto = await esperar(tk, function () { return doc('passageiro') && doc('passageiro').querySelector('[data-enviar]'); }, 60000);   // até 60 s: se o CDN do Leaflet demorar, a página espera
      if (!ativo(tk)) return;
      if (!pronto) throw new Error('o app de quem espera não carregou');
      await pausa(7000);

      // 2. tô aqui (o botão é redesenhado a cada atualização: procura de novo e confere que o sinal ficou ativo)
      if (!ativo(tk)) return;
      await mostrarToque('passageiro', '[data-enviar]', 3000);
      if (!ativo(tk)) return;
      await clicarTogAqui(tk);
      legenda(2, '<b>“Tô aqui”</b>: a cabine recebe só a contagem do ponto. <b>Nenhum dado pessoal.</b>', 'passageiro');
      await pausa(7000);

      // 3. acelera
      if (!ativo(tk)) return;
      Relogio.definirVelocidade(10);
      legenda(3, 'Relógio a <b>10×</b>. A cabine segue o ônibus que vem até você.', 'motorista');

      // 4. o ônibus passa: o app consulta a IA e a pergunta aparece
      var pergunta = await esperar(tk, async function () {
        var l = await api(consulta('/api/perguntas', { sessao: P.sessao, t: Relogio.t() }));
        return Array.isArray(l) && l.length ? l : null;
      }, 45000, 1000);
      if (!ativo(tk)) return;
      Relogio.definirVelocidade(1);
      if (!pergunta) {
        // A pergunta demorou (IA lenta ou o ônibus parou de fato): segue pelo Jaé, que confirma o embarque sem perguntar.
        legenda(4, 'O ônibus chegou. Você entra e <b>paga com Jaé</b>: o toque confirma que ele parou e tira seu sinal da cabine, <b>sem perguntar nada</b>.', 'passageiro');
        await mostrarToque('passageiro', '[data-jae]', 3000);
        if (!ativo(tk)) return;
        var jae = doc('passageiro') && doc('passageiro').querySelector('[data-jae]');
        if (jae) jae.click();
        await pausa(7000);
        if (!ativo(tk)) return;
        legenda(5, 'No monitor, <b>“O que o cartão diz”</b>: embarques, espera real e lotação. Um humano segue decidindo os alertas.', 'operacao');
        await pausa(12000);
      } else {
      legenda(4, 'O ônibus passou. O <b>GPS não sabe</b> se parou: a IA pergunta só a quem esperava. (em 8 s a demo responde por você)', 'passageiro');
      await esperar(tk, function () { return doc('passageiro') && doc('passageiro').querySelector('[data-responder]'); }, 20000);
      await pausa(8000);

      // 5. resposta → triagem → decisão humana
      if (!ativo(tk)) return;
      await mostrarToque('passageiro', '[data-responder][data-texto^="Passou direto"]', 2500);
      if (!ativo(tk)) return;
      var responder = doc('passageiro').querySelector('[data-responder][data-texto^="Passou direto"]');
      if (responder) responder.click();
      legenda(5, 'A resposta vai para a triagem. No monitor, um <b>humano</b> aceita, ajusta ou rejeita: só o aceito vira aviso.', 'operacao');
      await pausa(16000);
      }

      // 6. chuva forte
      if (!ativo(tk)) return;
      Relogio.definirVelocidade(10);
      var tChuva = inicio + DEMO.chuva_min * 60;
      await esperar(tk, function () { return Relogio.t() >= tChuva; }, 120000, 300);
      if (!ativo(tk)) return;
      Chuva.definir(30);
      var veiculo = await veiculoDoAlagamento(tChuva);
      if (!ativo(tk)) return;
      if (veiculo) recarregar(tela('motorista'), SRC_CABINE + '&v=' + encodeURIComponent(veiculo));
      legenda(6, 'Agora <b>chove forte</b> (cenário). As áreas de risco aparecem na rota da cabine.', 'motorista');

      // 7. ônibus lento dentro da área de risco → alerta no detector
      // 7. ônibus lento dentro da área de risco → alerta no detector
      var limite = inicio + DEMO.limite_min * 60;
      var alaga = await esperar(tk, async function () { return Relogio.t() > limite ? false : alagamentoDaLinha(); }, 120000, 700);
      if (!ativo(tk)) return;
      Relogio.definirVelocidade(1);
      legenda(7, alaga
        ? '<b>Acari</b>: ônibus mais lento que o normal dentro da área de risco. O detector levanta o alerta; no monitor, a decisão segue <b>humana</b>.'
        : '<b>Chuva forte</b>: áreas de risco na cabine. O detector levanta “possível alagamento” quando um ônibus anda muito devagar nelas.', 'motorista');
      await pausa(32000);
    } catch (e) {
      if (ativo(tk)) {
        barra.hidden = true;
        pagina.removeAttribute('data-foco');
        P.toast('A demo guiada parou: ' + e.message + '. Dá para seguir manualmente pelo roteiro.', 9000);
      }
    } finally {
      if (demo.token === tk) {
        pagina.classList.remove('palco-demo-on');
        encerrar('▶ repetir demo');
      }
    }
  }
  botao.addEventListener('click', rodarDemo);
  $('[data-demo-pular]').addEventListener('click', function () {
    demo.token++;
    encerrar('▶ demo guiada');
  });

  P.iniciarPagina(async function () {
    pintar();
    botao.hidden = false;
  });
})();
