# Partiu

**Time:** 42 Legacy · **Integrantes:** Carlos Felipe e Daniel Vargas


App do passageiro com agente para o ônibus do Rio: diz quando o ônibus chega, deixa o passageiro dar sinal pelo celular e pergunta só o que o GPS não vê. O que o passageiro responde vira alerta para o operador do CCO e dado de planejamento para a SMTR.

- **Trilha:** Prefeitura do Rio, Desafio 10 (Monitor Inteligente da Mobilidade)
- **Domínio:** partiu.casa

> Em construção durante o Builders Day Rio, 28/11/2026. Este README será completado com problema, arquitetura, deploy e exemplo para o jurado.

## Previsão de chegada (Nível 1)

1. Coloca o ônibus no traçado do GTFS, com o mesmo método usado no gabarito da organização.
2. Soma o tempo mediano de cada trecho até o ponto pedido, aprendido nas chegadas observadas dos 3 sábados do histórico.
3. Onde não há histórico, usa o ritmo típico do traçado.

Medição nos 5 exemplos (trechos aprendidos só em 07/11 e 14/11, exemplos de 21/11, nota do script oficial):

| Linha | Linha de base | Partiu |
| --- | --- | --- |
| 629 | 45,2% | 80,6% |
| 557 | 38,3% | 76,0% |
| 483 | 26,1% | 63,7% |
| 867 | 46,9% | 89,6% |
| 863 | 42,6% | 71,1% |
| **Total** | | **77,2%** |

Ajustar pelo ritmo recente do próprio veículo piorou a nota (74,1% com peso 0,5; 67,9% com peso 1), então ficou desligado.

### Como rodar

Os dados da organização ficam na pasta `mobilidade/`, ao lado desta pasta, e não vão para o repositório.

```bash
uv venv --python 3.11 .venv && uv pip install --python .venv/bin/python -r requirements.txt
```

```bash
.venv/bin/python -m partiu.validar
```

```bash
.venv/bin/python -m partiu.previsao --gps ../mobilidade/caso-principal/gps-sabado-a.jsonl.xz ../mobilidade/caso-principal/gps-sabado-b.jsonl.xz --pedidos ../mobilidade/caso-principal/pedidos-de-previsao.csv --historico ../mobilidade/historico/chegadas-observadas-2026-11-07.csv.gz ../mobilidade/historico/chegadas-observadas-2026-11-14.csv.gz ../mobilidade/historico/chegadas-observadas-2026-11-21.csv.gz --saida saidas/previsoes-caso-principal.csv
```

Entregas: [saidas/previsoes-caso-principal.csv](saidas/previsoes-caso-principal.csv) e [saidas/previsoes-caso-adicional.csv](saidas/previsoes-caso-adicional.csv).

## O que veio pronto

- Dados, GTFS e scripts da organização do Builders Day (pasta `mobilidade/`). As funções de projeção no traçado e leitura do GPS em `partiu/gtfs.py` foram adaptadas de `mobilidade/scripts/chegadas_observadas.py`, e a validação usa `mobilidade/scripts/avaliar_previsao.py`.
- Bibliotecas: numpy, FastAPI, Uvicorn.
- Fonte dos dados: SMTR, Prefeitura do Rio de Janeiro.
- Leaflet e mapas do OpenStreetMap, via CDN.

### Como a IA foi usada para construir

- **Backend, previsão, detector e agentes:** escritos com o Claude Code (Claude Opus 5.5), revisados e testados pelo time.
- **Frontend (`partiu/web/`):** gerado pelo **GLM 5.4 (Z.ai) via dsh**, a partir de uma especificação fechada (`partiu/web/BRIEF.md`) com o contrato real da API. O resultado só foi aceito quando o oráculo `partiu/web/oraculo.sh` saiu com código 0: arquivos presentes, `node --check` em cada `.js`, endpoints usados por cada página, selo de horário simulado e páginas servidas com HTTP 200. Passou na primeira tentativa; depois revisamos o diff (só `partiu/web/`) e testamos no navegador.

## API (backend)

Replay de um sábado real de GPS (21/11/2026, 10h20 às 11h30). O relógio é do cliente: cada chamada manda o instante simulado `t` (epoch UTC), e o servidor só usa o que estava disponível naquele instante. Documentação interativa em `/docs`.

| Endpoint | O que faz |
| --- | --- |
| `GET /api/relogio` | Janela do replay |
| `GET /api/linhas` | Linhas do replay |
| `GET /api/linhas/{servico}` | Sentidos, pontos e traçado para o mapa |
| `GET /api/linhas/{servico}/veiculos?t=` | Ônibus da linha no instante |
| `GET /api/previsao?servico=&stop_id=&t=` | Próximos ônibus no ponto, com faixa de chegada e pessoas esperando |
| `POST /api/sinais` | Passageiro dá sinal: `{sessao, servico, stop_id, t, acessibilidade?}` |
| `DELETE /api/sinais/{id}?sessao=` | Cancela o sinal |
| `GET /api/motorista/{id_veiculo}?t=` | Próximos pontos e quantas pessoas esperam em cada um |

```bash
.venv/bin/uvicorn partiu.servidor:app --port 8000
```

### Deploy (VPS com Docker)

```bash
./scripts/prepara_dados.sh ../mobilidade
```

```bash
DOMINIO=partiu.casa docker compose up -d --build
```

O Caddy emite o HTTPS sozinho quando o DNS de `partiu.casa` aponta para o VPS.

## Agentes (Nível 3)

| Agente | O que decide | Ferramentas |
| --- | --- | --- |
| **Pergunta ao passageiro** (`claude-opus-5-5`, loop de ferramentas) | Se vale perguntar, a quem e o quê; pode decidir não perguntar | `ver_evento`, `ver_ponto`, `ver_veiculo`, `ver_respostas`, `perguntar`, `nao_perguntar` |
| **Triagem** (`claude-opus-5-5`, saída estruturada) | Confiança, avisar ou não, nível de comunicação e texto | Evento + respostas dos passageiros |
| **Operador do CCO** (humano) | Aceita, rejeita ou ajusta; fica em `decisoes.csv` | Painel do CCO |

Provedor de IA escolhido por variável de ambiente, sem mudar o código: com `ZAI_API_KEY`, os dois agentes usam o **GLM 5.3 Flash (Z.ai)**, pela API compatível com OpenAI e só biblioteca padrão; com `ANTHROPIC_API_KEY`, usam o Claude; `PARTIU_LLM` força um dos dois. Isso atende ao pedido de independência de fornecedor do desafio.

O evento vem de um detector por regras (`regras-partiu-v1`), então a triagem já usa um modelo diferente de quem gerou o evento. Sem `ANTHROPIC_API_KEY`, os dois agentes usam uma política por regras e cada linha registra `regras-fallback` como modelo.

| Endpoint | O que faz |
| --- | --- |
| `GET /api/perguntas?sessao=&t=` | Se o ônibus passou no ponto do sinal, o agente decide se pergunta; devolve as perguntas pendentes |
| `POST /api/perguntas/{id}/resposta` | `{sessao, resposta}` |
| `GET /api/cco/alertas?t=` | Alertas com evidência, respostas, triagem da IA e decisão |
| `POST /api/cco/alertas/{id_evento}/decisao` | `{decisao: aceitou/rejeitou/ajustou, operador, texto_final?}` |
| `GET /api/decisoes.csv`, `GET /api/eventos.csv` | Entregas dos Níveis 2 e 3 |

## Agenda, planejamento e chuva

| Endpoint | O que faz |
| --- | --- |
| `POST /api/agenda`, `GET /api/agenda?sessao=`, `DELETE /api/agenda/{id}` | Viagens da semana do passageiro (`dias`, `servico`, `stop_id`, `hora`) |
| `GET /api/agenda/avisos?sessao=&t=` | Aviso proativo para viagens da agenda na próxima hora do replay |
| `GET /api/agenda/progresso?sessao=` | Contribuições e nível; créditos Jaé aparecem só como simulação |
| `GET /api/planejamento/{servico}?dia=util` | Demanda declarada x viagens programadas no GTFS, por hora |
| `POST /api/embarques` | Jaé **simulado**: o passageiro "valida o cartão" num ônibus (prova de presença) |
| `GET /api/chuva` | Áreas de risco (Acari e Jardim Maravilha, Desafio 4) e previsão real de chuva de hoje |

`/api/perguntas`, `/api/cco/alertas` e `/api/eventos` aceitam `chuva_mm` (mm/h): o sábado do replay foi seco, então a chuva da demo é um **cenário simulado**. Com chuva, um ônibus muito mais lento que o normal dentro de área de risco vira `possivel_alagamento`, o agente pergunta a quem está a bordo e só a confirmação do passageiro leva a triagem a recomendar aviso.

As agendas de outros passageiros, usadas no gráfico de planejamento, são sintéticas e gravadas com `simulado=1`.

## Jaé (integração simulada)

Um toque do cartão Jaé no validador diz que **a pessoa entrou naquele ônibus, naquele ponto, naquela hora**. O Partiu usa isso para:

- **Confirmar a parada sem perguntar**: um "passou direto" com toque do Jaé no mesmo ônibus e ponto não chega ao CCO, e a pergunta aberta sobre aquele ônibus é respondida pelo próprio toque.
- **Tirar o "tô aqui" da cabine sozinho** quando a pessoa embarca.
- **Medir a espera real** (sinal → toque), e não só o que a previsão prometeu.
- **Estimar a lotação** (toques nos últimos 35 min ÷ 80 lugares) na cabine e no CCO.
- **Mostrar de onde a demanda sai de fato** (embarques por ponto e por linha), que alimenta o planejamento.
- **Saber quem está a bordo** de um ônibus parado ou numa área alagada, para perguntar e avisar só essas pessoas.

Sem identidade: a sessão do app é anônima e os painéis só mostram contagens. O volume de fundo (`simulado=1`) é sintético, gerado sobre o GPS real do replay ([partiu/jae.py](partiu/jae.py)); só os toques feitos no app refutam eventos. Endpoints: `POST /api/embarques`, `GET /api/jae/painel`. A integração real com a bilhetagem é proposta.
