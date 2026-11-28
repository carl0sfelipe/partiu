#!/usr/bin/env bash
# Oráculo do frontend do Partiu: sai 0 só se o frontend cumpre o mínimo do BRIEF.md.
# Uso (a partir da pasta partiu/): bash partiu/web/oraculo.sh
set -u
DIR="$(cd "$(dirname "$0")" && pwd)"
falhas=0
falha() { echo "FALHOU: $*"; falhas=$((falhas + 1)); }
ok() { echo "ok: $*"; }

# 1. arquivos
for f in index.html passageiro.html agenda.html motorista.html cco.html app.js; do
  [ -s "$DIR/$f" ] && ok "existe $f" || falha "falta $f"
done

# 2. sintaxe de cada .js
for f in "$DIR"/*.js; do
  [ -e "$f" ] || continue
  node --check "$f" 2>/tmp/oraculo-node.err && ok "node --check $(basename "$f")" || { falha "sintaxe de $(basename "$f")"; cat /tmp/oraculo-node.err; }
done

# 3. endpoints: procura em cada página e nos .js que ela carrega
codigo_da_pagina() {
  local pag="$DIR/$1"; cat "$pag"
  grep -oE 'src="[^"]+\.js(\?[^"]*)?"' "$pag" | sed -E 's/src="([^"?]+)(\?[^"]*)?"/\1/' | while read -r s; do
    local nome; nome="$(basename "$s")"; [ -f "$DIR/$nome" ] && cat "$DIR/$nome"
  done
}
confere() {
  local pag="$1"; shift
  local cod; cod="$(codigo_da_pagina "$pag" 2>/dev/null)"
  for e in "$@"; do
    grep -qF -- "$e" <<<"$cod" && ok "$pag usa $e" || falha "$pag não usa $e"
  done
}
[ -s "$DIR/passageiro.html" ] && confere passageiro.html /api/relogio /api/linhas /api/previsao /api/sinais /api/perguntas /api/agenda planejador
[ -s "$DIR/agenda.html" ] && confere agenda.html /api/agenda /api/agenda/avisos
# a home é o palco: as três telas em iframes, no mesmo relógio, com o cenário de chuva
[ -s "$DIR/index.html" ] && confere index.html /api/relogio passageiro.html?embed=1 motorista.html?embed=1 cco.html?embed=1 data-chuva
grep -q 'id="planejador"' "$DIR/passageiro.html" && ok "planejador da semana dentro do app do passageiro" || falha "falta o planejador no app do passageiro"
[ -s "$DIR/motorista.html" ] && confere motorista.html /api/relogio /api/motorista/ /api/linhas/ leaflet chuva
[ -s "$DIR/cco.html" ] && confere cco.html /api/relogio /api/cco/alertas chuva_mm /decisao /api/decisoes.csv /api/eventos.csv

# 4. selo do horário simulado
cat "$DIR"/*.html "$DIR"/*.js 2>/dev/null | grep -qi "horário simulado" && ok "selo 'horário simulado'" || falha "falta o texto 'horário simulado'"

# 5. Leaflet via CDN e sem framework/build
grep -qi "leaflet" "$DIR/passageiro.html" 2>/dev/null && ok "Leaflet no passageiro.html" || falha "passageiro.html sem Leaflet"
[ -e "$DIR/package.json" ] && falha "não use npm/package.json (BRIEF: sem build)"

# 6. redesign (REDESIGN.md)
PROD=$(ls "$DIR"/*.html "$DIR"/*.js "$DIR"/*.css 2>/dev/null | grep -v referencia-design.html)
cat $PROD | grep -q "#DDF45B\|#ddf45b" && ok "paleta da referência (lime)" || falha "paleta da referência ausente (#DDF45B)"
cat $PROD | grep -q "#062E2B\|#062e2b" && ok "paleta da referência (ink)" || falha "paleta da referência ausente (#062E2B)"
cat $PROD | grep -qi "janela" && ok "conceito de janela" || falha "falta o conceito de janela"
[ -s "$DIR/passageiro.html" ] && confere passageiro.html /api/avisos
inventados=$(cat $PROD | grep -oiE "Praia do Vidro|Amendoeira|Maré Alta|Gaivotas|Rua do Açúcar|Bica do Cedro" | sort -u | tr '\n' ',')
[ -z "$inventados" ] && ok "sem nomes inventados da referência" || falha "nomes inventados nas páginas: $inventados"

# 7. opcional: servidor de pé
URL="${PARTIU_URL:-http://127.0.0.1:8765}"
if curl -s -m 2 "$URL/api/saude" >/dev/null 2>&1; then
  for p in index.html passageiro.html agenda.html motorista.html cco.html app.js palco.js; do
    c=$(curl -s -o /dev/null -w '%{http_code}' -m 5 "$URL/static/$p")
    [ "$c" = 200 ] && ok "GET /static/$p 200" || falha "GET /static/$p devolveu $c"
  done
else
  echo "aviso: servidor não está rodando em $URL; pulei a checagem HTTP"
fi

echo
if [ "$falhas" -eq 0 ]; then echo "ORÁCULO: PASSOU"; exit 0; else echo "ORÁCULO: $falhas falha(s)"; exit 1; fi
