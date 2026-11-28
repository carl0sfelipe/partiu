"""Tempo típico de cada trecho (ponto a ponto) aprendido das chegadas observadas do histórico.

Para cada traçado (shape_id), o tempo mediano entre dois pontos seguidos. Onde não há
passagens suficientes, usa o ritmo típico do traçado (segundos por metro) e, em último
caso, o ritmo típico da rede.
"""
import bisect, collections, csv, gzip, statistics
import numpy as np
from .gtfs import ts

MIN_AMOSTRAS = 2


def le_chegadas(caminhos):
    por = collections.defaultdict(list)
    for c in caminhos:
        abrir = gzip.open if c.endswith(".gz") else open
        with abrir(c, "rt", encoding="utf-8") as f:
            for r in csv.DictReader(f):
                por[(c, r["id_veiculo"], r["shape_id"])].append((ts(r["chegada_observada"]), int(r["stop_sequence"])))
    return por


class Trechos:
    def __init__(self, gtfs, caminhos_chegadas):
        self.gtfs = gtfs
        amostras = collections.defaultdict(list)       # (shape, i) -> segundos de pts[i] a pts[i+1]
        for (_, _, shape), lst in le_chegadas(caminhos_chegadas).items():
            pts = gtfs.pontos(shape)
            if len(pts) < 2: continue
            idx = {p[0]: i for i, p in enumerate(pts)}
            lst.sort()
            for (t0, s0), (t1, s1) in zip(lst, lst[1:]):
                i0, i1 = idx.get(s0), idx.get(s1)
                if i0 is None or i1 is None or i1 != i0 + 1: continue
                dt = t1 - t0
                if 0 < dt < 1200: amostras[(shape, i0)].append(dt)
        self.med = {k: statistics.median(v) for k, v in amostras.items() if len(v) >= MIN_AMOSTRAS}
        self.n = {k: len(v) for k, v in amostras.items()}
        ritmo = collections.defaultdict(list)
        for (shape, i), t in self.med.items():
            pts = gtfs.pontos(shape); L = pts[i + 1][3] - pts[i][3]
            if L > 20: ritmo[shape].append(t / L)
        self.ritmo_shape = {s: statistics.median(v) for s, v in ritmo.items() if len(v) >= 3}
        todos = [x for v in ritmo.values() for x in v]
        self.ritmo_rede = statistics.median(todos) if todos else 1 / 5.0   # s/m
        self._cum = {}

    def ritmo(self, shape):
        return self.ritmo_shape.get(shape, self.ritmo_rede)

    def acumulado(self, shape):
        """(distâncias dos pontos, tempo típico acumulado desde o primeiro ponto)."""
        if shape not in self._cum:
            pts = self.gtfs.pontos(shape); r = self.ritmo(shape)
            d = np.array([p[3] for p in pts]); c = [0.0]
            for i in range(len(pts) - 1):
                c.append(c[-1] + self.med.get((shape, i), r * (d[i + 1] - d[i])))
            self._cum[shape] = (d, np.array(c))
        return self._cum[shape]

    def tempo(self, shape, d_de, d_ate):
        """Segundos típicos para ir da distância d_de à d_ate no traçado."""
        d, c = self.acumulado(shape)
        if len(d) < 2: return self.ritmo(shape) * max(0.0, d_ate - d_de)
        r = self.ritmo(shape)
        def T(x):
            if x <= d[0]: return (x - d[0]) * r
            if x >= d[-1]: return c[-1] + (x - d[-1]) * r
            return float(np.interp(x, d, c))
        return max(0.0, T(d_ate) - T(d_de))

    def cobertura(self, shape):
        pts = self.gtfs.pontos(shape)
        return sum((shape, i) in self.med for i in range(len(pts) - 1)) / max(1, len(pts) - 1)
