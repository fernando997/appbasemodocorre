'use client'

import { cn } from '@/lib/utils'
import { useSlaUnidade, fmtDuracao, type SlaUnidade as Sla } from '@/lib/triagens'

// SLA médio das motos em RETORNO DE LOCAÇÃO da(s) unidade(s) do usuário.
// 'escuro' = header do celular; 'claro' = topo das telas no computador.

const COR_CLARO: Record<Sla['cor'], string> = {
  verde: 'bg-emerald-50 border-emerald-200 text-emerald-700',
  amarelo: 'bg-amber-50 border-amber-200 text-amber-700',
  vermelho: 'bg-red-50 border-red-200 text-red-700',
}

const COR_ESCURO: Record<Sla['cor'], string> = {
  verde: 'text-emerald-300',
  amarelo: 'text-amber-300',
  vermelho: 'text-red-300',
}

export function SlaUnidade({ variante = 'claro', className }: { variante?: 'claro' | 'escuro'; className?: string }) {
  const { carregado, qtd, mediaMs, cor, config } = useSlaUnidade()
  if (!carregado) return null

  const valor = qtd ? fmtDuracao(mediaMs) : '—'
  const dica = qtd
    ? `Tempo médio de ${qtd} ${qtd === 1 ? 'moto' : 'motos'} em retorno de locação (amarelo a partir de ${fmtDuracao(config.mediaAmareloHoras * 3600000)}, vermelho a partir de ${fmtDuracao(config.mediaVermelhoHoras * 3600000)})`
    : 'Nenhuma moto em retorno de locação'

  if (variante === 'escuro') {
    return (
      <div title={dica} className={cn('shrink-0 text-right leading-tight', className)}>
        <p className="text-[10px] uppercase tracking-wide text-[#8E92B3]">SLA médio</p>
        <p className={cn('text-sm font-bold tabular-nums', qtd ? COR_ESCURO[cor] : 'text-[#8E92B3]')}>{valor}</p>
      </div>
    )
  }

  return (
    <div
      title={dica}
      className={cn(
        'rounded-xl px-3 py-1.5 text-center border',
        qtd ? COR_CLARO[cor] : 'bg-white border-transparent text-muted-foreground shadow-[0_2px_12px_rgba(99,102,241,0.08)]',
        className,
      )}
    >
      <p className="text-xs opacity-80">SLA médio{qtd ? ` · ${qtd} ${qtd === 1 ? 'moto' : 'motos'}` : ''}</p>
      <p className="font-bold text-base leading-tight tabular-nums">{valor}</p>
    </div>
  )
}
