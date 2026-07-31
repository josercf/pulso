#!/usr/bin/env python3
"""Testes das funções puras do atualizador de DNS.

Cobrem exatamente o que dá errado em silêncio: aceitar um IP que só um
provedor relatou, aceitar um certificado que não é nosso, e o caso do
curinga. Nada aqui toca a rede.
"""

import unittest

from ddns import VerificacaoFalhou, certificado_e_nosso, consenso, e_ipv4, nomes_do_certificado


class TesteIPv4(unittest.TestCase):
    def test_aceita_endereco_valido(self):
        self.assertTrue(e_ipv4("177.204.82.197"))

    def test_recusa_ipv6(self):
        self.assertFalse(e_ipv4("2804:1b3:aa80:5a38:62be:b4ff:fe06:9f86"))

    def test_recusa_lixo(self):
        for valor in ("", "não é ip", "1.2.3", "999.1.1.1", "1.2.3.4.5"):
            self.assertFalse(e_ipv4(valor), valor)


class TesteConsenso(unittest.TestCase):
    def test_dois_provedores_concordando(self):
        self.assertEqual(
            consenso(["177.204.82.197", "177.204.82.197", "177.204.82.197"]),
            "177.204.82.197",
        )

    def test_um_provedor_fora_do_ar_nao_impede(self):
        self.assertEqual(
            consenso(["177.204.82.197", None, "177.204.82.197"]),
            "177.204.82.197",
        )

    def test_discordancia_total_e_recusada(self):
        # O caso do multi-WAN: cada consulta saiu por um link diferente.
        with self.assertRaises(VerificacaoFalhou):
            consenso(["177.204.82.197", "189.10.1.1", "200.1.2.3"])

    def test_um_unico_provedor_nao_basta(self):
        with self.assertRaises(VerificacaoFalhou):
            consenso(["177.204.82.197", None, None])

    def test_maioria_vence_um_divergente(self):
        self.assertEqual(
            consenso(["177.204.82.197", "177.204.82.197", "189.10.1.1"]),
            "177.204.82.197",
        )

    def test_ipv6_nao_conta_como_voto(self):
        with self.assertRaises(VerificacaoFalhou):
            consenso(["2804:1b3::1", "2804:1b3::1", "177.204.82.197"])


class TesteNomesDoCertificado(unittest.TestCase):
    def test_extrai_san_e_cn(self):
        texto = "subject=CN = n8n.jrcf.dev\nX509v3 Subject Alternative Name:\nDNS:n8n.jrcf.dev, DNS:vote.jrcf.dev"
        self.assertEqual(
            nomes_do_certificado(texto),
            {"n8n.jrcf.dev", "vote.jrcf.dev"},
        )

    def test_normaliza_para_minusculas(self):
        self.assertIn("vote.jrcf.dev", nomes_do_certificado("DNS:VOTE.JRCF.DEV"))


class TesteCertificadoENosso(unittest.TestCase):
    def test_subdominio_direto(self):
        self.assertTrue(certificado_e_nosso({"vote.jrcf.dev"}, "jrcf.dev"))

    def test_apex(self):
        self.assertTrue(certificado_e_nosso({"jrcf.dev"}, "jrcf.dev"))

    def test_curinga(self):
        self.assertTrue(certificado_e_nosso({"*.jrcf.dev"}, "jrcf.dev"))

    def test_dominio_alheio_e_recusado(self):
        # O caso que importa: caímos no roteador de outro link, ou num
        # servidor que não é nosso, e o certificado denuncia.
        self.assertFalse(certificado_e_nosso({"router.vivo.com.br"}, "jrcf.dev"))

    def test_sufixo_parecido_nao_engana(self):
        self.assertFalse(certificado_e_nosso({"jrcf.dev.evil.com"}, "jrcf.dev"))
        self.assertFalse(certificado_e_nosso({"naojrcf.dev"}, "jrcf.dev"))

    def test_sem_nome_nenhum(self):
        self.assertFalse(certificado_e_nosso(set(), "jrcf.dev"))


if __name__ == "__main__":
    unittest.main(verbosity=2)
