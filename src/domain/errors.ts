export class DomainError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    message: string,
  ) {
    super(message)
    this.name = 'DomainError'
  }
}

export const erros = {
  salaInexistente: () =>
    new DomainError('sala_inexistente', 404, 'Sala inexistente ou expirada.'),
  tokenInvalido: () =>
    new DomainError('token_invalido', 403, 'Token de host inválido.'),
  rodadaInexistente: () =>
    new DomainError('rodada_inexistente', 404, 'Rodada inexistente.'),
  semRodadaAberta: () =>
    new DomainError('sem_rodada_aberta', 409, 'Nenhuma rodada aberta nesta sala.'),
  opcaoInvalida: () =>
    new DomainError('opcao_invalida', 400, 'Alternativa fora da faixa da rodada.'),
  voterIdAusente: () =>
    new DomainError('voter_id_ausente', 400, 'Identificador do votante ausente.'),
  optionCountInvalido: () =>
    new DomainError('option_count_invalido', 400, 'A rodada aceita de 2 a 8 alternativas.'),
  optionCountDivergente: () =>
    new DomainError(
      'option_count_divergente',
      400,
      'Esta pergunta já foi aberta com outro número de alternativas.',
    ),
  questionKeyInvalida: () =>
    new DomainError('question_key_invalida', 400, 'questionKey ausente ou inválida.'),
  ttlHoursInvalido: (min: number, max: number) =>
    new DomainError(
      'ttl_hours_invalido',
      400,
      `ttlHours deve ser um número inteiro entre ${min} e ${max} horas.`,
    ),
}
