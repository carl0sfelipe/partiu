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
  var cenaAtual = 'passou';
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
      (function tic() {
        if (demo.pausado) fim += 100;            // pausado: o tempo da pausa não corre
        if (pulando() || Date.now() >= fim) r(); else setTimeout(tic, 100);
      })();
    });
  }
  function alternarPausa() {
    if (!demo.rodando) return;
    demo.pausado = !demo.pausado;
    if (demo.pausado) Relogio.congelar(); else Relogio.descongelar();
    var b = $('[data-demo-pausa]');
    b.textContent = demo.pausado ? '▶ continuar' : '⏸ pausar';
    barra.classList.toggle('pausada', demo.pausado);
  }
  // Espera `condicao` devolver algo, consultando a cada `passo` ms. Devolve null se estourar o tempo.
  async function esperar(tk, condicao, msMax, passo, firme) {
    var fim = Date.now() + msMax;
    while (ativo(tk) && Date.now() < fim) {
      if (demo.pausado) { fim += 400; await new Promise(function (r) { setTimeout(r, 400); }); continue; }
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
  // Leva a tela de dentro do iframe para o topo (ex.: depois do embarque, o cartão "a bordo" fica lá em cima).
  function topo(onde) {
    var d = doc(onde); if (!d) return;
    d.querySelectorAll('.app-body, .nav-folha, .screen').forEach(function (c) { try { c.scrollTo({ top: 0, behavior: 'smooth' }); } catch (e) { c.scrollTop = 0; } });
    try { d.defaultView.scrollTo({ top: 0, behavior: 'smooth' }); } catch (e) { /* ignora */ }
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
    if (demo.pausado) { demo.pausado = false; Relogio.descongelar(); $('[data-demo-pausa]').textContent = '⏸ pausar'; barra.classList.remove('pausada'); }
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
    var comChuva = !!(document.querySelector('[data-com-chuva]') || {}).checked;
    var tk = ++demo.token;
    demo.rodando = true; demo.passo = 0;
    if (demo.pausado) alternarPausa();
    botao.disabled = true;
    botao.textContent = 'demo rodando…';
    botoesCena.forEach(function (b) { b.disabled = true; b.classList.toggle('ativo', b.getAttribute('data-cena') === cenaAtual); });
    pagina.classList.add('palco-demo-on');
    var inicio = Relogio.cfg.inicio;
    var m = function (min) { return inicio + min * 60; };
    var n = 0, total = cenaAtual === 'passou' ? 7 : cenaAtual === 'plan' ? 4 : 6;
    if (comChuva && cenaAtual !== 'plan') total += cenaAtual === 'passou' ? 1 : 2;
    function passo(texto, onde) { n += 1; demo.passo = n; elN.textContent = n + '/' + total; elTexto.innerHTML = texto; barra.hidden = false; foco(onde); }
    // A espera de verdade: o relógio corre (30×, e 10× no último minuto) e o app mostra a janela encolhendo.
    // A espera de verdade: o relógio corre (30×, e 10× no último minuto) e a janela encolhe. Para 15 s ANTES
    // da chegada prevista do ônibus que ela espera: assim a janela nunca zera e "reinicia" com o ônibus seguinte.
    // saltar=true (não parou): depois disso pula para o instante da passagem.
    async function aproximar(minAlvo, saltar) {
      var alvo = m(minAlvo);
      try {
        var pr = ((await api(consulta('/api/previsao', { servico: DEMO.servico, stop_id: DEMO.stop_id, t: Relogio.t() }))).proximos || [])[0];
        if (pr && pr.chegada - 15 < alvo) alvo = Math.max(Relogio.t() + 20, pr.chegada - 15);
      } catch (e) { /* segue com o alvo fixo */ }
      rolar('passageiro', '#chegada');
      if (alvo - Relogio.t() > 90) {
        Relogio.definirVelocidade(30);
        await esperar(tk, function () { return Relogio.t() >= alvo - 70; }, 60000, 250, true);
        if (!ativo(tk)) return;
      }
      Relogio.definirVelocidade(10);
      await esperar(tk, function () { return Relogio.t() >= alvo; }, 30000, 250, true);
      Relogio.irPara(saltar ? m(minAlvo) : alvo, 1);
    }
    async function alagamento() {
      if (!ativo(tk)) return;
      if (Relogio.t() < m(29.2)) Relogio.irPara(m(29.2), 1);
      recarregar(tela('motorista'), SRC_CABINE + '&v=D53534');
      topo('operacao');
      passo('10:49 · chuva forte: o ônibus anda devagar demais <b>dentro de Acari</b>. “Possível alagamento” na cabine e no CCO. Quem está no ponto também pode <b>relatar</b>.', 'motorista');
      await pausa(4000);
      await mostrarToque('passageiro', '[data-relato="alagamento"]', 2500);
      var rb = doc('passageiro') && doc('passageiro').querySelector('[data-relato="alagamento"]');
      if (rb && ativo(tk)) rb.click();
      await pausa(3000);
    }
    try {
      // preparação comum: linha 388, ponto perto de Acari, sinal antigo desfeito
      Chuva.definir(comChuva ? 30 : 0);
      await cancelarSinalAntigo();
      if (!ativo(tk)) return;
      var nome = await pontoDaDemo();
      if (!nome) throw new Error('não achei o ponto da demo');
      Relogio.irPara(m(cenaAtual === 'passou' ? 18 : 27.5), 1);
      P.guardarJSON('partiu.selecao', { servico: DEMO.servico, shape_id: DEMO.shape_id, stop_id: DEMO.stop_id });
      recarregar(tela('motorista'), SRC_CABINE);
      recarregar(tela('passageiro'));
      recarregar(tela('operacao'), '/static/cco.html?embed=1');
      var pronto = await esperar(tk, function () { return doc('passageiro') && doc('passageiro').querySelector('[data-enviar]'); }, 60000, 400, true);
      if (!ativo(tk)) return;
      if (!pronto) throw new Error('o app de quem espera não carregou');

      ['passageiro', 'motorista', 'operacao'].forEach(topo);
      if (cenaAtual === 'passou') {
        passo('10:38 · ponto <b>' + esc(nome) + '</b>. Ela toca em <b>“Tô aqui”</b>: a cabine recebe só a contagem.', 'passageiro');
        await mostrarToque('passageiro', '[data-enviar]', 2500);
        if (!ativo(tk)) return;
        await clicarTogAqui(tk);
        await pausa(2500);
        passo('Na cabine do ônibus que vem, o ponto acende com <b>1 esperando</b>.', 'motorista');
        await pausa(4000);
        if (!ativo(tk)) return;
        passo('Ela espera. A janela encolhe enquanto o ônibus se aproxima… <b>ele vai parar?</b>', 'passageiro');
        await aproximar(22.6, true);
        if (!ativo(tk)) return;
        passo('10:42 · <b>não parou</b>: o ônibus passa direto pelo ponto. O GPS vê a passagem, não a porta.', 'motorista');
        await pausa(3500);
        if (!ativo(tk)) return;
        topo('operacao');
        passo('No CCO chega o alerta <b>“Passou direto”</b>. A IA sugere perguntar a quem esperava; <b>o operador aprova</b>.', 'operacao');
        var prop = await esperar(tk, function () { return doc('operacao') && doc('operacao').querySelector('[data-perguntar]'); }, 25000, 500);
        if (prop) {
          await mostrarToque('operacao', '[data-perguntar]', 2500);
          var pb = doc('operacao').querySelector('[data-perguntar]');
          if (pb && ativo(tk)) pb.click();
        }
        if (!ativo(tk)) return;
        passo('A pergunta chega <b>só para ela</b>: “Ele parou pra você?”. Ela responde.', 'passageiro');
        var q = await esperar(tk, function () { return doc('passageiro') && doc('passageiro').querySelector('[data-responder]'); }, 30000, 500);
        if (q) {
          await mostrarToque('passageiro', '[data-responder][data-texto^="Passou direto"]', 2500);
          var r = doc('passageiro').querySelector('[data-responder][data-texto^="Passou direto"]') || doc('passageiro').querySelector('[data-responder]');
          if (r && ativo(tk)) r.click();
        }
        await pausa(900);
        rolar('passageiro', '#perguntas');
        await pausa(1800);
        if (!ativo(tk)) return;
        passo('A resposta volta ao alerta e reforça a triagem. <b>Um humano</b> decide se vira aviso público.', 'operacao');
        await pausa(1200);
        await mostrarToque('operacao', '.decision-primary', 3500);
        if (comChuva) await alagamento();
      } else if (cenaAtual === 'plan') {
        var dp = doc('passageiro');
        passo('Ela aceita a sugestão: <b>planejar a semana</b> e ganhar pontos. Ida às 07:40 e volta às 18:10, seg a sex.', 'passageiro');
        await mostrarToque('passageiro', '#planejador summary', 2200);
        var pl = dp.getElementById('planejador'); if (pl) pl.open = true;
        await esperar(tk, function () { var o = dp.getElementById('ag-ponto'); return o && o.options.length > 1; }, 10000, 300, true);
        var ponto = dp.getElementById('ag-ponto'); if (ponto && !ponto.value) ponto.selectedIndex = 3;
        async function viagem(hora) {
          ['seg', 'ter', 'qua', 'qui', 'sex'].forEach(function (d) { var c = dp.querySelector('#agenda-dias [data-dia="' + d + '"]'); if (c && c.getAttribute('aria-pressed') !== 'true') c.click(); });
          dp.getElementById('agenda-hora').value = hora;
          await mostrarToque('passageiro', '#agenda-salvar', 1800);
          if (ativo(tk)) dp.getElementById('agenda-salvar').click();
          await pausa(1500);
        }
        await viagem('07:40'); if (!ativo(tk)) return;
        await viagem('18:10'); if (!ativo(tk)) return;
        rolar('passageiro', '#agenda-lista');
        await pausa(2500);
        if (!ativo(tk)) return;
        recarregar(tela('operacao'), '/static/planejamento.html?embed=1');
        passo('No CCO, a IA cruza <b>as agendas de todos</b> com a frota do GTFS (o <b>mínimo legal</b> da concessão) e recomenda onde reforçar.', 'operacao');
        await esperar(tk, function () { var d = doc('operacao'); return d && d.querySelector('[data-dec="aceitou"]'); }, 60000, 500, true);
        rolar('operacao', '#ia-resumo');
        await pausa(6000);
        if (!ativo(tk)) return;
        passo('O operador decide: <b>aceita</b> o reforço que faz sentido…', 'operacao');
        await mostrarToque('operacao', '[data-dec="aceitou"]', 2500);
        var ac = doc('operacao').querySelector('[data-dec="aceitou"]'); if (ac && ativo(tk)) ac.click();
        await pausa(2500);
        if (!ativo(tk)) return;
        passo('…e <b>rejeita</b> o que não faz. A IA recomenda; <b>quem decide é gente</b>, e tudo fica registrado.', 'operacao');
        await mostrarToque('operacao', '[data-dec="rejeitou"]', 2500);
        var rj = doc('operacao').querySelector('[data-dec="rejeitou"]'); if (rj && ativo(tk)) rj.click();
        await pausa(4000);
      } else {
        passo(P.horaRio(Relogio.t()) + ' · ponto <b>' + esc(nome) + '</b>. Ela toca em <b>“Tô aqui”</b> e espera o próximo ônibus.', 'passageiro');
        await mostrarToque('passageiro', '[data-enviar]', 2500);
        if (!ativo(tk)) return;
        await clicarTogAqui(tk);
        await pausa(2000);
        passo('Ela espera. A janela encolhe enquanto o ônibus se aproxima… <b>ele vai parar?</b>', 'passageiro');
        if (comChuva) { await aproximar(29.0, true); await alagamento(); if (!ativo(tk)) return;
          passo('O ônibus dela vem justamente <b>do trecho alagado</b>… ele vai parar?', 'passageiro'); }
        await aproximar(40, false);
        if (!ativo(tk)) return;
        passo(P.horaRio(Relogio.t()) + ' · <b>parou!</b> Ela entra e <b>paga com Jaé</b>: o toque prova que ele parou e mede a espera real.', 'passageiro');
        await esperar(tk, function () { return doc('passageiro') && doc('passageiro').querySelector('[data-jae]'); }, 15000, 500);
        var vb = null;
        try { vb = ((await api(consulta('/api/previsao', { servico: DEMO.servico, stop_id: DEMO.stop_id, t: Relogio.t() }))).proximos || [])[0]; } catch (e) { /* segue */ }
        await mostrarToque('passageiro', '[data-jae]', 2500);
        var jb = doc('passageiro') && doc('passageiro').querySelector('[data-jae]');
        if (jb && ativo(tk)) jb.click();
        await pausa(1200);
        topo('passageiro');
        await pausa(800);
        if (!ativo(tk)) return;
        passo('O app vira <b>“você está a bordo”</b>: destino, próximas paradas e chegada. O sinal sai da cabine.', 'passageiro');
        topo('passageiro');
        await pausa(6000);
        if (!ativo(tk)) return;
        if (vb) recarregar(tela('motorista'), SRC_CABINE + '&v=' + encodeURIComponent(vb.id_veiculo));   // a cabine do ônibus em que ela entrou
        passo('Na cabine do ônibus em que ela entrou: o ponto zera e a <b>lotação estimada</b> sobe com o toque do Jaé.', 'motorista');
        await pausa(4000);
        if (!ativo(tk)) return;
        passo('No CCO, o mapa pinta os ônibus pela <b>lotação do Jaé</b> e o número de embarques sobe. Sem identidade.', 'operacao');
        topo('operacao');
        await pausa(7000);
      }
    } catch (e) {
      if (ativo(tk)) { barra.hidden = true; pagina.removeAttribute('data-foco'); P.toast('A demo parou: ' + e.message, 9000); }
    } finally {
      if (demo.token === tk) { pagina.classList.remove('palco-demo-on'); encerrar('▶ ver de novo'); }
    }
  }
  botao.addEventListener('click', function () { demo.alvo = 0; rodarDemo(cenaAtual === 'tudo' ? 'passou' : cenaAtual); });
  botoesCena.forEach(function (b) { b.addEventListener('click', function () { demo.alvo = 0; rodarDemo(b.getAttribute('data-cena')); }); });
  $('[data-demo-pausa]').addEventListener('click', alternarPausa);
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
    botao.hidden = true;
  });
})();

// Botão de desenvolvimento: limpa o estado do navegador (relógio, sinal, seleção, chuva) e recarrega sem cache.
(function () {
  var b = document.querySelector('[data-dev-reset]');
  if (!b) return;
  b.addEventListener('click', async function () {
    try {
      var s = JSON.parse(localStorage.getItem('partiu.sinal') || 'null');
      if (s && s.id) await fetch('/api/sinais/' + s.id + '?sessao=' + encodeURIComponent(localStorage.getItem('partiu.sessao') || ''), { method: 'DELETE' });
    } catch (e) { /* segue */ }
    try { Object.keys(localStorage).filter(function (k) { return k.indexOf('partiu.') === 0; }).forEach(function (k) { localStorage.removeItem(k); }); } catch (e) { /* segue */ }
    try { sessionStorage.clear(); } catch (e) { /* segue */ }
    try { if (window.caches) { var ks = await caches.keys(); await Promise.all(ks.map(function (k) { return caches.delete(k); })); } } catch (e) { /* segue */ }
    location.replace(location.pathname + '?r=' + Date.now());
  });
})();
