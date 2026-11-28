"""Gera eventos.csv (formato de modelo-eventos.csv) rodando o detector a cada 2 min do replay.

    .venv/bin/python -m partiu.eventos_csv --saida saidas/eventos.csv
"""
import argparse, csv
from .detector import detecta
from .replay import FIM, INICIO, Replay

CAMPOS = ["id_evento", "detectado_em", "tipo", "servico", "id_veiculo", "stop_id", "descricao", "evidencia", "confianca", "modelo_detector"]


def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--saida", default="saidas/eventos.csv"); a = ap.parse_args()
    rp = Replay(); vistos = {}
    t = INICIO
    while t <= FIM:
        for e in detecta(rp, t, []):
            vistos.setdefault(e["id_evento"], e)      # vale a primeira detecção
        t += 120
    with open(a.saida, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, CAMPOS, extrasaction="ignore"); w.writeheader()
        for e in sorted(vistos.values(), key=lambda e: e["detectado_em"]): w.writerow(e)
    from collections import Counter
    print(len(vistos), "eventos:", dict(Counter(e["tipo"] for e in vistos.values())))


if __name__ == "__main__":
    main()
