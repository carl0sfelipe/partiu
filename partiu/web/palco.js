/* Partiu — palco da home: passageiro, motorista e CCO lado a lado, no mesmo relógio e no mesmo cenário de chuva. */
(function () {
  'use strict';
  var P = window.Partiu;
  var botoes = Array.prototype.slice.call(document.querySelectorAll('[data-chuva]'));
  function pintar() {
    var mm = P.Chuva.mm();
    botoes.forEach(function (b) {
      var on = Number(b.getAttribute('data-chuva')) === mm;
      b.classList.toggle('ativo', on); b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }
  botoes.forEach(function (b) { b.addEventListener('click', function () { P.Chuva.definir(Number(b.getAttribute('data-chuva'))); }); });
  P.Chuva.aoMudar(pintar);
  // Tela estreita: abas.
  document.querySelector('.palco-abas').addEventListener('click', function (ev) {
    var b = ev.target.closest('[data-aba]'); if (!b) return;
    var aba = b.getAttribute('data-aba');
    document.querySelectorAll('[data-aba]').forEach(function (x) { x.classList.toggle('ativo', x === b); });
    document.querySelectorAll('[data-col]').forEach(function (c) { c.classList.toggle('ativo', c.getAttribute('data-col') === aba); });
  });
  P.iniciarPagina(async function () { pintar(); });
})();
