"""Testa as jornadas do Partiu pela API, sem navegador: passageiro, motorista, CCO, Jaé, chuva e agenda.

Uso:  python scripts/testa_jornadas.py [URL]      (padrão http://127.0.0.1:8000)
Cada sessão de teste usa um id 'teste-…'. Sai 1 se alguma jornada falhar.
"""
import json, sys, time, urllib.request as U, urllib.error

URL = (sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8000").rstrip("/")
falhas, avisos = [], []


def req(metodo, caminho, corpo=None):
    r = U.Request(URL + caminho, data=json.dumps(corpo).encode() if corpo is not None else None, method=metodo,
                  headers={"Content-Type": "application/json"})
    try:
        with U.urlopen(r, timeout=120) as x: return json.load(x)
    except urllib.error.HTTPError as e:
        return {"_erro": e.code, "_det": e.read().decode()[:200]}


def get(c): return req("GET", c)
def post(c, b): return req("POST", c, b)
def ok(nome, cond, det=""):
    print(("  ok   " if cond else "  FALHA ") + nome + ("" if cond else f"  — {det}"))
    if not cond: falhas.append(f"{nome}: {det}")
def hm(t): return time.strftime("%H:%M", time.gmtime(t - 3 * 3600))


rel = get("/api/relogio"); I, F = rel["inicio"], rel["fim"]
sess = f"teste-{int(time.time())}"

# ---------------------------------------------------------------- 1. previsão estável em todas as linhas
print("\n1. Previsão (todas as linhas, ponto do meio, a cada 30 s simulados)")
for l in get("/api/linhas"):
    s = l["servico"]; sent = get(f"/api/linhas/{s}")["sentidos"][0]
    p = sent["pontos"][len(sent["pontos"]) // 2]
    vazio, pulos, ultimo = 0, [], None
    for t in range(int(I), int(F), 30):
        pr = get(f"/api/previsao?servico={s}&stop_id={p['stop_id']}&t={t}").get("proximos", [])
        if not pr: vazio += 1; ultimo = None; continue
        m = pr[0]["min"]
        if ultimo is not None and m - ultimo > 3 and ultimo > 1.5: pulos.append(f"{hm(t)} {ultimo}→{m}")
        ultimo = m
    n = int((F - I) / 30)
    print(f"  linha {s:>5}: sem previsão {100*vazio//n:>3}% · pulos >3 min: {len(pulos)} {pulos[:3]}")
    if len(pulos) > 5: avisos.append(f"linha {s}: {len(pulos)} pulos na previsão crua (o app suaviza)")

# ---------------------------------------------------------------- 2. sinal → cabine
print("\n2. Tô aqui → cabine (linha 388, Pastor Martin Luther King Jr., 10:38)")
T = I + 18 * 60
pr = get(f"/api/previsao?servico=388&stop_id=zxpw&t={T}")["proximos"]
ok("há ônibus previsto às 10:38", bool(pr), pr)
v = pr[0]["id_veiculo"] if pr else None
sid = post("/api/sinais", {"sessao": sess, "servico": "388", "stop_id": "zxpw", "t": T, "acessibilidade": "rampa"})
ok("sinal criado", "id" in sid, sid)
cab = get(f"/api/motorista/{v}?t={T+30}") if v else {}
pt = [p for p in cab.get("proximos_pontos", []) if p["stop_id"] == "zxpw"]
ok("cabine do ônibus que vem vê 1 esperando com ♿", pt and pt[0]["esperando"] >= 1 and "rampa" in pt[0]["acessibilidade"], pt)
ok("cabine tem lotação Jaé", "a_bordo_estimado" in cab, list(cab)[:6])

# ---------------------------------------------------------------- 3. passou direto → pergunta → CCO → aviso
print("\n3. Passou direto → IA pergunta → CCO → aviso público")
# o ônibus passa: o detector levanta "passou direto" e a pergunta fica PROPOSTA até o operador aprovar
perg, prop, t = [], None, T
while t < T + 15 * 60 and not prop:
    t += 20; get(f"/api/perguntas?sessao={sess}&t={t}")
    al = get(f"/api/cco/alertas?t={t}").get("alertas", [])
    prop = next((a for a in al if a.get("pergunta_proposta") and a["evento"]["tipo"] == "passou_direto" and a["evento"]["stop_id"] == "zxpw"), None)
ok("CCO recebeu a pergunta proposta pela IA", bool(prop), f"nada até {hm(t)}")
ok("sem aprovação, a pergunta não chega ao passageiro", not get(f"/api/perguntas?sessao={sess}&t={t}"), "chegou sem aprovação")
if prop:
    ok("operador aprova a pergunta", post(f"/api/cco/alertas/{prop['evento']['id_evento']}/perguntar", {}).get("ok"))
    perg = get(f"/api/perguntas?sessao={sess}&t={t+5}")
ok("depois de aprovada, a pergunta chega ao passageiro", bool(perg), perg)
if perg:
    print(f"     {hm(t)} pergunta: {perg[0]['texto'][:90]} {perg[0]['opcoes']}")
    op = next((o for o in perg[0]["opcoes"] if o.lower().startswith("passou")), perg[0]["opcoes"][0])
    ok("resposta aceita", post(f"/api/perguntas/{perg[0]['id']}/resposta", {"sessao": sess, "resposta": op}).get("ok"))
    ev = perg[0]["id_evento"]
    al = get(f"/api/cco/alertas?t={t+10}")["alertas"]
    meu = next((a for a in al if a["evento"]["id_evento"] == ev), None)
    ok("alerta no CCO com a resposta", meu and meu["respostas"], (meu or {}).get("respostas"))
    ok("alerta com triagem", meu and meu["triagem"], "sem triagem")
    if meu and meu["triagem"]:
        d = post(f"/api/cco/alertas/{ev}/decisao", {"decisao": "aceitou", "operador": "teste-jornada",
                                                     "texto_final": meu["triagem"]["texto_sugerido"] or "Teste"})
        ok("decisão humana registrada", not d.get("_erro"), d)
        av = get(f"/api/avisos?servico=388&t={t+20}")
        rec = meu["triagem"]["recomendacao"]
        ok(f"aviso público coerente com a recomendação ({rec})", (len(av) > 0) == (rec == "avisar"), f"{len(av)} avisos")

# ---------------------------------------------------------------- 4. Jaé
print("\n4. Jaé: sinal → embarque")
T2 = I + 32 * 60
pr = get(f"/api/previsao?servico=388&stop_id=zxpw&t={T2}")["proximos"]
ok("ônibus chegando às 10:52", bool(pr), pr)
if pr:
    post("/api/sinais", {"sessao": sess + "j", "servico": "388", "stop_id": "zxpw", "t": T2 - 300, "acessibilidade": None})
    e = post("/api/embarques", {"sessao": sess + "j", "id_veiculo": pr[0]["id_veiculo"], "t": T2, "stop_id": "zxpw"})
    ok("embarque registrado", e.get("ok"), e)
    ok("espera real medida (~5 min)", e.get("espera_min") and 4 <= e["espera_min"] <= 6, e.get("espera_min"))
    cab = get(f"/api/motorista/{pr[0]['id_veiculo']}?t={T2+5}")
    ok("sinal saiu da cabine", all(p["esperando"] == 0 for p in cab.get("proximos_pontos", []) if p["stop_id"] == "zxpw"), "")
    pn = get(f"/api/jae/painel?t={T2+5}")
    ok("painel do Jaé com embarques e espera real", pn.get("embarques_ultima_hora", 0) > 0 and pn.get("espera_real_min") is not None, pn.get("espera_real_min"))

# ---------------------------------------------------------------- 5. chuva
print("\n5. Chuva forte → possível alagamento")
achou = None
for k in range(int(I), int(F), 60):
    evs = get(f"/api/eventos?t={k}&chuva_mm=30")
    a = [x for x in evs if x["tipo"] == "possivel_alagamento"] if isinstance(evs, list) else []
    if a: achou = (k, a[0]); break
ok("algum possível alagamento no replay com chuva forte", achou, "nenhum")
if achou: print(f"     primeiro: {hm(achou[0])} linha {achou[1]['servico']} {achou[1]['id_veiculo']}")
seco = [x for x in get(f"/api/eventos?t={achou[0] if achou else I+1800}") if x["tipo"] == "possivel_alagamento"]
ok("sem chuva, nenhum alagamento", not seco, seco[:1])

# ---------------------------------------------------------------- 6. agenda
print("\n6. Agenda")
ag = post("/api/agenda", {"sessao": sess, "dias": ["sab"], "servico": "388", "stop_id": "zxpw", "hora": "10:45"})
ok("agenda salva", isinstance(ag, list) and ag, ag)
av = get(f"/api/agenda/avisos?sessao={sess}&t={I+20*60}")
ok("aviso da agenda perto da hora", isinstance(av, list) and av, av)
pg = get(f"/api/agenda/progresso?sessao={sess}")
ok("progresso/gamificação", "nivel" in pg, pg)

print("\nAVISOS:", *avisos, sep="\n  ") if avisos else None
print(f"\n{'TUDO OK' if not falhas else str(len(falhas)) + ' FALHA(S)'}")
for f in falhas: print("  -", f)
sys.exit(1 if falhas else 0)
