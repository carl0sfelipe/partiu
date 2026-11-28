# Handoff — Partiu (Builders Day Rio, entrega 17h30 de 28/11/2026)

Você vai continuar a implementação do **Partiu** (https://partiu.casa). Leia este arquivo inteiro antes de mexer em qualquer coisa.

## O produto em 30 segundos
App de mobilidade para o Rio (trilha Prefeitura / SMTR). Três cadeiras:
1. **Quem espera** (celular): previsão de chegada como **janela** ("chega entre 3–5 min"), botão **"Tô aqui"** (o motorista vê só a contagem, sem nome; com ♿/👶), a **IA pergunta** só o que o GPS não sabe ("ele parou pra você?"), recados que a operação aprovou.
2. **Quem dirige** (celular, estilo navegador): mapa com a rota, ônibus e quantas pessoas esperam em cada ponto; áreas de risco quando chove.
3. **Quem decide** (monitor do CCO): detector por regras → triagem por LLM → **humano** aceita/ajusta/rejeita; só o aceito vira aviso público.
Cereja: cenário de **chuva/alagamento** (simulado; o sábado do replay foi seco). Créditos no cartão Jaé são só ideia de pitch.

Dados: replay de um sábado real de GPS da SMTR (21/11/2026, 10:20–11:30 hora do Rio), 12 linhas. Relógio simulado no cliente: toda chamada manda `t` (epoch s UTC).

## Onde está cada coisa
Repo: `/Users/mini/Downloads/builders-day-rio-main/partiu` (GitHub `carl0sfelipe/partiu`, **privado** — não mude a visibilidade).
- Backend Python (FastAPI): `partiu/servidor.py`, `rotas_agentes.py`, `detector.py`, `agentes.py`, `replay.py`, `planejamento.py`, `chuva.py`. **Evite mexer**; se precisar, mudança mínima e explique no handoff.
- Frontend (JS puro, sem build, Leaflet via CDN) em `partiu/web/`:
  - `index.html` + `palco.js` — **home = palco**: 3 iframes (`?embed=1`) lado a lado, relógio 1×/10×/30× e seletor de chuva (seco/moderada/forte). Em tela estreita vira abas.
  - `passageiro.html` + `passageiro.js` — app de quem espera.
  - `motorista.html` + `motorista.js` — cabine estilo navegador. Sem `?v=`, segue o ônibus que vai chegar no ponto escolhido pelo passageiro (lê `localStorage['partiu.selecao']`).
  - `cco.html` + `cco.js` — painel do CCO (layout de monitor, classe `monitor`).
  - `agenda.html` + `agenda.js` — agenda da semana (página própria).
  - `app.js` — comum: `Partiu.Relogio` (âncora no localStorage, sincroniza abas/iframes), `Partiu.Chuva` (mm/h no localStorage `partiu.chuva`), `api`, `consulta`, `aCada`, `toast`, `iniciarPagina`, modo `embed`.
  - `estilo.css` — tokens (`--ink #062E2B`, `--lime #DDF45B`, `--sun`, `--coral`…); o bloco final "Refino do MVP" tem palco, cabine e monitor.
  - `BRIEF.md` — contrato da API (leia). `oraculo.sh` — checagem automática.

## Como rodar e verificar
```bash
cd /Users/mini/Downloads/builders-day-rio-main/partiu
.venv/bin/uvicorn partiu.servidor:app --port 8000      # se não estiver de pé (curl localhost:8000/api/saude)
PARTIU_URL=http://127.0.0.1:8000 bash partiu/web/oraculo.sh   # tem que terminar em "ORÁCULO: PASSOU"
```
Abra http://localhost:8000/ e teste no navegador (desktop ~1600px e celular 375px). Console sem erros.
**Sempre que mudar JS/CSS, suba a versão dos assets nos HTML** (`?v=3` → `?v=4`), senão o navegador usa cache velho (já causou "toast is not a function").

## Regras
- Não peça nem cole chaves/segredos no chat. Chaves de IA ficam só no `.env` da VM.
- Não baixe navegadores nem instale nada global. Não apague `partiu.db` local sem necessidade.
- Não invente nomes de lugares: tudo vem da API.
- Commits pequenos, mensagem em português, terminando com uma linha `Co-Authored-By:` da sua IA. `git push` para `main`.
- **Deploy** (só depois do oráculo passar e do teste no navegador):
```bash
cd /Users/mini/Downloads/builders-day-rio-main/partiu
git ls-files > /tmp/pf.txt && rsync -az --files-from=/tmp/pf.txt ./ partiu-vps:partiu/
ssh partiu-vps 'cd partiu && sudo docker compose up -d --build'
curl -s https://partiu.casa/api/saude      # {"ok":true}; a app leva ~1 min para carregar o replay
```

## O que fazer (em ordem de prioridade)
1. **Botão "demo guiada" no palco**: um clique escolhe uma linha/ponto bons, dá o "Tô aqui", acelera para 10× e, num momento certo, liga a chuva forte — com legendas curtas explicando cada passo. A apresentação não pode depender de 6 cliques.
2. **Começar o replay num momento interessante**: achar no replay (via `/api/eventos?t=...&chuva_mm=30` e `/api/cco/alertas`) um horário com `passou_direto` ou ônibus perto de Acari, e usar isso na demo guiada (pode reancorar o `Partiu.Relogio`).
3. **Mostrar a precisão no palco**: selo "77,2% das chegadas dentro de 2 min · validado sem vazamento (treino 07 e 14/11, teste 21/11)". Número vem de `partiu/validar.py` / README.
4. **CCO menos poluído**: agrupar alertas por linha e por tipo, e colocar primeiro os que têm resposta de passageiro (o diferencial). Hoje são ~60 pendentes.
5. **Privacidade em destaque**: uma linha no roteiro e na cabine ("só o número chega na cabine; nenhum dado pessoal").
6. **Conferir o alerta de alagamento na cabine** com um ônibus dentro da área de risco (Acari: linhas que passam por lá, ex. 388) com chuva forte. Ainda não foi visto funcionando de ponta a ponta.
7. (Só se o usuário pedir) zerar o banco da VM antes da banca.

## O que entregar de volta (seu handoff)
Ao terminar (ou ao parar), crie `partiu/HANDOFF-RETORNO.md` com:
- O que foi feito, item por item da lista acima (feito / parcial / não feito), com os arquivos alterados.
- Hashes dos commits e se foi feito deploy (e a saída do `/api/saude`).
- Resultado do oráculo (cole a última linha) e o que foi testado no navegador.
- Bugs conhecidos, decisões tomadas e o que ficou pendente.
- Qualquer mudança no backend, explicada.
Depois diga ao usuário: "Handoff pronto em partiu/HANDOFF-RETORNO.md".
