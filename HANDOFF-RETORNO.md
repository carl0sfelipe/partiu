# Handoff de retorno — Partiu (28/11/2026)

## O que foi feito, item por item

| # | Item | Situação | Arquivos |
|---|---|---|---|
| 1 | Botão "demo guiada" no palco | **Feito** | `partiu/web/palco.js`, `index.html`, `app.js`, `estilo.css` |
| 2 | Começar o replay num momento interessante | **Feito** (usado na demo guiada) | `partiu/web/palco.js`, `app.js` |
| 3 | Selo de precisão 77,2% no palco | **Não feito, a pedido do usuário** (chegou a ser implementado e foi removido: "não precisa mostrar a precisão") | — |
| 4 | CCO menos poluído | **Feito** | `partiu/web/cco.html`, `cco.js`, `estilo.css` |
| 5 | Privacidade em destaque | **Feito** | `partiu/web/index.html`, `motorista.html` |
| 6 | Alerta de alagamento na cabine | **Feito e conferido de ponta a ponta** (local e em produção) | — (usa a demo guiada) |
| 7 | Zerar o banco da VM | **Não feito** (só se o usuário pedir) | — |

Pedidos feitos durante a sessão (não estavam na lista original):
- **"Usar minha localização" (GPS simulado)** no app de quem espera — feito. `passageiro.html`, `passageiro.js`, `estilo.css`.
- **Tirar o campo "Nome do operador"** do CCO (tela de depois do login) — feito. `cco.html`, `cco.js`.

Assets subiram de `?v=3` para `?v=7` em todos os HTML.

### Como funciona a demo guiada
Um clique em **▶ demo guiada** (canto direito do topo do palco). São 7 passos com legendas; a tela em foco acende e as outras escurecem (em tela estreita a aba troca sozinha). Dura ~1 min 40 s.
1. Escolhe a linha 388, ponto "Pastor Martin Luther King Jr." (perto de Acari) e **reancora o relógio em 10:38** (18 min depois do início do replay): um ônibus chega em 4–6 min.
2. Clica em **Tô aqui** por você.
3. Põe o relógio em **10×**.
4. O ônibus passa → a pergunta da IA aparece → o relógio volta a **1×**. Em 8 s a demo responde "Passou direto" (se você não responder antes).
5. Foca o monitor 03: o alerta com a sua resposta aparece primeiro.
6. Em 10:45 liga a **chuva forte** e fixa a cabine no ônibus que vai ter o alerta.
7. Em ~10:48 aparece **"⚠ Possível alagamento no seu trecho"** na cabine e "Possível alagamento" no CCO; o relógio fica em 1×.
No fim o botão vira **▶ repetir demo**. Há **pular ✕** na legenda. Se algo não carregar, a demo para com um aviso e o roteiro manual continua valendo.

Decisões da demo que vale saber:
- A demo **responde a pergunta pelo passageiro** ("Passou direto"). É uma simulação; quem apresenta pode responder pelo celular 01 antes dos 8 s.
- Para fixar a cabine no passo 6, a demo consulta `/api/eventos` **alguns minutos à frente** no replay para descobrir qual ônibus vai receber o alerta. Motivo: a previsão "próximo a chegar" oscila entre dois ônibus desse ponto e a cabine trocava de ônibus no meio da cena.
- A demo deixa a cabine fixa nesse ônibus (`?v=ID`) até a próxima execução ou recarga.
- O alerto de alagamento existe só numa janela curta do replay (por isso o passo 7 põe 1×); fora dela a cabine mostra o aviso menor "Chuva 30 mm/h · Área de risco Acari a X km". Os dois alternam na tela.

### Localização simulada
Botão **"usar minha localização"** embaixo do ponto. Não pede o GPS real: usa uma posição simulada (perto de Acari), consulta as linhas da API e escolhe o ponto mais próximo (hoje: Pastor Martin Luther King Jr.). A nota embaixo diz "GPS simulado".

### CCO
- Sem campo de nome. No lugar, o selo "sessão da operação · você está logado no CCO". As decisões são assinadas como `sessão da operação (CCO)`.
- Seletor **"Agrupar por"**: Linha e tipo (padrão) / Linha / Tipo / Sem agrupar. Cada grupo mostra a contagem e quantos têm resposta de passageiro; passou a listar 3 cartões com "ver mais".
- Ordem: primeiro os que têm **resposta de passageiro**, depois os mais recentes. O primeiro grupo com resposta vem aberto.

## Commits e deploy
- `e1f91b3` Demo guiada no palco + privacidade na cabine
- `9bbc870` Localização simulada; CCO sem nome e agrupado
- `git push` para `main`: feito. Deploy: **feito**.
- `curl -s https://partiu.casa/api/saude` → `{"ok":true}`

## Oráculo e teste no navegador
- Oráculo (local, último execução antes do deploy): `ORÁCULO: PASSOU`
- Navegador local (1600px): palco, demo guiada completa (7/7, com alerta de alagamento na cabine e no CCO), app do passageiro com o botão de localização, CCO com grupos, sessão e uma decisão registrada. Console sem erros.
- Navegador local (375px): palco vira abas, a legenda da demo fica legível, a aba troca sozinha. Sem erro de console.
- Produção (1600px): demo guiada rodou de ponta a ponta **com a IA ligada de verdade** (a pergunta e o alerta de alagamento apareceram), console sem erros.

## Mudanças no backend
**Nenhuma.** Só frontend em `partiu/web/` e `app.js` ganhou `Partiu.Relogio.irPara(t, vel)`.

## Bugs conhecidos e pendências
1. **Em produção, o cartão "Passou direto" com a resposta demora a aparecer no CCO**: com a IA ligada, a triagem depende do modelo e, enquanto não termina, o grupo dele não vem primeiro (na hora do passo 5 o primeiro grupo era outro). A pergunta em si apareceu. Vale conferir antes da banca; se atrapalhar, mostrar o cartão pelo filtro "Passou direto".
2. A previsão do ponto da demo **oscila** entre dois ônibus (janela "1–3 min" e "37–49 min" se alternando em consultas seguidas). É do backend (`previsao.py`), não mexi. Na cabine isso faz o ônibus seguido trocar sozinho fora da demo.
3. O passo 4 com a IA ligada leva ~50 s reais em produção (o modelo demora para decidir a pergunta). A demo espera até 150 s.
4. O alerta "⚠ Possível alagamento" na cabine alterna com o aviso menor de chuva (janela curta do detector).
5. O texto do toast do CCO diz "rejeitado" em minúscula por causa do `.toLowerCase()` (já era assim).
6. No navegador de teste daqui o CDN do Leaflet falhou nas primeiras rodadas (por isso o mapa saía "indisponível"); depois carregou. Em produção carregou normalmente.
7. `HANDOFF.md` original continua no repo; este arquivo é o retorno.
