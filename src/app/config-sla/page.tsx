'use client'

import { useState, useSyncExternalStore } from 'react'
import { Timer, Loader2, Lock, CheckCircle2, AlertCircle } from 'lucide-react'
import { PageHeader } from '@/components/layout/page-header'
import { cn } from '@/lib/utils'
import { ehMaster } from '@/lib/permissoes'
import { useTriagens, salvarConfigSla, recarregarTriagens, fmtDataHora } from '@/lib/triagens'

// Configuração do SLA da triagem de retorno — só o MASTER.
// Um valor para todas as unidades. Vale para as próximas triagens iniciadas;
// as já iniciadas continuam com o limite gravado nelas.
// Também guarda o limite de aumento de KM aceito na aprovação da triagem.

const semAssinatura = () => () => {}

export default function ConfigSlaPage() {
  // null no servidor; no navegador lê o mc_user
  const master = useSyncExternalStore(semAssinatura, () => ehMaster(), () => null)
  const { config, configOk, carregado, carregando } = useTriagens()
  // null = não editado: mostra o valor atual da configuração
  const [prazoEd, setPrazo] = useState<string | null>(null)
  const [avisoEd, setAviso] = useState<string | null>(null)
  const [limiteEd, setLimite] = useState<string | null>(null)
  const prazo = prazoEd ?? String(config.prazoHoras)
  const aviso = avisoEd ?? String(config.avisoHoras)
  const limite = limiteEd ?? String(config.limiteKm)
  const [salvando, setSalvando] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; texto: string } | null>(null)

  const prazoN = Number(prazo.replace(',', '.'))
  const avisoN = Number(aviso.replace(',', '.'))
  const limiteN = Number(limite.replace(/\D/g, ''))
  const erro =
    prazo === '' || !(prazoN > 0) ? 'Informe um prazo maior que zero.'
    : aviso === '' || !(avisoN >= 0) ? 'Informe o aviso amarelo (zero ou mais).'
    : avisoN >= prazoN ? 'O aviso amarelo precisa ser menor que o prazo.'
    : limite === '' || !(limiteN > 0) ? 'Informe o limite de KM (maior que zero).'
    : null
  const mudou = carregado && (prazoN !== config.prazoHoras || avisoN !== config.avisoHoras || limiteN !== config.limiteKm)

  async function salvar() {
    if (erro || salvando) return
    setSalvando(true)
    setMsg(null)
    try {
      await salvarConfigSla(prazoN, avisoN, limiteN)
      setPrazo(null)
      setAviso(null)
      setLimite(null)
      setMsg({ ok: true, texto: 'Configuração salva.' })
    } catch {
      setMsg({ ok: false, texto: 'Não foi possível salvar. Tente de novo.' })
    } finally {
      setSalvando(false)
    }
  }

  if (master === null) return null

  if (!master) {
    return (
      <div className="min-h-full bg-[#EEF0F8]">
        <PageHeader title="Configurar SLA" icon={<Timer className="w-5 h-5 text-white" />} />
        <div className="p-5 sm:p-8">
          <div className="max-w-md mx-auto bg-white rounded-2xl p-8 text-center shadow-[0_2px_12px_rgba(99,102,241,0.08)]">
            <Lock className="w-8 h-8 mx-auto text-muted-foreground" />
            <p className="mt-3 font-semibold">Sem acesso</p>
            <p className="text-sm text-muted-foreground mt-1">Só o perfil MASTER configura o SLA.</p>
          </div>
        </div>
      </div>
    )
  }

  const campo = 'w-full rounded-xl border border-[#E2E4F0] bg-white px-3 py-2.5 text-base tabular-nums focus:outline-none focus:ring-2 focus:ring-[#3B82F6]/40'

  return (
    <div className="min-h-full bg-[#EEF0F8]">
      <PageHeader
        title="Configurar SLA"
        description="Prazo da triagem de retorno · vale para todas as unidades"
        icon={<Timer className="w-5 h-5 text-white" />}
      />
      <div className="p-5 sm:p-8">
        <div className="max-w-md mx-auto bg-white rounded-2xl p-6 space-y-5 shadow-[0_2px_12px_rgba(99,102,241,0.08)]">
          {!carregado ? (
            <div className="flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground">
              <Loader2 className="w-4 h-4 animate-spin" /> Carregando...
            </div>
          ) : !configOk ? (
            // Sem a configuração do Bubble não mostra o padrão como se fosse o valor atual
            <div className="py-6 text-center space-y-3">
              <AlertCircle className="w-8 h-8 mx-auto text-red-500" />
              <p className="text-sm text-red-600">Não foi possível carregar a configuração atual do SLA.</p>
              <button
                onClick={recarregarTriagens}
                disabled={carregando}
                className="inline-flex items-center gap-2 rounded-xl border border-[#E2E4F0] px-4 py-2 text-sm font-semibold hover:border-[#3B82F6] disabled:opacity-50"
              >
                {carregando && <Loader2 className="w-4 h-4 animate-spin" />} Tentar de novo
              </button>
            </div>
          ) : (
            <>
              <label className="block">
                <span className="text-sm font-semibold">Prazo do SLA (horas)</span>
                <span className="block text-xs text-muted-foreground mb-1.5">
                  Tempo, a partir da entrada em retorno de locação, para a triagem ser feita.
                </span>
                <input type="number" inputMode="decimal" min={1} step="any" value={prazo}
                  onChange={(e) => { setPrazo(e.target.value); setMsg(null) }} className={campo} />
              </label>

              <label className="block">
                <span className="text-sm font-semibold">Aviso amarelo (horas antes do fim)</span>
                <span className="block text-xs text-muted-foreground mb-1.5">
                  Quando faltar esse tempo ou menos, o SLA fica amarelo.
                </span>
                <input type="number" inputMode="decimal" min={0} step="any" value={aviso}
                  onChange={(e) => { setAviso(e.target.value); setMsg(null) }} className={campo} />
              </label>

              <label className="block">
                <span className="text-sm font-semibold">Limite de aumento de KM na triagem (km)</span>
                <span className="block text-xs text-muted-foreground mb-1.5">
                  Na aprovação, o KM não pode ser menor que o último registrado nem passar dele mais esse limite.
                </span>
                <input type="number" inputMode="numeric" min={1} step={1} value={limite}
                  onChange={(e) => { setLimite(e.target.value); setMsg(null) }} className={campo} />
              </label>

              <p className="text-xs text-muted-foreground">
                Triagens já iniciadas continuam com o prazo que tinham. A mudança de prazo vale para as próximas.
                {config.alteradoEm && <> Última alteração: {fmtDataHora(config.alteradoEm)}.</>}
              </p>

              {(erro || msg) && (
                <p className={cn('text-sm flex items-start gap-1.5', erro || !msg?.ok ? 'text-red-600' : 'text-emerald-700')}>
                  {erro || !msg?.ok ? <AlertCircle className="w-4 h-4 shrink-0 mt-px" /> : <CheckCircle2 className="w-4 h-4 shrink-0 mt-px" />}
                  {erro ?? msg?.texto}
                </p>
              )}

              <button
                onClick={salvar}
                disabled={!!erro || !mudou || salvando}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#3B82F6] text-white font-semibold py-2.5 hover:bg-[#2563EB] disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              >
                {salvando && <Loader2 className="w-4 h-4 animate-spin" />}
                Salvar
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
