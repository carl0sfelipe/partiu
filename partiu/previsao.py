"""Previsão de chegada: posição do ônibus no traçado + tempo típico de cada trecho até o ponto.

Uso (a partir da pasta partiu):
    .venv/bin/python -m partiu.previsao --gps GPS [GPS ...] --pedidos pedidos.csv \
        --historico CHEGADAS [CHEGADAS ...] --saida previsoes.csv
"""
import argparse, csv, math, os, sys, time
from .gtfs import carrega_gtfs, le_gps, disponiveis, projeta, xy, ts, iso
from .trechos import Trechos

GTFS_PADRAO = os.path.join(os.path.dirname(__file__), "..", "..", "mobilidade", "referencias", "gtfs_schedule.zip")
JANELA_POS = 300      # posição mais velha que isso não serve
FATOR_PESO = 0.0      # ritmo recente do veículo: testado com 0,5 e 1,0 nos exemplos e piorou a nota (ver partiu.validar)


class Estado:
    """Onde o veículo está no instante T, só com dados disponíveis em T."""
    def __init__(self, shape, dist, t, ritmo_rel, servico):
        self.shape, self.dist, self.t, self.ritmo_rel, self.servico = shape, dist, t, ritmo_rel, servico


def estado(regs, T, gtfs, trechos, shape=None):
    ant = disponiveis(regs, T)
    if not ant or T - ant[-1][0] > JANELA_POS: return None
    s = shape or ant[-1][3]
    if not s or not gtfs.pontos(s): return None
    if shape:
        # traçado escolhido de fora: o GPS às vezes alterna o rótulo entre variantes da mesma linha,
        # então usa os registros recentes da linha e deixa a projeção (≤ 60 m) separar o que cabe no traçado
        run = [r for r in ant if r[4] == ant[-1][4]][-60:]
    else:
        j = len(ant)
        while j > 0 and ant[j - 1][3] == s: j -= 1
        run = ant[j:][-60:]
    X, Y = xy([r[1] for r in run], [r[2] for r in run])
    prev, hist = None, []
    for q in range(len(run)):
        d, off = projeta(float(X[q]), float(Y[q]), gtfs.shapes[s], prev)
        if off <= 60:
            if prev is not None and d < prev - 400: hist = []   # nova volta
            prev = d; hist.append((run[q][0], d))
    # último registro fora do traçado: o GPS oscila ~60 m perto de esquinas e terminais. Se a última posição
    # boa no traçado é recente (≤ 3 min), segue com ela em vez de sumir com o ônibus da previsão.
    if not hist or run[-1][0] - hist[-1][0] > 180: return None
    t1, d1 = hist[-1]
    # ritmo recente: tempo real x tempo típico nos últimos ~5 min de deslocamento
    ritmo_rel = 1.0
    antigos = [h for h in hist if t1 - 420 <= h[0] <= t1 - 120]
    if antigos:
        t0, d0 = antigos[0]
        tip = trechos.tempo(s, d0, d1)
        if tip > 60 and d1 - d0 > 200:
            ritmo_rel = min(max((t1 - t0) / tip, 0.5), 2.5)
    return Estado(s, d1, t1, ritmo_rel, run[-1][4])


def prever(est, stop_id, T, gtfs, trechos, fator_peso=FATOR_PESO):
    pts = gtfs.pontos(est.shape)
    alvo = next((p for p in pts if p[1] == stop_id and p[3] > est.dist - 30), None)
    if alvo is None: return None
    f = 1 + fator_peso * (est.ritmo_rel - 1)
    eta = est.t + f * trechos.tempo(est.shape, est.dist, alvo[3])
    return max(eta, T + 15)


def reserva(regs, T, stop_id, gtfs, trechos):
    """Sem posição no traçado: linha reta x 1,3 no ritmo típico da rede."""
    ant = disponiveis(regs, T)
    if not ant or stop_id not in gtfs.stops: return None
    _, la, lo = gtfs.stops[stop_id]; t, a, b = ant[-1][0], ant[-1][1], ant[-1][2]
    dx = (lo - b) * 111320 * math.cos(math.radians(a)); dy = (la - a) * 110540
    return max(t + 1.3 * math.hypot(dx, dy) * trechos.ritmo_rede, T + 15)


def responde(pedidos_csv, gps, gtfs, trechos, saida, fator_peso=FATOR_PESO):
    cache, n, sem = {}, 0, 0
    with open(pedidos_csv, newline="", encoding="utf-8-sig") as f, open(saida, "w", newline="", encoding="utf-8") as g:
        w = csv.writer(g); w.writerow(["feita_em", "id_veiculo", "stop_id", "chegada_prevista"])
        for p in csv.DictReader(f):
            T = ts(p["feita_em"]); v = p["id_veiculo"]; regs = gps.get(v, [])
            if (v, T) not in cache: cache[(v, T)] = estado(regs, T, gtfs, trechos)
            est = cache[(v, T)]
            eta = prever(est, p["stop_id"], T, gtfs, trechos, fator_peso) if est else None
            if eta is None: eta = reserva(regs, T, p["stop_id"], gtfs, trechos); sem += 1
            if eta is None: eta = T + 6 * 60
            w.writerow([p["feita_em"], v, p["stop_id"], iso(eta)]); n += 1
    return n, sem


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--gps", nargs="+", required=True)
    ap.add_argument("--pedidos", required=True)
    ap.add_argument("--historico", nargs="+", required=True, help="chegadas observadas para aprender os trechos")
    ap.add_argument("--gtfs", default=GTFS_PADRAO)
    ap.add_argument("--saida", required=True)
    ap.add_argument("--fator-peso", type=float, default=FATOR_PESO)
    a = ap.parse_args()
    t0 = time.time()
    gtfs = carrega_gtfs(a.gtfs); print(f"GTFS: {time.time() - t0:.0f}s", file=sys.stderr)
    trechos = Trechos(gtfs, a.historico); print(f"trechos: {len(trechos.med)} ({time.time() - t0:.0f}s)", file=sys.stderr)
    gps = le_gps(a.gps); print(f"GPS: {len(gps)} veículos ({time.time() - t0:.0f}s)", file=sys.stderr)
    n, sem = responde(a.pedidos, gps, gtfs, trechos, a.saida, a.fator_peso)
    print(f"{n} previsões em {a.saida}; {sem} pela reserva ({time.time() - t0:.0f}s)", file=sys.stderr)


if __name__ == "__main__":
    main()
