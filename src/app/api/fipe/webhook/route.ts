import { createHmac, timingSafeEqual } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { BUBBLE_BASE, BUBBLE_KEY, DESENROLAQUI_WEBHOOK_SECRET, FIPE_BUBBLE_VERSAO } from '@/lib/config'

// POST /api/fipe/webhook — a DesenrolaQUI manda aqui a Tabela FIPE nova, 1 ou 2
// vezes por mês. URL: https://www.basemodocorre.com.br/api/fipe/webhook
//
// Para cada modelo (chave FP...), o workflow base-fipe-atualizar do Bubble grava
// a linha do mês na tabela veiculos_fipe para todas as motos com aquela chave.
// Reenvio não duplica: o Bubble grava uma linha só por moto e mês.
//
// Resposta em até 10 s: o Bubble só agenda e responde. Erro = 500, para a
// DesenrolaQUI tentar de novo (até 3 vezes).

const TOLERANCIA_MS = 5 * 60 * 1000

type ModeloFipe = { id?: unknown; codigo_fipe?: unknown; mes_referencia?: unknown; valor?: unknown }

function assinaturaValida(corpo: string, timestamp: string | null, assinatura: string | null): boolean {
  if (!DESENROLAQUI_WEBHOOK_SECRET || !timestamp || !assinatura) return false
  // Horário em segundos, milissegundos ou ISO — o PDF não diz qual
  const n = Number(timestamp)
  const horario = Number.isFinite(n) ? (n < 1e11 ? n * 1000 : n) : Date.parse(timestamp)
  if (!(Math.abs(Date.now() - horario) <= TOLERANCIA_MS)) return false

  const esperada = Buffer.from(`sha256=${createHmac('sha256', DESENROLAQUI_WEBHOOK_SECRET).update(`${timestamp}.${corpo}`).digest('hex')}`)
  const recebida = Buffer.from(assinatura.trim())
  return esperada.length === recebida.length && timingSafeEqual(esperada, recebida)
}

function bubbleUrl(endpoint: string): string {
  if (!FIPE_BUBBLE_VERSAO) return `${BUBBLE_BASE}/${endpoint}`
  const base = new URL(BUBBLE_BASE)
  base.pathname = `/version-${FIPE_BUBBLE_VERSAO}${base.pathname.replace(/^\/version-[^/]+/, '')}`
  return `${base}/${endpoint}`
}

async function atualizarNoBubble(m: ModeloFipe): Promise<void> {
  const res = await fetch(bubbleUrl('base-fipe-atualizar'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      apikey: BUBBLE_KEY,
      chave_fipe: m.id,
      codigo_fipe: String(m.codigo_fipe ?? ''),
      valor_fipe: m.valor,
      mes_fipe: m.mes_referencia,
    }),
    signal: AbortSignal.timeout(8000),
  })
  const data = await res.json().catch(() => null)
  if (!res.ok || data?.status !== 'success') throw new Error(`${m.id}: HTTP ${res.status}`)
}

const modeloValido = (m: ModeloFipe) =>
  typeof m?.id === 'string' && /^FP\w+$/.test(m.id) &&
  typeof m.valor === 'number' && m.valor > 0 &&
  typeof m.mes_referencia === 'string' && /^\d{4}-\d{2}$/.test(m.mes_referencia)

export async function POST(req: NextRequest) {
  const corpo = await req.text()
  if (!assinaturaValida(corpo, req.headers.get('x-desenrola-timestamp'), req.headers.get('x-desenrola-assinatura'))) {
    console.warn('[fipe/webhook] assinatura inválida')
    return NextResponse.json({ ok: false, erro: 'assinatura inválida' }, { status: 401 })
  }

  // Fica nos logs da Vercel: só modelos, valores e mês, sem dados de clientes
  console.log('[fipe/webhook] recebido:', corpo.slice(0, 20000))

  let payload: { evento?: string; id_envio?: string; dados?: { modelos?: ModeloFipe[]; nao_atualizados?: unknown[] } } | null
  try {
    payload = JSON.parse(corpo)
  } catch {
    return NextResponse.json({ ok: false, erro: 'JSON inválido' }, { status: 400 })
  }

  // fipe.modelo_ativado não precisa: quem ativa (recebimento e carga) já grava a linha
  if (payload?.evento !== 'fipe.atualizacao_concluida') {
    console.log('[fipe/webhook] ignorado, evento:', payload?.evento)
    return NextResponse.json({ ok: true, ignorado: true })
  }

  const recebidos = Array.isArray(payload.dados?.modelos) ? payload.dados.modelos : []
  const modelos = recebidos.filter(modeloValido)
  if (modelos.length < recebidos.length) {
    console.error('[fipe/webhook] modelos sem chave, valor ou mês:', payload.id_envio, recebidos.length - modelos.length)
  }
  if (payload.dados?.nao_atualizados?.length) {
    console.warn('[fipe/webhook] sem tabela nova:', JSON.stringify(payload.dados.nao_atualizados))
  }

  const resultados = await Promise.allSettled(modelos.map(atualizarNoBubble))
  const falhas = resultados.filter((r) => r.status === 'rejected')
  if (falhas.length > 0) {
    console.error('[fipe/webhook] falha ao gravar:', payload.id_envio, falhas.map((f) => String(f.reason)))
    return NextResponse.json({ ok: false, erro: 'falha ao gravar' }, { status: 500 })
  }
  console.log('[fipe/webhook] enviado ao Bubble:', modelos.length, 'modelo(s)')
  return NextResponse.json({ ok: true, modelos: modelos.length })
}
