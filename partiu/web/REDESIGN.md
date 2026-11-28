# REDESIGN do frontend do Partiu

Refaça o visual das três telas seguindo a direção de arte de `partiu/web/referencia-design.html`.
Você só pode criar ou alterar arquivos dentro de `partiu/web/`. Não toque em `BRIEF.md`, `REDESIGN.md`,
`oraculo.sh` nem em `referencia-design.html` (é só referência, não é servida como página do produto).
Ao terminar, rode `bash partiu/web/oraculo.sh` e corrija até sair com código 0.

O contrato da API continua EXATAMENTE o de `BRIEF.md`: leia-o inteiro antes de começar. Todo o
comportamento descrito lá continua obrigatório (relógio simulado, `t` em todo request, sessão, sinal,
perguntas, motorista, CCO, decisões). Este arquivo só muda a aparência, a linguagem e a organização.

## O que copiar da referência

- **Tokens de design** do `:root`: paleta (`--ink` #062E2B, `--paper`, `--sand`, `--lime` #DDF45B, `--sun` #FFC94A,
  `--coral` #F2674C, `--teal`), fontes (sans, mono para metadados, serif itálica para ênfase), raios e sombras.
- **Marca**: o ícone (curva lime com dois pontos) e a palavra "partiu" com o ponto coral.
- **Conceito central: "a janela é a promessa"**. A previsão aparece como uma JANELA ("chega entre 8 e 13 min",
  com o intervalo de horário "entre 10:34 e 10:39"), nunca como um minuto exato. Uma barra mostra a janela numa
  escala de 0 a 20 min. Frase de apoio: "não é promessa: é onde a gente aposta hoje."
- **"Por que essa janela?"**: um bloco que explica a faixa com dados REAIS da resposta (idade da posição do GPS,
  quantas pessoas esperam no ponto). Não invente fatos (trânsito, desvios) que a API não devolve.
- **As três cadeiras**: Quem espera (index.html), Quem dirige (motorista.html), Quem decide (cco.html),
  com navegação entre elas no mesmo estilo da referência.
- **Cartão "a IA pergunta"**: numerado (1, 2, 3, 4), com "só quem está no ponto viu", o estado "anotado · obrigado"
  depois da resposta e "agora não" para fechar o cartão sem responder.
- **"Tô aqui"**: o botão de sinal com o contador de pessoas esperando ("só a contagem chega na cabine"),
  e "desfazer meu sinal" para cancelar.
- **"Depois dele"**: os próximos ônibus com janelas cada vez mais largas, como na referência.
- **Cabine do motorista**: número enorme de pessoas esperando no próximo ponto, a janela até lá, ícones de
  acessibilidade. Mantenha a lista dos próximos pontos.
- **Selo do horário simulado** sempre visível. O texto precisa conter "horário simulado", por exemplo
  "Replay de sábado real · horário simulado 10:42".
- No desktop, a referência usa um "pôster" à esquerda e o app num celular à direita. Pode seguir isso no
  index.html, mas no celular (375 px) o app ocupa a tela inteira e o pôster some.

## O que NÃO copiar

- **Nenhum dado inventado.** Os nomes da referência ("Praia do Vidro", "Ponto da Amendoeira", "Maré Alta",
  "Av. das Gaivotas", "Rua do Açúcar", "Bica do Cedro", "14:14") são de mentira. Use só linhas, pontos,
  veículos e horários vindos da API. O oráculo reprova as páginas que contiverem esses nomes.
- Não invente recursos sem endpoint: o botão "Recebi o recado" da cabine e o "mandar a janela" ficam de fora.
- Sem build, sem framework, sem npm, sem fontes ou scripts externos além do Leaflet via unpkg.

## Recado da operação (rota nova)

`GET /api/avisos?servico=&t=` → `[{"id_evento","tipo","t_sim","texto","decidido_em","nivel_comunicacao"}]`.
São só os alertas que um operador do CCO aceitou ou ajustou e que a triagem recomendou avisar. Mostre no
index.html, como o "recado da operação" da referência, consultando a cada 10 s. Lista vazia → não mostra nada.

## Mapa

Mantenha o mapa Leaflet do index.html (traçado, pontos, ônibus), restilizado na paleta (traçado em `--ink`,
ponto escolhido em `--coral`, ônibus em `--sun`). Ele pode ficar numa seção "ver linha" que abre e fecha.
