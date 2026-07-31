/*
 * Cliente do Pulso para decks Reveal.js.
 * Sem dependências, sem build. Tudo aqui degrada em silêncio:
 * qualquer falha desliga a votação e o deck segue no comportamento local.
 * A degradação não é definitiva: uma rodada que abre depois disso religa a
 * votação e o tempo real, também sem barulho nenhum na projeção.
 */
(function (global) {
  var CHAVE_SESSAO = 'pulso.session'
  var MAX_FALHAS_SSE = 3

  function createPulsoClient(options) {
    var opts = options || {}
    var doc = opts.document || global.document
    var store = opts.storage || global.localStorage
    var pedir = opts.fetch || (global.fetch && global.fetch.bind(global))
    var FonteDeEventos = opts.EventSourceImpl || global.EventSource
    var historico = opts.history || global.history
    var local = opts.location || global.location
    var baseUrl = (opts.baseUrl || '').replace(/\/$/, '')

    var sessao = null
    var fonte = null
    var falhasSse = 0
    var containerAtivo = null
    var rodadaAtiva = null

    function lerSessao() {
      var busca = (local && local.search) || ''
      var casamento = /[?&]pulso=([^&]+)/.exec(busca)
      if (casamento) {
        var valor = decodeURIComponent(casamento[1])
        try {
          store.setItem(CHAVE_SESSAO, valor)
        } catch (e) {
          /* modo privado sem storage: segue sem persistir */
        }
        if (historico && historico.replaceState) {
          var partesQuery = busca.charAt(0) === '?' ? busca.slice(1).split('&') : []
          var restantes = []
          for (var j = 0; j < partesQuery.length; j += 1) {
            if (partesQuery[j].split('=')[0] !== 'pulso') restantes.push(partesQuery[j])
          }
          var queryLimpa = restantes.length > 0 ? '?' + restantes.join('&') : ''
          var limpa = ((local && local.pathname) || '') + queryLimpa
          historico.replaceState(null, '', limpa)
        }
      }

      var bruto = null
      try {
        bruto = store.getItem(CHAVE_SESSAO)
      } catch (e) {
        bruto = null
      }
      if (!bruto) return null

      var partes = bruto.split('.')
      if (partes.length !== 2 || !partes[0] || !partes[1]) return null
      return { code: partes[0], hostToken: partes[1] }
    }

    function desligar() {
      if (fonte) {
        fonte.close()
        fonte = null
      }
      var areas = doc.querySelectorAll('.pulso-area')
      for (var i = 0; i < areas.length; i += 1) areas[i].remove()
      limparBarras()
    }

    function conectar() {
      if (!sessao || !FonteDeEventos) return
      try {
        fonte = new FonteDeEventos(baseUrl + '/rooms/' + sessao.code + '/stream')
      } catch (e) {
        // A conexão ao vivo falhou (ex.: CSP do deck bloqueando connect-src
        // cross-origin). Só as atualizações em tempo real ficam fora do ar;
        // abrir rodada e revelar continuam funcionando por HTTP normal.
        fonte = null
        return
      }

      // Qualquer sinal de vida zera o contador. Sem isso, "MAX_FALHAS_SSE
      // falhas consecutivas" viraria "MAX_FALHAS_SSE falhas ao longo da aula
      // inteira", e três quedas de rede sem relação nenhuma entre si, espalhadas
      // por três horas e meia, matariam o contador ao vivo de vez.
      fonte.addEventListener('open', function () {
        falhasSse = 0
      })

      fonte.addEventListener('apuracao', function (e) {
        falhasSse = 0
        var dados = JSON.parse(e.data)
        if (rodadaAtiva && dados.roundId === rodadaAtiva.roundId) {
          mostrarContador(dados.recebidos)
        }
      })

      fonte.addEventListener('rodada-revelada', function (e) {
        falhasSse = 0
        var dados = JSON.parse(e.data)
        if (rodadaAtiva && dados.roundId === rodadaAtiva.roundId) {
          desenharBarras(dados.counts, dados.total)
        }
      })

      fonte.addEventListener('error', function () {
        falhasSse += 1
        if (falhasSse >= MAX_FALHAS_SSE) desligar()
      })
    }

    function containerDoSlide(slide) {
      if (!slide || !slide.querySelector) return null
      var container = slide.querySelector('.quiz-container[data-quiz-key]')
      if (!container) return null
      return container
    }

    function garantirArea(container) {
      var area = container.querySelector('.pulso-area')
      if (area) return area

      var alvo = container.querySelector('.quiz-vote') || container
      area = doc.createElement('div')
      area.className = 'pulso-area'

      var img = doc.createElement('img')
      img.className = 'pulso-qr'
      img.alt = 'QR code para votar'
      img.src = baseUrl + '/v/' + sessao.code + '/qr.svg'
      img.width = 120
      img.height = 120

      var texto = doc.createElement('div')
      texto.className = 'pulso-texto'
      texto.textContent = 'Aponte a câmera para votar'

      var contador = doc.createElement('div')
      contador.className = 'pulso-contador'
      contador.textContent = '0 votos'

      area.appendChild(img)
      area.appendChild(texto)
      area.appendChild(contador)
      alvo.innerHTML = ''
      alvo.appendChild(area)
      return area
    }

    function mostrarContador(recebidos) {
      if (!containerAtivo) return
      var contador = containerAtivo.querySelector('.pulso-contador')
      if (contador) {
        contador.textContent = recebidos === 1 ? '1 voto' : recebidos + ' votos'
      }
    }

    function limparBarras() {
      var antigas = doc.querySelectorAll('.pulso-barra, .pulso-percentual')
      for (var i = 0; i < antigas.length; i += 1) antigas[i].remove()
    }

    function desenharBarras(counts, total) {
      if (!containerAtivo || !counts) return
      limparBarras()
      var itens = containerAtivo.querySelectorAll('.quiz-options li')
      for (var i = 0; i < itens.length && i < counts.length; i += 1) {
        var percentual = total > 0 ? Math.round((counts[i] / total) * 100) : 0

        var barra = doc.createElement('span')
        barra.className = 'pulso-barra'
        barra.style.width = percentual + '%'

        var rotulo = doc.createElement('span')
        rotulo.className = 'pulso-percentual'
        rotulo.textContent = percentual + '%'

        itens[i].appendChild(barra)
        itens[i].appendChild(rotulo)
      }
    }

    async function handleSlide(slide) {
      if (!sessao) return
      var container = containerDoSlide(slide)
      if (!container) return

      var questionKey = container.getAttribute('data-quiz-key')
      var optionCount = container.querySelectorAll('.quiz-options li').length
      if (!questionKey || optionCount < 2) return

      containerAtivo = container
      limparBarras()

      try {
        var resposta = await pedir(baseUrl + '/rooms/' + sessao.code + '/rounds', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-host-token': sessao.hostToken
          },
          body: JSON.stringify({ questionKey: questionKey, optionCount: optionCount })
        })
        if (!resposta.ok) {
          desligar()
          return
        }
        var rodada = await resposta.json()
        rodadaAtiva = rodada

        // Caminho de volta. Se o stream caiu antes, uma rodada que abre agora
        // prova que o serviço voltou, então vale religar o tempo real em vez de
        // deixar o contador projetado congelado no valor de abertura pelo resto
        // da aula. Continua tudo em silêncio na projeção.
        if (!fonte) {
          falhasSse = 0
          conectar()
        }

        garantirArea(container)
        mostrarContador(rodada.recebidos || 0)
        if (rodada.status === 'revelada') desenharBarras(rodada.counts, rodada.total)
      } catch (e) {
        desligar()
      }
    }

    async function reveal() {
      if (!sessao || !rodadaAtiva) return
      try {
        var resposta = await pedir(
          baseUrl + '/rounds/' + rodadaAtiva.roundId + '/reveal',
          { method: 'POST', headers: { 'x-host-token': sessao.hostToken } }
        )
        if (!resposta.ok) return
        var dados = await resposta.json()
        desenharBarras(dados.counts, dados.total)
      } catch (e) {
        /* silêncio proposital: o gabarito local já apareceu */
      }
    }

    function start() {
      sessao = lerSessao()
      if (!sessao) return
      conectar()

      doc.addEventListener('keydown', function (e) {
        if (e.key === 'v' || e.key === 'V') void reveal()
      })
      doc.addEventListener('click', function (e) {
        var alvo = e.target && e.target.closest && e.target.closest('.quiz-options li')
        if (alvo && containerAtivo && containerAtivo.contains(alvo)) void reveal()
      })

      if (global.Reveal && global.Reveal.on) {
        global.Reveal.on('slidechanged', function (evento) {
          void handleSlide(evento.currentSlide)
        })
        if (global.Reveal.getCurrentSlide) {
          void handleSlide(global.Reveal.getCurrentSlide())
        }
      }
    }

    function stop() {
      desligar()
      sessao = null
      rodadaAtiva = null
    }

    return { start: start, stop: stop, handleSlide: handleSlide, reveal: reveal }
  }

  global.PulsoClient = { create: createPulsoClient }

  // Auto-start apenas no navegador de verdade, nunca no ambiente de teste.
  if (global.document && !global.__PULSO_SEM_AUTOSTART__) {
    var script = global.document.currentScript
    var base = script ? script.src.replace(/\/client\.js.*$/, '') : ''
    var cliente = createPulsoClient({ baseUrl: base })
    if (global.document.readyState === 'loading') {
      global.document.addEventListener('DOMContentLoaded', cliente.start)
    } else {
      cliente.start()
    }
  }
})(typeof window !== 'undefined' ? window : globalThis)
