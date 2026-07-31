# ADR-001: Estado em memória, com arquivamento apenas na revelação da rodada

- **Data:** 2026-07-30
- **Status:** Aceita
- **Decisores:** Prof. José Romualdo da Costa Filho

## Contexto

O Pulso recebe rajadas curtas e intensas de votos: algumas dezenas de requisições concentradas em uma janela de cerca de 60 segundos, seguidas de vários minutos de ociosidade. Cada voto precisa se refletir quase imediatamente em um contador transmitido por SSE para a tela projetada.

A ADR de origem, no acervo da disciplina, previa guardar sessões e votos na instância PostgreSQL que já roda no `home01`. Essa instância é compartilhada com outros serviços do laboratório e o link é residencial.

Há também uma restrição de operação: a apresentação não pode depender do serviço, e o serviço não deveria depender de mais infraestrutura do que o necessário para subir.

## Decisão

O estado da rodada em andamento vive em memória no processo. O PostgreSQL recebe **uma linha por rodada revelada**, com o agregado, e a variável `DATABASE_URL` é opcional: sem ela, o serviço roda inteiro em memória.

## Motivações

- **O caminho quente não toca banco.** A latência percebida em sala passa a ser a da rede da plateia, e nada mais. Um `INSERT` por voto acrescentaria um round-trip a cada toque de celular sem nenhum ganho.
- **Votos individuais não têm uso.** Não existe identidade de aluno e a métrica desejada é a distribuição da turma. O único dado com valor após a aula é o agregado da rodada.
- **A dependência dura desaparece.** Com o Postgres compartilhado como dependência obrigatória, uma indisponibilidade dele derrubaria a votação de uma aula ao vivo. Com arquivamento opcional, ela apenas deixa de registrar o histórico.
- **Testes e desenvolvimento local ficam triviais.** A suíte inteira roda sem container de banco, o que mantém o ciclo de feedback curto e o CI simples.
- **Menos código para escrever e manter.** Agregação em SQL, `LISTEN/NOTIFY` e a ponte entre o banco e o SSE somariam algumas centenas de linhas que a alternativa dispensa.

## Riscos conhecidos

| Risco | Mitigação |
|---|---|
| Restart do container durante uma rodada perde os votos daquela rodada | Rodadas duram cerca de 60 segundos e deploys acontecem fora do horário de aula. O remédio em sala é reabrir a rodada, que leva um clique |
| Estado em memória impede rodar mais de uma réplica | Uma réplica atende folgadamente dezenas de votantes. Escalar horizontalmente exigiria estado externo, e isso está registrado como trabalho futuro |
| Vazamento de memória por salas que nunca são encerradas | TTL de 12 horas por sala, com varredura a cada 5 minutos |
| Falha de escrita no arquivamento passar despercebida | Cada erro de escrita é registrado em log de nível `error`. A indisponibilidade do banco na subida aparece no `/health` como `archive: off`, porque o campo vem do arquivador que de fato foi construído, e não da configuração |

## Consequências

**Positivas**

- O serviço sobe e funciona sem nenhuma dependência externa.
- Latência mínima no caminho do voto.
- Suíte de testes rápida, sem infraestrutura.
- A indisponibilidade do banco compartilhado não afeta uma aula.

**Negativas**

- Não há histórico voto a voto, apenas o agregado por rodada.
- Uma única réplica, sem possibilidade de escala horizontal sem mudança de arquitetura.
- Um restart mal cronometrado custa a rodada em andamento.

## ADRs relacionadas

- ADR-001 do acervo `josercf/FIAP-2026-2-3SI`, que decidiu extrair a votação ao vivo para este produto independente.
