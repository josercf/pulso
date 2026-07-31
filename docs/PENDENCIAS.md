# Pendências

Levantadas na revisão do branch inteiro, depois que os quinze passos do plano foram implementados e revisados. Nada aqui bloqueia o merge. O que bloqueava foi corrigido.

## Antes da primeira aula, no servidor

Duas coisas dependem do `home01` e não dá para verificar de dentro do repositório.

**Limites de recurso.** O `docker-compose.home01.yml` declara 0,5 vCPU e 256 MB sob a chave `deploy`, que o `docker compose up` só honra em algumas versões fora do Swarm. Confira a versão do Compose no servidor. Se ela ignorar, troque para `cpus:` e `mem_limit:`, ou aceite explicitamente rodar sem teto. O `docs/OPERACAO.md` não tem passo que confirme que o limite pegou; um `docker stats pulso` depois de subir resolve.

**Nome do container do PostgreSQL.** O compose e o guia assumem que a instância compartilhada atende por `postgres`, tanto como nome DNS na `proxy-net` quanto como alvo de `docker exec`. Se o nome for outro, a criação do banco falha de forma visível e a subida do serviço falha em silêncio: ele sobe, cai para o arquivamento vazio, e só o `/health` denuncia.

**Publicação da imagem.** O push para o GHCR e a permissão de escrita de pacotes do token do repositório nunca foram exercitados. O primeiro merge em `main` é o teste.

## Onde a suíte é mais fina

Em ordem de risco real em sala.

**A página que a turma abre não tem teste de comportamento.** São cerca de 80 linhas de lógica: ciclo de vida do `voterId`, os quatro estados visuais, o ramo de 409, a reconexão. Os testes atuais garantem que o HTML é servido e que os headers estão certos, e param aí. É o artefato com mais usuários e menos cobertura.

**Nenhum teste exercita a forma real da carga.** O momento que define o produto é 40 celulares em 60 segundos, e é exatamente onde o rate limit, a agregação de 250 ms e o teto de assinantes interagem. Existe agora um teste de rajada com 40 votantes; ampliá-lo para as três interações valeria.

**O contrato entre os dois repositórios não está preso em nenhum dos lados.** Os testes do serviço usam um `.quiz-vote` sintético, e o `check_slides.py` do acervo nunca renderiza a área injetada porque nunca há sessão. Se `data-quiz-key`, `.pulso-area` ou o parâmetro `?pulso=` mudarem de nome de um lado, nada quebra do outro. Uma fixture no repositório do serviço, construída a partir do markup real da toolbar, é barata e cobre isso.

**O `src/index.ts` não tem teste.** O fallback do arquivamento, o código de saída em falha de listen e os handlers de sinal só são cobertos indiretamente pelo boot do container no CI.

## Melhorias registradas

Ordenadas por valor, não por esforço.

- **Reconexão do celular.** O estado visual do voto se perde se o `EventSource` reconectar com a rodada ainda aberta. O voto persiste no servidor, mas o aluno que vê a seleção limpar vota de novo.
- **Log das conexões SSE.** A rota devolve o `reply` sem `reply.hijack()`, então o request nunca chega ao `onResponse` e some do log. Ninguém consegue saber quantos celulares conectaram.
- **`rodada-aberta` para rodada revelada.** Voltar a uma pergunta já revelada emite um evento cujo nome mente sobre o estado. Não vaza nada, porque os números já eram públicos, mas um consumidor futuro vai confiar no nome.
- **Duas formas de erro fora do catálogo.** `nao_autorizado` e `sala_lotada` são montados inline, enquanto todo o resto vem de `src/domain/errors.ts`. Dois status da API vivem fora do único lugar onde alguém procuraria.
- **`findRound` redundante na revelação.** `Round` já carrega `roomCode`; a segunda busca só para recuperá-lo custa uma varredura no caminho quente.
- **`await pool.end()` desprotegido no catch da migração.** Se `end()` rejeitar, mascara o erro original, que é a única pista do operador.
- **Cobertura do teto de assinantes e do `Hub.close()`.** O teto é a única contrapressão do serviço.
- **Header `x-host-token` repetido.** O ramo que impede um array de ser comparado com o token não tem teste, e é caminho de autenticação.
- **`lerEventos` engole qualquer erro.** Um stream genuinamente quebrado se apresenta como lista vazia e é lido como "o evento corretamente não chegou".
- **`stop()` não desliga os listeners.** Só alcançável pela API programática, que o deck não usa.
- **Nome enganoso de teste** em `room-store-votes.test.ts`: "rejeita voto quando a rodada foi encerrada por outra" não assere rejeição nenhuma.
- **`openRoundKey` verificado só indiretamente** no reveal. É a invariante que impede uma rodada revelada de continuar aceitando votos e merece asserção direta.
- **Fragmento perdido no pareamento.** O `history.replaceState` descarta o fragmento, e o Reveal usa `hash: true`, então parear o deck estando em um slide profundo volta para o primeiro.
- **A imagem publicada não é a testada.** O job que publica reconstrói do zero em vez de reaproveitar o artefato que o job anterior subiu e sondou.
- **Actions fixadas por tag** e não por SHA, num workflow que agora tem `packages: write`.
- **`app.close()` não resolve com SSE aberto**, então o encerramento depende do SIGKILL do Docker.

## Escopo deixado de fora de propósito

Registrado na especificação e repetido aqui para não ser redescoberto como lacuna: autoria de perguntas, identificação do aluno, histórico voto a voto, tipos de rodada além de múltipla escolha, e mais de uma réplica.
