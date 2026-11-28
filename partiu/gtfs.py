"""Leitura do GTFS e do GPS, e projeção de posições sobre o traçado.

As funções `xy`, `projeta`, `pontos_no_shape` e a leitura do GPS foram adaptadas de
`mobilidade/scripts/chegadas_observadas.py`, fornecido pela organização do Builders Day.
Usamos o mesmo método para que a previsão "veja" o ônibus como o gabarito vê.
"""
import collections, csv, datetime as dt, gzip, io, json, lzma, os, pickle, zipfile
import numpy as np

LAT0 = -22.9
KX = 111320 * np.cos(np.radians(LAT0)); KY = 110540
CACHE = os.environ.get("PARTIU_CACHE", os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), ".cache"))


def xy(lat, lon):
    return (np.asarray(lon, float) + 43.2) * KX, (np.asarray(lat, float) - LAT0) * KY


def ts(s):
    return dt.datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp()


def iso(t):
    return dt.datetime.fromtimestamp(round(t), dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def abre(caminho):
    if caminho.endswith(".xz"): return lzma.open(caminho, "rt", encoding="utf-8")
    if caminho.endswith(".gz"): return gzip.open(caminho, "rt", encoding="utf-8")
    return open(caminho, encoding="utf-8")


class Gtfs:
    """stops, sequência de pontos por shape, geometria dos shapes e pontos projetados no shape."""

    def __init__(self, stops, seq, shapes, info):
        self.stops, self.seq, self.shapes, self.info = stops, seq, shapes, info
        self._pts = {}

    def pontos(self, shape_id):
        """[(stop_sequence, stop_id, nome, distância no shape em m)] em ordem, ou [] se não houver."""
        if shape_id not in self._pts:
            if shape_id in self.shapes and shape_id in self.seq:
                self._pts[shape_id] = pontos_no_shape(self.seq[shape_id], self.stops, self.shapes[shape_id])
            else:
                self._pts[shape_id] = []
        return self._pts[shape_id]


def carrega_gtfs(caminho):
    """Lê o zip do GTFS (lento na primeira vez) e guarda um cache em .cache/."""
    os.makedirs(CACHE, exist_ok=True)
    cache = os.path.join(CACHE, "gtfs-%d.pkl" % os.path.getsize(caminho))
    if os.path.exists(cache):
        with open(cache, "rb") as f:
            return Gtfs(*pickle.load(f))
    z = zipfile.ZipFile(caminho)
    rd = lambda n: csv.DictReader(io.TextIOWrapper(z.open(n), "utf-8-sig"))
    stops = {r["stop_id"]: (r["stop_name"], float(r["stop_lat"]), float(r["stop_lon"])) for r in rd("stops.txt")}
    trip_por_shape, info = {}, {}
    for r in rd("trips.txt"):
        trip_por_shape.setdefault(r["shape_id"], r["trip_id"])
        info.setdefault(r["shape_id"], (r["trip_short_name"], r["route_id"], r["direction_id"], r["trip_headsign"]))
    alvo = {t: s for s, t in trip_por_shape.items()}
    seq = collections.defaultdict(list)
    for r in rd("stop_times.txt"):
        s = alvo.get(r["trip_id"])
        if s: seq[s].append((int(r["stop_sequence"]), r["stop_id"]))
    pts = collections.defaultdict(list)
    for r in rd("shapes.txt"):
        pts[r["shape_id"]].append((int(r["shape_pt_sequence"]), float(r["shape_pt_lat"]), float(r["shape_pt_lon"])))
    shapes = {}
    for s, p in pts.items():
        p.sort(); a = np.array([(q[1], q[2]) for q in p]); x, y = xy(a[:, 0], a[:, 1])
        d = np.concatenate([[0], np.cumsum(np.hypot(np.diff(x), np.diff(y)))])
        shapes[s] = (x, y, d)
    dados = (stops, dict(seq), shapes, info)
    with open(cache, "wb") as f:
        pickle.dump(dados, f, protocol=pickle.HIGHEST_PROTOCOL)
    return Gtfs(*dados)


def projeta(px, py, shp, prev=None, janela=(-150, 2500)):
    """Distância ao longo do shape do ponto mais próximo. Devolve (dist, afastamento)."""
    x, y, d = shp
    ax, ay, bx, by = x[:-1], y[:-1], x[1:], y[1:]
    vx, vy = bx - ax, by - ay; L2 = vx * vx + vy * vy; L2[L2 == 0] = 1e-9
    t = np.clip(((px - ax) * vx + (py - ay) * vy) / L2, 0, 1)
    qx, qy = ax + t * vx, ay + t * vy
    off = np.hypot(px - qx, py - qy); along = d[:-1] + t * np.sqrt(L2)
    if prev is not None:
        m = (along >= prev + janela[0]) & (along <= prev + janela[1])
        if m.any() and off[m].min() <= 60:
            i = np.flatnonzero(m)[np.argmin(off[m])]; return float(along[i]), float(off[i])
    i = int(np.argmin(off)); return float(along[i]), float(off[i])


def pontos_no_shape(seq, stops, shp):
    out = []; prev = None
    for n, sid in sorted(seq):
        if sid not in stops: continue
        nome, la, lo = stops[sid]; px, py = xy(la, lo)
        dist, off = projeta(float(px), float(py), shp, prev, janela=(-50, 6000))
        if off > 80: continue
        if prev is not None and dist <= prev: continue
        out.append((n, sid, nome, dist)); prev = dist
    return out


def le_gps(caminhos):
    """{id_veiculo: [(t, lat, lon, shape_id, servico, minuto_recebido)]}, ordenado e sem repetidos."""
    tr = collections.defaultdict(set)
    for caminho in caminhos:
        with abre(caminho) as f:
            for linha in f:
                try: obj = json.loads(linha)
                except Exception: break
                m = ts(obj["minuto_utc"])
                for r in obj["registros"]:
                    if r.get("latitude") is None or not r.get("datetime"): continue
                    t = ts(r["datetime"])
                    if t < m - 600 or t > m + 120: continue   # relógio errado ou registro antigo
                    tr[r["id_veiculo"]].add((t, r["latitude"], r["longitude"], r.get("shape_id") or "", r.get("servico") or "", m))
    return {v: sorted(s) for v, s in tr.items()}


def disponiveis(regs, T):
    """Regra do desafio: observado antes de T e recebido em um minuto anterior a T."""
    return [r for r in regs if r[0] < T and r[5] < T]
