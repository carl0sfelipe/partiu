# Refino final do MVP — Partiu

Você é o designer/engenheiro de frontend que fecha o MVP para a banca do Builders Day Rio (hoje, entrega 17h30). Mexa **só em `partiu/web/`**. Não altere o backend (`partiu/*.py`). Contrato da API: `BRIEF.md` (vale tudo que está lá). Visual: o que já existe em `estilo.css` (tokens `--ink #062E2B`, `--lime #DDF45B`, etc.) e `referencia-design.html`. Sem nomes de lugares inventados — só dados que vêm da API.

## O que muda

1. **Home = palco de demonstração (`index.html`)**. Desktop mostra, lado a lado:
   - **Celular do passageiro** (o app atual de quem espera: linha/ponto → janela → "Tô aqui" → pergunta da IA → avisos).
   - **Celular do motorista** com cara de **navegação estilo Waze** (mapa ocupando a tela, rota da linha, posição do ônibus, próximo ponto em destaque) + extras do Partiu: número grande de pessoas esperando no próximo ponto, ícones ♿ 👶, lista dos próximos pontos com contagem, alerta de chuva/alagamento quando houver (`/api/eventos?chuva_mm=`). Escolhe o veículo pela linha (`/api/linhas/{s}/veiculos`), não por código digitado.
   - **Monitor da operação (CCO)**: moldura de monitor/desktop largo (não celular), com o painel de alertas, triagem, Aceitar/Rejeitar/Ajustar, métricas e CSVs.
   Os três compartilham o **mesmo relógio de replay** (1×/10×/30×) — o que o passageiro faz aparece na cabine e no CCO.
   Implementação livre (iframes das páginas reais em molduras é aceitável e recomendado). Em tela estreita (<1060px) a home vira abas Passageiro / Motorista / Operação.
2. **Páginas individuais continuam funcionando**: `passageiro.html` (o app de quem espera em tela cheia), `motorista.html`, `cco.html` (este desenhado para desktop: layout em colunas, não coluna de celular).
3. **Agenda/cronograma antecipado sai do app principal** e vai para uma página própria `agenda.html` (+ `agenda.js`): escolher linha, ponto, dias, hora; listar/apagar; progresso e avisos (`/api/planejamento/...` como em BRIEF.md/código atual). No app do passageiro fica só um link "Programar minha semana →".
4. **Insights**: escreva `INSIGHTS.md` (curto, em português) com o que você mudaria/acrescentaria para ganhar a banca: 5–10 pontos priorizados, cada um com o porquê. Inclua problemas de UX que você viu.

## Regras
- Versione os assets nos HTML com `?v=3`.
- Mantenha `oraculo.sh` passando (rode `bash partiu/web/oraculo.sh` a partir de `partiu/` com o servidor local em :8000 — se não estiver de pé, suba com `.venv/bin/uvicorn partiu.servidor:app --port 8000`). Se a mudança de páginas exigir, atualize o oráculo **sem remover checagens existentes** (pode redirecioná-las para a página nova).
- Não baixe navegadores nem instale nada globalmente; não apague dados de `partiu.db`.
