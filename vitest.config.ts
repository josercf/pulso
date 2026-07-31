import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    testTimeout: 10_000,
    environmentMatchGlobs: [['test/client/**', 'jsdom']],
    // A partir do Node 25, o runtime expõe por padrão um localStorage
    // experimental global. Como a chave já existe em global antes do
    // ambiente jsdom rodar, o populateGlobal do vitest não a sobrescreve
    // (só troca chaves já existentes se elas estiverem na lista interna de
    // permitidas, e localStorage não está). Resultado sem isso:
    // localStorage fica undefined nos testes do cliente em Node 25+.
    // Desligar o recurso experimental do Node libera a chave para o jsdom
    // instalar a implementação real. A flag só existe a partir do Node
    // 22.10 (o piso deste projeto, ver engines em package.json); em
    // qualquer Node igual ou mais novo que isso ela é um no-op inofensivo
    // quando o recurso experimental nem existe ainda.
    poolOptions: {
      forks: { execArgv: ['--no-experimental-webstorage'] },
      threads: { execArgv: ['--no-experimental-webstorage'] },
    },
  },
})
