# Operação

O serviço está no ar em <https://vote.jrcf.dev>, rodando no `home01`. Este documento
descreve como ele foi montado e o que fazer quando algo falha.

## Como está montado no home01

O que a instalação real ensinou, e que não era óbvio antes:

**Duas redes, e as duas são necessárias.** O `nginx-proxy-manager` que está de fato
no ar vem do `~/homelab/docker-compose.yml` e vive na rede `homelab_network`. A rede
`infra_proxy-net`, do `~/infra/docker-compose.yml`, tem o `postgres`, o `mysql` e o
`npm-db`. A definição de `npm-app` dentro do `~/infra` não corresponde a nada em
execução. Por isso o Pulso entra nas duas redes: `homelab_network` para o proxy
alcançá-lo, `infra_proxy-net` para ele alcançar o banco.

**Compose próprio, em `~/pulso/docker-compose.yml`.** Os dois composes existentes se
sobrepõem em `npm-app` e `n8n`, sinal de uma migração inacabada. O serviço fica fora
dos dois para não entrar nessa confusão.

**O superusuário do PostgreSQL é `postgres_user`, não `postgres`.**

### Refazer do zero

1. Criar o banco dedicado. A senha aqui é a mesma que vai em `PULSO_DB_PASSWORD`;
   senhas diferentes dão falha silenciosa, com o `/health` respondendo `archive: off`:

   ```bash
   docker exec -i postgres psql -U postgres_user -d n8n_db <<'SQL'
   create user pulso with password 'TROCAR';
   create database pulso owner pulso;
   SQL
   ```

2. Criar `~/pulso/.env` com permissão `600`, contendo `PULSO_ADMIN_KEY` e
   `PULSO_DB_PASSWORD`.

3. Copiar `docker-compose.home01.yml` deste repositório para
   `~/pulso/docker-compose.yml`, conferindo que as duas redes externas estão lá.

4. Subir com `docker compose up -d`. A imagem é publicada pelo CI a cada merge em
   `main`, nas tags `ghcr.io/josercf/pulso:latest` e `:<sha>`. Para fixar uma versão,
   trocar a tag pelo SHA antes de subir.

5. Conferir que os limites pegaram, porque fora do Swarm isso depende da versão do
   Compose. No `home01`, com o Compose v5.3.1, pegam:

   ```bash
   docker inspect pulso --format 'NanoCpus={{.HostConfig.NanoCpus}} Memory={{.HostConfig.Memory}}'
   ```

   O esperado é `500000000` e `268435456`.

6. No nginx-proxy-manager, criar o proxy host para `vote.jrcf.dev` apontando para
   `pulso` na porta `3000`. **Já existe um certificado curinga `*.jrcf.dev` da
   Let's Encrypt**, então basta selecioná-lo em vez de emitir um novo, o que dispensa
   esperar propagação de DNS. Marcar Force SSL e HTTP/2.

   **O bloco Advanced é obrigatório.** Sem ele o nginx segura o stream num buffer e a
   contagem ao vivo nunca chega na projeção, sem erro em lugar nenhum:

   ```
   proxy_buffering off;
   proxy_cache off;
   proxy_read_timeout 3600s;
   chunked_transfer_encoding on;
   ```

7. Verificar de fora da rede: `curl -s https://vote.jrcf.dev/health`

## IP dinâmico e DNS

O link é residencial, sem IP fixo, num roteador multi-WAN. Um atualizador em
`~/pulso/ddns/` mantém os registros da Cloudflare apontando para o endereço atual,
rodando pelo cron a cada 5 minutos e registrando em `ddns.log`.

Ele cuida de `vote.jrcf.dev`, `n8n.jrcf.dev`, `ha.jrcf.dev` e do apex `jrcf.dev`.

O desenho tem uma decisão que vale entender. Descobrir o IP é a parte fácil; o
difícil é **não gravar um IP errado**. O atualizador consulta três provedores de
echo forçando IPv4, exige que ao menos dois concordem, e antes de gravar abre uma
conexão TLS no endereço candidato exigindo que o certificado apresentado seja de
`jrcf.dev`. Isso testa a propriedade que de fato importa, que é onde o
encaminhamento de portas entrega, e não o que o roteador acha. Se a WAN1 voltar e o
tráfego de saída passar a sair por ela, a verificação reprova e o DNS não é
corrompido.

Testes das funções puras em `ddns/test_ddns.py`, com `python3 -m unittest test_ddns`.

### O token da Cloudflare não pode ter allow list de IP

O token precisa de `Zone → DNS → Edit` restrito à zona `jrcf.dev`, e **sem filtro de
IP de origem**.

Uma allow list aqui é autodestrutiva: o token existe para reagir à troca de IP, e a
allow list é ancorada exatamente na coisa que muda. Na primeira troca, o token passa
a ser recusado a partir do endereço novo, justamente quando ele precisaria atualizar
o DNS. O resultado é DNS parado no endereço antigo e o mecanismo de correção
inutilizado junto.

O controle correto é escopo, não origem: uma zona, uma permissão. Vazando, o estrago
é o DNS de um domínio, não a conta.

Isso não é teórico neste ambiente. Com uma allow list contendo apenas o IPv4, as
chamadas do `home01` já falhavam com 401 antes de qualquer troca de endereço, porque
o host prefere IPv6 e a Cloudflare via uma origem diferente. O script força IPv4 nas
chamadas de API por causa disso, mas isso é um remendo: a allow list continua sendo
uma bomba-relógio marcada para a próxima renovação de PPPoE.

## Antes de cada aula

```bash
curl -s -X POST https://vote.jrcf.dev/rooms \
  -H "x-admin-key: $PULSO_ADMIN_KEY" \
  -H 'content-type: application/json' \
  -d '{"label":"MWE 3SI 04/08"}'
```

A chave de admin está em `~/pulso/.env` no `home01`.

Copiar o `deckParam` da resposta e abrir o deck uma vez com ele:

```
https://josercf.github.io/FIAP-2026-2-3SI/aulas-1sem/aulas/aula01.html?pulso=<deckParam>
```

O navegador guarda a sessão e limpa o parâmetro da barra de endereços. Nas aberturas
seguintes não é mais necessário.

## Em sala

- Entrar no slide do quiz abre a rodada sozinho.
- A projeção mostra o QR e quantos votos chegaram, sem a distribuição.
- Clicar em uma alternativa, ou apertar `v`, revela a apuração.

## Quando algo falha

| Sintoma | Causa provável | O que fazer |
|---|---|---|
| A área de votação não aparece | Sessão não gravada neste navegador | Reabrir o deck com `?pulso=<deckParam>` |
| O contador não sobe | `proxy_buffering` ligado no proxy host | Conferir o bloco Advanced do nginx-proxy-manager |
| Nada resolve `vote.jrcf.dev` | IP mudou e o atualizador falhou | Ver `~/pulso/ddns/ddns.log`. Se for 401 da Cloudflare, é a allow list do token |
| `/health` responde `archive: off` com banco configurado | Falha ao conectar no Postgres na subida | Ver `docker logs pulso`. A votação segue funcionando, só o histórico se perde |
| Tudo fora do ar | `home01` indisponível | Não há o que fazer em sala. O deck já degradou para o modo local |
