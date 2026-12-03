// Modo simulado do Argus — SÓ para ver o fluxo da conversa enquanto o token
// não chega. Liga com ARGUS_SIMULADO=1 no .env.local e NUNCA em produção
// (exige NODE_ENV diferente de 'production').
//
// Simula a resposta imediata do Argus e, para os comandos, o resultado que
// chegaria depois pelo webhook (gravado no Bubble como se fosse o webhook).
// O resto (sessão, gravação, resumo, trava, inatividade) é o fluxo real.

import type { ArgusComando, ArgusOpcao, ArgusResposta, EnvioArgus, ResultadoEnvio } from '@/lib/argus'

export const ARGUS_SIMULADO_ATIVO = process.env.ARGUS_SIMULADO === '1' && process.env.NODE_ENV !== 'production'

const OPCOES_MENU: ArgusOpcao[] = [
  { id: 'posicao', rotulo: 'Posição atual' },
  { id: 'bloquear', rotulo: 'Bloquear moto' },
  { id: 'desbloquear', rotulo: 'Desbloquear moto' },
  { id: 'reset_linha', rotulo: 'Reset da linha' },
]

const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms))
const idMsg = () => `arg-${crypto.randomUUID()}`

function agoraIso() {
  return new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 19) + '-03:00'
}

function resposta(envio: EnvioArgus, textos: string[], extra: Partial<ArgusResposta> = {}): ArgusResposta {
  return {
    ok: true,
    sessao_id: envio.sessao_id,
    em_resposta_a: envio.message_id,
    transcricao: null,
    mensagens: textos.map((texto) => ({ id: idMsg(), texto })),
    opcoes: OPCOES_MENU,
    aguardando: null,
    comando: null,
    ...extra,
  }
}

function novoComando(acao: string): ArgusComando {
  return { comando_id: `cmd-sim-${crypto.randomUUID().slice(0, 8)}`, acao, status: 'ENVIADO', enviado_em: agoraIso() }
}

// Simula o webhook: depois de `ms`, grava o resultado do comando no Bubble
function agendarResultado(sessaoId: string, comando: ArgusComando, status: string, texto: string, ms: number) {
  setTimeout(async () => {
    const { gravarRespostaArgus } = await import('@/lib/argus')
    const resultado: ArgusResposta = {
      ok: true,
      sessao_id: sessaoId,
      mensagens: [{ id: idMsg(), texto }],
      opcoes: OPCOES_MENU,
      aguardando: null,
      comando: { ...comando, status, finalizado_em: agoraIso() },
    }
    try {
      await gravarRespostaArgus(sessaoId, resultado, JSON.stringify(resultado))
    } catch (err) {
      console.error('[argus-simulado] falha ao gravar resultado', err)
    }
  }, ms)
}

export async function simularArgus(envio: EnvioArgus): Promise<ResultadoEnvio> {
  await esperar(900 + Math.random() * 600)
  const placa = envio.placa
  const primeiroNome = envio.operador.nome.split(' ')[0] || 'operador'

  if (envio.tipo === 'inicio') {
    return {
      ok: true,
      resposta: resposta(envio, [
        `Olá, ${primeiroNome}! Sou o Argus. 👋`,
        `Estou com a placa ${placa} aberta. O que você precisa?`,
      ]),
    }
  }

  if (envio.tipo === 'audio') {
    return {
      ok: true,
      resposta: resposta(envio, ['Recebi seu áudio. Na versão real eu entendo o pedido e já executo. Escolha uma opção:'], {
        transcricao: '(simulação) qual a posição da moto?',
      }),
    }
  }

  if (envio.tipo === 'texto') {
    return {
      ok: true,
      resposta: resposta(envio, [`Entendi: “${envio.texto ?? ''}”.`, 'Na versão real eu interpreto o pedido. Por enquanto, escolha uma opção:']),
    }
  }

  // tipo opcao
  switch (envio.opcao) {
    case 'posicao': {
      const cmd = novoComando('POSICAO')
      agendarResultado(
        envio.sessao_id,
        cmd,
        'CONCLUIDO',
        `📍 Posição da ${placa}: Av. Exemplo, 100 — Centro (há 1 min)\nhttps://maps.google.com/?q=-15.601,-56.097`,
        5000,
      )
      return { ok: true, resposta: resposta(envio, ['Pedi a posição atual ao rastreador…'], { opcoes: [], comando: cmd }) }
    }
    case 'bloquear':
    case 'desbloquear': {
      const verbo = envio.opcao === 'bloquear' ? 'bloqueio' : 'desbloqueio'
      return {
        ok: true,
        resposta: resposta(envio, [`Confirma o ${verbo} da moto ${placa}?`], {
          aguardando: 'confirmacao',
          opcoes: [
            { id: `confirmar_${envio.opcao}`, rotulo: envio.opcao === 'bloquear' ? 'Sim, bloquear' : 'Sim, desbloquear' },
            { id: 'cancelar', rotulo: 'Não' },
          ],
        }),
      }
    }
    case 'confirmar_bloquear':
    case 'confirmar_desbloquear': {
      const bloquear = envio.opcao === 'confirmar_bloquear'
      const cmd = novoComando(bloquear ? 'BLOQUEAR' : 'DESBLOQUEAR')
      agendarResultado(envio.sessao_id, cmd, 'ACATADO', bloquear ? 'Bloqueio confirmado ✅' : 'Desbloqueio confirmado ✅', 6000)
      return {
        ok: true,
        resposta: resposta(envio, [bloquear ? 'Enviei o comando de bloqueio.' : 'Enviei o comando de desbloqueio.'], { opcoes: [], comando: cmd }),
      }
    }
    case 'cancelar':
      return { ok: true, resposta: resposta(envio, ['Tudo bem, não fiz nada. Precisa de mais alguma coisa?']) }
    case 'reset_linha': {
      const cmd = novoComando('RESET_LINHA')
      agendarResultado(envio.sessao_id, cmd, 'CONCLUIDO', 'Linha reiniciada. O rastreador voltou a comunicar. 📶', 10000)
      return { ok: true, resposta: resposta(envio, ['Reiniciando a linha do rastreador… isso pode levar alguns minutos.'], { opcoes: [], comando: cmd }) }
    }
    default:
      return { ok: true, resposta: resposta(envio, ['Não conheço essa opção. Escolha uma destas:']) }
  }
}
