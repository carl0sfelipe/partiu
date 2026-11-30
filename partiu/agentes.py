"""Os dois agentes do Partiu.

1. Agente que pergunta (Nível 3, lado do passageiro): recebe um evento candidato, consulta
   ferramentas (evento, ponto, veículo, respostas já dadas) e DECIDE se vale perguntar, a quem
   e o quê. Pode também decidir não perguntar. Loop de ferramentas do SDK da Anthropic.
2. Agente de triagem (Nível 3, lado do CCO): junta evento + respostas, dá confiança,
   recomenda avisar ou não e redige o texto. Um humano aceita, rejeita ou ajusta.

O detector é por regras (regras-partiu-v1), então a triagem já usa um modelo diferente de quem
gerou o evento, como pede o desafio. Sem ANTHROPIC_API_KEY, os dois caem numa política por
regras, registrada como "regras-fallback" em cada linha, para o sistema nunca fingir que usou IA.
"""
import json, os
from typing import Literal, Optional
from pydantic import BaseModel

MODELO_PERGUNTA = os.environ.get("PARTIU_MODELO_PERGUNTA", "claude-opus-5-5")
MODELO_TRIAGEM = os.environ.get("PARTIU_MODELO_TRIAGEM", "claude-opus-5-5")
# PARTIU_LLM=simulado: nenhuma chamada a modelo; a política por regras escreve em linguagem natural variada,
# como um agente faria, e se identifica como "agente-simulado" (demo sem custo e sem chave).
SIMULADO = os.environ.get("PARTIU_LLM") == "simulado"
FALLBACK = "agente-simulado" if SIMULADO else "regras-fallback"


def ia_simulada():
    return SIMULADO


def _varia(evento, opcoes):
    """Escolhe uma redação estável por evento (o mesmo evento sempre lê igual)."""
    import hashlib
    h = int(hashlib.sha1(evento["id_evento"].encode()).hexdigest(), 16)
    return opcoes[h % len(opcoes)]


def _hora_rio(evento):
    try: return f"{(int(evento['detectado_em'][11:13]) - 3) % 24:02d}h{evento['detectado_em'][14:16]}"
    except Exception: return "agora"


def provedor():
    """zai se houver ZAI_API_KEY, anthropic se houver chave da Anthropic, senão None (política por regras).
    PARTIU_LLM força um dos dois."""
    forcado = os.environ.get("PARTIU_LLM")
    if forcado in ("zai", "anthropic"): return forcado
    if forcado == "simulado": return None
    if os.environ.get("ZAI_API_KEY"): return "zai"
    if os.environ.get("ANTHROPIC_API_KEY") or os.environ.get("ANTHROPIC_AUTH_TOKEN"): return "anthropic"
    return None


def tem_llm():
    return provedor() is not None


def _cliente():
    import anthropic
    return anthropic.Anthropic(max_retries=2, timeout=60)


# ---------------------------------------------------------------- agente que pergunta
SISTEMA_PERGUNTA = """Você é o agente do app Partiu, de passageiros de ônibus do Rio de Janeiro.
O detector por regras achou um evento candidato. O GPS sabe onde o ônibus está, mas não sabe
se ele parou para o passageiro, se estava lotado ou por que travou. Só o passageiro sabe.

Sua tarefa: decidir se vale perguntar algo a um passageiro sobre este evento. Regras do produto:
- Pergunte só o que o dado não sabe, e só se a resposta mudar a confiança do evento.
- No máximo uma pergunta por passageiro por evento. Se já há respostas suficientes, não pergunte.
- Pergunte só a quem está no lugar (quem deu sinal naquele ponto).
- Pergunta curta, em português do Rio, com 2 a 4 opções de resposta em botões.
- Nunca peça para a pessoa se expor (ir até a água, correr atrás do ônibus).
Sobre o GPS: os registros chegam a cada 10 a 30 segundos, então a velocidade "no cruzamento" do ponto
é uma média entre dois registros. Uma parada de 15 a 20 segundos para embarque cabe entre eles e não
aparece. Velocidade alta perto do ponto torna "passou direto" provável, mas não prova: para virar falha
de atendimento, é preciso a confirmação de quem estava no ponto.
Horários: os dados vêm em UTC (terminam em Z). O passageiro vive no horário do Rio, UTC−3: 13:50Z é 10h50.
Se citar um horário na pergunta, converta. Use as ferramentas para conferir o evento antes de decidir. Termine chamando `perguntar` ou
`nao_perguntar`, e depois responda com uma frase dizendo o que decidiu e por quê."""


def agente_pergunta(evento, contexto):
    """contexto: dict com funções ponto(stop_id), veiculo(id), respostas(evento_id),
    candidatos (lista de sessões com sinal no ponto) e cria_pergunta(sessao, texto, opcoes, modelo).
    Devolve {"decisao": "perguntou"|"nao_perguntou", "motivo", "modelo", "passos": [...]}."""
    if not tem_llm():
        return _pergunta_por_regras(evento, contexto)
    if provedor() == "zai":
        return _pergunta_zai(evento, contexto)

    from anthropic import beta_tool
    resultado = {"decisao": "nao_perguntou", "motivo": "o agente não concluiu", "modelo": MODELO_PERGUNTA, "passos": []}

    @beta_tool
    def ver_evento() -> str:
        """Mostra o evento candidato completo: tipo, linha, veículo, ponto, evidência do GPS e confiança do detector."""
        resultado["passos"].append("ver_evento")
        return json.dumps(evento, ensure_ascii=False)

    @beta_tool
    def ver_ponto(stop_id: str) -> str:
        """Mostra quantas pessoas deram sinal no ponto e as sessões candidatas a receber pergunta.

        Args:
            stop_id: Identificador do ponto (GTFS).
        """
        resultado["passos"].append(f"ver_ponto({stop_id})")
        return json.dumps(contexto["ponto"](stop_id), ensure_ascii=False)

    @beta_tool
    def ver_veiculo(id_veiculo: str) -> str:
        """Mostra a trajetória recente do veículo no traçado (tempo e distância) e a velocidade.

        Args:
            id_veiculo: Código do veículo.
        """
        resultado["passos"].append(f"ver_veiculo({id_veiculo})")
        return json.dumps(contexto["veiculo"](id_veiculo), ensure_ascii=False)

    @beta_tool
    def ver_respostas() -> str:
        """Mostra perguntas já feitas sobre este evento e as respostas recebidas."""
        resultado["passos"].append("ver_respostas")
        return json.dumps(contexto["respostas"](evento["id_evento"]), ensure_ascii=False)

    @beta_tool
    def perguntar(sessao: str, pergunta: str, opcoes: list[str]) -> str:
        """Envia uma pergunta a um passageiro no app. Use no máximo uma vez.

        Args:
            sessao: Sessão do passageiro (uma das candidatas de ver_ponto).
            pergunta: Texto curto da pergunta.
            opcoes: De 2 a 4 respostas possíveis, como botões.
        """
        if resultado["decisao"] == "perguntou": return "Já existe uma pergunta para este evento."
        if sessao not in contexto["candidatos"]: return f"Sessão inválida. Candidatas: {contexto['candidatos']}"
        if not 2 <= len(opcoes) <= 4: return "Use de 2 a 4 opções."
        pid = contexto["cria_pergunta"](sessao, pergunta, opcoes, MODELO_PERGUNTA)
        resultado.update(decisao="perguntou", pergunta_id=pid, motivo=pergunta)
        resultado["passos"].append("perguntar")
        return f"Pergunta {pid} enviada."

    @beta_tool
    def nao_perguntar(motivo: str) -> str:
        """Registra a decisão de não perguntar nada sobre este evento.

        Args:
            motivo: Por que não vale perguntar.
        """
        resultado.update(decisao="nao_perguntou", motivo=motivo)
        resultado["passos"].append("nao_perguntar")
        return "Registrado."

    try:
        runner = _cliente().beta.messages.tool_runner(
            model=MODELO_PERGUNTA, max_tokens=4000, output_config={"effort": "low"},
            system=SISTEMA_PERGUNTA,
            tools=[ver_evento, ver_ponto, ver_veiculo, ver_respostas, perguntar, nao_perguntar],
            messages=[{"role": "user", "content": f"Novo evento candidato: {evento['id_evento']} ({evento['tipo']}). "
                                                   f"Sessões com sinal no ponto: {contexto['candidatos']}. Decida."}],
            max_iterations=8,
        )
        for msg in runner:
            texto = " ".join(b.text for b in msg.content if b.type == "text")
            if texto and msg.stop_reason == "end_turn": resultado["resumo"] = texto
    except Exception as e:      # sem rede ou erro da API: não derruba o app
        r = _pergunta_por_regras(evento, contexto); r["motivo"] += f" (IA indisponível: {type(e).__name__})"
        return r
    return resultado


def _pergunta_zai(evento, contexto):
    from . import zai
    modelo = zai.MODELO
    resultado = {"decisao": "nao_perguntou", "motivo": "o agente não concluiu", "modelo": modelo, "passos": []}

    def ver_evento():
        resultado["passos"].append("ver_evento"); return json.dumps(evento, ensure_ascii=False)

    def ver_ponto(stop_id):
        resultado["passos"].append(f"ver_ponto({stop_id})"); return json.dumps(contexto["ponto"](stop_id), ensure_ascii=False)

    def ver_veiculo(id_veiculo):
        resultado["passos"].append(f"ver_veiculo({id_veiculo})"); return json.dumps(contexto["veiculo"](id_veiculo), ensure_ascii=False)

    def ver_respostas():
        resultado["passos"].append("ver_respostas"); return json.dumps(contexto["respostas"](evento["id_evento"]), ensure_ascii=False)

    def perguntar(sessao, pergunta, opcoes):
        if resultado["decisao"] == "perguntou": return "Já existe uma pergunta para este evento."
        if sessao not in contexto["candidatos"]: return f"Sessão inválida. Candidatas: {contexto['candidatos']}"
        if not isinstance(opcoes, list) or not 2 <= len(opcoes) <= 4: return "Use de 2 a 4 opções."
        pid = contexto["cria_pergunta"](sessao, pergunta, [str(o) for o in opcoes], modelo)
        resultado.update(decisao="perguntou", pergunta_id=pid, motivo=pergunta); resultado["passos"].append("perguntar")
        return f"Pergunta {pid} enviada."

    def nao_perguntar(motivo):
        resultado.update(decisao="nao_perguntou", motivo=motivo); resultado["passos"].append("nao_perguntar")
        return "Registrado."

    sem = {"type": "object", "properties": {}}
    ferramentas = {
        "ver_evento": ("Mostra o evento candidato completo: tipo, linha, veículo, ponto, evidência do GPS e confiança.", sem, ver_evento),
        "ver_ponto": ("Mostra quantas pessoas deram sinal no ponto e as sessões candidatas.",
                      {"type": "object", "properties": {"stop_id": {"type": "string"}}, "required": ["stop_id"]}, ver_ponto),
        "ver_veiculo": ("Mostra a trajetória recente do veículo e as velocidades.",
                        {"type": "object", "properties": {"id_veiculo": {"type": "string"}}, "required": ["id_veiculo"]}, ver_veiculo),
        "ver_respostas": ("Mostra perguntas já feitas sobre este evento e as respostas.", sem, ver_respostas),
        "perguntar": ("Envia uma pergunta a um passageiro. Use no máximo uma vez.",
                      {"type": "object", "properties": {"sessao": {"type": "string", "description": "uma das sessões candidatas"},
                                                        "pergunta": {"type": "string"},
                                                        "opcoes": {"type": "array", "items": {"type": "string"}, "description": "2 a 4 respostas"}},
                       "required": ["sessao", "pergunta", "opcoes"]}, perguntar),
        "nao_perguntar": ("Registra a decisão de não perguntar.",
                          {"type": "object", "properties": {"motivo": {"type": "string"}}, "required": ["motivo"]}, nao_perguntar),
    }
    try:
        resultado["resumo"] = zai.loop_ferramentas(SISTEMA_PERGUNTA, f"Novo evento candidato: {evento['id_evento']} ({evento['tipo']}). "
                                                   f"Sessões candidatas: {contexto['candidatos']}. Decida.", ferramentas)
    except Exception as e:
        if resultado["decisao"] == "perguntou": return resultado
        r = _pergunta_por_regras(evento, contexto); r["motivo"] += f" (IA indisponível: {type(e).__name__})"
        return r
    return resultado


def _pergunta_por_regras(evento, contexto):
    if evento["tipo"] in ("possivel_alagamento", "parado") and contexto["candidatos"] and not contexto["respostas"](evento["id_evento"]):
        pid = contexto["cria_pergunta"](contexto["candidatos"][0], _varia(evento, [
            f"Seu ônibus está andando bem devagar desde {_hora_rio(evento)}. Daí de dentro, o que você está vendo?",
            "O GPS mostra seu ônibus quase parado numa área que costuma alagar. O que está acontecendo aí?",
            "Percebi que o ônibus travou. Você consegue ver o motivo pela janela?"]),
                                        ["Alagamento", "Trânsito", "Acidente", "Não sei"], FALLBACK)
        return {"decisao": "perguntou", "pergunta_id": pid, "motivo": "ônibus lento com passageiro a bordo", "modelo": FALLBACK, "passos": []}
    if evento["tipo"] != "passou_direto" or not contexto["candidatos"]:
        return {"decisao": "nao_perguntou", "motivo": "sem passageiro no local", "modelo": FALLBACK, "passos": []}
    if contexto["respostas"](evento["id_evento"]):
        return {"decisao": "nao_perguntou", "motivo": "já perguntado", "modelo": FALLBACK, "passos": []}
    sessao = contexto["candidatos"][0]
    pid = contexto["cria_pergunta"](sessao, _varia(evento, [
        f"O ônibus {evento['id_veiculo']} acabou de passar no seu ponto. Ele parou pra você?",
        f"Vi pelo GPS que o {evento['servico']} passou pelo seu ponto às {_hora_rio(evento)}. Ele parou?",
        f"Você deu sinal e o {evento['id_veiculo']} passou agora. Conseguiu embarcar?"]),
                                    ["Parou e eu embarquei", "Passou direto", "Não vi"], FALLBACK)
    return {"decisao": "perguntou", "pergunta_id": pid, "motivo": "passou direto com sinal ativo", "modelo": FALLBACK, "passos": []}


# ---------------------------------------------------------------- agente de triagem
class Triagem(BaseModel):
    confianca: float
    recomendacao: Literal["avisar", "nao_avisar"]
    nivel_comunicacao: Literal["nenhum", "alerta_generico", "aviso_aos_afetados"]
    texto_sugerido: Optional[str]
    justificativa: str


SISTEMA_TRIAGEM = """Você faz a triagem de alertas operacionais de ônibus para o Centro de Controle
Operacional (CCO) da Secretaria Municipal de Transportes do Rio. Cada alerta veio de um detector
por regras sobre o GPS e pode ter respostas de passageiros. Evento é candidato, não fato.

Avalie:
- confianca (0 a 1) de que o evento é real e relevante para o passageiro;
- recomendacao: avisar o público ou não;
- nivel_comunicacao: nenhum, alerta_generico (aviso público na linha) ou aviso_aos_afetados
  (só quem deu sinal ou costuma pegar a linha naquele horário);
- texto_sugerido: até 160 caracteres, português claro, sem jargão, ou null se não avisar;
- justificativa: uma ou duas frases citando a evidência.
Resposta de passageiro presente no local pesa mais que a regra. "Não vi" não confirma nada.
"possivel_alagamento" só vira aviso público com confirmação de passageiro a bordo; diga "possível", nunca afirme.
Se a recomendação for "nao_avisar", use nivel_comunicacao "nenhum"; se for "avisar", use um dos outros dois.
Comboio sozinho raramente muda a espera do passageiro; buraco de intervalo muda.
"Passou direto" confirmado por passageiro é falha de atendimento: avise o CCO, não o público."""


def agente_triagem(evento, respostas):
    """Devolve dict no formato de decisoes.csv (parte da IA)."""
    if not tem_llm():
        return _triagem_por_regras(evento, respostas)
    if provedor() == "zai":
        from . import zai
        try:
            bruto = zai.json_resposta(SISTEMA_TRIAGEM, json.dumps({"evento": evento, "respostas_de_passageiros": respostas}, ensure_ascii=False),
                                      'confianca (número 0 a 1), recomendacao ("avisar" ou "nao_avisar"), nivel_comunicacao '
                                      '("nenhum", "alerta_generico" ou "aviso_aos_afetados"), texto_sugerido (texto ou null), justificativa (texto)')
            t = Triagem(**bruto).model_dump(); t["modelo_triagem"] = zai.MODELO
            t["confianca"] = round(min(max(float(t["confianca"]), 0), 1), 2)
            return t
        except Exception as e:
            t = _triagem_por_regras(evento, respostas); t["justificativa"] += f" (IA indisponível: {type(e).__name__})"
            return t
    try:
        resp = _cliente().messages.parse(
            model=MODELO_TRIAGEM, max_tokens=2000, output_config={"effort": "low"},
            system=SISTEMA_TRIAGEM,
            messages=[{"role": "user", "content": json.dumps({"evento": evento, "respostas_de_passageiros": respostas}, ensure_ascii=False)}],
            output_format=Triagem,
        )
        if resp.stop_reason == "refusal" or resp.parsed_output is None:
            raise RuntimeError("sem resposta estruturada")
        t = resp.parsed_output.model_dump(); t["modelo_triagem"] = MODELO_TRIAGEM
        t["confianca"] = round(min(max(t["confianca"], 0), 1), 2)
        return t
    except Exception as e:
        t = _triagem_por_regras(evento, respostas); t["justificativa"] += f" (IA indisponível: {type(e).__name__})"
        return t


def _triagem_por_regras(evento, respostas):
    conf = float(evento.get("confianca", 0.5)); tipo = evento["tipo"]
    confirmou = any(r.get("resposta") == "Passou direto" for r in respostas)
    negou = any(r.get("resposta", "").startswith("Parou") for r in respostas)
    if tipo == "passou_direto":
        conf = 0.85 if confirmou else 0.1 if negou else conf
        return dict(confianca=conf, recomendacao="nao_avisar", nivel_comunicacao="nenhum", texto_sugerido=None,
                    justificativa=(_varia(evento, [
                        f"Quem estava no ponto confirmou que o {evento['id_veiculo']} passou sem parar. É falha de atendimento: vale acionar a operadora, não o público.",
                        f"O GPS mostra o {evento['id_veiculo']} cruzando o ponto e o passageiro com sinal confirmou que ele não parou. Recomendo tratar com a operadora da linha {evento['servico']}.",
                        "Resposta do passageiro bate com a trajetória do GPS: o ônibus não parou. Não é caso de aviso público; é registro para a fiscalização."])
                        if confirmou else "O passageiro disse que o ônibus parou: o alerta perde força." if negou
                        else "O GPS sugere que o ônibus não parou, mas ninguém no ponto confirmou ainda. Aguardo a resposta antes de pesar."),
                    modelo_triagem=FALLBACK)
    if tipo == "possivel_alagamento":
        alag = sum(r.get("resposta") == "Alagamento" for r in respostas)
        outro = sum(r.get("resposta") in ("Trânsito", "Acidente") for r in respostas)
        if alag and alag >= outro:
            return dict(confianca=min(0.5 + 0.2 * alag, 0.95), recomendacao="avisar", nivel_comunicacao="aviso_aos_afetados",
                        texto_sugerido=f"Possível alagamento na região, relatado por passageiros. Linha {evento['servico']} com atraso. Se puder, use outra linha.",
                        justificativa=f"{alag} passageiro(s) a bordo confirmaram alagamento; GPS mostra o ônibus muito mais lento que o normal em área de risco.",
                        modelo_triagem=FALLBACK)
        return dict(confianca=0.2 if outro else conf, recomendacao="nao_avisar", nivel_comunicacao="nenhum", texto_sugerido=None,
                    justificativa="Lentidão em área de risco com chuva, ainda sem confirmação de alagamento por passageiro.", modelo_triagem=FALLBACK)
    if tipo == "buraco":
        return dict(confianca=conf, recomendacao="avisar", nivel_comunicacao="alerta_generico",
                    texto_sugerido=f"Linha {evento['servico']} com intervalo acima do normal. Confira a previsão no app antes de sair.",
                    justificativa=_varia(evento, [
                        f"{evento.get('descricao', '')} Quem espera nesse trecho vai demorar bem mais que o normal: vale um aviso geral.",
                        "O intervalo entre ônibus está muito acima do típico da linha. Isso muda a decisão de quem vai sair de casa agora.",
                        "Buraco grande na linha. Um aviso genérico ajuda as pessoas a planejar sem prometer horário."]), modelo_triagem=FALLBACK)
    return dict(confianca=round(conf * 0.6, 2), recomendacao="nao_avisar", nivel_comunicacao="nenhum", texto_sugerido=None,
                justificativa=_varia(evento, [
                    "Ônibus andando juntos é comum e, sozinho, não muda muito a espera. Não recomendo avisar.",
                    "Evento isolado no GPS, sem efeito claro para quem está no ponto. Fica registrado para a operação.",
                    "Pelo que vejo, isso não altera a experiência do passageiro agora. Sem aviso público."]), modelo_triagem=FALLBACK)
