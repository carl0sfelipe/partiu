# BRIEF do frontend do Partiu (especificação fechada)

Você só pode criar ou alterar arquivos dentro de `partiu/web/`. Não toque em nenhum outro arquivo.
Ao terminar, rode `bash partiu/web/oraculo.sh` e corrija até ele sair com código 0.

## Produto

Partiu é um app do passageiro de ônibus do Rio. Ele mostra quando o ônibus chega, deixa o passageiro
"dar sinal" pelo celular e faz perguntas que o GPS não sabe responder. O motorista vê quantas pessoas
esperam em cada ponto. O operador do CCO revisa alertas que a IA preparou. Tudo roda sobre um
**replay de um sábado real** de GPS da Prefeitura, com **horário simulado**.

## Stack e regras

- HTML + JavaScript puro + [Leaflet](https://leafletjs.com) via CDN (unpkg). Sem build, sem framework, sem npm.
- Todo texto da interface em português do Brasil. Responsivo: o jurado testa no celular (largura de 375 px).
- Arquivos: `index.html` (passageiro), `motorista.html`, `cco.html`, `app.js` (código comum: relógio, sessão,
  chamadas), e o que mais precisar (`passageiro.js`, `motorista.js`, `cco.js`, `estilo.css`).
- O servidor serve esta pasta em `/static/...` e `index.html` também em `/`. Use sempre caminhos
  relativos à raiz: `/static/app.js`, `/api/...`. Links entre páginas: `/static/motorista.html?v=ID`,
  `/static/cco.html`, `/` (passageiro).
- Se faltar alguma rota no servidor para servir uma página, NÃO altere o servidor: escreva no final
  deste arquivo, em "Pedidos ao backend", o que falta.
- Trate erros da API (mostre uma mensagem curta, não quebre a página). Ids (`servico`, `stop_id`) são texto.

## Relógio simulado (em app.js, usado por todas as páginas)

- `GET /api/relogio` → `{"dia":"2026-11-21","inicio":<epoch s>,"fim":<epoch s>,"fuso":"America/Sao_Paulo","aviso":"..."}`.
- O relógio começa em `inicio` e avança em tempo real × velocidade. Botões **1x / 10x / 30x**. Ao passar de `fim`, para.
- Selo fixo, sempre visível, em todas as páginas: **"Replay de sábado real · horário simulado HH:MM"**
  (HH:MM em hora do Rio = UTC−3).
- Guarde o instante simulado no `localStorage` para as três páginas (abertas em abas) ficarem no mesmo horário.
- **Todo request que depende do tempo manda `t`** = instante simulado em epoch segundos (número).

## Sessão

`sessao` = UUID (`crypto.randomUUID()`) guardado no `localStorage` na primeira visita. Mande em todo request que pede `sessao`.

## index.html — passageiro

1. Escolher a linha: `GET /api/linhas` → `[{"servico":"397","destinos":["Candelária","Terminal Campo Grande"]}, ...]`.
2. Escolher o sentido e o ponto: `GET /api/linhas/{servico}` →
   `{"servico":"397","sentidos":[{"shape_id","direction_id","destino","tracado":[[lat,lon],...],"pontos":[{"stop_id","nome","seq","lat","lon"}, ...]}]}`.
   O ponto também pode ser escolhido clicando no marcador do ponto no mapa.
3. Mapa (Leaflet, tiles OpenStreetMap): o traçado do sentido escolhido, os pontos, o ponto escolhido destacado
   e os ônibus: `GET /api/linhas/{servico}/veiculos?t=` a cada 5 s →
   `[{"id_veiculo","lat","lon","idade_s","shape_id","no_tracado","destino"}]`.
4. Previsão: `GET /api/previsao?servico=&stop_id=&t=` a cada 5 s →
   `{"proximos":[{"id_veiculo","chegada":<epoch>,"min":14.8,"faixa_min":[13.3,18.4],"idade_posicao_s":5,"destino"}],"pessoas_esperando":1}`.
   Mostre cada ônibus como **"chega em 13 a 18 min"** (arredonde a faixa), com o destino. Lista vazia → "Nenhum ônibus previsto nos próximos 45 min".
   Mostre "N pessoas esperando neste ponto".
5. Botão **"Estou esperando"**: `POST /api/sinais` com JSON `{"sessao","servico","stop_id","t","acessibilidade":null|"rampa"|"carrinho"}`
   → `{"id":7,"ativo":true}`. Antes de enviar, opção (checkbox ou botões) "Preciso de rampa" / "Estou com carrinho de bebê".
   Guarde o `id`. Depois de enviado, mostre "O motorista sabe que você está aqui" e um botão **"Cancelar"**:
   `DELETE /api/sinais/{id}?sessao=`.
6. Perguntas do agente: `GET /api/perguntas?sessao=&t=` a cada 5 s →
   `[{"id":1,"id_evento":"ev-...","texto":"O ônibus D53618 acabou de passar no seu ponto. Ele parou pra você?","opcoes":["Parou e eu embarquei","Passou direto","Não vi"],"modelo":"..."}]`.
   Quando chegar uma, mostre um **cartão em destaque** com o texto e um botão por opção:
   `POST /api/perguntas/{id}/resposta` com `{"sessao","resposta":"<texto exato da opção>"}`. Depois, "Obrigado! Sua resposta ajuda o CCO."
7. Link discreto para o painel do CCO e, ao clicar num ônibus do mapa, link "ver tela do motorista" (`/static/motorista.html?v=ID`).

## motorista.html?v=ID — tela do motorista (tablet)

- `GET /api/motorista/{id_veiculo}?t=` a cada 5 s →
  `{"id_veiculo","servico","no_tracado":true,"proximos_pontos":[{"stop_id","nome","chegada":<epoch>|null,"esperando":2,"acessibilidade":["rampa"]}]}`.
- Lista **grande**, legível de longe: nome do ponto, minutos até chegar, e **"N esperando"** em destaque quando N > 0.
  Ícones para `rampa` (♿) e `carrinho` (👶). Nunca nomes de pessoas. 404 → "Veículo sem posição neste horário".
- Sem `?v=`: campo para digitar o código do veículo.

## cco.html — painel do operador

- `GET /api/cco/alertas?t=` (a cada 10 s e com botão "Atualizar") →
  `{"ia_ativa":false,"alertas":[{"evento":{"id_evento","detectado_em","tipo","servico","id_veiculo","stop_id","descricao","evidencia","confianca","modelo_detector"},
  "respostas":[{"texto","opcoes","resposta","modelo"}],
  "triagem":null|{"confianca":0.85,"recomendacao":"avisar"|"nao_avisar","nivel_comunicacao":"nenhum"|"alerta_generico"|"aviso_aos_afetados","texto_sugerido":"..."|null,"justificativa":"...","modelo_triagem":"..."},
  "decisao":null|{"decisao_humana","operador","decidido_em","texto_final"}}]}`.
- Tipos: `passou_direto`, `parado`, `buraco`, `comboio`, `possivel_alagamento`. Mostre o tipo com um rótulo legível.
- Cada alerta: tipo, linha, descrição, evidência, respostas dos passageiros e a triagem da IA (confiança em %, recomendação,
  texto sugerido, justificativa, modelo). Alertas sem triagem: "aguardando triagem".
- Se `ia_ativa` for `false`, selo visível: **"IA desligada: triagem por regras (regras-fallback)"**.
- Campo "Nome do operador" (guardado no localStorage). Botões **Aceitar / Rejeitar / Ajustar**; Ajustar abre o texto
  sugerido editável. `POST /api/cco/alertas/{id_evento}/decisao` com `{"decisao":"aceitou"|"rejeitou"|"ajustou","operador","texto_final"}`.
  Alerta já decidido mostra a decisão e quem decidiu.
- Links para baixar `/api/eventos.csv` e `/api/decisoes.csv`.

## Opcional, se der tempo (não é exigido pelo oráculo)

- Agenda no index.html: `POST /api/agenda` `{"sessao","dias":["seg","ter","qua","qui","sex","sab","dom"],"servico","stop_id","hora":"07:40"}`,
  `GET /api/agenda?sessao=`, `GET /api/agenda/avisos?sessao=&t=` (mostre os `texto` como avisos), `GET /api/agenda/progresso?sessao=`
  (nível e "créditos Jaé (simulado)").

## Pedidos ao backend

(escreva aqui o que faltar no servidor)

- Nada faltou: todas as rotas listadas neste BRIEF (incluindo as da agenda) já existem em `partiu/servidor.py`,
  `rotas_agentes.py` e `planejamento.py`, e `/static/*` e `/` servem esta pasta. Nenhuma alteração de rota foi necessária.
