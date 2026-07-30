import { describe, expect, it } from 'vitest'
import {
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  generateHostToken,
  generateRoomCode,
} from '../../src/domain/code.js'

describe('generateRoomCode', () => {
  it('gera código com o tamanho definido', () => {
    expect(generateRoomCode()).toHaveLength(ROOM_CODE_LENGTH)
  })

  it('usa apenas caracteres do alfabeto', () => {
    for (let i = 0; i < 200; i += 1) {
      for (const char of generateRoomCode()) {
        expect(ROOM_CODE_ALPHABET).toContain(char)
      }
    }
  })

  it('não usa caracteres ambíguos', () => {
    for (const ambiguo of ['0', '1', 'I', 'O', 'U']) {
      expect(ROOM_CODE_ALPHABET).not.toContain(ambiguo)
    }
  })

  it('não repete código em 1000 gerações', () => {
    const codigos = new Set<string>()
    for (let i = 0; i < 1000; i += 1) codigos.add(generateRoomCode())
    expect(codigos.size).toBe(1000)
  })
})

describe('generateHostToken', () => {
  it('gera token com 32 caracteres seguros para URL', () => {
    const token = generateHostToken()
    expect(token).toHaveLength(32)
    expect(token).toMatch(/^[A-Za-z0-9_-]+$/)
  })

  it('não repete token em 1000 gerações', () => {
    const tokens = new Set<string>()
    for (let i = 0; i < 1000; i += 1) tokens.add(generateHostToken())
    expect(tokens.size).toBe(1000)
  })
})
