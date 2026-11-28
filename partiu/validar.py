"""Mede a previsão nas 5 linhas de exemplo, sem vazamento: os trechos vêm só de 07/11 e 14/11
e os exemplos são de 21/11. A nota usa o script oficial avaliar_previsao.py.

    .venv/bin/python -m partiu.validar [--fator-peso 0.5 ...]
"""
import argparse, importlib.util, os
from .gtfs import carrega_gtfs, le_gps
from .previsao import GTFS_PADRAO, responde
from .trechos import Trechos

M = os.path.join(os.path.dirname(__file__), "..", "..", "mobilidade")
spec = importlib.util.spec_from_file_location("avaliar", os.path.join(M, "scripts", "avaliar_previsao.py"))
avaliar = importlib.util.module_from_spec(spec); spec.loader.exec_module(avaliar)
LINHAS = ["629", "557", "483", "867", "863"]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--fator-peso", type=float, nargs="+", default=[0.5])
    a = ap.parse_args()
    gtfs = carrega_gtfs(GTFS_PADRAO)
    tr = Trechos(gtfs, [os.path.join(M, "historico", f"chegadas-observadas-2026-11-{d}.csv.gz") for d in ("07", "14")])
    gps = {L: le_gps([os.path.join(M, "exemplos", f"linha-{L}", "gps.jsonl.gz")]) for L in LINHAS}
    os.makedirs("saidas/tmp", exist_ok=True)
    for fp in a.fator_peso:
        tot = []
        for L in LINHAS:
            d = os.path.join(M, "exemplos", f"linha-{L}")
            out = f"saidas/tmp/p-{L}.csv"
            responde(os.path.join(d, "pedidos-de-previsao.csv"), gps[L], gtfs, tr, out, fp)
            res, _, _ = avaliar.avalia(out, avaliar.carrega_chegadas(os.path.join(d, "chegadas-observadas.csv")),
                                       os.path.join(d, "pedidos-de-previsao.csv"))
            r = avaliar.resumo(res); tot += res
            print(f"fator {fp}  linha {L}: {r['nota']:5.1f}%  (n={r['n']}, erro mediano {r['mediana']:.2f} min)")
        r = avaliar.resumo(tot)
        faixas = []
        for lo, hi in ((0, 5), (5, 10), (10, 1e9)):
            f = [x for x in tot if lo < x[0] <= hi]
            faixas.append(f"{100 * sum(e is not None and e <= 2 for _, e in f) / max(1, len(f)):.0f}%")
        print(f"fator {fp}  TOTAL: {r['nota']:.1f}%  n={r['n']}  mediano {r['mediana']:.2f}  p90 {r['p90']:.2f}  "
              f"por horizonte (0-5, 5-10, 10-20 min): {', '.join(faixas)}\n")


if __name__ == "__main__":
    main()
