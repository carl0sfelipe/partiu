"""Provedor Z.ai (GLM) para os agentes, pela API compatível com OpenAI.

Docs: https://docs.z.ai/api-reference/llm/chat-completion
  POST https://api.z.ai/api/paas/v4/chat/completions, Authorization: Bearer <ZAI_API_KEY>
  tools no formato OpenAI, tool_choice só "auto"; glm-5.3-flash não desliga o raciocínio,
  então usamos reasoning_effort="low" para responder rápido.
Só biblioteca padrão: trocar de fornecedor não muda as dependências do projeto.
"""
import json, os, urllib.request

URL = os.environ.get("ZAI_URL", "https://api.z.ai/api/paas/v4/chat/completions")
MODELO = os.environ.get("PARTIU_MODELO_ZAI", "glm-5.3-flash")


def chat(messages, tools=None, max_tokens=2000, timeout=60):
    corpo = {"model": MODELO, "messages": messages, "max_tokens": max_tokens, "reasoning_effort": "low", "temperature": 0.3}
    if tools: corpo["tools"] = tools; corpo["tool_choice"] = "auto"
    req = urllib.request.Request(URL, data=json.dumps(corpo).encode(), method="POST", headers={
        "Authorization": f"Bearer {os.environ['ZAI_API_KEY']}", "Content-Type": "application/json", "Accept-Language": "pt-BR,en"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.load(r)["choices"][0]


def argumentos(call):
    a = call["function"].get("arguments") or {}
    return a if isinstance(a, dict) else json.loads(a or "{}")     # a doc tipa como objeto ou string


def loop_ferramentas(sistema, pedido, ferramentas, max_iter=8):
    """ferramentas: {nome: (descricao, parametros_json_schema, funcao)}. Devolve o texto final."""
    tools = [{"type": "function", "function": {"name": n, "description": d, "parameters": p}} for n, (d, p, _) in ferramentas.items()]
    msgs = [{"role": "system", "content": sistema}, {"role": "user", "content": pedido}]
    for _ in range(max_iter):
        esc = chat(msgs, tools)
        m = esc["message"]; calls = m.get("tool_calls") or []
        msgs.append({"role": "assistant", "content": m.get("content") or "",
                     **({"tool_calls": [dict(c, function=dict(c["function"], arguments=json.dumps(argumentos(c), ensure_ascii=False))) for c in calls]} if calls else {})})
        if not calls: return m.get("content") or ""
        for c in calls:
            nome = c["function"]["name"]
            try:
                saida = ferramentas[nome][2](**argumentos(c)) if nome in ferramentas else f"ferramenta desconhecida: {nome}"
            except Exception as e:
                saida = f"erro: {type(e).__name__}: {e}"
            msgs.append({"role": "tool", "tool_call_id": c["id"], "content": str(saida)})
    return ""


def json_resposta(sistema, conteudo, esquema_texto):
    """Sem json_schema no glm-5.3-flash: pede só JSON no prompt e devolve o objeto lido."""
    esc = chat([{"role": "system", "content": sistema + "\n\nResponda SOMENTE com um objeto JSON, sem texto fora dele, com os campos: " + esquema_texto},
                {"role": "user", "content": conteudo}])
    txt = (esc["message"].get("content") or "").strip()
    ini, fim = txt.find("{"), txt.rfind("}")
    return json.loads(txt[ini:fim + 1])
