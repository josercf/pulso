/**
 * Faixa válida de duração de uma sala, em horas. Vale tanto para a variável de
 * ambiente ROOM_TTL_HOURS quanto para o ttlHours enviado no corpo da criação de
 * sala: são a mesma grandeza e não podem divergir.
 */
export const TTL_HORAS_MIN = 1
export const TTL_HORAS_MAX = 168

export interface Config {
  port: number
  adminKey: string
  publicBaseUrl: string
  allowedOrigins: string[]
  databaseUrl: string | null
  roomTtlHours: number
  logLevel: string
}

function obrigatoria(env: NodeJS.ProcessEnv, nome: string): string {
  const valor = env[nome]?.trim()
  if (!valor) {
    throw new Error(
      `Variável de ambiente ${nome} é obrigatória. O serviço não pode iniciar sem ela.`,
    )
  }
  return valor
}

function inteiro(
  env: NodeJS.ProcessEnv,
  nome: string,
  padrao: number,
  min: number,
  max: number,
): number {
  const bruto = env[nome]?.trim()
  if (!bruto) return padrao
  const valor = Number(bruto)
  if (!Number.isInteger(valor) || valor < min || valor > max) {
    throw new Error(`Variável de ambiente ${nome} deve ser inteiro entre ${min} e ${max}.`)
  }
  return valor
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const adminKey = obrigatoria(env, 'ADMIN_KEY')
  const baseBruta = obrigatoria(env, 'PUBLIC_BASE_URL')

  let publicBaseUrl: string
  try {
    publicBaseUrl = new URL(baseBruta).origin
  } catch {
    throw new Error('Variável de ambiente PUBLIC_BASE_URL deve ser uma URL absoluta.')
  }

  return {
    port: inteiro(env, 'PORT', 3000, 1, 65535),
    adminKey,
    publicBaseUrl,
    allowedOrigins: (env.ALLOWED_ORIGINS ?? '')
      .split(',')
      .map((o) => o.trim())
      .filter(Boolean),
    databaseUrl: env.DATABASE_URL?.trim() || null,
    roomTtlHours: inteiro(env, 'ROOM_TTL_HOURS', 12, TTL_HORAS_MIN, TTL_HORAS_MAX),
    logLevel: env.LOG_LEVEL?.trim() || 'info',
  }
}
