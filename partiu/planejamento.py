"""Agenda da semana do passageiro (F6): avisos proativos para ele e demanda declarada para o planejador.

A frota programada vem de frequencies.txt do GTFS (viagens por hora, por sentido).
As agendas de outros passageiros, para o gráfico de demanda, são SIMULADAS e marcadas assim
(coluna simulado=1). Nada aqui finge ser dado real de passageiro.
"""
import collections, csv, io, os, random, time, zipfile
from typing import List, Optional
from fastapi import HTTPException
from pydantic import BaseModel
from . import servidor as S
from .gtfs import iso
from .replay import DADOS

DIAS = ["seg", "ter", "qua", "qui", "sex", "sab", "dom"]
SERVICO_GTFS = {"util": "U_REG", "sab": "S_REG", "dom": "D_REG"}
FUSO = -3 * 3600


def cria_tabelas():
    with S.db() as c:
        c.executescript("""
        create table if not exists agenda (id integer primary key autoincrement, sessao text, dia text, servico text,
            stop_id text, hora text, simulado integer default 0, criado_em real);
        """)


cria_tabelas()

_frota = None


def frota():
    """{(servico, tipo_dia): {hora: viagens programadas na hora, somando os sentidos}}"""
    global _frota
    if _frota is None:
        z = zipfile.ZipFile(os.path.join(DADOS, "referencias", "gtfs_schedule.zip"))
        rd = lambda n: csv.DictReader(io.TextIOWrapper(z.open(n), "utf-8-sig"))
        linhas = set(S.LINHAS)
        trips = {t["trip_id"]: (t["trip_short_name"], t["service_id"]) for t in rd("trips.txt") if t["trip_short_name"] in linhas}
        out = collections.defaultdict(lambda: collections.Counter())
        inv = {v: k for k, v in SERVICO_GTFS.items()}
        for f in rd("frequencies.txt"):
            tr = trips.get(f["trip_id"])
            if not tr or tr[1] not in inv: continue
            h0 = sum(int(x) * m for x, m in zip(f["start_time"].split(":"), (3600, 60, 1)))
            h1 = sum(int(x) * m for x, m in zip(f["end_time"].split(":"), (3600, 60, 1)))
            hw = int(f["headway_secs"]) or 3600
            for h in range(h0 // 3600, (h1 + 3599) // 3600):
                ini, fim = max(h0, h * 3600), min(h1, (h + 1) * 3600)
                if fim > ini: out[(tr[0], inv[tr[1]])][h % 24] += (fim - ini) / hw
        _frota = out
    return _frota


def tipo_dia(dia):
    return "sab" if dia == "sab" else "dom" if dia == "dom" else "util"


def simula_agendas(n=600, semente=28):
    """Agendas sintéticas de passageiros (marcadas simulado=1), com pico de manhã e de tarde."""
    with S.db() as c:
        if c.execute("select count(*) from agenda where simulado=1").fetchone()[0]: return
        rnd = random.Random(semente); rows = []
        for i in range(n):
            servico = rnd.choice(S.LINHAS)
            sentidos = S.replay.linha(servico) if servico in S.replay.linhas else []
            if not sentidos or not sentidos[0]["pontos"]: continue
            ponto = rnd.choice(rnd.choice(sentidos)["pontos"])["stop_id"]
            pico = rnd.random()
            h = rnd.gauss(7.2, 0.8) if pico < 0.55 else rnd.gauss(17.8, 0.9) if pico < 0.9 else rnd.uniform(9, 15)
            h = min(max(h, 4.5), 23.5); hora = f"{int(h):02d}:{int((h % 1) * 60):02d}"
            dias = rnd.sample(DIAS[:5], rnd.choice([2, 3, 5])) + (["sab"] if rnd.random() < 0.25 else [])
            for d in dias: rows.append((f"sim-{i:04d}", d, servico, ponto, hora, 1, time.time()))
        c.executemany("insert into agenda (sessao, dia, servico, stop_id, hora, simulado, criado_em) values (?,?,?,?,?,?,?)", rows)


class Agenda(BaseModel):
    sessao: str
    dias: List[str]
    servico: str
    stop_id: str
    hora: str          # "07:40", hora do Rio


@S.app.post("/api/agenda")
def cria_agenda(a: Agenda):
    if a.servico not in S.replay.linhas: raise HTTPException(404, "linha fora do replay")
    if not a.dias or any(d not in DIAS for d in a.dias): raise HTTPException(400, f"dias: {DIAS}")
    try: hh, mm = map(int, a.hora.split(":")); assert 0 <= hh < 24 and 0 <= mm < 60
    except Exception: raise HTTPException(400, "hora no formato HH:MM")
    with S.db() as c:
        for d in a.dias:
            c.execute("insert into agenda (sessao, dia, servico, stop_id, hora, criado_em) values (?,?,?,?,?,?)",
                      (a.sessao, d, a.servico, a.stop_id, f"{hh:02d}:{mm:02d}", time.time()))
    return agenda(a.sessao)


@S.app.get("/api/agenda")
def agenda(sessao: str):
    with S.db() as c:
        return [dict(r) for r in c.execute("select id, dia, servico, stop_id, hora from agenda where sessao=? order by id", (sessao,))]


@S.app.delete("/api/agenda/{id}")
def apaga_agenda(id: int, sessao: str):
    with S.db() as c:
        if not c.execute("delete from agenda where id=? and sessao=?", (id, sessao)).rowcount: raise HTTPException(404, "não encontrado")
    return {"ok": True}


@S.app.get("/api/agenda/avisos")
def avisos(sessao: str, t: float):
    """Aviso proativo: para cada viagem da agenda nos próximos 60 min do dia simulado (sábado),
    a previsão no ponto e se a linha está com buraco de intervalo agora."""
    S.janela(t)
    agora = (t + FUSO) % 86400
    with S.db() as c:
        itens = [dict(r) for r in c.execute("select * from agenda where sessao=? and dia='sab'", (sessao,))]
    out = []
    for it in itens:
        hh, mm = map(int, it["hora"].split(":")); falta = (hh * 3600 + mm * 60) - agora
        if not 0 <= falta <= 3600: continue
        with S.trava:
            prox = S.replay.previsao(it["servico"], it["stop_id"], t, limite=3)
            from .detector import detecta
            buracos = [e for e in detecta(S.replay, t, [], it["servico"]) if e["tipo"] == "buraco"]
        alvo = t + falta
        pega = next((p for p in prox if p["chegada"] >= alvo - 60), None)
        if pega:
            espera = (pega["chegada"] - alvo) / 60
            texto = (f"Sua {it['servico']} das {it['hora']}: o ônibus deve passar no seu ponto às {iso(pega['chegada'] + FUSO)[11:16]}"
                     + (f", {espera:.0f} min depois do seu horário." if espera > 3 else ", no seu horário."))
        else:
            texto = f"Sua {it['servico']} das {it['hora']}: nenhum ônibus previsto no seu ponto perto desse horário ainda."
        if buracos: texto += " A linha está com intervalo acima do normal agora. Considere sair mais cedo."
        out.append({"agenda_id": it["id"], "servico": it["servico"], "stop_id": it["stop_id"], "hora": it["hora"],
                    "texto": texto, "proximos": prox, "linha_com_buraco": bool(buracos)})
    return out


@S.app.get("/api/agenda/progresso")
def progresso(sessao: str):
    """Gamificação: contribuições da sessão. Créditos Jaé são só ideia de pitch: aparecem como 'pendente'."""
    with S.db() as c:
        sinais = c.execute("select count(*) from sinais where sessao=?", (sessao,)).fetchone()[0]
        resp = c.execute("select count(*) from perguntas where sessao=? and resposta is not null", (sessao,)).fetchone()[0]
        confirmadas = c.execute("""select count(*) from perguntas p join decisoes d using (id_evento)
                                   where p.sessao=? and p.resposta is not null and d.decisao_humana in ('aceitou','ajustou')""", (sessao,)).fetchone()[0]
        viagens = c.execute("select count(*) from agenda where sessao=?", (sessao,)).fetchone()[0]
    nivel = "Sentinela" if confirmadas >= 3 else "Colaborador" if resp >= 1 else "Iniciante"
    return {"sinais": sinais, "respostas": resp, "respostas_confirmadas": confirmadas, "viagens_na_agenda": viagens,
            "nivel": nivel,
            # pontos: resposta à IA vale 10 quando a operação valida (aceita/ajusta); sinal "tô aqui" vale 2 na hora
            "pontos": {"confirmados": confirmadas * 10 + sinais * 2, "pendentes": (resp - confirmadas) * 10,
                       "por_resposta": 10, "por_sinal": 2},
            "creditos_jae": {"pendente": resp - confirmadas, "confirmado": confirmadas,
                                             "aviso": "Simulado. Integração com o Jaé é proposta, não existe hoje."}}


@S.app.get("/api/planejamento/{servico}")
def planejamento(servico: str, dia: str = "util"):
    """Para o planejador da SMTR: demanda declarada nas agendas x viagens programadas no GTFS, por hora."""
    if dia not in SERVICO_GTFS: raise HTTPException(400, "dia: util, sab ou dom")
    dias = DIAS[:5] if dia == "util" else [dia]
    with S.db() as c:
        rows = c.execute(f"select hora, simulado, count(distinct sessao) from agenda where servico=? and dia in ({','.join('?' * len(dias))}) group by hora, simulado",
                         (servico, *dias)).fetchall()
    dem = collections.defaultdict(lambda: [0, 0])
    for hora, sim, n in rows: dem[int(hora[:2])][sim] += n / len(dias)
    fr = frota().get((servico, dia), {})
    horas = []
    for h in range(4, 24):
        viagens = round(fr.get(h, 0), 1); d_real, d_sim = dem[h][0], dem[h][1]
        horas.append({"hora": h, "viagens_programadas": viagens, "demanda_declarada_real": round(d_real, 1),
                      "demanda_declarada_simulada": round(d_sim, 1),
                      "pessoas_por_viagem": round((d_real + d_sim) / viagens, 1) if viagens else None})
    criticas = sorted((x for x in horas if x["pessoas_por_viagem"]), key=lambda x: -x["pessoas_por_viagem"])[:3]
    return {"servico": servico, "dia": dia, "horas": horas, "horas_mais_pressionadas": [x["hora"] for x in criticas],
            "aviso": "Demanda simulada para demonstração; a real viria das agendas dos passageiros e do Jaé."}


@S.app.on_event("startup")
def _semeia():
    simula_agendas()
