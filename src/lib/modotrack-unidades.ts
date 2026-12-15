// Unidade do Bubble → cliente (client_id) na ModoTrack.
// O cadastro do cliente na ModoTrack guarda em external_id o unique id da
// unidade no Bubble. Unidade nova: basta preencher o external_id lá.
// Só roda no servidor — nunca importar em componente 'use client'.

const MODOTRACK_BASE = 'https://app.modotrack.com.br/api/v1'

// null = nenhum cliente com esse external_id. Falha na consulta lança erro.
export async function acharClientIdPorUnidade(unidadeId: string): Promise<number | null> {
  const res = await fetch(`${MODOTRACK_BASE}/clients`, {
    headers: {
      accept: 'application/json',
      'X-API-Key': process.env.MODOTRACK_INSTALLER_KEY!,
    },
    cache: 'no-store',
  })
  const data = await res.json().catch(() => null)
  if (!res.ok || !Array.isArray(data)) {
    throw new Error(`falha ao consultar as unidades na ModoTrack (HTTP ${res.status})`)
  }
  const cliente = (data as { id: number; external_id: string | null }[]).find((c) => c.external_id === unidadeId)
  return cliente?.id ?? null
}
