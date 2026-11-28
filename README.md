# Partiu

**Time:** 42 Legacy · **Integrantes:** Carlos Felipe e Daniel Vargas
**Trilha:** Prefeitura do Rio, Desafio 10 (Monitor Inteligente da Mobilidade) · Builders Day Rio, 28/11/2026

| Instância | Endereço | Para quê |
| --- | --- | --- |
| **Produção** | **https://partiu.casa** | A versão avaliada. Banco limpo antes da banca. |
| Desenvolvimento | https://dev.partiu.casa | Onde testamos as correções antes de subir para produção. Banco próprio. |

## O problema

No ponto de ônibus do Rio, quem espera não sabe se o ônibus vem, quando vem nem se vai parar. Quando ele passa direto, ninguém fica sabendo: o GPS registra a passagem, mas não a porta. O motorista não sabe quantas pessoas esperam nem quem precisa de rampa. E o CCO da SMTR decide com dados de GPS, sem ouvir quem está na rua.

## A solução, em uma frase

O Partiu mostra a chegada do ônibus como uma **janela honesta**, leva o **"Tô aqui"** do passageiro até a cabine do motorista (só a contagem, sem nome), pergunta a quem esperava **só o que o GPS não vê** e entrega ao CCO alertas com **fontes cruzadas** (GPS, passageiros e cartão Jaé) para **um humano decidir**.

## Para o jurado: teste em 3 cliques

Abra **https://partiu.casa**. As três telas ficam lado a lado, no mesmo relógio: o celular de quem espera, a cabine do motorista e o monitor do CCO. Na faixa escura, escolha uma cena. Cada uma roda sozinha, com legendas, e tem pausar, ◀ ▶ e pular.

1. **Vai parar? Não parou** (~50 s): ela dá o "Tô aqui", a cabine mostra 1 esperando, o ônibus passa direto, a IA propõe uma pergunta, **o operador aprova**, a pergunta chega só para ela e a resposta volta ao alerta.
2. **Vai parar? Parou** (~30 s): ela espera, o ônibus para, ela **paga com Jaé**, o app vira "você está a bordo" e a lotação estimada sobe na cabine e no mapa do CCO.
3. **Planejar a semana** (~35 s): ela cadastra a ida e a volta, a IA cruza as agendas com a frota do GTFS e **o operador aceita ou rejeita** o reforço.

Marque **"com chuva forte"** para ver o cenário de alagamento em Acari nas cenas 1 e 2. No celular, o palco vira abas.

## Os números

**Previsão de chegada:** 77,2% das chegadas dentro de 2 min, medidas pelo script oficial, sem vazamento (trechos aprendidos em 07 e 14/11, testados em 21/11). Até 5 min à frente, 96,5%.

| Linha | Linha de base | Partiu |
| --- | --- | --- |
| 629 | 45,2% | 80,6% |
| 557 | 38,3% | 76,0% |
| 483 | 26,1% | 63,7% |
| 867 | 46,9% | 89,6% |
| 863 | 42,6% | 71,1% |
| **Total** | 41,4% | **77,2%** |

Como funciona:

1. Coloca o ônibus no traçado do GTFS.
2. Soma o tempo mediano de cada trecho até o ponto pedido, aprendido nas chegadas observadas.
3. O GPS histórico alterna o rótulo do traçado entre variantes da mesma linha; a previsão tenta as variantes recentes, em vez de sumir com o ônibus.

Entregas: [saidas/previsoes-caso-principal.csv](saidas/previsoes-caso-principal.csv) e [saidas/previsoes-caso-adicional.csv](saidas/previsoes-caso-adicional.csv).

## As três telas

| Quem | Tela | O que faz |
| --- | --- | --- |
| **Quem espera** | `passageiro.html` | Previsão como janela; "Tô aqui" com ♿/👶. A IA pergunta só quando um humano aprova. Relatar por iniciativa própria (chuva, alagamento, lotado, não parou). Planejador da semana com várias viagens; pontos e créditos Jaé (simulados). |
| **Quem dirige** | `motorista.html` | Navegação com o mapa sempre para frente; quantas pessoas esperam em cada ponto, nunca quem. Lotação estimada pelo Jaé. Áreas de risco quando chove. |
| **Quem decide** | `cco.html` | Mesa de decisão: 3 números, mapa vivo com alertas pulsando e fila de até 3 decisões com "N fontes concordam". Tudo o resto fica em "ver tudo". |
| | `planejamento.html` | Demanda das agendas x frota do GTFS, com recomendações por linha e hora. A frota do GTFS é o **mínimo legal da concessão**: o planejamento só aumenta, e só reduz viagens extras já aprovadas, de volta ao mínimo. |

## O fluxo agêntico

```
detector por regras (GPS) ──► evento ──► agente de pergunta ──► pergunta PROPOSTA
                                              │                       │
                                              │            operador aprova no CCO
                                              ▼                       ▼
                          triagem por LLM (confiança, avisar?)   passageira responde
                                              │                       │
                                              └──────► mesa do CCO ◄──┘
                                                          │
                                         humano aceita / ajusta / rejeita
                                                          │
                                    só o aceito vira aviso público (/api/avisos)
```

| Agente | O que decide |
| --- | --- |
| **Detector** (`regras-partiu-v1`) | passou direto, parado, intervalo grande, comboio, possível alagamento |
| **Pergunta** (LLM com ferramentas) | Se vale perguntar, a quem e o quê. Pode decidir não perguntar. No "passou direto", a pergunta só sai com aprovação humana. |
| **Triagem** (LLM, saída estruturada) | Confiança, avisar ou não, nível de comunicação e texto sugerido |
| **Planejamento** (regras + LLM no resumo) | Os números saem de regras auditáveis; a IA só escreve o resumo para o operador |
| **Operador do CCO** (humano) | Aceita, ajusta ou rejeita. Fica registrado em `decisoes.csv`. |

O provedor de IA é escolhido por variável de ambiente, sem mudar o código. Com `ZAI_API_KEY`, usa o GLM 5.3 Flash (Z.ai); com `ANTHROPIC_API_KEY`, usa o Claude; `PARTIU_LLM` força um dos dois. Sem chave, tudo cai para regras e cada registro diz `regras-fallback`.

## Jaé (integração simulada)

Um toque do cartão no validador diz que **a pessoa entrou naquele ônibus, naquele ponto, naquela hora**. Com isso o Partiu:

- **confirma a parada** sem perguntar;
- tira o "Tô aqui" da cabine;
- mede a **espera real**;
- **estima a lotação** (toques nos últimos 35 min ÷ 80 lugares);
- mostra **de onde a demanda sai** de fato;
- sabe **quem está a bordo** de um ônibus parado ou numa área alagada.

Não há identidade: a sessão é anônima e os painéis só mostram contagens. O volume de fundo é sintético, gerado sobre o GPS real do replay e marcado com `simulado=1`. A integração real com a bilhetagem é uma proposta.

## O que é real e o que é simulado

- **Real:** GPS, GTFS e chegadas observadas da SMTR (replay de um sábado, 21/11/2026, das 10h20 às 11h30). O relógio é simulado no cliente, e o servidor só usa o que estava disponível em cada instante.
- **Simulado:** a chuva (o sábado foi seco, então a chuva é um cenário em `chuva_mm`), as agendas de outros passageiros, os toques Jaé de fundo e os créditos Jaé.

## Infraestrutura: produção e desenvolvimento

Uma VM Ubuntu 24.04, com Docker Compose e Caddy (HTTPS automático):

| Serviço | Domínio | Código | Banco |
| --- | --- | --- | --- |
| `app` | partiu.casa, www.partiu.casa | `~/partiu` | volume `estado` |
| `app-dev` (perfil `dev`) | dev.partiu.casa | `~/partiu-dev` | volume `estado-dev` |
| `caddy` | 80 e 443 | `Caddyfile` | certificados no volume `caddy` |

O fluxo é: a mudança sobe primeiro para `~/partiu-dev`, é testada em dev.partiu.casa e só depois vai para `~/partiu`. Cada instância tem o seu banco, então os testes de dev não sujam produção. As chaves de IA ficam só no `.env` da VM.

```bash
./scripts/prepara_dados.sh ../mobilidade
```

```bash
DOMINIO=partiu.casa docker compose up -d --build
```

```bash
docker compose --profile dev up -d --build app-dev
```

## Rodar localmente e testar

```bash
uv venv --python 3.11 .venv && uv pip install --python .venv/bin/python -r requirements.txt
```

```bash
.venv/bin/uvicorn partiu.servidor:app --port 8000
```

```bash
.venv/bin/python -m partiu.validar
```

```bash
python3 scripts/testa_jornadas.py http://127.0.0.1:8000
```

```bash
PARTIU_URL=http://127.0.0.1:8000 bash partiu/web/oraculo.sh
```

- **`partiu.validar`** mede a previsão com o script oficial.
- **`testa_jornadas.py`** percorre as jornadas pela API, sem navegador: previsão em todas as linhas, sinal → cabine, passou direto → aprovação → pergunta → CCO, Jaé, chuva e agenda.
- **`oraculo.sh`** confere o frontend: páginas, endpoints usados e sintaxe dos JavaScripts.

A documentação interativa da API fica em `/docs`.

## Como a IA foi usada para construir

- **Backend, previsão, detector, agentes, Jaé e demo:** Claude Code (Claude Opus 5.5), revisados e testados pelo time.
- **Primeira versão do frontend:** GLM 5.4 (Z.ai) via dsh, a partir de uma especificação fechada (`partiu/web/BRIEF.md`). Só foi aceita quando o oráculo `partiu/web/oraculo.sh` saiu com código 0.

## O que veio pronto

- Dados, GTFS e scripts da organização (pasta `mobilidade/`, fora do repositório). A projeção no traçado foi adaptada de `chegadas_observadas.py`, e a validação usa `avaliar_previsao.py`.
- Fonte dos dados: SMTR, Prefeitura do Rio de Janeiro.
- Bibliotecas: numpy, FastAPI e Uvicorn. Leaflet e mapas do OpenStreetMap via CDN.
