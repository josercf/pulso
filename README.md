# Pulso

Votação ao vivo para apresentações. A plateia aponta a câmera do celular para um QR code, vota em uma alternativa, e quem apresenta vê a distribuição das respostas no momento em que decidir revelá-la.

O serviço é genérico: ele conhece salas e rodadas de votação, não conhece perguntas, gabaritos, alunos nem disciplinas.

## Estado

Implementado e testado. Veja `docs/OPERACAO.md` para subir no servidor e usar em sala.

- Especificação: `docs/superpowers/specs/2026-07-30-votacao-ao-vivo-design.md`
- Decisão de arquitetura: `docs/adrs/ADR-001-estado-em-memoria-com-arquivamento-na-revelacao.md`

## Rodar local

```bash
npm ci
npm test
ADMIN_KEY=desenvolvimento PUBLIC_BASE_URL=http://localhost:3000 npm run dev
```

## Como vai funcionar

1. Antes do evento, o apresentador cria uma sala e recebe um código curto e um token de host.
2. O deck da apresentação carrega `client.js` do serviço e abre uma rodada ao chegar em cada pergunta.
3. A plateia escaneia o QR, cai em `/v/<codigo>` e vota.
4. A projeção mostra apenas quantos votos chegaram, sem a distribuição, para não ancorar quem ainda não votou.
5. O apresentador revela, e as barras percentuais aparecem sobre as alternativas.

Sem o serviço no ar, o deck continua funcionando: a votação some e a apresentação segue normalmente.

## Stack

Node 22, TypeScript, Fastify, SSE para a apuração, Postgres opcional apenas para arquivar o resultado das rodadas encerradas. Testes com Vitest. Um container, atrás de proxy reverso com TLS.

## Origem

Nasceu da ADR-001 do acervo da disciplina Microservice and Web Engineering da FIAP, que decidiu manter a votação fora do repositório de material didático, como produto independente e reutilizável.

## Licença

MIT.
