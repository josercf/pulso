# Pulso: votação ao vivo em apresentações

- **Data:** 2026-07-30
- **Status:** Aprovado no brainstorming, pronto para o plano de implementação
- **Autor:** Prof. José Romualdo da Costa Filho
- **Origem:** ADR-001 do acervo `josercf/FIAP-2026-2-3SI`

## 1. Problema

Decks estáticos de apresentação não conseguem medir a compreensão da plateia. Quem responde em voz alta é sempre a mesma minoria, e o silêncio dos demais não distingue quem entendeu de quem se perdeu.

O Pulso resolve isso com uma votação anônima pelo celular: a plateia aponta a câmera para um QR code, vota em uma alternativa, e quem apresenta vê a distribuição das respostas no momento em que decidir revelá-la.

O produto nasce de uma necessidade concreta na disciplina Microservice and Web Engineering da FIAP, mas **não conhece FIAP, disciplina ou turma**. Ele expõe o conceito genérico de sala e rodada de votação, para servir também a palestras e workshops.

## 2. Escopo

**Está dentro:**

- Serviço HTTP que cria salas, abre rodadas, recebe votos e transmite a apuração por SSE.
- Página de voto para o celular, servida pelo próprio serviço.
- Geração do QR code no servidor.
- Cliente JavaScript que o deck Reveal.js carrega para integrar tudo isso.
- Implantação em container no `home01`, atrás do nginx-proxy-manager existente.

**Está fora:**

- Autoria ou geração de perguntas. As perguntas continuam escritas no HTML do deck.
- Identificação do aluno, nota individual ou qualquer dado pessoal.
- Conhecimento do gabarito. O serviço conta votos e nada mais.
- Painel web de administração. A criação de sala é uma chamada HTTP autenticada.

## 3. Decisões tomadas

| Tema | Decisão | Motivo |
|---|---|---|
| Escopo | Só votação ao vivo | A ADR-001 já decidiu isso; autoria de quiz é outro produto |
| Ciclo de vida | Sala por evento, rodada por pergunta | Separa votos por turma e por semestre sem editar HTML |
| Stack | Node 22, TypeScript, Fastify | SSE nativo, pouca memória, mesma linguagem do cliente do deck |
| Estado | Memória é a fonte da verdade; Postgres só no fechamento | O caminho quente não toca banco e o serviço roda sem banco nenhum |
| Condução | O deck abre a rodada; a apuração fica oculta até revelar | Evita ancoragem da plateia e dispensa uma segunda tela |
| Autenticação | Chave de admin cria sala; token de host por sala opera a rodada | Sem login, sem banco de usuários, e nenhum segredo commitado no deck público |
| Gabarito | Fica no deck, o serviço não sabe | Mantém o produto genérico |

## 4. Arquitetura

```
GitHub Pages (estático)              home01 / rede proxy-net
  aula01.html                          nginx-proxy-manager (TLS 80/443, já existe)
    fiap-quiz.js (local, sempre)         |
    <script defer src=/client.js>  <---->|
      abre rodada, escuta SSE            |
      <img src=/v/CODE/qr.svg>           +-- pulso :3000
                                         |     RoomStore em memória
  celular da plateia                     |     API + página de voto + client.js
    /v/X7K2QP  ----------------------->  |
                                         +-- postgres (só no fechar da rodada)
```

Um único container serve API JSON, página de voto e cliente do deck na mesma origem, o que elimina CORS entre o celular e o serviço. O único consumidor cross-origin é o deck no GitHub Pages, liberado por uma lista explícita de origens.

### Estrutura do repositório

```
src/
  server.ts               montagem do Fastify e wiring
  config.ts               leitura e validação das variáveis de ambiente
  domain/
    room.ts               tipos Sala, Rodada, Voto
    room-store.ts         toda a regra de negócio, sem I/O
    code.ts               geração de código de sala e de token
  routes/
    rooms.ts              POST /rooms, POST /rooms/:code/rounds
    rounds.ts             POST /rounds/:id/reveal
    votes.ts              POST /rooms/:code/votes
    stream.ts             GET /rooms/:code/stream
    vote-page.ts          GET /v/:code e GET /v/:code/qr.svg
    client.ts             GET /client.js
  persistence/
    archive.ts            interface de arquivamento de rodada
    postgres-archive.ts   implementação com Postgres
    null-archive.ts       implementação vazia, usada sem DATABASE_URL
  client/
    client.js             cliente do deck, sem dependências e sem build
    vote-page.html        página do celular, sem dependências
test/
docs/adrs/
Dockerfile
docker-compose.yml
.github/workflows/ci.yml
```

`room-store.ts` concentra a regra e não faz I/O, então é testável sem servidor e sem banco. As rotas são casca fina: validam entrada, chamam o store, traduzem erro de domínio em código HTTP.

## 5. Modelo de domínio

**Sala.** Criada antes do evento. Campos: `code` (6 caracteres em base32 sem `0`, `1`, `I`, `O`, `U`), `hostToken` (32 caracteres aleatórios), `label` livre, `createdAt`, `expiresAt`. TTL padrão de 12 horas, configurável na criação. Uma varredura a cada 5 minutos remove salas expiradas da memória.

**Rodada.** Pertence a uma sala. Campos: `id` (UUID), `questionKey` (string opaca vinda do deck, por exemplo `aula01-quiz1`), `optionCount` (2 a 8), `status`, `counts` (vetor de inteiros), `voters` (mapa de `voterId` para índice votado), `openedAt`, `closedAt`.

**A `questionKey` identifica a rodada dentro da sala.** Existe no máximo uma rodada por `questionKey`, e abrir uma rodada é sempre "buscar ou criar". É isso que faz voltar ao slide de uma pergunta anterior retomar a votação dela em vez de zerá-la.

Estados e transições:

```
                 abrir esta questionKey
              +---------------------------+
              v                           |
  (nova) -> aberta  -- abrir outra -->  encerrada
              |         questionKey         |
              |                             |
              +--------- reveal ------------+
                            |
                            v
                        revelada  (terminal)
```

- `aberta`: aceita votos. **No máximo uma por sala.**
- `encerrada`: não aceita votos, apuração não divulgada. É o estado de quem foi substituída por outra rodada. Abrir a mesma `questionKey` de novo a traz de volta para `aberta`, com os votos preservados.
- `revelada`: não aceita votos, apuração divulgada. Estado terminal. Abrir a mesma `questionKey` de novo devolve a rodada como está, e o deck apenas redesenha as barras.

**Voto.** Par de `optionIndex` e `voterId`. O `voterId` é um identificador aleatório gerado uma única vez no `localStorage` do celular. Dentro da mesma rodada, **o último voto do mesmo `voterId` substitui o anterior**, o que permite mudar de ideia e barra o spam de quem recarrega a página. Não há qualquer vínculo com identidade real.

## 6. Contrato da API

Todos os corpos são JSON. Erros seguem `{ "error": "codigo_curto", "message": "texto" }`.

### `POST /rooms`

Cria uma sala. Requer o header `x-admin-key` com o valor de `ADMIN_KEY`.

```
body   { "label": "MWE 3SI terca-feira", "ttlHours": 12 }
201    { "code": "X7K2QP",
         "hostToken": "kf3...",
         "voteUrl": "https://vote.jrcf.dev/v/X7K2QP",
         "deckParam": "X7K2QP.kf3...",
         "expiresAt": "2026-08-04T23:00:00Z" }
401    chave de admin ausente ou incorreta
```

`deckParam` é o valor pronto para colar na URL do deck, descrito na seção 7.

### `POST /rooms/:code/rounds`

Abre ou retoma a rodada daquela `questionKey`. Requer o header `x-host-token`.

```
body   { "questionKey": "aula01-quiz1", "optionCount": 4 }
201    rodada criada
       { "roundId": "uuid", "questionKey": "...", "optionCount": 4,
         "status": "aberta", "openedAt": "...", "recebidos": 0 }
200    rodada já existia; devolve o estado atual dela, com os votos preservados
403    hostToken inválido
404    sala inexistente ou expirada
400    optionCount fora da faixa de 2 a 8, ou diferente do registrado para essa questionKey
```

Efeitos colaterais da abertura, nesta ordem:

1. Qualquer outra rodada `aberta` na sala passa a `encerrada`.
2. Se a rodada da `questionKey` estava `encerrada`, volta a `aberta` com os contadores intactos.
3. Se estava `revelada`, permanece `revelada` e nenhum voto é aceito.

### `POST /rounds/:id/reveal`

Fecha e revela numa única ação. Requer o header `x-host-token`; o serviço resolve a sala a partir do `roundId` para validar o token.

```
200    { "roundId": "uuid", "status": "revelada",
         "counts": [3, 27, 4, 1], "total": 35 }
403    hostToken inválido
404    rodada inexistente ou pertencente a sala expirada
```

Idempotente: revelar uma rodada já revelada devolve o mesmo resultado, sem gravar de novo.

### `POST /rooms/:code/votes`

Público, sem autenticação.

```
body   { "optionIndex": 1, "voterId": "v_8fj2..." }
202    { "ok": true, "optionIndex": 1 }
409    { "error": "sem_rodada_aberta" }
400    optionIndex fora da faixa da rodada, ou voterId ausente
404    sala inexistente ou expirada
429    limite de requisições por IP excedido
```

O celular não conhece `roundId`: ele vota na sala e o serviço resolve qual rodada está aberta.

### `GET /rooms/:code/stream`

SSE público, `Content-Type: text/event-stream`. Ao conectar, envia imediatamente o estado atual.

| Evento | Payload | Quando |
|---|---|---|
| `sala` | `{ code, label, round }` | Na conexão. `round` é o estado público da rodada atual, ou `null` |
| `rodada-aberta` | `{ roundId, questionKey, optionCount }` | Ao abrir uma rodada |
| `apuracao` | `{ roundId, recebidos }` | A cada voto, com coalescência |
| `rodada-encerrada` | `{ roundId }` | Ao ser substituída por outra rodada |
| `rodada-revelada` | `{ roundId, counts, total }` | Ao revelar |

**O stream é público, então ele não pode vazar a apuração antes da hora.** Enquanto a rodada está `aberta` ou `encerrada`, o evento `apuracao` carrega apenas o total de votos recebidos. A distribuição por alternativa só existe no payload de `rodada-revelada`. Um espectador com o DevTools aberto no celular não descobre a maioria antes do apresentador revelar.

O evento `apuracao` é emitido no máximo uma vez a cada 250 ms, agregando os votos do intervalo, para que 40 votos simultâneos não virem 40 flushes. Um comentário `:ping` é enviado a cada 20 segundos para o proxy não derrubar a conexão ociosa.

### `GET /v/:code`

Página HTML da plateia. Mobile-first, sem framework e sem build. Mostra botões grandes de A até o número de alternativas da rodada aberta, assina o mesmo stream SSE e reage sozinha à abertura e ao encerramento de rodadas. Estados visíveis: aguardando pergunta, votação aberta, voto registrado com opção de trocar, e votação encerrada.

### `GET /v/:code/qr.svg`

SVG do QR code apontando para `PUBLIC_BASE_URL/v/:code`. Gerado no servidor com a biblioteca `qrcode`, com `Cache-Control` longo, já que o conteúdo depende apenas do código da sala.

### `GET /client.js`

Cliente do deck. JavaScript puro, servido com CORS liberado e cache curto.

### `GET /health`

`{ "ok": true, "rooms": 3, "archive": "postgres" | "off", "uptime": 1234 }`

## 7. Integração com o deck

O deck permanece funcionando sem o serviço. A integração é aditiva.

**Marcação.** Cada `.quiz-container` ganha um `data-quiz-key` estável, por exemplo `aula01-quiz1`. Nada mais muda no HTML das perguntas. O número de alternativas vem da contagem de `.quiz-options li`.

**Carregamento.** O deck adiciona uma linha:

```html
<script defer src="https://vote.jrcf.dev/client.js"></script>
```

Com `defer`, um serviço fora do ar não bloqueia a renderização; o script simplesmente não carrega e o quiz segue no comportamento local do `fiap-quiz.js`.

**Emparelhamento com a sala.** A sala não é commitada no deck. Antes da aula, o apresentador abre o deck uma vez com o parâmetro devolvido na criação da sala:

```
aula01.html?pulso=X7K2QP.kf3...
```

O cliente grava o valor em `localStorage` sob a chave `pulso.session` e limpa o parâmetro da barra de endereços com `history.replaceState`, para que o token não fique visível durante a projeção. Sem sessão gravada, o cliente não faz nada e o deck se comporta exatamente como hoje.

**Durante a apresentação.** Ao entrar no slide de um quiz, o cliente abre a rodada correspondente àquela `data-quiz-key` e injeta na área de votação o QR code e o contador de votos recebidos. Uma única conexão SSE serve o deck inteiro, não uma por quiz.

**Revelação.** Revelar dispara em duas situações: o apresentador clica em qualquer alternativa, que é o gesto que hoje já mostra o gabarito local, ou aperta a tecla `v`. O cliente chama `reveal` e, ao receber `rodada-revelada`, desenha sobre cada alternativa uma barra com o percentual de votos. O feedback local do `fiap-quiz.js` continua funcionando sem alteração, sobreposto por essas barras.

## 8. Persistência

Sem `DATABASE_URL`, o serviço roda inteiro em memória e o arquivamento é uma operação vazia. É esse o modo dos testes e do desenvolvimento local, o que dispensa subir banco para rodar a suíte.

Com `DATABASE_URL`, **a gravação acontece uma única vez, na revelação**. Rodada encerrada sem ter sido revelada não é arquivada, porque um resultado que nem o apresentador chegou a olhar não tem valor depois do evento. Isso também elimina a necessidade de atualizar uma linha já gravada.

```sql
create schema if not exists voting;

create table if not exists voting.rounds (
  id            uuid primary key,
  room_code     text        not null,
  room_label    text,
  question_key  text        not null,
  option_count  smallint    not null,
  counts        integer[]   not null,
  total         integer     not null,
  opened_at     timestamptz not null,
  revealed_at   timestamptz not null
);

create index if not exists rounds_question_key_idx on voting.rounds (question_key);
```

A migração roda na subida do serviço, é idempotente e só usa `create if not exists`.

**Falha de escrita nunca propaga para o caminho do usuário.** Um erro de banco vira log de nível `error` e a apuração é entregue normalmente. O serviço não valida a conexão na subida a ponto de recusar iniciar sem banco.

Votos individuais nunca são gravados. O que persiste é o agregado da rodada, que é a única coisa com valor depois da aula.

## 9. Configuração

| Variável | Obrigatória | Padrão | Uso |
|---|---|---|---|
| `PORT` | não | `3000` | Porta HTTP |
| `ADMIN_KEY` | **sim** | | Autoriza `POST /rooms`. O serviço recusa iniciar sem ela |
| `PUBLIC_BASE_URL` | **sim** | | Base para montar a URL do QR, por exemplo `https://vote.jrcf.dev` |
| `ALLOWED_ORIGINS` | não | vazio | Lista separada por vírgula das origens liberadas no CORS, por exemplo `https://josercf.github.io` |
| `DATABASE_URL` | não | vazio | Sem ela, o arquivamento é desligado |
| `ROOM_TTL_HOURS` | não | `12` | TTL padrão das salas |
| `LOG_LEVEL` | não | `info` | Nível do Pino |

A validação acontece na subida, em `config.ts`, e falha rápido com mensagem clara.

## 10. Degradação e tratamento de erro

A degradação é o requisito mais importante do produto, porque o risco mais provável é o `home01` cair no meio da apresentação.

| Situação | Comportamento |
|---|---|
| Sem sessão gravada no navegador | A área de votação não aparece. Quiz local |
| `client.js` não carrega | Idem. O `defer` garante que o deck não trava esperando |
| `POST` de abertura de rodada falha | A área de votação some. Quiz local, sem mensagem de erro na projeção |
| SSE cai no meio da rodada | O `EventSource` reconecta sozinho. Após 3 falhas consecutivas, o cliente desiste e o quiz segue local |
| Postgres fora | O serviço funciona normalmente. Só o registro da rodada se perde, e isso vai para o log |
| Volta ao slide de uma pergunta anterior | A rodada daquela `questionKey` é reaberta com os votos preservados, e a rodada corrente é encerrada |
| Restart do container durante uma rodada | Os votos daquela rodada se perdem. O remédio é reabrir a rodada. Aceito, dado que rodadas duram cerca de 60 segundos |
| Celular abre `/v/:code` sem rodada aberta | Tela de "aguardando a próxima pergunta", que se atualiza sozinha pelo SSE |

Nenhum erro do serviço produz alerta ou modal na tela projetada.

## 11. Segurança

- `ADMIN_KEY` só existe no ambiente do servidor e nunca chega ao navegador.
- O `hostToken` é por sala, descartável e expira com ela. Vazar um token compromete uma única sala, por no máximo 12 horas.
- Nenhum dado pessoal trafega ou é armazenado. O `voterId` é aleatório e local ao navegador do celular.
- Rate limit por IP em `POST /votes`, com `@fastify/rate-limit`.
- Limite de tamanho de corpo de 4 KB e limite de conexões SSE simultâneas por sala.
- CORS restrito à lista de `ALLOWED_ORIGINS` para as rotas de API. As rotas `/v/*` são de mesma origem.
- Helmet com CSP na página de voto.
- O container entra na `proxy-net` sem publicar porta nova no host, atrás do TLS do nginx-proxy-manager, com limites de 0,5 vCPU e 256 MB no compose.

## 12. Testes

Vitest, com a suíte inteira rodando sem banco e sem rede externa. GitHub Actions a cada push e pull request.

**Unitários do `room-store`,** que é onde mora toda a regra:

- Abrir rodada devolve estado `aberta` com contadores zerados.
- Abrir a mesma `questionKey` duas vezes devolve a mesma rodada, sem zerar votos.
- Abrir `questionKey` diferente encerra a anterior sem arquivá-la.
- **Voltar para uma `questionKey` encerrada a reabre com os votos preservados.** Este é o teste que protege o cenário de voltar a um slide já votado.
- Abrir uma `questionKey` já revelada não aceita votos novos nem altera os contadores.
- Abrir uma `questionKey` existente com `optionCount` diferente é rejeitado.
- O último voto do mesmo `voterId` substitui o anterior, e o total não cresce.
- Voto em rodada `encerrada` ou `revelada` é rejeitado.
- `optionIndex` fora da faixa é rejeitado.
- Revelar é idempotente e arquiva uma única vez.
- Rodada encerrada e nunca revelada não é arquivada.
- Sala expirada é removida na varredura e passa a responder como inexistente.

**Integração via `app.inject()` do Fastify:**

- `POST /rooms` sem `x-admin-key` responde 401.
- `POST /rooms/:code/rounds` com token errado responde 403.
- `POST /votes` sem rodada aberta responde 409.
- `POST /votes` em sala inexistente responde 404.
- **O evento `apuracao` de uma rodada aberta não contém a distribuição por alternativa.** Este é o teste que protege a decisão pedagógica de não ancorar a plateia.
- `GET /health` reflete `archive: "off"` sem `DATABASE_URL`.
- `GET /v/:code/qr.svg` devolve SVG com a URL correta embutida.

**Ponta a ponta do SSE,** com servidor real em porta efêmera e um cliente `EventSource`:

- Conectar recebe `sala` imediatamente.
- Abrir rodada emite `rodada-aberta`.
- Votar emite `apuracao` com o total correto.
- Revelar emite `rodada-revelada` com a distribuição.
- Os eventos chegam nessa ordem.

**Arquivamento:** teste do `postgres-archive` com um duplo que falha, garantindo que o erro não propaga e que a apuração é entregue mesmo assim.

## 13. Implantação

Dockerfile multi-stage, imagem final sobre `node:22-alpine`, usuário não-root, healthcheck apontando para `/health`.

O `docker-compose.yml` do repositório é o de desenvolvimento, com o serviço e um Postgres descartável. No `home01`, o serviço entra no compose existente em `~/infra/docker-compose.yml`, na rede `proxy-net`, reaproveitando o Postgres que já está no ar, com `deploy.resources.limits` de `0.5` de CPU e `256M` de memória.

No nginx-proxy-manager, um proxy host novo para `vote.jrcf.dev` apontando para `pulso:3000`, com certificado Let's Encrypt e **buffering desligado**, que é o ajuste sem o qual o SSE não flui.

A verificação de que a implantação funcionou é uma chamada a `/health` pelo domínio público e uma sala de teste criada e votada de um celular fora da rede local.

## 14. Critérios de aceitação

1. Um deck com `data-quiz-key` e o script carregado, aberto uma vez com `?pulso=...`, abre a rodada sozinho ao chegar no slide do quiz.
2. Um celular que aponta a câmera para o QR chega à página de voto e registra o voto em um toque.
3. O contador na projeção sobe conforme os votos chegam, sem revelar a distribuição.
4. A revelação mostra as barras percentuais por alternativa, e o gabarito local continua funcionando.
5. Com o serviço derrubado, o mesmo deck abre e o quiz funciona no modo local, sem erro visível.
6. A suíte de testes roda do zero sem banco e sem rede, em um `npm test`.

## 15. Trabalho futuro, fora deste escopo

- Página de histórico consultando `voting.rounds`.
- Autoria de perguntas no serviço, que é o produto separado descartado na seção 2.
- Tipos de rodada além de múltipla escolha, como nuvem de palavras ou escala.
- Login de verdade, caso o produto passe a ter mais de um apresentador.
