# Operação

## Subir no home01

1. Criar o database dedicado na instância PostgreSQL existente:

   ```bash
   docker exec -it postgres psql -U postgres -c "create user pulso with password 'TROCAR';"
   docker exec -it postgres psql -U postgres -c "create database pulso owner pulso;"
   ```

2. Acrescentar o serviço de `docker-compose.home01.yml` ao compose existente em
   `~/infra/docker-compose.yml`, definindo `PULSO_ADMIN_KEY` e `PULSO_DB_PASSWORD`
   no `.env` ao lado.

3. Subir: `docker compose up -d pulso`

4. No nginx-proxy-manager, criar um proxy host:
   - Domain: `vote.jrcf.dev`
   - Forward: `pulso` porta `3000`
   - SSL: Let's Encrypt, com Force SSL
   - **Advanced, obrigatório para o SSE funcionar:**

     ```
     proxy_buffering off;
     proxy_cache off;
     proxy_read_timeout 3600s;
     ```

5. Verificar: `curl -s https://vote.jrcf.dev/health`

## Antes de cada aula

```bash
curl -s -X POST https://vote.jrcf.dev/rooms \
  -H "x-admin-key: $PULSO_ADMIN_KEY" \
  -H 'content-type: application/json' \
  -d '{"label":"MWE 3SI 04/08"}'
```

Copiar o `deckParam` da resposta e abrir o deck uma vez com ele:

```
https://josercf.github.io/FIAP-2026-2-3SI/aulas-1sem/aulas/aula01.html?pulso=<deckParam>
```

O navegador guarda a sessão. Nas aberturas seguintes o parâmetro não é mais necessário.

## Em sala

- Entrar no slide do quiz abre a rodada sozinho.
- A projeção mostra o QR e quantos votos chegaram, sem a distribuição.
- Clicar em uma alternativa, ou apertar `v`, revela a apuração.

## Quando algo falha

| Sintoma | Causa provável | O que fazer |
|---|---|---|
| A área de votação não aparece | Sessão não gravada neste navegador | Reabrir o deck com `?pulso=<deckParam>` |
| O contador não sobe | `proxy_buffering` ligado no proxy host | Conferir o bloco Advanced do nginx-proxy-manager |
| `/health` responde `archive: off` com banco configurado | Falha ao conectar no Postgres na subida | Ver o log do container. A votação segue funcionando |
| Tudo fora do ar | `home01` indisponível | Não há o que fazer em sala. O deck já degradou para o modo local |
