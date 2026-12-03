import { NextRequest, NextResponse } from 'next/server'
import { COOKIE_SESSAO, verificarToken } from '@/lib/sessao'
import { chamarBubbleArgus, type ArgusResposta } from '@/lib/argus'

// GET /api/argus/historico?sessao_id=... — a tela consulta a cada 3 s.
// Devolve o estado da sessão e as mensagens gravadas (inclusive os resultados
// que chegaram pelo webhook). Só o dono da sessão consegue ler.
//
// 200 {
//   status: 'ABERTA' | 'ENCERRADA', encerrada, motivo,
//   placa, ultima_interacao (ms), expira_em (ms),
//   ultimo_resultado (última resposta do Argus ou do webhook, já lida) | null,
//   mensagens: [{ message_id, origem, tipo, texto, horario }],
//   resumo (só quando encerrada)
// }

const DEZ_MINUTOS_MS = 10 * 60 * 1000

type MensagemBubble = {
  message_id?: string
  origem?: string
  tipo?: string
  texto?: string
  horario?: number
}

export async function GET(req: NextRequest) {
  const sessaoLogin = await verificarToken(req.cookies.get(COOKIE_SESSAO)?.value)
  if (!sessaoLogin) return NextResponse.json({ erro: 'não autenticado' }, { status: 401 })

  const sessaoId = (req.nextUrl.searchParams.get('sessao_id') ?? '').trim()
  if (!sessaoId) return NextResponse.json({ erro: 'sessao_id obrigatório' }, { status: 400 })

  try {
    const hist = await chamarBubbleArgus('NOVO-argus-historico', { sessao_id: sessaoId })
    const sessao = (hist.sessao ?? {}) as Record<string, unknown>
    if (!sessao._id) return NextResponse.json({ erro: 'Sessão não encontrada' }, { status: 404 })
    if (String(sessao.operador_id ?? '') !== sessaoLogin.uid) {
      return NextResponse.json({ erro: 'Esta sessão é de outro operador' }, { status: 403 })
    }

    const ultima = Number(sessao.ultima_interacao ?? 0)
    const expiraEm = ultima ? ultima + DEZ_MINUTOS_MS : 0
    // Vencida pelo relógio conta como encerrada, mesmo antes do Bubble mudar o status
    const encerrada = sessao.status !== 'ABERTA' || !ultima || Date.now() > expiraEm

    let ultimoResultado: ArgusResposta | null = null
    if (typeof sessao.ultimo_resultado === 'string' && sessao.ultimo_resultado) {
      try { ultimoResultado = JSON.parse(sessao.ultimo_resultado) } catch {}
    }

    const mensagens = ((hist.mensagens ?? []) as MensagemBubble[]).map((m) => ({
      message_id: String(m.message_id ?? ''),
      origem: String(m.origem ?? ''),
      tipo: String(m.tipo ?? ''),
      texto: String(m.texto ?? ''),
      horario: Number(m.horario ?? 0),
    }))

    return NextResponse.json({
      status: String(sessao.status ?? ''),
      encerrada,
      motivo: String(sessao.motivo ?? ''),
      placa: String(sessao.placa ?? ''),
      ultima_interacao: ultima,
      expira_em: expiraEm,
      ultimo_resultado: ultimoResultado,
      mensagens,
      ...(encerrada ? { resumo: String(sessao.resumo ?? '') } : {}),
    })
  } catch (err) {
    console.error('[argus/historico]', err)
    return NextResponse.json({ erro: 'O servidor está um pouco lento, tenha paciência com as mensagens.' }, { status: 502 })
  }
}
