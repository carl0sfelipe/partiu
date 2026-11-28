"""Replay de um sábado real de GPS. O relógio é do cliente: cada chamada informa o instante
simulado `t` (epoch UTC), e o servidor responde só com o que estava disponível naquele instante,
pela regra do desafio. Assim vários jurados podem usar ao mesmo tempo sem se atrapalhar.
"""
import bisect, collections, json, os
import numpy as np
from .gtfs import KX, KY, LAT0, abre, carrega_gtfs, ts
from .previsao import estado, prever
from .trechos import Trechos

RAIZ = os.path.join(os.path.dirname(__file__), "..")
DADOS = os.environ.get("PARTIU_DADOS", os.path.join(RAIZ, "..", "mobilidade"))
DIA = os.environ.get("PARTIU_DIA", "2026-11-21")
# Linhas carregadas no replay (memória do servidor). As 5 dos exemplos + linhas que passam por Acari.
LINHAS = os.environ.get("PARTIU_LINHAS", "397,2336,629,557,483,867,863,665,388,386,378,369").split(",")
INICIO = ts(f"{DIA}T13:20:00Z")      # 10h20 no Rio
FIM = ts(f"{DIA}T14:30:00Z")         # 11h30 no Rio


def latlon(x, y):
    return (np.asarray(y) / KY + LAT0), (np.asarray(x) / KX - 43.2)


class Replay:
    def __init__(self):
        self.gtfs = carrega_gtfs(os.path.join(DADOS, "referencias", "gtfs_schedule.zip"))
        # O "normal" de cada trecho vem de outros sábados, nunca do dia que está tocando.
        outros = [d for d in ("2026-11-07", "2026-11-14", "2026-11-21") if d != DIA]
        self.trechos = Trechos(self.gtfs, [os.path.join(DADOS, "historico", f"chegadas-observadas-{d}.csv.gz") for d in outros])
        self.linhas = set(LINHAS)
        self.gps = self._le_gps(os.path.join(DADOS, "historico", f"gps-{DIA}.jsonl.xz"))
        self.tempos = {v: [r[0] for r in regs] for v, regs in self.gps.items()}
        self.shapes_linha = collections.defaultdict(collections.Counter)
        for regs in self.gps.values():
            for r in regs:
                if r[3] and self.gtfs.pontos(r[3]): self.shapes_linha[r[4]][r[3]] += 1
        self._est = {}

    def _le_gps(self, caminho):
        tr = collections.defaultdict(set)
        with abre(caminho) as f:
            for linha in f:
                obj = json.loads(linha); m = ts(obj["minuto_utc"])
                for r in obj["registros"]:
                    if (r.get("servico") or "") not in self.linhas: continue
                    if r.get("latitude") is None or not r.get("datetime"): continue
                    t = ts(r["datetime"])
                    if t < m - 600 or t > m + 120: continue
                    tr[r["id_veiculo"]].add((t, r["latitude"], r["longitude"], r.get("shape_id") or "", r.get("servico") or "", m))
        return {v: sorted(s) for v, s in tr.items()}

    # ---------- consultas ----------
    def disponiveis(self, v, T):
        regs = self.gps[v]; i = bisect.bisect_left(self.tempos[v], T)
        return [r for r in regs[max(0, i - 400):i] if r[5] < T]

    def estado(self, v, T):
        k = (v, int(T // 5))
        if k not in self._est:
            if len(self._est) > 50000: self._est.clear()
            self._est[k] = estado(self.disponiveis(v, T), T, self.gtfs, self.trechos)
        return self._est[k]

    def veiculos(self, servico, T):
        out = []
        for v in self.gps:
            ant = self.disponiveis(v, T)
            if not ant or T - ant[-1][0] > 300 or ant[-1][4] != servico: continue
            e = self.estado(v, T); r = ant[-1]
            out.append({"id_veiculo": v, "lat": r[1], "lon": r[2], "idade_s": round(T - r[0]),
                        "shape_id": e.shape if e else r[3], "no_tracado": e is not None,
                        "destino": self.gtfs.info.get(e.shape if e else r[3], ("", "", "", ""))[3]})
        return out

    def linha(self, servico):
        """Os dois sentidos mais usados da linha no dia: pontos em ordem e o traçado para o mapa."""
        sentidos = []
        for shape, _ in self.shapes_linha[servico].most_common():
            info = self.gtfs.info.get(shape)
            if not info or any(s["direction_id"] == info[2] for s in sentidos): continue
            x, y, _ = self.gtfs.shapes[shape]; passo = max(1, len(x) // 300)
            la, lo = latlon(x[::passo], y[::passo])
            sentidos.append({"shape_id": shape, "direction_id": info[2], "destino": info[3],
                             "tracado": [[round(a, 6), round(b, 6)] for a, b in zip(la, lo)],
                             "pontos": [{"stop_id": sid, "nome": nome, "seq": n,
                                         "lat": self.gtfs.stops[sid][1], "lon": self.gtfs.stops[sid][2]}
                                        for n, sid, nome, _ in self.gtfs.pontos(shape)]})
        return sentidos

    def previsao(self, servico, stop_id, T, limite=3):
        """Próximos ônibus da linha que ainda vão passar no ponto, com faixa de chegada."""
        out = []
        for v in self.gps:
            ant = self.disponiveis(v, T)
            if not ant or ant[-1][4] != servico: continue
            e = self.estado(v, T)
            eta = prever(e, stop_id, T, self.gtfs, self.trechos) if e else None
            if eta is None:
                # o rótulo de traçado do GPS alterna entre variantes da linha: tenta as variantes recentes
                for sh in dict.fromkeys(r[3] for r in reversed(ant[-12:]) if r[3] and r[3] != (e.shape if e else None)):
                    e2 = estado(ant, T, self.gtfs, self.trechos, shape=sh)
                    eta = prever(e2, stop_id, T, self.gtfs, self.trechos) if e2 else None
                    if eta is not None: e = e2; break
            if eta is None or eta - T > 45 * 60: continue
            h = eta - T
            # faixa: o erro cresce com a distância no tempo (ver partiu.validar)
            out.append({"id_veiculo": v, "chegada": eta, "min": round(h / 60, 1),
                        "faixa_min": [round(max(0, h - 20 - 0.08 * h) / 60, 1), round((h + 40 + 0.2 * h) / 60, 1)],
                        "idade_posicao_s": round(T - e.t), "destino": self.gtfs.info.get(e.shape, ("", "", "", ""))[3]})
        return sorted(out, key=lambda r: r["chegada"])[:limite]

    def proximos_pontos(self, v, T, n=6):
        e = self.estado(v, T)
        if not e: return None, []
        pts = [p for p in self.gtfs.pontos(e.shape) if p[3] > e.dist + 20][:n]
        return e, [{"stop_id": sid, "nome": nome, "chegada": prever(e, sid, T, self.gtfs, self.trechos)} for _, sid, nome, _ in pts]
