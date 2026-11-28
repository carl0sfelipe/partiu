# Partiu

App do passageiro com agente para o ônibus do Rio: diz quando o ônibus chega, deixa o passageiro dar sinal pelo celular e pergunta só o que o GPS não vê. O que o passageiro responde vira alerta para o operador do CCO e dado de planejamento para a SMTR.

- **Trilha:** Prefeitura do Rio, Desafio 10 (Monitor Inteligente da Mobilidade)
- **Domínio:** partiu.casa
- **Time e integrantes:** a preencher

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
