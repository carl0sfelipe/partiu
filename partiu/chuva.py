"""A cereja: chuva e possível alagamento.

- Áreas de risco com fonte oficial: Acari e Jardim Maravilha, citadas no Desafio 4 (Simulação de
  Inundação em 3D) do Anexo I do Desafio Rio 2025, p. 12. Centro e raio de 1 km aproximados.
- Chuva: previsão real de hoje pela Open-Meteo (sem chave), ou um cenário SIMULADO passado pelo
  cliente (`chuva_mm`, mm/h), porque o sábado do replay foi seco.
- Gatilho: ônibus andando muito mais devagar que o normal do trecho, dentro de área de risco, com
  chuva. Vira evento "possivel_alagamento" de baixa confiança; quem confirma é o passageiro a bordo.
"""
import json, math, time, urllib.request

AREAS = [
    {"nome": "Acari", "lat": -22.8247, "lon": -43.3496, "raio_m": 1000,
     "fonte": "Anexo I do Desafio Rio 2025, Desafio 4, p. 12"},
    {"nome": "Jardim Maravilha", "lat": -22.9612, "lon": -43.6056, "raio_m": 1000,
     "fonte": "Anexo I do Desafio Rio 2025, Desafio 4, p. 12 (coordenada: OpenStreetMap)"},
]
_cache = {}


def area_de(lat, lon):
    for a in AREAS:
        dx = (lon - a["lon"]) * 111320 * math.cos(math.radians(lat)); dy = (lat - a["lat"]) * 110540
        if math.hypot(dx, dy) <= a["raio_m"]: return a
    return None


def previsao_real():
    """Chuva prevista hoje, por hora, em cada área (Open-Meteo). Cache de 15 min; falha sem derrubar nada."""
    if "real" in _cache and time.time() - _cache["real"][0] < 900: return _cache["real"][1]
    try:
        lat = ",".join(str(a["lat"]) for a in AREAS); lon = ",".join(str(a["lon"]) for a in AREAS)
        u = (f"https://api.open-meteo.com/v1/forecast?latitude={lat}&longitude={lon}"
             "&hourly=precipitation,precipitation_probability&forecast_days=1&timezone=America%2FSao_Paulo")
        with urllib.request.urlopen(u, timeout=6) as r: dados = json.load(r)
        out = [{"area": a["nome"], "horas": [{"hora": t[11:16], "mm": p, "probabilidade": q} for t, p, q in
                zip(d["hourly"]["time"], d["hourly"]["precipitation"], d["hourly"]["precipitation_probability"])]}
               for a, d in zip(AREAS, dados if isinstance(dados, list) else [dados])]
        _cache["real"] = (time.time(), out)
        return out
    except Exception as e:
        return {"erro": f"Open-Meteo indisponível ({type(e).__name__})"}


def nivel(chuva_mm):
    return "forte" if chuva_mm >= 25 else "moderada" if chuva_mm >= 5 else "fraca" if chuva_mm > 0 else "sem chuva"
