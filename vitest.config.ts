import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    testTimeout: 10_000,
    environmentMatchGlobs: [['test/client/**', 'jsdom']],
    // Node 22+ expõe um localStorage experimental global. Como a chave já
    // existe em global antes do ambiente jsdom rodar, o populateGlobal do
    // vitest não a sobrescreve (só troca chaves já existentes se elas
    // estiverem na lista interna de permitidas, e localStorage não está).
    // Resultado sem isso: localStorage fica undefined nos testes do
    // cliente. Desligar o recurso experimental do Node libera a chave para
    // o jsdom instalar a implementação real.
    poolOptions: {
      forks: { execArgv: ['--no-experimental-webstorage'] },
      threads: { execArgv: ['--no-experimental-webstorage'] },
    },
  },
})
