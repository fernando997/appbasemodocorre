import { NextRequest, NextResponse } from 'next/server'

const MODOTRACK_BASE = 'https://app.modotrack.com.br/api/v1'

// POST /api/modotrack-verificar-placa
// Usado pelo botão "Solicitar Manutenção no Rastreamento" e pela trava de OS
// de manutenção (Vistoria de Disponibilidade e Liberação). Duas checagens:
//  1) a placa existe cadastrada na ModoTrack (fleet/position-snapshot)
//  2) existe ordem de serviço de manutenção em aberto pra ela
//     (maintenance/orders — traz também as que estão em TRIAGE)
// ordemConsultada = false quando a ModoTrack não respondeu a consulta de OS:
// nesse caso ordemAberta não é confiável e a tela deve avisar
type ConsultaOrdem = { ordemAberta: boolean; ordemConsultada: boolean }

async function consultarOrdemManutencao(placa: string): Promise<ConsultaOrdem> {
  try {
    const res = await fetch(
      `${MODOTRACK_BASE}/maintenance/orders?plate=${encodeURIComponent(placa)}`
        + `&type=MAINTENANCE&status_not=COMPLETED,FINALIZED,CANCELLED&limit=100`,
      {
        headers: { accept: 'application/json', 'X-API-Key': process.env.MODOTRACK_KEY! },
        cache: 'no-store',
        signal: AbortSignal.timeout(10000),
      },
    )
    if (!res.ok) return { ordemAberta: false, ordemConsultada: false }
    const data = (await res.json()) as { orders?: unknown[] } | null
    if (!Array.isArray(data?.orders)) return { ordemAberta: false, ordemConsultada: false }
    return { ordemAberta: data.orders.length > 0, ordemConsultada: true }
  } catch {
    return { ordemAberta: false, ordemConsultada: false }
  }
}

export async function POST(req: NextRequest) {
  let ordem: ConsultaOrdem = { ordemAberta: false, ordemConsultada: false }
  try {
    const body = await req.json().catch(() => null)
    const placa = String(body?.placa ?? '').trim().toUpperCase()
    if (!placa) {
      return NextResponse.json({ cadastrada: false, motivo: 'placa não informada' }, { status: 400 })
    }

    // A OS vem primeiro: vale mesmo que a consulta de posição falhe
    ordem = await consultarOrdemManutencao(placa)

    // Placa cadastrada?
    const posRes = await fetch(`${MODOTRACK_BASE}/fleet/position-snapshot/${placa}`, {
      headers: {
        accept: 'application/json',
        'X-API-Key': process.env.MODOTRACK_KEY!,
      },
      signal: AbortSignal.timeout(10000),
    })
    const posTexto = await posRes.text()
    let posData: unknown = null
    try { posData = JSON.parse(posTexto) } catch { posData = null }

    if (!posRes.ok) {
      const codigo = (posData as { code?: string } | null)?.code
      if (codigo === 'NOT_FOUND') {
        return NextResponse.json({ cadastrada: false, placa, ...ordem })
      }
      return NextResponse.json({
        cadastrada: false,
        motivo: (posData as { detail?: string } | null)?.detail ?? `HTTP ${posRes.status}`,
        placa,
        ...ordem,
      }, { status: 502 })
    }

    return NextResponse.json({ cadastrada: true, ...ordem, placa, dados: posData })
  } catch (err) {
    return NextResponse.json({ cadastrada: false, motivo: String(err), ...ordem }, { status: 500 })
  }
}
