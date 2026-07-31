import { describe, expect, it } from 'vitest'
import { loadConfig } from '../src/config.js'

const base = {
  ADMIN_KEY: 'chave-secreta',
  PUBLIC_BASE_URL: 'https://vote.jrcf.dev',
}

describe('loadConfig', () => {
  it('carrega a configuração mínima com os padrões', () => {
    const config = loadConfig({ ...base })
    expect(config.port).toBe(3000)
    expect(config.adminKey).toBe('chave-secreta')
    expect(config.publicBaseUrl).toBe('https://vote.jrcf.dev')
    expect(config.allowedOrigins).toEqual([])
    expect(config.databaseUrl).toBeNull()
    expect(config.roomTtlHours).toBe(12)
    expect(config.logLevel).toBe('info')
  })

  it('recusa iniciar sem ADMIN_KEY', () => {
    expect(() => loadConfig({ PUBLIC_BASE_URL: base.PUBLIC_BASE_URL })).toThrowError(
      /ADMIN_KEY/,
    )
  })

  it('recusa iniciar sem PUBLIC_BASE_URL', () => {
    expect(() => loadConfig({ ADMIN_KEY: base.ADMIN_KEY })).toThrowError(
      /PUBLIC_BASE_URL/,
    )
  })

  it('recusa PUBLIC_BASE_URL inválida', () => {
    expect(() => loadConfig({ ...base, PUBLIC_BASE_URL: 'nao-e-url' })).toThrowError(
      /PUBLIC_BASE_URL/,
    )
  })

  it('remove a barra final de PUBLIC_BASE_URL', () => {
    const config = loadConfig({ ...base, PUBLIC_BASE_URL: 'https://vote.jrcf.dev/' })
    expect(config.publicBaseUrl).toBe('https://vote.jrcf.dev')
  })

  it('separa ALLOWED_ORIGINS por vírgula e ignora espaços', () => {
    const config = loadConfig({
      ...base,
      ALLOWED_ORIGINS: 'https://josercf.github.io, http://localhost:8000 ',
    })
    expect(config.allowedOrigins).toEqual([
      'https://josercf.github.io',
      'http://localhost:8000',
    ])
  })

  it('recusa PORT não numérica', () => {
    expect(() => loadConfig({ ...base, PORT: 'abc' })).toThrowError(/PORT/)
  })

  it('recusa ROOM_TTL_HOURS fora da faixa', () => {
    expect(() => loadConfig({ ...base, ROOM_TTL_HOURS: '0' })).toThrowError(
      /ROOM_TTL_HOURS/,
    )
    expect(() => loadConfig({ ...base, ROOM_TTL_HOURS: '200' })).toThrowError(
      /ROOM_TTL_HOURS/,
    )
  })
})
