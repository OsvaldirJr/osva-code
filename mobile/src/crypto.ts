import * as Crypto from 'expo-crypto'
import nacl from 'tweetnacl'
import { createRemoteCrypto, type RemoteCrypto } from '../../src/shared/remoteCrypto'

// O tweetnacl não acha um gerador aleatório no React Native: usamos o do sistema (expo-crypto).
// Este módulo é importado antes de qualquer uso de criptografia.
nacl.setPRNG((x, n) => {
  const bytes = Crypto.getRandomBytes(n)
  for (let i = 0; i < n; i++) x[i] = bytes[i]
})

export const remoteCrypto: RemoteCrypto = createRemoteCrypto(nacl)
