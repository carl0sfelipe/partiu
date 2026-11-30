"""Rotas dos agentes: perguntas ao passageiro, alertas do CCO com triagem e decisão humana."""
import csv, io, json, time
from typing import Optional
from fastapi import HTTPException
from fastapi.responses import PlainTextResponse
from pydantic import BaseModel
from . import servidor as S
from .agentes import agente_pergunta, agente_triagem, tem_llm, ia_simulada
from .detector import detecta, trajetoria
from .gtfs import iso
from .jae import parou_com_jae

TIPOS_CCO = ("passou_direto", "possivel_alagamento", "parado", "buraco", "comboio")
MAX_TRIAGENS_POR_CHAMADA = 6


def cria_tabelas():
    with S.db() as c:
        c.executescript("""
        create table if not exists eventos (id_evento text primary key, tipo text, servico text, t_sim real, dados text);
        create table if not exists agente_execucoes (id_evento text primary key, decisao text, motivo text, modelo text, passos text, criado_em real);
        create table if not exists perguntas (id integer primary key autoincrement, id_evento text, sessao text, texto text,
            opcoes text, modelo text, criado_em real, resposta text, respondido_em real);
        create table if not exists triagens (id_evento text primary key, avaliado_em text, modelo_triagem text, confianca real,
            recomendacao text, nivel_comunicacao text, texto_sugerido text, justificativa text, n_respostas integer);
        create table if not exists embarques (id integer primary key autoincrement, sessao text, id_veiculo text, servico text, t_sim real);
        create table if not exists decisoes (id_evento text primary key, decisao_humana text, operador text, decidido_em text, texto_final text);
        """)


cria_tabelas()
with S.db() as _c:
    if "aprovada" not in {r[1] for r in _c.execute("pragma table_info(perguntas)")}:
        _c.execute("alter table perguntas add column aprovada integer default 1")
    _c.execute("create table if not exists relatos (id integer primary key autoincrement, sessao text, servico text, stop_id text, tipo text, t_sim real)")


def guarda_evento(e, t):
    with S.db() as c:
        c.execute("insert or ignore into eventos values (?,?,?,?,?)", (e["id_evento"], e["tipo"], e["servico"], t, json.dumps(e, ensure_ascii=False)))


def respostas(id_evento):
    with S.db() as c:
        return [dict(r) for r in c.execute("select texto, opcoes, resposta, modelo from perguntas where id_evento=?", (id_evento,))]


def contexto(e, t, sessoes):
    def ponto(stop_id):
        with S.db() as c:
            n = c.execute("select count(*) from sinais where stop_id=? and ativo=1 and t_sim<=? and t_sim>?",
                          (stop_id, t, t - S.VALIDADE_SINAL)).fetchone()[0]
        return {"stop_id": stop_id, "pessoas_com_sinal": n, "sessoes_candidatas": sessoes}

    def veiculo(v):
        if v not in S.replay.gps: return {"erro": "veículo desconhecido"}
        s, traj = trajetoria(S.replay, v, t)
        pts = traj[-8:]
        vel = [(b[1] - a[1]) / (b[0] - a[0]) * 3.6 for a, b in zip(pts, pts[1:]) if b[0] > a[0]]
        return {"tracado": s, "trajetoria": [{"hora": iso(x[0]), "metros": round(x[1])} for x in pts],
                "velocidades_kmh": [round(x) for x in vel]}

    def cria_pergunta(sessao, texto, opcoes, modelo):
        with S.db() as c:
            # "passou direto": a pergunta fica como PROPOSTA até um operador do CCO aprovar o envio
            aprovada = 0 if e["tipo"] == "passou_direto" else 1
            return c.execute("insert into perguntas (id_evento, sessao, texto, opcoes, modelo, criado_em, aprovada) values (?,?,?,?,?,?,?)",
                             (e["id_evento"], sessao, texto, json.dumps(opcoes, ensure_ascii=False), modelo, time.time(), aprovada)).lastrowid

    return {"ponto": ponto, "veiculo": veiculo, "respostas": respostas, "candidatos": sessoes, "cria_pergunta": cria_pergunta}


def roda_agente(e, t, sessoes):
    with S.db() as c:
        if c.execute("select 1 from agente_execucoes where id_evento=?", (e["id_evento"],)).fetchone(): return
        c.execute("insert into agente_execucoes (id_evento, decisao, criado_em) values (?, 'rodando', ?)", (e["id_evento"], time.time()))
    # passou direto: o rascunho da pergunta sai na hora (regras) e vai para aprovação humana no CCO;
    # os demais casos (a bordo, parado, alagamento) o agente decide se e o que perguntar
    from .agentes import _pergunta_por_regras
    r = (_pergunta_por_regras if e["tipo"] == "passou_direto" else agente_pergunta)(e, contexto(e, t, sessoes))
    with S.db() as c:
        c.execute("update agente_execucoes set decisao=?, motivo=?, modelo=?, passos=? where id_evento=?",
                  (r["decisao"], r.get("resumo") or r.get("motivo"), r["modelo"], json.dumps(r.get("passos", [])), e["id_evento"]))


@S.app.get("/api/perguntas")
def perguntas(sessao: str, t: float, chuva_mm: float = 0.0):
    """O app do passageiro chama isto de tempos em tempos. Se o ônibus passou pelo ponto onde a pessoa
    deu sinal, o agente decide se pergunta algo. Devolve as perguntas pendentes dessa sessão."""
    S.janela(t)
    with S.db() as c:
        meus = [tuple(r) for r in c.execute("select id, servico, stop_id, t_sim from sinais where sessao=? and ativo=1 and t_sim<=? and t_sim>?",
                                             (sessao, t, t - S.VALIDADE_SINAL))]
    for sid, servico, stop_id, t_sim in meus:
        with S.trava: evs = detecta(S.replay, t, [(sid, servico, stop_id, t_sim)], servico)
        for e in evs:
            if e["tipo"] != "passou_direto": continue
            if parou_com_jae(e, t, sessao): continue        # o Jaé registrou alguém entrando ali: parou
            guarda_evento(e, t)
            roda_agente(e, t, [sessao])     # o evento nasceu do sinal desta pessoa: só ela pode confirmar
    # a bordo (Jaé simulado): ônibus parado ou possível alagamento com este passageiro dentro
    with S.db() as c:
        bordo = [tuple(r) for r in c.execute("select id_veiculo, servico from embarques where sessao=? and t_sim<=? and t_sim>?", (sessao, t, t - 3600))]
    for v, servico in bordo:
        with S.trava: evs = detecta(S.replay, t, [], servico, chuva_mm)
        for e in evs:
            if e["id_veiculo"] != v or e["tipo"] not in ("possivel_alagamento", "parado"): continue
            guarda_evento(e, t)
            with S.db() as c:
                abordo = [r[0] for r in c.execute("select distinct sessao from embarques where id_veiculo=? and t_sim<=? and t_sim>?", (v, t, t - 3600))]
            roda_agente(e, t, abordo)
    with S.db() as c:
        return [dict(r, opcoes=json.loads(r["opcoes"])) for r in
                c.execute("select id, id_evento, texto, opcoes, modelo from perguntas where sessao=? and resposta is null and coalesce(aprovada,1)=1", (sessao,))]


class Resposta(BaseModel):
    sessao: str
    resposta: str


@S.app.post("/api/perguntas/{id}/resposta")
def responde(id: int, r: Resposta):
    with S.db() as c:
        p = c.execute("select opcoes, id_evento from perguntas where id=? and sessao=?", (id, r.sessao)).fetchone()
        if not p: raise HTTPException(404, "pergunta não encontrada")
        if r.resposta not in json.loads(p["opcoes"]): raise HTTPException(400, "resposta fora das opções")
        c.execute("update perguntas set resposta=?, respondido_em=? where id=?", (r.resposta, time.time(), id))
        c.execute("delete from triagens where id_evento=?", (p["id_evento"],))     # nova evidência: refaz a triagem
        c.execute("update sinais set ativo=0 where sessao=? and ativo=1", (r.sessao,))  # o ônibus já passou
    return {"ok": True}


def triagem(e):
    rs = [x for x in respostas(e["id_evento"]) if x["resposta"]]
    with S.db() as c:
        row = c.execute("select * from triagens where id_evento=?", (e["id_evento"],)).fetchone()
        if row: return dict(row)
    tr = agente_triagem(e, rs)
    tr.update(id_evento=e["id_evento"], avaliado_em=iso(time.time()), n_respostas=len(rs))
    with S.db() as c:
        c.execute("insert or replace into triagens values (?,?,?,?,?,?,?,?,?)",
                  (tr["id_evento"], tr["avaliado_em"], tr["modelo_triagem"], tr["confianca"], tr["recomendacao"],
                   tr["nivel_comunicacao"], tr["texto_sugerido"], tr["justificativa"], tr["n_respostas"]))
    return tr


@S.app.get("/api/cco/alertas")
def alertas(t: float, servico: Optional[str] = None, chuva_mm: float = 0.0):
    """Painel do CCO: eventos no instante t (e os já guardados), com triagem da IA e decisão humana."""
    S.janela(t)
    with S.trava: novos = detecta(S.replay, t, S.sinais_ativos(t), servico, chuva_mm)
    for e in novos:
        if e["tipo"] in TIPOS_CCO: guarda_evento(e, t)
    with S.db() as c:
        evs = [json.loads(r[0]) for r in c.execute("select dados from eventos where t_sim<=? order by t_sim desc", (t,))]
        dec = {r["id_evento"]: dict(r) for r in c.execute("select * from decisoes")}
    if servico: evs = [e for e in evs if e["servico"] == servico]
    prioridade = {"possivel_alagamento": 0, "relato_passageiro": 0, "passou_direto": 1, "buraco": 2, "parado": 3, "comboio": 4}
    evs.sort(key=lambda e: (e["id_evento"] in dec, prioridade.get(e["tipo"], 9), e["detectado_em"]))
    # pendentes: os 50 mais prioritários; decididos: sempre todos (a aba "decididos" nunca esvazia)
    pend_todos = [e for e in evs if e["id_evento"] not in dec]
    decid = [e for e in evs if e["id_evento"] in dec]
    nomes = {}
    for e in pend_todos[:50] + decid:
        if e.get("stop_id") and e["servico"] in S.replay.linhas and "stop_nome" not in e:
            if e["servico"] not in nomes:
                nomes[e["servico"]] = {p["stop_id"]: p["nome"] for s_ in S.replay.linha(e["servico"]) for p in s_["pontos"]}
            e["stop_nome"] = nomes[e["servico"]].get(e["stop_id"], "")
    feitas, out = 0, []
    for e in pend_todos[:50] + decid:
        with S.db() as c:
            tem = c.execute("select 1 from triagens where id_evento=?", (e["id_evento"],)).fetchone()
        tr = None
        if e["tipo"] == "relato_passageiro":
            n = e.get("n", 1)
            tr = {"id_evento": e["id_evento"], "avaliado_em": e["detectado_em"], "modelo_triagem": "regras", "confianca": min(0.9, 0.4 + 0.2 * n),
                  "recomendacao": "avisar" if n >= 2 else "monitorar", "nivel_comunicacao": "alerta_generico" if n >= 2 else "nenhum",
                  "texto_sugerido": e["descricao"], "justificativa": f"{n} relato(s) de passageiros no mesmo ponto; mais relatos aumentam a confiança.", "n_respostas": 0}
        elif tem or feitas < MAX_TRIAGENS_POR_CHAMADA:
            if not tem: feitas += 1
            tr = triagem(e)
        with S.db() as c:
            pend = c.execute("select texto, opcoes, count(*) n from perguntas where id_evento=? and aprovada=0 group by texto", (e["id_evento"],)).fetchone()
        prop = {"texto": pend["texto"], "opcoes": json.loads(pend["opcoes"]), "destinatarios": pend["n"]} if pend else None
        out.append({"evento": e, "respostas": [x for x in respostas(e["id_evento"]) if x["resposta"]],
                    "triagem": tr, "decisao": dec.get(e["id_evento"]), "pergunta_proposta": prop})
    return {"ia_ativa": tem_llm() or ia_simulada(), "alertas": out, "total_pendentes": len(pend_todos)}


class Decisao(BaseModel):
    decisao: str          # aceitou | rejeitou | ajustou
    operador: str
    texto_final: Optional[str] = None


@S.app.post("/api/cco/alertas/{id_evento}/decisao")
def decide(id_evento: str, d: Decisao):
    if d.decisao not in ("aceitou", "rejeitou", "ajustou"): raise HTTPException(400, "decisao: aceitou, rejeitou ou ajustou")
    if not d.operador.strip(): raise HTTPException(400, "informe o operador")
    with S.db() as c:
        if not c.execute("select 1 from triagens where id_evento=?", (id_evento,)).fetchone():
            raise HTTPException(400, "alerta ainda sem triagem")
        c.execute("insert or replace into decisoes values (?,?,?,?,?)", (id_evento, d.decisao, d.operador.strip(), iso(time.time()), d.texto_final))
    return {"ok": True}


@S.app.get("/api/decisoes.csv", response_class=PlainTextResponse)
def decisoes_csv():
    with S.db() as c:
        rows = c.execute("""select t.id_evento, t.avaliado_em, t.modelo_triagem, t.confianca as confianca_triagem, t.recomendacao,
                            t.texto_sugerido, t.justificativa, d.decisao_humana, d.operador, d.decidido_em, d.texto_final
                            from decisoes d join triagens t using (id_evento) order by d.decidido_em""").fetchall()
    f = io.StringIO(); w = csv.writer(f)
    w.writerow(["id_evento", "avaliado_em", "modelo_triagem", "confianca_triagem", "recomendacao", "texto_sugerido",
                "justificativa", "decisao_humana", "operador", "decidido_em", "texto_final"])
    for r in rows: w.writerow(list(r))
    return f.getvalue()


@S.app.get("/api/eventos.csv", response_class=PlainTextResponse)
def eventos_csv():
    from .eventos_csv import CAMPOS
    with S.db() as c:
        evs = [json.loads(r[0]) for r in c.execute("select dados from eventos order by t_sim")]
    f = io.StringIO(); w = csv.DictWriter(f, CAMPOS, extrasaction="ignore"); w.writeheader()
    for e in evs: w.writerow(e)
    return f.getvalue()


# /api/embarques (Jaé simulado) mora em jae.py


@S.app.get("/api/chuva")
def chuva_info():
    """Áreas de risco (com fonte) e a previsão REAL de chuva de hoje. O replay usa um cenário simulado (chuva_mm)."""
    from .chuva import AREAS, previsao_real
    return {"areas": AREAS, "previsao_real_hoje": previsao_real(),
            "cenarios": {"sem chuva": 0, "fraca": 2, "moderada": 10, "forte": 30},
            "aviso": "O sábado do replay foi seco; a chuva na demo é um cenário simulado passado em chuva_mm."}


@S.app.get("/api/avisos")
def avisos_publicos(servico: str, t: float):
    """Recados da operação para o passageiro: só alertas que um operador aceitou ou ajustou
    e cuja triagem recomendou avisar. Nada vai a público sem revisão humana."""
    S.janela(t)
    with S.db() as c:
        rows = c.execute("""select e.id_evento, e.tipo, e.t_sim, coalesce(nullif(d.texto_final,''), t.texto_sugerido) as texto,
                                   d.decidido_em, t.nivel_comunicacao
                            from eventos e join decisoes d using (id_evento) join triagens t using (id_evento)
                            where e.servico=? and e.t_sim<=? and d.decisao_humana in ('aceitou','ajustou')
                              and t.recomendacao='avisar' order by e.t_sim desc limit 5""", (servico, t)).fetchall()
    return [dict(r) for r in rows if r["texto"]]


@S.app.post("/api/cco/alertas/{id_evento}/perguntar")
def aprova_pergunta(id_evento: str):
    """O operador aprova a pergunta proposta: ela chega a quem deu sinal no ponto."""
    with S.db() as c:
        n = c.execute("update perguntas set aprovada=1 where id_evento=? and aprovada=0", (id_evento,)).rowcount
    if not n: raise HTTPException(404, "nenhuma pergunta pendente para esse alerta")
    return {"ok": True, "enviadas": n}


RELATOS = {"chuva": "Chuva forte", "alagamento": "Alagamento", "lotado": "Ônibus lotado", "nao_parou": "Ônibus não parou"}


class Relato(BaseModel):
    sessao: str
    servico: str
    stop_id: str
    tipo: str
    t: float


@S.app.post("/api/relatos")
def relata(r: Relato):
    """Iniciativa do passageiro: ele conta o que vê. Vira alerta no CCO (agrupado por ponto e tipo)."""
    S.janela(r.t)
    if r.tipo not in RELATOS: raise HTTPException(400, "tipo de relato inválido")
    with S.db() as c:
        c.execute("insert into relatos (sessao, servico, stop_id, tipo, t_sim) values (?,?,?,?,?)", (r.sessao, r.servico, r.stop_id, r.tipo, r.t))
        n = c.execute("select count(distinct sessao) from relatos where servico=? and stop_id=? and tipo=? and t_sim>?",
                      (r.servico, r.stop_id, r.tipo, r.t - 1800)).fetchone()[0]
    nome = next((p["nome"] for s_ in S.replay.linha(r.servico) for p in s_["pontos"] if p["stop_id"] == r.stop_id), r.stop_id) if r.servico in S.replay.linhas else r.stop_id
    ev = {"id_evento": f"rel-{r.servico}-{r.stop_id}-{r.tipo}", "detectado_em": iso(r.t), "tipo": "relato_passageiro",
          "servico": r.servico, "id_veiculo": "", "stop_id": r.stop_id, "n": n,
          "descricao": f"{RELATOS[r.tipo]} relatado por {n} passageiro(s) no ponto {nome} (linha {r.servico}).",
          "evidencia": "Relato espontâneo no app; sem identidade.", "confianca": min(0.9, 0.4 + 0.2 * n), "modelo_detector": "relato-passageiro"}
    with S.db() as c:
        c.execute("insert or replace into eventos values (?,?,?,?,?)", (ev["id_evento"], ev["tipo"], ev["servico"], r.t, json.dumps(ev, ensure_ascii=False)))
    return {"ok": True, "relatos_no_ponto": n}
