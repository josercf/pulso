#!/usr/bin/env python3
"""Atualiza registros DNS na Cloudflare quando o IP público do link muda.

Escrito para um roteador multi-WAN com IP dinâmico. A lógica central não é
descobrir o IP, é não gravar um IP errado: o endereço só vai para o DNS
depois de provar que aceita conexão de entrada e que quem atende do outro
lado é o nginx desta casa.

Sem dependências externas, de propósito. Roda a cada poucos minutos por anos
num servidor caseiro, e um venv quebrado numa atualização do sistema é o modo
de falha mais provável de todos.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import socket
import ssl
import subprocess
import sys
import urllib.error
import urllib.request

API = "https://api.cloudflare.com/client/v4"

# Dois provedores independentes. Se discordarem, não atualizamos nada: é sinal
# de que o tráfego de saída está sendo balanceado entre links diferentes.
PROVEDORES_DE_ECHO = (
    "https://api.ipify.org",
    "https://ipv4.icanhazip.com",
    "https://checkip.amazonaws.com",
)

TEMPO_LIMITE = 10


class ErroDeConfiguracao(Exception):
    pass


class VerificacaoFalhou(Exception):
    pass


# ---------------------------------------------------------------- utilidades

def log(mensagem: str) -> None:
    print(mensagem, flush=True)


def e_ipv4(valor: str) -> bool:
    try:
        socket.inet_aton(valor.strip())
    except OSError:
        return False
    return valor.strip().count(".") == 3


def consenso(enderecos: list[str], minimo: int = 2) -> str:
    """Devolve o endereço que ao menos `minimo` provedores relataram.

    Discordância entre provedores significa saída por links diferentes, que é
    exatamente o caso em que atualizar o DNS causaria estrago.
    """
    validos = [e.strip() for e in enderecos if e and e_ipv4(e)]
    if len(validos) < minimo:
        raise VerificacaoFalhou(
            "apenas %d provedor(es) responderam com IPv4 válido, mínimo é %d"
            % (len(validos), minimo)
        )
    contagem: dict[str, int] = {}
    for endereco in validos:
        contagem[endereco] = contagem.get(endereco, 0) + 1
    vencedor, votos = max(contagem.items(), key=lambda par: par[1])
    if votos < minimo:
        raise VerificacaoFalhou(
            "provedores discordaram sobre o IP: %s" % dict(sorted(contagem.items()))
        )
    return vencedor


def nomes_do_certificado(pem_ou_texto: str) -> set[str]:
    """Extrai os nomes DNS de uma saída de `openssl s_client`/certificado."""
    nomes = set()
    for achado in re.findall(r"DNS:([A-Za-z0-9._*-]+)", pem_ou_texto):
        nomes.add(achado.lower())
    for achado in re.findall(r"CN\s*=\s*([A-Za-z0-9._*-]+)", pem_ou_texto):
        nomes.add(achado.lower())
    return nomes


def certificado_e_nosso(nomes: set[str], dominio: str) -> bool:
    """O certificado apresentado cobre o domínio que administramos?"""
    dominio = dominio.lower()
    for nome in nomes:
        if nome == dominio or nome.endswith("." + dominio):
            return True
        if nome.startswith("*.") and (
            nome[2:] == dominio or dominio.endswith("." + nome[2:])
        ):
            return True
    return False


# ------------------------------------------------------------------- coletas

def buscar_texto(url: str) -> str | None:
    try:
        requisicao = urllib.request.Request(url, headers={"User-Agent": "pulso-ddns"})
        with urllib.request.urlopen(requisicao, timeout=TEMPO_LIMITE) as resposta:
            return resposta.read().decode("utf-8", "replace").strip()
    except Exception as erro:  # noqa: BLE001 - qualquer falha é só um provedor a menos
        log("  aviso: %s não respondeu (%s)" % (url, erro))
        return None


def descobrir_ip_publico() -> str:
    log("descobrindo o IP público")
    respostas = []
    for provedor in PROVEDORES_DE_ECHO:
        # -4 explícito: sem isso o host prefere IPv6 e o echo devolve o
        # endereço v6, que não é o que o encaminhamento de portas usa.
        resultado = subprocess.run(
            ["curl", "-4", "-s", "--max-time", str(TEMPO_LIMITE), provedor],
            capture_output=True,
            text=True,
            check=False,
        )
        valor = resultado.stdout.strip()
        log("  %-34s %s" % (provedor, valor or "sem resposta"))
        respostas.append(valor)
    endereco = consenso(respostas)
    log("  consenso: %s" % endereco)
    return endereco


def confirmar_entrada(
    endereco: str, dominio: str, sni: str | None = None, porta: int = 443
) -> None:
    """Prova que este endereço aceita conexão de fora e que é o nosso nginx.

    É esta checagem, e não a origem do endereço, que impede gravar um IP
    errado no DNS quando o roteador balanceia a saída por outro link.
    """
    log("confirmando que %s:%d aceita entrada e é nosso" % (endereco, porta))
    # A cadeia é validada contra as CAs do sistema de propósito. Isso prova
    # sozinho que quem atende apresenta um certificado publicamente confiável,
    # o que a página de administração de um roteador jamais teria. E é
    # necessário: com verify_mode CERT_NONE o getpeercert() do Python devolve
    # um dicionário vazio, sem nome nenhum para conferir.
    # check_hostname fica desligado porque discamos um IP, não um nome; a
    # correspondência do nome é feita logo abaixo, contra o domínio da zona.
    contexto = ssl.create_default_context()
    contexto.check_hostname = False
    contexto.verify_mode = ssl.CERT_REQUIRED
    try:
        with socket.create_connection((endereco, porta), timeout=TEMPO_LIMITE) as bruto:
            with contexto.wrap_socket(bruto, server_hostname=sni or dominio) as seguro:
                certificado = seguro.getpeercert() or {}
    except ssl.SSLError as erro:
        raise VerificacaoFalhou(
            "quem atende em %s:%d não apresentou certificado confiável (%s)"
            % (endereco, porta, erro)
        ) from erro
    except OSError as erro:
        raise VerificacaoFalhou(
            "não foi possível abrir %s:%d de fora (%s)" % (endereco, porta, erro)
        ) from erro

    nomes = set()
    for campo, valor in certificado.get("subjectAltName", ()):
        if campo.lower() == "dns":
            nomes.add(valor.lower())
    for parte in certificado.get("subject", ()):
        for campo, valor in parte:
            if campo.lower() in ("commonname", "cn"):
                nomes.add(valor.lower())

    if not certificado_e_nosso(nomes, dominio):
        raise VerificacaoFalhou(
            "quem atende em %s:%d não apresenta certificado de %s (viu: %s)"
            % (endereco, porta, dominio, sorted(nomes) or "nenhum nome")
        )
    log("  ok, certificado cobre %s" % dominio)


# ------------------------------------------------------------------ cloudflare

_getaddrinfo_original = socket.getaddrinfo


def _somente_ipv4(*args, **kwargs):
    """Resolve apenas para IPv4.

    Este host prefere IPv6, e falar com a Cloudflare por IPv6 faz a API ver uma
    origem diferente da IPv4 que estamos publicando. Com uma allow list de IP no
    token isso vira 401 direto. Publicamos um registro A, então conversamos pelo
    mesmo protocolo que ele descreve.
    """
    respostas = _getaddrinfo_original(*args, **kwargs)
    apenas_v4 = [r for r in respostas if r[0] == socket.AF_INET]
    return apenas_v4 or respostas


def chamar_api(token: str, caminho: str, metodo: str = "GET", corpo=None) -> dict:
    socket.getaddrinfo = _somente_ipv4
    try:
        return _chamar_api(token, caminho, metodo, corpo)
    finally:
        socket.getaddrinfo = _getaddrinfo_original


def _chamar_api(token: str, caminho: str, metodo: str = "GET", corpo=None) -> dict:
    dados = json.dumps(corpo).encode() if corpo is not None else None
    requisicao = urllib.request.Request(
        API + caminho,
        data=dados,
        method=metodo,
        headers={
            "Authorization": "Bearer " + token,
            "Content-Type": "application/json",
        },
    )
    try:
        with urllib.request.urlopen(requisicao, timeout=TEMPO_LIMITE) as resposta:
            return json.loads(resposta.read().decode())
    except urllib.error.HTTPError as erro:
        detalhe = erro.read().decode("utf-8", "replace")
        raise VerificacaoFalhou(
            "Cloudflare respondeu %s em %s: %s" % (erro.code, caminho, detalhe[:300])
        ) from erro


def listar_registros(token: str, zona: str, nome: str) -> list[dict]:
    resposta = chamar_api(token, "/zones/%s/dns_records?type=A&name=%s" % (zona, nome))
    if not resposta.get("success"):
        raise VerificacaoFalhou("falha ao listar %s: %s" % (nome, resposta.get("errors")))
    return resposta.get("result") or []


def gravar_registro(token: str, zona: str, registro: dict, endereco: str) -> None:
    corpo = {
        "type": "A",
        "name": registro["name"],
        "content": endereco,
        "ttl": registro.get("ttl") or 60,
        # Cinza, não laranja. O proxy da Cloudflare pode bufferizar
        # text/event-stream, que é o transporte da apuração ao vivo, e a
        # validação HTTP-01 do Let's Encrypt precisa chegar na origem.
        "proxied": False,
    }
    resposta = chamar_api(
        token, "/zones/%s/dns_records/%s" % (zona, registro["id"]), "PUT", corpo
    )
    if not resposta.get("success"):
        raise VerificacaoFalhou(
            "falha ao gravar %s: %s" % (registro["name"], resposta.get("errors"))
        )


def criar_registro(token: str, zona: str, nome: str, endereco: str) -> None:
    corpo = {"type": "A", "name": nome, "content": endereco, "ttl": 60, "proxied": False}
    resposta = chamar_api(token, "/zones/%s/dns_records" % zona, "POST", corpo)
    if not resposta.get("success"):
        raise VerificacaoFalhou("falha ao criar %s: %s" % (nome, resposta.get("errors")))


# ----------------------------------------------------------------- orquestracao

def carregar_config() -> dict:
    faltando = [
        nome
        for nome in ("CF_API_TOKEN", "CF_ZONE_ID", "CF_DOMINIO", "CF_REGISTROS")
        if not os.environ.get(nome)
    ]
    if faltando:
        raise ErroDeConfiguracao(
            "variáveis ausentes: %s" % ", ".join(faltando)
        )
    return {
        "token": os.environ["CF_API_TOKEN"],
        "zona": os.environ["CF_ZONE_ID"],
        "dominio": os.environ["CF_DOMINIO"],
        "registros": [n.strip() for n in os.environ["CF_REGISTROS"].split(",") if n.strip()],
        # Nome usado como SNI no teste de entrada. Precisa ser um host que o
        # nginx sirva com certificado, senão ele responde com o certificado
        # padrão e a verificação reprova por motivo errado.
        "sni": os.environ.get("CF_SNI") or "",
    }


def executar(simular: bool, pular_confirmacao: bool) -> int:
    config = carregar_config()
    endereco = descobrir_ip_publico()

    desatualizados = []
    for nome in config["registros"]:
        existentes = listar_registros(config["token"], config["zona"], nome)
        if not existentes:
            log("%s ainda não existe, será criado" % nome)
            desatualizados.append((nome, None))
        elif existentes[0]["content"] != endereco:
            log("%s aponta para %s, deveria ser %s" % (nome, existentes[0]["content"], endereco))
            desatualizados.append((nome, existentes[0]))
        else:
            log("%s já está correto" % nome)

    if not desatualizados:
        log("nada a fazer")
        return 0

    if pular_confirmacao:
        log("confirmação de entrada pulada por pedido explícito")
    else:
        # Só chega aqui quando há algo a mudar, então a checagem cara não roda
        # nas execuções de rotina, que são a esmagadora maioria.
        confirmar_entrada(endereco, config["dominio"], config["sni"] or None)

    if simular:
        log("simulação: %d registro(s) seriam gravados" % len(desatualizados))
        return 0

    for nome, registro in desatualizados:
        if registro is None:
            criar_registro(config["token"], config["zona"], nome, endereco)
            log("criado %s -> %s" % (nome, endereco))
        else:
            gravar_registro(config["token"], config["zona"], registro, endereco)
            log("atualizado %s -> %s" % (nome, endereco))
    return 0


def main() -> int:
    analisador = argparse.ArgumentParser(description=__doc__)
    analisador.add_argument("--dry-run", action="store_true", help="não grava nada")
    analisador.add_argument(
        "--sem-confirmacao",
        action="store_true",
        help="pula o teste de entrada. Use só no primeiro apontamento, "
        "quando ainda não existe certificado para provar que o nginx é nosso",
    )
    argumentos = analisador.parse_args()
    try:
        return executar(argumentos.dry_run, argumentos.sem_confirmacao)
    except (ErroDeConfiguracao, VerificacaoFalhou) as erro:
        log("ERRO: %s" % erro)
        return 1


if __name__ == "__main__":
    sys.exit(main())
