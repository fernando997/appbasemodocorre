import { NextRequest, NextResponse } from 'next/server'
import { BUBBLE_BASE, BUBBLE_KEY, BUBBLE_PRIVATE_KEY } from '@/lib/config'

// Usada pela vistoria de entrega (cliente sem login) para o PDF:
// - ip: IP público de quem chamou (o navegador não consegue saber sozinho)
// - unidade: nome da unidade a partir do ID que vem no contrato. A busca é
//   feita aqui no servidor para não abrir o achar-unidade sem login.

function ipDaRequisicao(req: NextRequest): string | null {
  const encaminhado = req.headers.get('x-forwarded-for')
  if (encaminhado) {
    const primeiro = encaminhado.split(',')[0]?.trim()
    if (primeiro) return primeiro
  }
  return req.headers.get('x-real-ip')?.trim() || null
}

async function nomeDaUnidade(id: string): Promise<string | null> {
  try {
    const res = await fetch(`${BUBBLE_BASE}/achar-unidade`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${BUBBLE_PRIVATE_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ apikey: BUBBLE_KEY }),
    })
    if (!res.ok) return null
    const data = await res.json()
    const unidades: Record<string, unknown>[] = data?.response?.unidade ?? []
    const achada = unidades.find((u) => u._id === id)
    const nome = achada?.['Nome Unidade']
    return typeof nome === 'string' && nome.trim() ? nome.trim() : null
  } catch (err) {
    console.error('[meu-ip] Falha ao buscar unidade:', err)
    return null
  }
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}))
  const unidadeId = typeof body?.unidade === 'string' ? body.unidade.trim() : ''
  return NextResponse.json({
    ip: ipDaRequisicao(req),
    unidade: unidadeId ? await nomeDaUnidade(unidadeId) : null,
  })
}
