import { NextRequest, NextResponse } from 'next/server'
import { COOKIE_SESSAO, verificarToken } from '@/lib/sessao'
import {
  chamarBubbleArgus,
  enviarAoArgus,
  gerarSessaoId,
  gravarRespostaArgus,
  mensagemDeFalha,
  normalizarPlaca,
} from '@/lib/argus'

// Espera o Argus (até 30 s) + gravações no Bubble: precisa de mais que o padrão da Vercel
export const maxDuration = 60

const DEZ_MINUTOS_MS = 10 * 60 * 1000

// POST /api/argus/sessao — abre ou encerra a sessão de conversa com o Argus.
//
// Abrir:    { acao: 'abrir', placa, nome, unidade }
//   200 { sessao_id, retomada, resposta? , erro? }
//       retomada = true quando o mesmo operador já tinha sessão aberta nessa placa
//       resposta = resposta do Argus ao `tipo: inicio` (saudação e botões)
//       erro     = mensagem para a tela quando o Argus não respondeu ao inicio
//   409 { erro: 'EXISTE UMA SESSÃO EM ANDAMENTO PARA O USUÁRIO ...' }
//   404 { erro } placa não encontrada na frota
//   403 { erro } trava de base: a moto está numa unidade fora do login do operador
//                (NOVO-argus-checar-placa: Unidade da moto ∈ Unidade do User-base)
//
// Encerrar: { acao: 'encerrar', sessao_id }
//   200 { status }  (ENCERRADA; ABERTA = não é o dono da sessão)
//
// Última:   { acao: 'ultima' }  — última sessão do operador logado
//   200 { ultima: { sessao_id, placa, aberta, motivo, encerrada_em (ms) } | null }
//
// Sessão encerrada não volta a abrir (só dá para ver as mensagens pelo historico).
//
// O operador (id) vem do cookie de sessão assinado — nunca do navegador.
// Nome e unidade vêm da tela (só para exibir).
export async function POST(req: NextRequest) {
  const sessaoLogin = await verificarToken(req.cookies.get(COOKIE_SESSAO)?.value)
  if (!sessaoLogin) return NextResponse.json({ erro: 'não autenticado' }, { status: 401 })
  const operadorId = sessaoLogin.uid

  const body = await req.json().catch(() => null)
  const acao = body?.acao

  try {
    if (acao === 'abrir') {
      const placa = normalizarPlaca(body?.placa)
      const nome = String(body?.nome ?? '').trim()
      const unidade = String(body?.unidade ?? '').trim()
      if (placa.length !== 7) return NextResponse.json({ erro: 'Placa inválida' }, { status: 400 })
      if (!nome) return NextResponse.json({ erro: 'Nome do operador não encontrado. Saia e entre de novo.' }, { status: 400 })

      // Trava de base: a moto precisa estar numa unidade vinculada ao login do operador
      const checagem = await chamarBubbleArgus('NOVO-argus-checar-placa', { placa, operador_id: operadorId })
      if (checagem.encontrada !== true) {
        return NextResponse.json({ erro: `A placa ${placa} não foi encontrada na frota.` }, { status: 404 })
      }
      if (checagem.permitida !== true) {
        const base = String(checagem.unidade ?? '').trim()
        return NextResponse.json(
          {
            erro: base
              ? `A placa ${placa} é da base ${base}, que não está vinculada ao seu login.`
              : `A placa ${placa} não está em nenhuma base vinculada ao seu login.`,
          },
          { status: 403 },
        )
      }

      const novoId = gerarSessaoId()
      const resp = await chamarBubbleArgus('NOVO-argus-abrir', {
        sessao_id: novoId,
        placa,
        operador_id: operadorId,
        nome,
        unidade,
      })

      if (resp.ok !== 'sim') {
        const dono = String(resp.nome ?? '').trim().toUpperCase() || 'OUTRO USUÁRIO'
        return NextResponse.json(
          { erro: `EXISTE UMA SESSÃO EM ANDAMENTO PARA O USUÁRIO ${dono}. Aguarde ele encerrar ou peça para ele encerrar` },
          { status: 409 },
        )
      }

      const sessaoId = String(resp.sessao_id ?? '')
      if (!sessaoId) throw new Error('Bubble não devolveu o sessao_id')

      // Mesmo operador já estava com essa placa: continua a sessão (a tela carrega o histórico)
      if (sessaoId !== novoId) {
        return NextResponse.json({ sessao_id: sessaoId, retomada: true })
      }

      // Sessão nova: avisa o Argus (tipo inicio) para ele mandar saudação e botões
      const envio = await enviarAoArgus({
        sessao_id: sessaoId,
        message_id: `ini-${sessaoId}`,
        placa,
        operador: { id: operadorId, nome, unidade },
        tipo: 'inicio',
      })
      if (!envio.ok) {
        return NextResponse.json({ sessao_id: sessaoId, retomada: false, erro: mensagemDeFalha(envio.falha) })
      }
      // Guarda também a resposta imediata como último estado (botões voltam ao recarregar a tela).
      // Não guarda: sem mensagens (criaria a linha "[comando …]") nem comando ENVIADO — o resultado
      // desse comando vem pelo webhook e pode já ter sido gravado; gravar agora apagaria o resultado.
      const guardar = !!envio.resposta.mensagens?.length && envio.resposta.comando?.status !== 'ENVIADO'
      await gravarRespostaArgus(sessaoId, envio.resposta, guardar ? JSON.stringify(envio.resposta) : undefined)
      return NextResponse.json({ sessao_id: sessaoId, retomada: false, resposta: envio.resposta })
    }

    if (acao === 'encerrar') {
      const sessaoId = String(body?.sessao_id ?? '').trim()
      if (!sessaoId) return NextResponse.json({ erro: 'sessao_id obrigatório' }, { status: 400 })
      const resp = await chamarBubbleArgus('NOVO-argus-encerrar', { sessao_id: sessaoId, operador_id: operadorId })
      return NextResponse.json({ status: String(resp.status ?? '') })
    }

    if (acao === 'ultima') {
      const resp = await chamarBubbleArgus('NOVO-argus-ultima', { operador_id: operadorId })
      const s = (resp.sessao ?? {}) as Record<string, unknown>
      if (!s.sessao_id) return NextResponse.json({ ultima: null })
      const ultima = Number(s.ultima_interacao ?? 0)
      // Aberta = ABERTA e dentro dos 10 min (vencida pelo relógio conta como encerrada)
      const aberta = s.status === 'ABERTA' && !!ultima && Date.now() <= ultima + DEZ_MINUTOS_MS
      return NextResponse.json({
        ultima: {
          sessao_id: String(s.sessao_id),
          placa: String(s.placa ?? ''),
          aberta,
          motivo: aberta ? '' : String(s.motivo || 'INATIVIDADE'),
          // Vencida pelo relógio e o Bubble ainda não fechou: usa o fim da janela de 10 min
          encerrada_em: aberta ? 0 : Number(s.status === 'ABERTA' ? ultima + DEZ_MINUTOS_MS : s.encerrada_em ?? 0),
        },
      })
    }

    return NextResponse.json({ erro: 'acao inválida' }, { status: 400 })
  } catch (err) {
    console.error('[argus/sessao]', err)
    return NextResponse.json({ erro: 'Servidor lento ou indisponível. Tente novamente.' }, { status: 502 })
  }
}
