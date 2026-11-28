"""Mesa de planejamento da semana (CCO): demanda declarada nas agendas x frota programada, com
recomendações (aumentar, reduzir ou criar viagens) que um humano aceita, ajusta ou rejeita.

As recomendações numéricas saem de regras auditáveis (regras-planejamento-v1). A IA, quando há chave,
só escreve o resumo para o operador, nunca muda os números. Sem chave, o resumo é por regras e diz isso.
"""
import json, math, statistics, time
from typing import Literal, Optional
from fastapi import HTTPException
from pydantic import BaseModel
from . import agentes, servidor as S
from .planejamento import DIAS, SERVICO_GTFS, planejamento

REGRAS = "regras-planejamento-v1"
FATOR_AUMENTAR = 1.5    # pessoas por viagem acima de 1,5x a mediana da linha → aumentar
FATOR_REDUZIR = 0.2     # abaixo de 0,2x a mediana, com 6+ viagens na hora → reduzir (agenda é amostra: corte só com folga grande)
MAX_AUMENTO = 2.0     # no máximo dobra a frota da hora (carro e motorista não aparecem do nada)
MAX_CORTE = 0.25      # corta no máximo 25% de uma vez


def cria_tabelas():
    with S.db() as c:
        c.executescript("""
        create table if not exists decisoes_planejamento (id integer primary key autoincrement,
            chave text, servico text, dia text, hora integer, acao text, viagens_atuais real,
            viagens_sugeridas real, viagens_decididas real, decisao text, nota text, criado_em real);
        """)


cria_tabelas()


def extras_aprovados(servico, dia):
    """Viagens a mais que um operador já aprovou (aumentar/criar) por hora: só elas podem ser retiradas."""
    with S.db() as c:
        rows = c.execute("""select hora, viagens_atuais, viagens_decididas from decisoes_planejamento
                            where servico=? and dia=? and acao in ('aumentar','criar') and decisao in ('aceitou','ajustou')
                            order by id""", (servico, dia)).fetchall()
    return {r["hora"]: max(0, (r["viagens_decididas"] or 0) - (r["viagens_atuais"] or 0)) for r in rows}


def recomenda_linha(servico, dia):
    # A frota programada no GTFS é o MÍNIMO LEGAL da concessão: o planejamento nunca recomenda ficar abaixo dela.
    # Aumenta acima do mínimo quando a demanda pede; reduz só as viagens extras já aprovadas, de volta ao mínimo.
    p = planejamento(servico, dia)
    extras = extras_aprovados(servico, dia)
    com_viagem = [h["pessoas_por_viagem"] for h in p["horas"] if h["pessoas_por_viagem"]]
    alvo = statistics.median(com_viagem) if com_viagem else 0
    recs = []
    for h in p["horas"]:
        minimo = h["viagens_programadas"]; v = minimo + extras.get(h["hora"], 0); dem = h["demanda_declarada_real"] + h["demanda_declarada_simulada"]
        ppv = (dem / v) if v else None; acao = None
        if not v and dem >= 1:
            acao, sug = "criar", min(4, max(1, math.ceil(dem / (FATOR_AUMENTAR * alvo)))) if alvo else 1
            motivo = f"{dem:.1f} pessoas declararam viagem nessa hora e não há viagem programada."
        elif ppv and alvo and ppv > FATOR_AUMENTAR * alvo:
            acao, sug = "aumentar", min(math.ceil(dem / (FATOR_AUMENTAR * alvo)), math.ceil(v * MAX_AUMENTO))
            motivo = f"{ppv:.1f} pessoas por viagem, {ppv / alvo:.1f}x a mediana da linha ({alvo:.1f})."
        elif v > minimo and ppv is not None and alvo and ppv < FATOR_REDUZIR * alvo:
            acao, sug = "reduzir", minimo     # só as viagens extras saem; volta ao mínimo legal da concessão
            motivo = f"Demanda caiu ({ppv:.1f} pessoas por viagem): retirar as {v - minimo:g} viagens extras e voltar ao mínimo da concessão ({minimo:g})."
        if not acao or (acao != "criar" and round(sug) == round(v)): continue
        delta = sug - v
        recs.append({"chave": f"{servico}|{dia}|{h['hora']}", "servico": servico, "dia": dia, "hora": h["hora"], "acao": acao,
                     "viagens_atuais": v, "minimo_legal": minimo, "viagens_sugeridas": sug, "delta": round(delta, 1), "demanda": round(dem, 1),
                     "pessoas_por_viagem": ppv, "motivo": motivo,
                     "prioridade": round(abs(delta) * (dem or 1), 1)})
    return p, alvo, recs


def resumo_por_regras(recs):
    if not recs: return "Nenhuma hora fora da faixa: a frota programada acompanha a demanda declarada."
    aum = [r for r in recs if r["acao"] in ("aumentar", "criar")]; red = [r for r in recs if r["acao"] == "reduzir"]
    partes = []
    if aum:
        top = sorted(aum, key=lambda r: -r["prioridade"])[:3]
        partes.append(f"{len(aum)} hora(s) pedem mais viagens; as mais urgentes: " +
                      ", ".join(f"linha {r['servico']} às {r['hora']}h (+{r['delta']:.0f})" for r in top) + ".")
    if red: partes.append(f"{len(red)} hora(s) com frota ociosa, que pode ser remanejada para os picos.")
    return " ".join(partes)


def resumo_ia(recs, dia):
    """Texto para o operador. Só a IA escreve; os números são das regras."""
    if not recs or not agentes.tem_llm():
        return resumo_por_regras(recs), REGRAS
    sistema = ("Você ajuda o planejador de ônibus da SMTR do Rio. Recebe recomendações calculadas por regras "
               "(demanda declarada pelos passageiros x viagens programadas no GTFS). Escreva em português, em até 4 frases, "
               "o que o operador deve olhar primeiro e por quê. Não invente números; use só os recebidos. "
               "Lembre que parte da demanda é simulada.")
    dados = json.dumps({"tipo_dia": dia, "recomendacoes": sorted(recs, key=lambda r: -r["prioridade"])[:15]}, ensure_ascii=False)
    try:
        if agentes.provedor() == "zai":
            from . import zai
            return zai.json_resposta(sistema, dados, "resumo (texto)")["resumo"], zai.MODELO
        resp = agentes._cliente().messages.create(model=agentes.MODELO_TRIAGEM, max_tokens=800, system=sistema,
                                                  messages=[{"role": "user", "content": dados}])
        return "".join(b.text for b in resp.content if b.type == "text").strip(), agentes.MODELO_TRIAGEM
    except Exception as e:
        return resumo_por_regras(recs) + f" (IA indisponível: {type(e).__name__})", REGRAS


@S.app.get("/api/planejamento-semana")
def planejamento_semana(dia: str = "util", ia: bool = True):
    if dia not in SERVICO_GTFS: raise HTTPException(400, "dia: util, sab ou dom")
    with S.db() as c:
        decididas = {r["chave"]: dict(r) for r in c.execute(
            "select * from decisoes_planejamento where id in (select max(id) from decisoes_planejamento group by chave)")}
        dias = DIAS[:5] if dia == "util" else [dia]
        tot = c.execute(f"select count(distinct sessao), sum(simulado=0) from agenda where dia in ({','.join('?' * len(dias))})", dias).fetchone()
    linhas, todas = [], []
    for s in S.LINHAS:
        p, alvo, recs = recomenda_linha(s, dia)
        for r in recs: r["decisao"] = decididas.get(r["chave"])
        todas += recs
        linhas.append({"servico": s, "mediana_pessoas_por_viagem": round(alvo, 1), "horas": p["horas"],
                       "horas_mais_pressionadas": p["horas_mais_pressionadas"],
                       "viagens_dia": round(sum(h["viagens_programadas"] for h in p["horas"]), 1),
                       "demanda_dia": round(sum(h["demanda_declarada_real"] + h["demanda_declarada_simulada"] for h in p["horas"]), 1),
                       "n_recomendacoes": len(recs)})
    todas.sort(key=lambda r: -r["prioridade"])
    resumo, modelo = resumo_ia([r for r in todas if not r["decisao"]], dia) if ia else (resumo_por_regras(todas), REGRAS)
    return {"dia": dia, "passageiros_com_agenda": tot[0] or 0, "registros_reais": tot[1] or 0,
            "linhas": linhas, "recomendacoes": todas, "resumo": resumo, "modelo_resumo": modelo, "regras": REGRAS,
            "aviso": "Parte da demanda é simulada (marcada). Recomendações são sugestões: nada muda na programação sem decisão humana."}


class DecisaoPlan(BaseModel):
    chave: str
    decisao: Literal["aceitou", "ajustou", "rejeitou"]
    viagens_decididas: Optional[float] = None
    nota: str = ""


@S.app.post("/api/planejamento-semana/decisao")
def decide(d: DecisaoPlan):
    try: servico, dia, hora = d.chave.split("|"); hora = int(hora)
    except Exception: raise HTTPException(400, "chave inválida")
    rec = next((r for r in recomenda_linha(servico, dia)[2] if r["hora"] == hora), None)
    if not rec: raise HTTPException(404, "recomendação não existe mais")
    vd = d.viagens_decididas if d.decisao == "ajustou" else rec["viagens_sugeridas"] if d.decisao == "aceitou" else rec["viagens_atuais"]
    with S.db() as c:
        c.execute("""insert into decisoes_planejamento (chave, servico, dia, hora, acao, viagens_atuais, viagens_sugeridas,
                     viagens_decididas, decisao, nota, criado_em) values (?,?,?,?,?,?,?,?,?,?,?)""",
                  (d.chave, servico, dia, hora, rec["acao"], rec["viagens_atuais"], rec["viagens_sugeridas"], vd, d.decisao, d.nota, time.time()))
    return {"ok": True}


@S.app.delete("/api/planejamento-semana/decisao")
def desfaz(chave: str):
    with S.db() as c: c.execute("delete from decisoes_planejamento where chave=?", (chave,))
    return {"ok": True}
