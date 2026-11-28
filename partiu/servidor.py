"""API do Partiu.

    .venv/bin/uvicorn partiu.servidor:app --port 8000

Todo endpoint que depende do tempo recebe `t`, o instante simulado em epoch UTC, escolhido
pelo cliente dentro da janela do replay (GET /api/relogio).
"""
import os, sqlite3, threading, time
from typing import Optional
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from .detector import detecta
from .replay import DIA, FIM, INICIO, LINHAS, RAIZ, Replay

BANCO = os.environ.get("PARTIU_BANCO", os.path.join(RAIZ, "partiu.db"))
WEB = os.path.join(os.path.dirname(__file__), "web")
VALIDADE_SINAL = 30 * 60     # um sinal vale por 30 min de tempo simulado

app = FastAPI(title="Partiu", description="App do passageiro com agente. Dados: SMTR, Prefeitura do Rio.")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])
replay: Optional[Replay] = None
trava = threading.Lock()


def db():
    c = sqlite3.connect(BANCO, check_same_thread=False); c.row_factory = sqlite3.Row
    return c


def cria_banco():
    with db() as c:
        c.executescript("""
        create table if not exists sinais (
            id integer primary key autoincrement,
            sessao text not null, servico text not null, stop_id text not null,
            t_sim real not null, criado_em real not null,
            acessibilidade text, ativo integer not null default 1);
        """)


@app.on_event("startup")
def inicia():
    global replay
    cria_banco()
    t0 = time.time(); replay = Replay()
    print(f"replay pronto em {time.time() - t0:.0f}s: {len(replay.gps)} veículos de {len(LINHAS)} linhas")


def janela(t: float):
    if not INICIO - 1200 <= t <= FIM + 600:
        raise HTTPException(400, f"t fora da janela do replay ({INICIO:.0f} a {FIM:.0f})")


@app.get("/api/saude")
def saude():
    return {"ok": replay is not None}


@app.get("/api/relogio")
def relogio():
    return {"dia": DIA, "inicio": INICIO, "fim": FIM, "fuso": "America/Sao_Paulo",
            "aviso": "Replay de um sábado real de GPS da SMTR. O horário é simulado."}


@app.get("/api/linhas")
def linhas():
    out = []
    for s in LINHAS:
        destinos = sorted({replay.gtfs.info[sh][3] for sh in replay.shapes_linha[s] if sh in replay.gtfs.info})
        if destinos: out.append({"servico": s, "destinos": destinos})
    return out


@app.get("/api/linhas/{servico}")
def linha(servico: str):
    if servico not in replay.linhas: raise HTTPException(404, "linha fora do replay")
    return {"servico": servico, "sentidos": replay.linha(servico)}


@app.get("/api/linhas/{servico}/veiculos")
def veiculos(servico: str, t: float):
    janela(t)
    with trava: return replay.veiculos(servico, t)


@app.get("/api/previsao")
def previsao(servico: str, stop_id: str, t: float):
    janela(t)
    with trava: prox = replay.previsao(servico, stop_id, t)
    with db() as c:
        esperando = c.execute("select count(*) from sinais where servico=? and stop_id=? and ativo=1 and t_sim<=? and t_sim>?",
                              (servico, stop_id, t, t - VALIDADE_SINAL)).fetchone()[0]
    return {"servico": servico, "stop_id": stop_id, "t": t, "proximos": prox, "pessoas_esperando": esperando}


class Sinal(BaseModel):
    sessao: str
    servico: str
    stop_id: str
    t: float
    acessibilidade: Optional[str] = None     # "rampa", "carrinho", ...


@app.post("/api/sinais")
def cria_sinal(s: Sinal):
    janela(s.t)
    with db() as c:
        c.execute("update sinais set ativo=0 where sessao=? and ativo=1", (s.sessao,))   # um sinal ativo por pessoa
        cur = c.execute("insert into sinais (sessao, servico, stop_id, t_sim, criado_em, acessibilidade) values (?,?,?,?,?,?)",
                        (s.sessao, s.servico, s.stop_id, s.t, time.time(), s.acessibilidade))
        return {"id": cur.lastrowid, "ativo": True}


@app.delete("/api/sinais/{id}")
def cancela_sinal(id: int, sessao: str):
    with db() as c:
        n = c.execute("update sinais set ativo=0 where id=? and sessao=?", (id, sessao)).rowcount
    if not n: raise HTTPException(404, "sinal não encontrado")
    return {"id": id, "ativo": False}


@app.get("/api/motorista/{id_veiculo}")
def motorista(id_veiculo: str, t: float):
    """O que o motorista vê: próximos pontos e quantas pessoas deram sinal em cada um. Nunca quem."""
    janela(t)
    if id_veiculo not in replay.gps: raise HTTPException(404, "veículo fora do replay")
    with trava:
        ant = replay.disponiveis(id_veiculo, t)
        e, pts = replay.proximos_pontos(id_veiculo, t)
    if not ant: raise HTTPException(404, "veículo sem posição nesse instante")
    servico = ant[-1][4]
    with db() as c:
        for p in pts:
            linhas_ = c.execute("select acessibilidade from sinais where servico=? and stop_id=? and ativo=1 and t_sim<=? and t_sim>?",
                                (servico, p["stop_id"], t, t - VALIDADE_SINAL)).fetchall()
            p["esperando"] = len(linhas_)
            p["acessibilidade"] = sorted({r[0] for r in linhas_ if r[0]})
    from .jae import a_bordo, CAPACIDADE
    n = a_bordo(id_veiculo, t)
    return {"id_veiculo": id_veiculo, "servico": servico, "no_tracado": e is not None, "proximos_pontos": pts,
            "a_bordo_estimado": n, "lotacao_pct": min(100, round(100 * n / CAPACIDADE)), "fonte_lotacao": "Jaé simulado"}


def sinais_ativos(t):
    with db() as c:
        return [tuple(r) for r in c.execute(
            "select id, servico, stop_id, t_sim from sinais where ativo=1 and t_sim<=? and t_sim>?", (t, t - VALIDADE_SINAL))]


@app.get("/api/eventos")
def eventos(t: float, servico: Optional[str] = None, chuva_mm: float = 0.0):
    """Eventos candidatos no instante t, com evidência e confiança (detector por regras)."""
    janela(t)
    with trava: return detecta(replay, t, sinais_ativos(t), servico, chuva_mm)


from . import jae, rotas_agentes, planejamento, planejamento_ia  # noqa: E402,F401  (registra as rotas)


if os.path.isdir(WEB):
    app.mount("/static", StaticFiles(directory=WEB), name="static")

    @app.get("/")
    def inicio():
        return FileResponse(os.path.join(WEB, "index.html"))
