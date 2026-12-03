import { createHmac, timingSafeEqual } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { ARGUS_WEBHOOK_SECRET } from '@/lib/config'
import { gravarRespostaArgus, type ArgusResposta } from '@/lib/argus'

// POST /api/argus/webhook — o Argus manda aqui o resultado dos comandos
// (opção A do PDF). URL: https://www.basemodocorre.com.br/api/argus/webhook
//
// Segurança: cabeçalho X-Argus-Assinatura: sha256=<HMAC-SHA256 do corpo cru
// com o segredo combinado>. Sem assinatura válida = 401 e nada é gravado.
// Fase de teste: ARGUS_WEBHOOK_SEM_ASSINATURA=1 pula a conferência (ver POST).
// Rota liberada sem login no proxy.ts (quem chama é o Argus).
//
// Resposta: 200 quando gravou (ou já tinha gravado: o reenvio não duplica,
// porque cada mensagem tem id). 500 quando o Bubble falhou, para o Argus
// tentar de novo (ele tenta 3 vezes: 10 s, 30 s e 60 s).

function assinaturaValida(corpo: string, cabecalho: string | null): boolean {
  if (!ARGUS_WEBHOOK_SECRET || !cabecalho) return false
  const recebida = cabecalho.trim().replace(/^sha256=/i, '')
  const hmac = createHmac('sha256', ARGUS_WEBHOOK_SECRET).update(corpo, 'utf8')
  const digest = hmac.digest()

  // Aceita a assinatura em hex (padrão) ou base64
  const candidatos: Buffer[] = []
  if (/^[0-9a-f]+$/i.test(recebida)) candidatos.push(Buffer.from(recebida, 'hex'))
  candidatos.push(Buffer.from(recebida, 'base64'))

  return candidatos.some((b) => b.length === digest.length && timingSafeEqual(b, digest))
}

export async function POST(req: NextRequest) {
  const corpo = await req.text()

  // TESTE: ARGUS_WEBHOOK_SEM_ASSINATURA=1 no .env.local pula a conferência
  // da assinatura (o Argus diz que é opcional). Tirar depois do teste.
  const pularAssinatura = process.env.ARGUS_WEBHOOK_SEM_ASSINATURA === '1'
  if (pularAssinatura) console.warn('[argus/webhook] assinatura NÃO conferida (modo teste)')
  if (!pularAssinatura && !assinaturaValida(corpo, req.headers.get('x-argus-assinatura'))) {
    console.warn('[argus/webhook] assinatura inválida')
    return NextResponse.json({ ok: false, erro: 'assinatura inválida' }, { status: 401 })
  }

  let payload: ArgusResposta & { placa?: string }
  try {
    payload = JSON.parse(corpo)
  } catch {
    return NextResponse.json({ ok: false, erro: 'JSON inválido' }, { status: 400 })
  }

  const sessaoId = String(payload?.sessao_id ?? '').trim()
  if (!sessaoId) return NextResponse.json({ ok: false, erro: 'sessao_id ausente' }, { status: 400 })

  try {
    // Grava as mensagens; o resultado completo (comando, opcoes...) vai em
    // ultimo_resultado para a tela atualizar botões e o "Aguardando resultado".
    // Sessão já encerrada: o Bubble coloca a linha no resumo.
    await gravarRespostaArgus(sessaoId, payload, corpo)
    return NextResponse.json({ ok: true })
  } catch (err) {
    console.error('[argus/webhook] falha ao gravar', err)
    return NextResponse.json({ ok: false, erro: 'falha ao gravar' }, { status: 500 })
  }
}
