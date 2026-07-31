import { randomBytes, randomInt } from 'node:crypto'

/** Base32 sem os caracteres que a plateia confunde ao digitar: 0, 1, I, O, U. */
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTVWXYZ23456789'
export const ROOM_CODE_LENGTH = 6

export function generateRoomCode(length = ROOM_CODE_LENGTH): string {
  let codigo = ''
  for (let i = 0; i < length; i += 1) {
    codigo += ROOM_CODE_ALPHABET[randomInt(ROOM_CODE_ALPHABET.length)]
  }
  return codigo
}

export function generateHostToken(): string {
  return randomBytes(24).toString('base64url')
}
