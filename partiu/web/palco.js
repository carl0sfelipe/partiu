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
    passos: 10
  };
  var TOTAL = DEMO.passos;
  var pagina = $('.palco-pagina');
  var botao = $('[data-demo]');
  var botoesCena = Array.prototype.slice.call(document.querySelectorAll('[data-cena]'));
  // Cada cena mostra UMA funcionalidade funcionando, em ~20–40 s, sem a banca precisar aprender a usar.
  var CENAS = {
    janela: { passos: [1, 2, 3], min: 18 },
    passou: { passos: [1, 2, 4, 5], min: 18 },
    chuva: { passos: [6, 7], min: 27.5 },
    jae: { passos: [8, 9, 10], min: 27.5 },
    tudo: { passos: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], min: 18 }
  };
  var cenaAtual = 'tudo';
  function tem(n) { return CENAS[cenaAtual].passos.indexOf(n) >= 0; }
  var barra = $('[data-demo-barra]');
  var elN = $('[data-demo-n]'), elTexto = $('[data-demo-texto]');
  var demo = { token: 0, rodando: false, passo: 0, alvo: 0 };   // token muda a cada início/pular: os passos antigos se encerram sozinhos

  function tela(nome) { return document.querySelector('[data-tela="' + nome + '"]'); }
  function doc(nome) { try { return tela(nome).contentDocument; } catch (e) { return null; } }
  function ativo(tk) { return demo.rodando && demo.token === tk; }
  // pausa interrompível: ▶ avança (alvo > passo) e ◀ refaz a demo em avanço rápido até o passo anterior.
  function pulando() { return demo.alvo > demo.passo; }
  function pausa(ms) {
    return new Promise(function (r) {
      var fim = Date.now() + ms;
      (function tic() { if (pulando() || Date.now() >= fim) r(); else setTimeout(tic, 100); })();
    });
  }
  // Espera `condicao` devolver algo, consultando a cada `passo` ms. Devolve null se estourar o tempo.
  async function esperar(tk, condicao, msMax, passo, firme) {
    var fim = Date.now() + msMax;
    while (ativo(tk) && Date.now() < fim) {
      try { var v = await condicao(); if (v) return v; } catch (e) { /* tenta de novo */ }
      if (pulando() && !firme) return null;
      await new Promise(function (r) { setTimeout(r, passo || 400); });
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
  var ALVO = {};   // o roteiro chama rolar() em cada passo
  function legenda(n, texto, onde) {
    demo.passo = n;
    var ps = CENAS[cenaAtual].passos;
    elN.textContent = (ps.indexOf(n) + 1) + '/' + ps.length;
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
    botoesCena.forEach(function (b) { b.disabled = false; b.classList.remove('ativo'); });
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

  async function rodarDemo(cena) {
    if (cena) cenaAtual = cena;
    var tk = ++demo.token;
    demo.rodando = true; demo.passo = 0;
    botao.disabled = true;
    botao.textContent = 'demo rodando…';
    botoesCena.forEach(function (b) { b.disabled = true; b.classList.toggle('ativo', b.getAttribute('data-cena') === cenaAtual); });
    pagina.classList.add('palco-demo-on');
    var inicio = Relogio.cfg.inicio;
    try {
      // 1. linha e ponto escolhidos, relógio num instante em que um ônibus está a poucos minutos
      Chuva.definir(0);
      await cancelarSinalAntigo();
      if (!ativo(tk)) return;
      var nome = await pontoDaDemo();
      if (!nome) throw new Error('não achei o ponto da demo na linha ' + DEMO.servico);
      // ROTEIRO com horários fixos do replay (minutos depois das 10:20), em ordem cronológica:
      //  18.0 janela → tô aqui → cabine | 22.6 o D53530 passa → IA pergunta → CCO decide
      //  28.0 chove forte → 29.0 D53534 lento em Acari → alerta | 32.6 o D53534 chega atrasado → entra com Jaé
      var m = function (min) { return inicio + min * 60; };
      Relogio.irPara(m(CENAS[cenaAtual].min), 1);
      P.guardarJSON('partiu.selecao', { servico: DEMO.servico, shape_id: DEMO.shape_id, stop_id: DEMO.stop_id });
      recarregar(tela('motorista'), SRC_CABINE);
      recarregar(tela('passageiro'));
      if (tem(1)) legenda(1, '10:38 · linha 388, ponto <b>' + esc(nome) + '</b>. O próximo ônibus chega numa <b>janela</b>, não num minuto exato.', 'passageiro');
      var pronto = await esperar(tk, function () { return doc('passageiro') && doc('passageiro').querySelector('[data-enviar]'); }, 60000, 400, true);
      if (!ativo(tk)) return;
      if (!pronto) throw new Error('o app de quem espera não carregou');
      if (tem(1)) { rolar('passageiro', '#chegada'); await pausa(6000); }

      if (tem(2)) {
      // 2. tô aqui
      if (!ativo(tk)) return;
      legenda(2, 'Ela toca em <b>“Tô aqui”</b>. Só a contagem vai para a cabine: <b>nenhum dado pessoal</b>.', 'passageiro');
      await mostrarToque('passageiro', '[data-enviar]', 2500);
      if (!ativo(tk)) return;
      await clicarTogAqui(tk);
      await pausa(3000);
      }

      if (tem(3)) {
      // 3. cabine
      if (!ativo(tk)) return;
      legenda(3, 'Na cabine do ônibus que vem, o ponto acende com <b>1 esperando</b>.', 'motorista');
      await pausa(7000);
      }

      if (tem(4)) {
      // 4. o ônibus passa direto (22.6)
      if (!ativo(tk)) return;
      Relogio.irPara(m(22.6), 1);
      legenda(4, '10:42 · o ônibus <b>passou</b>. O GPS não sabe se ele parou: a IA vai perguntar <b>só a quem esperava</b>…', 'passageiro');
      var pergunta = await esperar(tk, function () { return doc('passageiro') && doc('passageiro').querySelector('[data-responder]'); }, 12000, 500);
      if (!ativo(tk)) return;
      if (pergunta) {
        await mostrarToque('passageiro', '[data-responder][data-texto^="Passou direto"]', 2500);
        if (!ativo(tk)) return;
        var r = doc('passageiro').querySelector('[data-responder][data-texto^="Passou direto"]') || doc('passageiro').querySelector('[data-responder]');
        if (r) r.click();
      }
      }

      if (tem(5)) {
      // 5. CCO decide
      if (!ativo(tk)) return;
      legenda(5, 'No monitor, o alerta chega com a resposta dela. A IA recomenda; <b>um humano</b> aceita, ajusta ou rejeita.', 'operacao');
      await pausa(1500);
      await mostrarToque('operacao', '.op-panel:not([hidden]) button', 3000);
      await pausa(1500);
      }

      if (tem(6)) {
      // 6. chuva forte (28.0) → D53534 lento em Acari (29.0)
      if (!ativo(tk)) return;
      Relogio.irPara(m(28), 1);
      Chuva.definir(30);
      recarregar(tela('motorista'), SRC_CABINE + '&v=D53534');
      legenda(6, '10:48 · <b>chuva forte</b> (cenário). A cabine do próximo ônibus mostra as áreas de risco no caminho.', 'motorista');
      await pausa(5000);
      if (!ativo(tk)) return;
      Relogio.irPara(m(29.2), 1);
      legenda(7, '10:49 · o ônibus anda devagar demais <b>dentro de Acari</b>: “possível alagamento” na cabine e no monitor.', 'motorista');
      await pausa(9000);
      }

      if (tem(8)) {
      // 7. o ônibus chega atrasado e ela entra com Jaé (32.6)
      if (!ativo(tk)) return;
      legenda(8, 'Ela segue esperando e avisa de novo: <b>“Tô aqui”</b>.', 'passageiro');
      Chuva.definir(0);
      var novo = doc('passageiro') && doc('passageiro').querySelector('[data-novo-sinal]');
      if (novo) novo.click();
      await pausa(800);
      await mostrarToque('passageiro', '[data-enviar]', 2000);
      if (!ativo(tk)) return;
      await clicarTogAqui(tk);
      Relogio.irPara(m(32.6), 1);
      await esperar(tk, function () { return doc('passageiro') && doc('passageiro').querySelector('[data-jae]'); }, 15000, 500);
      if (!ativo(tk)) return;
      legenda(9, '10:52 · o ônibus chega e ela <b>paga com Jaé</b>: o toque prova que ele parou, mede a espera real e tira o sinal da cabine.', 'passageiro');
      await mostrarToque('passageiro', '[data-jae]', 2500);
      if (!ativo(tk)) return;
      var jae = doc('passageiro').querySelector('[data-jae]');
      if (jae) jae.click();
      await pausa(6000);
      }

      if (tem(10)) {
      // 8. o que o cartão diz
      if (!ativo(tk)) return;
      legenda(10, 'No monitor, <b>“O que o cartão diz”</b>: embarques, espera real, lotação e de onde a demanda sai. Sem identidade.', 'operacao');
      rolar('operacao', '.jae-painel');
      await pausa(12000);
      }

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
  botao.addEventListener('click', function () { demo.alvo = 0; rodarDemo('tudo'); });
  botoesCena.forEach(function (b) { b.addEventListener('click', function () { demo.alvo = 0; rodarDemo(b.getAttribute('data-cena')); }); });
  $('[data-demo-prox]').addEventListener('click', function () { if (demo.rodando) demo.alvo = demo.passo + 1; });
  $('[data-demo-ant]').addEventListener('click', function () {
    if (!demo.rodando) return;
    var alvo = Math.max(1, demo.passo - 1);
    demo.passo = 0; demo.alvo = alvo;
    rodarDemo(cenaAtual);
  });
  $('[data-demo-pular]').addEventListener('click', function () {
    demo.token++;
    encerrar('▶ demo guiada');
  });

  P.iniciarPagina(async function () {
    pintar();
    botao.hidden = false;
  });
})();
