"""Detector de eventos por regras (Nível 2). Nenhum modelo de linguagem aqui: a triagem usa
um modelo diferente, como pede o desafio. Tudo é candidato, com evidência e confiança.

Regras, avaliadas no instante simulado T só com dados disponíveis em T:
  - passou_direto: havia sinal ativo no ponto e um ônibus da linha passou por ele depois do sinal.
                   O GPS não sabe se ele parou; o agente pergunta ao passageiro.
  - parado:        ônibus no meio do traçado andou menos de 50 m em 5 min.
  - buraco:        tempo típico até o ônibus da frente acima de 2x a mediana da linha e de 15 min.
  - comboio:       dois ônibus do mesmo sentido a menos de 2 min de distância típica.
"""
import hashlib, statistics
import numpy as np
from .gtfs import iso, projeta, xy

MODELO = "regras-partiu-v1"


def _id(*partes):
    return "ev-" + hashlib.sha1("|".join(map(str, partes)).encode()).hexdigest()[:10]


def trajetoria(rp, v, T, janela=900):
    """[(t, dist)] do veículo no traçado atual, nos últimos `janela` s, só com dados disponíveis em T."""
    k = ("traj", v, int(T // 5))
    if k in rp._est: return rp._est[k]
    ant = [r for r in rp.disponiveis(v, T) if r[0] >= T - janela]
    out, s = [], None
    if ant and ant[-1][3] and rp.gtfs.pontos(ant[-1][3]):
        s = ant[-1][3]
        run = [r for r in ant if r[3] == s]
        X, Y = xy([r[1] for r in run], [r[2] for r in run]); prev = None
        for q, r in enumerate(run):
            d, off = projeta(float(X[q]), float(Y[q]), rp.gtfs.shapes[s], prev)
            if off <= 60:
                if prev is not None and d < prev - 400: out = []
                prev = d; out.append((r[0], d))
    rp._est[k] = (s, out)
    return s, out


def passagem(traj, d_ponto):
    """Instante interpolado em que a trajetória cruzou d_ponto, ou None."""
    for (t0, d0), (t1, d1) in zip(traj, traj[1:]):
        if d0 < d_ponto <= d1 and t1 - t0 <= 120:
            return t0 + (d_ponto - d0) / (d1 - d0) * (t1 - t0)
    return None


def detecta(rp, T, sinais, servico=None, chuva_mm=0.0):
    """sinais: [(id, servico, stop_id, t_sim)] ativos. chuva_mm: chuva (mm/h) do cenário, 0 = seco.
    Devolve lista de eventos (dicts)."""
    from .chuva import area_de, nivel
    ev = []
    linhas = [servico] if servico else sorted(rp.linhas)
    for lin in linhas:
        ativos = []      # (v, shape, dist, traj)
        for v in rp.gps:
            ant = rp.disponiveis(v, T)
            if not ant or T - ant[-1][0] > 300 or ant[-1][4] != lin: continue
            s, traj = trajetoria(rp, v, T)
            if s and traj: ativos.append((v, s, traj[-1][1], traj))
            # possível alagamento: com chuva, ônibus muito mais lento que o normal dentro de área de risco
            area = area_de(ant[-1][1], ant[-1][2]) if chuva_mm > 0 else None
            if area and s and len(traj) >= 2 and 400 < traj[-1][1] < rp.gtfs.shapes[s][2][-1] - 400:   # fora dos pontos finais
                t1, d1 = traj[-1]
                antes = [x for x in traj if t1 - 420 <= x[0] <= t1 - 180]
                if antes:
                    t0, d0 = antes[0]; tip = rp.trechos.tempo(s, d0, d1)
                    real = t1 - t0
                    if real > 180 and real > 1.8 * max(tip, 30):
                        conf = round(min(0.2 + 0.1 * min(chuva_mm / 10, 3), 0.5), 2)
                        ev.append(dict(id_evento=_id("alaga", v, area["nome"]), detectado_em=iso(T), tipo="possivel_alagamento",
                                       servico=lin, id_veiculo=v, stop_id="",
                                       descricao=f"{v} na área de risco {area['nome']} com chuva {nivel(chuva_mm)} ({chuva_mm:.0f} mm/h, cenário): levou {real / 60:.0f} min num trecho que costuma levar {max(tip, 30) / 60:.1f} min.",
                                       evidencia=f"GPS de {v}: {d0:.0f} m às {iso(t0)[11:19]}Z e {d1:.0f} m às {iso(t1)[11:19]}Z; área de risco: {area['fonte']}",
                                       confianca=conf, modelo_detector=MODELO))

        # passou direto
        for sid_, slin, stop_id, t_sim in sinais:
            if slin != lin: continue
            for v, s, _, traj in ativos:
                p = next((p for p in rp.gtfs.pontos(s) if p[1] == stop_id), None)
                if not p: continue
                tp = passagem([x for x in traj if x[0] >= t_sim - 30], p[3])
                if tp and tp >= t_sim:
                    vel = _vel(traj, tp)
                    ev.append(dict(id_evento=_id("passou", sid_, v), detectado_em=iso(T), tipo="passou_direto",
                                   servico=lin, id_veiculo=v, stop_id=stop_id,
                                   descricao=f"{v} passou pelo ponto {p[2]} às {iso(tp)[11:16]}Z com passageiro esperando (sinal {sid_}). O GPS não diz se parou.",
                                   evidencia=f"GPS de {v}: cruzou o ponto a {vel:.0f} km/h; sinal registrado às {iso(t_sim)[11:16]}Z",
                                   confianca=0.35 if vel < 8 else 0.55, modelo_detector=MODELO, sinal_id=sid_))

        # parado
        for v, s, d, traj in ativos:
            fim = rp.gtfs.shapes[s][2][-1]
            antes = [x for x in traj if x[0] <= traj[-1][0] - 300]
            if not antes or d < 400 or d > fim - 400: continue
            # recuo no traçado é ruído de GPS, não parada; exige registros no meio (sem buraco de sinal)
            meio = [x for x in traj if antes[-1][0] < x[0] < traj[-1][0]]
            if 0 <= traj[-1][1] - antes[-1][1] < 50 and len(meio) >= 5:
                minutos = (traj[-1][0] - antes[-1][0]) / 60
                prox = next((p for p in rp.gtfs.pontos(s) if p[3] > d), None)
                ev.append(dict(id_evento=_id("parado", v, prox[1] if prox else ""), detectado_em=iso(T), tipo="parado",
                               servico=lin, id_veiculo=v, stop_id=prox[1] if prox else "",
                               descricao=f"{v} andou {traj[-1][1] - antes[-1][1]:.0f} m em {minutos:.0f} min no meio do trajeto" + (f", perto de {prox[2]}." if prox else "."),
                               evidencia=f"GPS de {v}: {antes[-1][1]:.0f} m no traçado às {iso(antes[-1][0])[11:19]}Z e {traj[-1][1]:.0f} m às {iso(traj[-1][0])[11:19]}Z",
                               confianca=0.6, modelo_detector=MODELO))

        # buraco e comboio, por sentido
        por_shape = {}
        for a in ativos: por_shape.setdefault(a[1], []).append(a)
        for s, lst in por_shape.items():
            fim = rp.gtfs.shapes[s][2][-1]
            lst = sorted((a for a in lst if 400 < a[2] < fim - 400 and _andando(a[3])), key=lambda a: a[2])   # fora dos terminais e andando
            gaps = [(lst[i], lst[i + 1], rp.trechos.tempo(s, lst[i][2], lst[i + 1][2])) for i in range(len(lst) - 1)]
            if not gaps: continue
            med = statistics.median(g[2] for g in gaps)
            destino = rp.gtfs.info.get(s, ("", "", "", ""))[3]
            for tras, frente, g in gaps:
                if g > max(2 * med, 900) and len(gaps) >= 2:
                    ev.append(dict(id_evento=_id("buraco", s, tras[0]), detectado_em=iso(T), tipo="buraco",
                                   servico=lin, id_veiculo=tras[0], stop_id="",
                                   descricao=f"Linha {lin} sentido {destino}: {g / 60:.0f} min típicos entre {frente[0]} e o próximo, {tras[0]}. A mediana entre ônibus agora é {med / 60:.0f} min.",
                                   evidencia=f"Posições no traçado {s}: {frente[0]} a {frente[2]:.0f} m, {tras[0]} a {tras[2]:.0f} m; {len(lst)} ônibus no sentido",
                                   confianca=0.7, modelo_detector=MODELO))
                if g < 120 and frente[2] - tras[2] > 0:
                    ev.append(dict(id_evento=_id("comboio", s, tras[0], frente[0]), detectado_em=iso(T), tipo="comboio",
                                   servico=lin, id_veiculo=tras[0], stop_id="",
                                   descricao=f"Linha {lin} sentido {destino}: {tras[0]} está {g:.0f} s atrás de {frente[0]}.",
                                   evidencia=f"Posições no traçado {s}: {frente[0]} a {frente[2]:.0f} m, {tras[0]} a {tras[2]:.0f} m",
                                   confianca=0.75, modelo_detector=MODELO))
    return ev


def _vel(traj, tp):
    for (t0, d0), (t1, d1) in zip(traj, traj[1:]):
        if t0 <= tp <= t1 and t1 > t0: return (d1 - d0) / (t1 - t0) * 3.6
    return 0.0


def _andando(traj):
    """Andou mais de 100 m nos últimos 3 min: separa ônibus em operação de ônibus parado em ponto final ou garagem."""
    rec = [x for x in traj if x[0] >= traj[-1][0] - 180]
    return len(rec) >= 2 and rec[-1][1] - rec[0][1] > 100
