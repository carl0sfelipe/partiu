"""Integração SIMULADA com o Jaé (bilhetagem do Rio).

O que um toque do cartão no validador diz, e o que o Partiu tira disso:
  - a pessoa ENTROU naquele ônibus, naquele ponto, naquela hora;
  - logo o ônibus PAROU ali (refuta um "passou direto" sem perguntar a ninguém);
  - o sinal "tô aqui" dela pode sair da cabine sozinho;
  - quanto ela ESPEROU de verdade (sinal → toque), não só o que a previsão prometeu;
  - quantas pessoas estão a bordo (toques recentes no veículo) → lotação estimada;
  - de onde a demanda sai de fato (toques por ponto e hora) → planejamento da linha;
  - quem está dentro de um ônibus parado ou numa área alagada → a quem perguntar e avisar.

Nada disso usa a identidade da pessoa: a sessão do app é anônima e os painéis só mostram contagens.
Os toques marcados simulado=1 são sintéticos, gerados a partir do GPS real do replay para a demo ter volume;
os toques da demo (simulado=0) são os que alguém fez no app. Só os toques do app refutam eventos.
"""
import math, random, threading, time
from typing import Optional
from fastapi import HTTPException
from pydantic import BaseModel
from . import servidor as S

DURACAO_MEDIA_VIAGEM = 35 * 60      # sem o toque de saída, quem tocou há mais que isso já desceu (estimativa)
CAPACIDADE = 80                      # ônibus convencional: ~80 pessoas (sentadas + em pé)
JANELA_REFUTA = 15 * 60
AVISO = ("Jaé SIMULADO: a integração real com a bilhetagem é proposta. Toques do app são da demo; "
         "o volume de fundo é sintético, gerado sobre o GPS real do replay. Sem identidade: só contagens.")


def cria_tabela():
    with S.db() as c:
        c.execute("create table if not exists embarques (id integer primary key autoincrement, sessao text, id_veiculo text, servico text, t_sim real)")
        cols = {r[1] for r in c.execute("pragma table_info(embarques)")}
        for col, tipo in (("stop_id", "text"), ("simulado", "integer default 0"), ("espera_s", "real")):
            if col not in cols: c.execute(f"alter table embarques add column {col} {tipo}")


cria_tabela()


# ---------------------------------------------------------------- o toque
class Embarque(BaseModel):
    sessao: str
    id_veiculo: str
    t: float
    stop_id: Optional[str] = None


@S.app.post("/api/embarques")
def embarca(b: Embarque):
    """O passageiro 'valida o Jaé' num ônibus. Confirma a parada, tira o sinal da cabine e mede a espera real."""
    S.janela(b.t)
    with S.trava:
        ant = S.replay.disponiveis(b.id_veiculo, b.t) if b.id_veiculo in S.replay.gps else []
    if not ant: raise HTTPException(404, "veículo sem posição nesse instante")
    servico = ant[-1][4]
    with S.db() as c:
        sinal = c.execute("select id, stop_id, t_sim from sinais where sessao=? and ativo=1 and t_sim<=? order by t_sim desc limit 1",
                          (b.sessao, b.t)).fetchone()
        stop = b.stop_id or (sinal["stop_id"] if sinal else None)
        espera = (b.t - sinal["t_sim"]) if sinal and sinal["stop_id"] == stop else None
        c.execute("insert into embarques (sessao, id_veiculo, servico, t_sim, stop_id, simulado, espera_s) values (?,?,?,?,?,0,?)",
                  (b.sessao, b.id_veiculo, servico, b.t, stop, espera))
        c.execute("update sinais set ativo=0 where sessao=? and ativo=1", (b.sessao,))
        # pergunta aberta sobre esse ônibus nesse ponto: o toque já responde
        pend = c.execute("""select p.id, e.dados from perguntas p join eventos e using (id_evento)
                            where p.sessao=? and p.resposta is null""", (b.sessao,)).fetchall()
        respondidas = 0
        for p in pend:
            if f'"id_veiculo": "{b.id_veiculo}"' in p["dados"] and '"passou_direto"' in p["dados"]:
                c.execute("update perguntas set resposta=?, respondido_em=? where id=?", ("Parou e eu embarquei (confirmado pelo Jaé)", time.time(), p["id"]))
                respondidas += 1
    return {"ok": True, "simulado": True, "servico": servico, "stop_id": stop,
            "espera_min": None if espera is None else round(espera / 60, 1),
            "a_bordo_estimado": a_bordo(b.id_veiculo, b.t), "perguntas_respondidas": respondidas}


# ---------------------------------------------------------------- o que os toques dizem
def a_bordo(id_veiculo, t):
    with S.db() as c:
        return c.execute("select count(*) from embarques where id_veiculo=? and t_sim<=? and t_sim>?",
                         (id_veiculo, t, t - DURACAO_MEDIA_VIAGEM)).fetchone()[0]


def parou_com_jae(e, t, sessao=None):
    """Um toque do app nesse ônibus, nesse ponto, perto da hora: o ônibus parou. O 'passou direto' cai."""
    if e.get("tipo") != "passou_direto" or not e.get("stop_id"): return False
    with S.db() as c:
        # só o toque da própria pessoa conta: replays repetidos da demo não podem calar a pergunta de outra sessão
        return bool(c.execute("""select 1 from embarques where simulado=0 and sessao=? and id_veiculo=? and stop_id=?
                                 and t_sim<=? and t_sim>?""", (sessao, e["id_veiculo"], e["stop_id"], t, t - JANELA_REFUTA)).fetchone())


def _nomes(servico):
    out = {}
    if servico in S.replay.linhas:
        for s in S.replay.linha(servico):
            for p in s["pontos"]: out[p["stop_id"]] = p["nome"]
    return out


@S.app.get("/api/jae/painel")
def painel(t: float, servico: Optional[str] = None):
    """Leitura do CCO: embarques, lotação estimada, pontos de maior demanda, espera real e eventos refutados."""
    S.janela(t)
    filtro, args = ("and servico=?", (servico,)) if servico else ("", ())
    with S.db() as c:
        hora = [dict(r) for r in c.execute(f"""select servico, count(*) n from embarques where t_sim<=? and t_sim>? {filtro}
                                              group by servico order by n desc""", (t, t - 3600, *args))]
        bordo = [dict(r) for r in c.execute(f"""select id_veiculo, servico, count(*) n from embarques where t_sim<=? and t_sim>? {filtro}
                                               group by id_veiculo order by n desc limit 5""", (t, t - DURACAO_MEDIA_VIAGEM, *args))]
        pontos = [dict(r) for r in c.execute(f"""select servico, stop_id, count(*) n from embarques where t_sim<=? and t_sim>? and stop_id is not null {filtro}
                                                group by servico, stop_id order by n desc limit 5""", (t, t - 3600, *args))]
        esp = c.execute("select avg(espera_s), count(*) from embarques where simulado=0 and espera_s is not null and t_sim<=?", (t,)).fetchone()
        sinais = c.execute("select count(*) from sinais where t_sim<=? and t_sim>?", (t, t - 3600)).fetchone()[0]
        conv = c.execute("select count(*) from embarques where simulado=0 and espera_s is not null and t_sim<=? and t_sim>?", (t, t - 3600)).fetchone()[0]
        refutados = c.execute("select count(*) from embarques where simulado=0 and t_sim<=?", (t,)).fetchone()[0]
        ativos = c.execute("select count(*) from sinais where ativo=1 and t_sim<=? and t_sim>?", (t, t - S.VALIDADE_SINAL)).fetchone()[0]
    nomes = {}
    for p in pontos:
        nomes.setdefault(p["servico"], _nomes(p["servico"]))
        p["nome"] = nomes[p["servico"]].get(p["stop_id"], p["stop_id"])
    for v in bordo:
        v["lotacao_pct"] = min(100, round(100 * v["n"] / CAPACIDADE))
    return {"embarques_ultima_hora": sum(x["n"] for x in hora), "por_linha": hora, "mais_cheios": bordo,
            "pontos_mais_demandados": pontos,
            "espera_real_min": None if not esp[0] else round(esp[0] / 60, 1), "esperas_medidas": esp[1],
            "sinais_ultima_hora": sinais, "sinais_ativos": ativos, "sinais_que_embarcaram": conv, "toques_do_app": refutados,
            "capacidade_referencia": CAPACIDADE, "aviso": AVISO}


# ---------------------------------------------------------------- volume de fundo (sintético, sobre o GPS real)
def simula_embarques(semente=21, passo=90):
    """Para cada ônibus do replay, a cada `passo` s vê o próximo ponto; quando ele chega lá, sorteia toques
    (Poisson) com uma demanda própria de cada ponto. Marca simulado=1. Roda uma vez, em segundo plano."""
    while S.replay is None: time.sleep(1)          # o replay carrega no startup do servidor
    with S.db() as c:
        if c.execute("select count(*) from embarques where simulado=1").fetchone()[0]: return
    rnd = random.Random(semente)
    demanda, rows = {}, []
    for v in list(S.replay.gps):
        ultimo = None
        T = S.INICIO + 60
        while T < S.FIM:
            with S.trava:
                ant = S.replay.disponiveis(v, T)
                e, pts = S.replay.proximos_pontos(v, T, n=1) if ant else (None, [])
            if pts and pts[0]["chegada"] and pts[0]["chegada"] - T <= passo and pts[0]["stop_id"] != ultimo:
                sid = pts[0]["stop_id"]; ultimo = sid
                lam = demanda.setdefault(sid, rnd.choice([0.2, 0.4, 0.8, 1.2, 2.0, 3.5]))
                n = _poisson(rnd, lam)
                for _ in range(n):
                    rows.append((f"sim-jae-{rnd.randrange(10**8):08d}", v, ant[-1][4], pts[0]["chegada"] + rnd.uniform(0, 25), sid))
            T += passo
    with S.db() as c:
        c.executemany("insert into embarques (sessao, id_veiculo, servico, t_sim, stop_id, simulado) values (?,?,?,?,?,1)", rows)
    print(f"jaé simulado: {len(rows)} toques sintéticos", flush=True)


def _poisson(rnd, lam):
    L, k, p = math.exp(-lam), 0, 1.0
    while True:
        p *= rnd.random()
        if p <= L: return k
        k += 1


@S.app.on_event("startup")
def _semeia():
    threading.Thread(target=simula_embarques, daemon=True).start()
