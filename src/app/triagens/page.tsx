'use client'

import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { ClipboardCheck, Clock, Play, ArrowRight, Pencil, Eye, RefreshCw, AlertCircle, Wrench, ListChecks, Loader2 } from 'lucide-react'
import { PageHeader } from '@/components/layout/page-header'
import { SlaUnidade } from '@/components/triagem/sla-unidade'
import { BuscaPlaca, normalizarPlaca } from '@/components/triagem/busca-placa'
import { cn } from '@/lib/utils'
import {
  type Triagem, type StatusTriagem, type InfoSla,
  useTriagens, usuarioAtual, calcularSla, fmtDuracao, fmtDataHora,
  podeIniciar, podeContinuar, podeEditar, iniciarTriagem, recarregarTriagens,
  STATUS_PENDENTES, STATUS_REALIZADAS,
} from '@/lib/triagens'

type Aba = 'pendentes' | 'realizadas'

const COR_SLA: Record<InfoSla['cor'], string> = {
  verde: 'bg-emerald-100 text-emerald-800',
  amarelo: 'bg-amber-100 text-amber-800',
  vermelho: 'bg-red-100 text-red-700',
}

const COR_STATUS: Record<StatusTriagem, string> = {
  'NOVA': 'bg-[#3B82F6]/10 text-[#2563EB]',
  'EM ANDAMENTO': 'bg-violet-100 text-violet-700',
  'AGUARDANDO APROVAÇÃO': 'bg-amber-100 text-amber-800',
  'AGUARDANDO EDIÇÃO': 'bg-orange-100 text-orange-700',
  'APROVADO': 'bg-emerald-100 text-emerald-800',
}

function SeloStatus({ status }: { status: StatusTriagem }) {
  return <span className={cn('inline-block rounded-full text-[11px] font-semibold px-2.5 py-1 whitespace-nowrap', COR_STATUS[status])}>{status}</span>
}

function SeloSla({ sla }: { sla: InfoSla }) {
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-full text-xs font-semibold px-2.5 py-1 whitespace-nowrap', COR_SLA[sla.cor])}>
      <Clock className="w-3.5 h-3.5" />
      {sla.texto}
    </span>
  )
}

// Linha extra do status: nome do operador / motivo da reprovação
function DetalheStatus({ t, usuario }: { t: Triagem; usuario: string }) {
  if (t.status === 'EM ANDAMENTO') {
    return <p className="text-xs text-muted-foreground mt-1">por {t.operadorId === usuario ? 'você' : t.operador}</p>
  }
  if (t.status === 'AGUARDANDO EDIÇÃO' && t.motivoReprovacao) {
    return (
      <p className="text-xs text-orange-700 mt-1 flex items-start gap-1">
        <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-px" />
        <span className="line-clamp-2">{t.motivoReprovacao}</span>
      </p>
    )
  }
  return null
}

function BotaoAcao({ t, usuario, onIniciar }: { t: Triagem; usuario: string; onIniciar: (t: Triagem) => void }) {
  const router = useRouter()
  const base = 'inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-sm font-semibold transition-colors whitespace-nowrap'
  if (podeIniciar(t)) {
    return (
      <button onClick={() => onIniciar(t)} className={cn(base, 'bg-[#3B82F6] text-white hover:bg-[#2563EB] shadow-[0_4px_12px_rgba(59,130,246,0.30)]')}>
        <Play className="w-4 h-4" /> Iniciar triagem
      </button>
    )
  }
  if (podeContinuar(t, usuario)) {
    return (
      <button onClick={() => router.push(`/triagens/${t.id}?modo=executar`)} className={cn(base, 'bg-violet-600 text-white hover:bg-violet-700')}>
        <ArrowRight className="w-4 h-4" /> Continuar
      </button>
    )
  }
  if (t.status === 'AGUARDANDO EDIÇÃO' && podeEditar(t, usuario)) {
    return (
      <button onClick={() => router.push(`/triagens/${t.id}?modo=editar`)} className={cn(base, 'bg-orange-500 text-white hover:bg-orange-600')}>
        <Pencil className="w-4 h-4" /> Editar
      </button>
    )
  }
  return <span className="text-xs text-muted-foreground">Em andamento</span>
}

export default function TriagensPage() {
  const router = useRouter()
  const { lista: triagens, carregando, erro, carregado, config } = useTriagens()
  const [aba, setAba] = useState<Aba>('pendentes')
  const [agora, setAgora] = useState(() => Date.now())
  const [usuario, setUsuario] = useState('')
  const [confirmar, setConfirmar] = useState<Triagem | null>(null)
  const [iniciando, setIniciando] = useState(false)
  const [erroIniciar, setErroIniciar] = useState<string | null>(null)

  // Busca por placa (as duas abas) e filtros da aba Realizadas
  const [fPlaca, setFPlaca] = useState('')
  const [fUsuario, setFUsuario] = useState('')
  const [fStatus, setFStatus] = useState('')
  const [fDe, setFDe] = useState('')
  const [fAte, setFAte] = useState('')

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setUsuario(usuarioAtual().id)
    const timer = setInterval(() => setAgora(Date.now()), 60 * 1000) // SLA atualiza a cada minuto
    return () => clearInterval(timer)
  }, [])

  const pendentesTodas = useMemo(() => triagens.filter((t) => STATUS_PENDENTES.includes(t.status)), [triagens])

  const pendentes = useMemo(() => {
    const placa = normalizarPlaca(fPlaca)
    return pendentesTodas
      .filter((t) => !placa || normalizarPlaca(t.placa).includes(placa))
      .map((t) => ({ t, sla: calcularSla(t, agora) }))
      .sort((a, b) => a.sla.restanteMs - b.sla.restanteMs) // estourados primeiro, depois menos tempo restante
  }, [pendentesTodas, fPlaca, agora])

  const realizadas = useMemo(() => triagens.filter((t) => t.concluidaEm && STATUS_REALIZADAS.includes(t.status)), [triagens])

  const operadores = useMemo(
    () => [...new Set(realizadas.map((t) => t.operador).filter(Boolean) as string[])].sort(),
    [realizadas]
  )

  const realizadasFiltradas = useMemo(() => {
    const placa = normalizarPlaca(fPlaca)
    const de = fDe ? new Date(`${fDe}T00:00:00`).getTime() : null
    const ate = fAte ? new Date(`${fAte}T23:59:59`).getTime() : null
    return realizadas
      .filter((t) => !placa || normalizarPlaca(t.placa).includes(placa))
      .filter((t) => !fUsuario || t.operador === fUsuario)
      .filter((t) => !fStatus || t.status === fStatus)
      .filter((t) => {
        const c = new Date(t.concluidaEm!).getTime()
        return (de === null || c >= de) && (ate === null || c <= ate)
      })
      .sort((a, b) => new Date(b.concluidaEm!).getTime() - new Date(a.concluidaEm!).getTime())
  }, [realizadas, fPlaca, fUsuario, fStatus, fDe, fAte])

  async function iniciar(t: Triagem) {
    setIniciando(true)
    setErroIniciar(null)
    try {
      const { ok, id } = await iniciarTriagem(t)
      if (!ok || !id) {
        setErroIniciar('Não foi possível iniciar: outra pessoa já iniciou ou a moto saiu do retorno.')
        return
      }
      setConfirmar(null)
      router.push(`/triagens/${id}?modo=executar`)
    } catch {
      setErroIniciar('Não foi possível iniciar a triagem. Tente de novo.')
    } finally {
      setIniciando(false)
    }
  }

  const estourados = pendentes.filter((p) => p.sla.estourado).length

  return (
    <div className="min-h-full">
      <PageHeader
        title="Triagens"
        description={`Triagem de retorno das motos · prazo de ${config.prazoHoras} h`}
        icon={<ClipboardCheck className="w-5 h-5 text-white" />}
        actions={
          <>
          {/* celular: o SLA fica no header de cima */}
          <SlaUnidade className="hidden lg:block" />
          <button
            onClick={recarregarTriagens}
            disabled={carregando}
            className="flex items-center gap-2 px-3 py-2 rounded-xl text-sm font-medium bg-[#1B2043] text-white hover:bg-[#262B59] transition-colors"
          >
            <RefreshCw className={`w-4 h-4 ${carregando ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">Atualizar</span>
          </button>
          </>
        }
      />

      <div className="px-4 sm:px-8 py-4 sm:py-6 space-y-4">
        {erro && (
          <div className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">{erro}</div>
        )}

        {/* Abas */}
        <div className="inline-flex p-1 rounded-xl bg-white border border-[#E2E4F0]">
          {([['pendentes', 'Pendentes', pendentesTodas.length], ['realizadas', 'Realizadas', realizadas.length]] as const).map(([valor, label, qtd]) => (
            <button
              key={valor}
              onClick={() => setAba(valor)}
              className={cn(
                'flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold transition-colors',
                aba === valor ? 'bg-[#1B2043] text-white' : 'text-[#8E92B3] hover:text-foreground'
              )}
            >
              {label}
              <span className={cn('min-w-5 h-5 px-1.5 rounded-full text-[11px] flex items-center justify-center', aba === valor ? 'bg-white/20' : 'bg-muted')}>{qtd}</span>
            </button>
          ))}
        </div>

        <BuscaPlaca valor={fPlaca} onChange={setFPlaca} className="max-w-xl" />

        {aba === 'pendentes' ? (
          <>
            <p className="text-sm text-muted-foreground">
              <span className="font-semibold text-foreground">{pendentes.length}</span> {pendentes.length === 1 ? 'retorno pendente' : 'retornos pendentes'}
              {estourados > 0 && <> · <span className="font-semibold text-red-600">{estourados} com prazo estourado</span></>}
            </p>

            {!carregado ? (
              <Carregando />
            ) : pendentes.length === 0 ? (
              fPlaca
                ? <Vazio texto={`Nenhum retorno pendente com a placa ${fPlaca}`} sub="Confira a placa ou limpe a busca." />
                : <Vazio texto="Nenhum retorno pendente" sub="Quando uma moto voltar de locação ela aparece aqui." />
            ) : (
              <>
                {/* Celular: cartões */}
                <div className="grid gap-3 md:hidden">
                  {pendentes.map(({ t, sla }) => (
                    <div key={t.id} className={cn('rounded-2xl bg-white border p-4 shadow-[0_2px_10px_rgba(27,32,67,0.06)]', sla.estourado ? 'border-red-200' : 'border-[#E2E4F0]')}>
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-xl font-bold font-mono tracking-wider">{t.placa}</p>
                          <p className="text-sm text-muted-foreground truncate">{t.modeloTexto} · {t.base}</p>
                        </div>
                        <SeloStatus status={t.status} />
                      </div>
                      <DetalheStatus t={t} usuario={usuario} />
                      <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        <SeloSla sla={sla} />
                        <span>Entrada {fmtDataHora(t.entradaRetorno)}</span>
                        <span>· aguardando há {fmtDuracao(sla.aguardandoMs)}</span>
                      </div>
                      <div className="mt-4 [&>*]:w-full">
                        <BotaoAcao t={t} usuario={usuario} onIniciar={setConfirmar} />
                      </div>
                    </div>
                  ))}
                </div>

                {/* Computador: tabela */}
                <div className="hidden md:block rounded-2xl bg-white border border-[#E2E4F0] overflow-hidden shadow-[0_2px_10px_rgba(27,32,67,0.06)]">
                  <table className="w-full text-sm">
                    <thead className="bg-[#F6F7FB] text-xs text-muted-foreground uppercase tracking-wide">
                      <tr>
                        <th className="text-left font-semibold px-4 py-3">Placa</th>
                        <th className="text-left font-semibold px-4 py-3">Modelo e base</th>
                        <th className="text-left font-semibold px-4 py-3">Entrada em retorno</th>
                        <th className="text-left font-semibold px-4 py-3">Aguardando há</th>
                        <th className="text-left font-semibold px-4 py-3">SLA</th>
                        <th className="text-left font-semibold px-4 py-3">Status</th>
                        <th className="text-right font-semibold px-4 py-3">Ação</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EEF0F6]">
                      {pendentes.map(({ t, sla }) => (
                        <tr key={t.id} className={cn('align-top', sla.estourado && 'bg-red-50/40')}>
                          <td className="px-4 py-3 font-mono font-bold tracking-wider text-base">{t.placa}</td>
                          <td className="px-4 py-3">{t.modeloTexto}<p className="text-xs text-muted-foreground">{t.base}</p></td>
                          <td className="px-4 py-3 whitespace-nowrap">{fmtDataHora(t.entradaRetorno)}</td>
                          <td className="px-4 py-3 whitespace-nowrap">{fmtDuracao(sla.aguardandoMs)}</td>
                          <td className="px-4 py-3"><SeloSla sla={sla} /></td>
                          <td className="px-4 py-3 max-w-56"><SeloStatus status={t.status} /><DetalheStatus t={t} usuario={usuario} /></td>
                          <td className="px-4 py-3 text-right"><BotaoAcao t={t} usuario={usuario} onIniciar={setConfirmar} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </>
        ) : (
          <>
            {/* Filtros */}
            <div className="grid gap-2 grid-cols-2 lg:grid-cols-4 rounded-2xl bg-white border border-[#E2E4F0] p-3">
              <select value={fUsuario} onChange={(e) => setFUsuario(e.target.value)} className="px-3 py-2 rounded-xl border border-[#E2E4F0] text-sm bg-white">
                <option value="">Todos os usuários</option>
                {operadores.map((o) => <option key={o} value={o}>{o}</option>)}
              </select>
              <select value={fStatus} onChange={(e) => setFStatus(e.target.value)} className="px-3 py-2 rounded-xl border border-[#E2E4F0] text-sm bg-white">
                <option value="">Todos os status</option>
                {STATUS_REALIZADAS.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
              <input type="date" value={fDe} onChange={(e) => setFDe(e.target.value)} title="Concluída a partir de" className="px-3 py-2 rounded-xl border border-[#E2E4F0] text-sm bg-white" />
              <input type="date" value={fAte} onChange={(e) => setFAte(e.target.value)} title="Concluída até" className="px-3 py-2 rounded-xl border border-[#E2E4F0] text-sm bg-white" />
            </div>

            {!carregado ? (
              <Carregando />
            ) : realizadasFiltradas.length === 0 ? (
              <Vazio texto="Nenhuma triagem encontrada" sub="Ajuste os filtros ou aguarde novas triagens." />
            ) : (
              <>
                {/* Celular: cartões */}
                <div className="grid gap-3 md:hidden">
                  {realizadasFiltradas.map((t) => (
                    <div key={t.id} className="rounded-2xl bg-white border border-[#E2E4F0] p-4 shadow-[0_2px_10px_rgba(27,32,67,0.06)]">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-xl font-bold font-mono tracking-wider">{t.placa}</p>
                          <p className="text-sm text-muted-foreground truncate">{t.modeloTexto}</p>
                        </div>
                        <SeloStatus status={t.status} />
                      </div>
                      <DetalheStatus t={t} usuario={usuario} />
                      <div className="mt-3 grid grid-cols-2 gap-2 text-xs text-muted-foreground">
                        <span>Por <b className="text-foreground font-semibold">{t.operador}</b></span>
                        <span>Concluída {fmtDataHora(t.concluidaEm)}</span>
                        <span className="flex items-center gap-1"><Wrench className="w-3.5 h-3.5" />{t.totalAvarias} avarias</span>
                        <span className={cn('flex items-center gap-1', t.problemasChecklist > 0 && 'text-red-600 font-semibold')}><ListChecks className="w-3.5 h-3.5" />{t.problemasChecklist} problemas</span>
                      </div>
                      <AcoesRealizada t={t} usuario={usuario} className="mt-4" />
                    </div>
                  ))}
                </div>

                {/* Computador: tabela */}
                <div className="hidden md:block rounded-2xl bg-white border border-[#E2E4F0] overflow-hidden shadow-[0_2px_10px_rgba(27,32,67,0.06)]">
                  <table className="w-full text-sm">
                    <thead className="bg-[#F6F7FB] text-xs text-muted-foreground uppercase tracking-wide">
                      <tr>
                        <th className="text-left font-semibold px-4 py-3">Placa</th>
                        <th className="text-left font-semibold px-4 py-3">Modelo</th>
                        <th className="text-left font-semibold px-4 py-3">Usuário</th>
                        <th className="text-left font-semibold px-4 py-3">Conclusão</th>
                        <th className="text-left font-semibold px-4 py-3">Status</th>
                        <th className="text-center font-semibold px-4 py-3">Avarias</th>
                        <th className="text-center font-semibold px-4 py-3">Problemas</th>
                        <th className="text-right font-semibold px-4 py-3"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EEF0F6]">
                      {realizadasFiltradas.map((t) => (
                        <tr key={t.id} className="align-top">
                          <td className="px-4 py-3 font-mono font-bold tracking-wider text-base">{t.placa}</td>
                          <td className="px-4 py-3">{t.modeloTexto}</td>
                          <td className="px-4 py-3">{t.operador}</td>
                          <td className="px-4 py-3 whitespace-nowrap">{fmtDataHora(t.concluidaEm)}</td>
                          <td className="px-4 py-3 max-w-56"><SeloStatus status={t.status} /><DetalheStatus t={t} usuario={usuario} /></td>
                          <td className="px-4 py-3 text-center font-semibold">{t.totalAvarias}</td>
                          <td className={cn('px-4 py-3 text-center font-semibold', t.problemasChecklist > 0 && 'text-red-600')}>{t.problemasChecklist}</td>
                          <td className="px-4 py-3"><AcoesRealizada t={t} usuario={usuario} className="justify-end" /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </>
        )}
      </div>

      {/* Confirmação do Iniciar triagem */}
      {confirmar && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40 p-4" onClick={() => { if (!iniciando) { setConfirmar(null); setErroIniciar(null) } }}>
          <div className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-xl" onClick={(e) => e.stopPropagation()}>
            <p className="text-lg font-bold">Iniciar triagem?</p>
            <p className="mt-1 text-sm text-muted-foreground">
              A moto <b className="font-mono text-foreground">{confirmar.placa}</b> fica <b>EM ANDAMENTO</b> no seu nome e só você poderá continuar.
            </p>
            {erroIniciar && <p className="mt-3 text-sm text-red-600">{erroIniciar}</p>}
            <div className="mt-5 flex gap-2">
              <button onClick={() => { setConfirmar(null); setErroIniciar(null) }} disabled={iniciando} className="flex-1 px-4 py-2.5 rounded-xl text-sm font-semibold bg-muted hover:bg-muted/70 disabled:opacity-50">Cancelar</button>
              <button onClick={() => iniciar(confirmar)} disabled={iniciando} className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold bg-[#3B82F6] text-white hover:bg-[#2563EB] disabled:opacity-60">
                {iniciando && <Loader2 className="w-4 h-4 animate-spin" />} Iniciar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function AcoesRealizada({ t, usuario, className }: { t: Triagem; usuario: string; className?: string }) {
  const router = useRouter()
  return (
    <div className={cn('flex gap-2', className)}>
      <button
        onClick={() => router.push(`/triagens/${t.id}?modo=consulta`)}
        className="flex-1 md:flex-none inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-sm font-semibold bg-muted hover:bg-muted/70"
      >
        <Eye className="w-4 h-4" /> Abrir
      </button>
      {podeEditar(t, usuario) && (
        <button
          onClick={() => router.push(`/triagens/${t.id}?modo=editar`)}
          className="flex-1 md:flex-none inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-sm font-semibold bg-orange-500 text-white hover:bg-orange-600"
        >
          <Pencil className="w-4 h-4" /> Editar
        </button>
      )}
    </div>
  )
}

function Carregando() {
  return (
    <div className="flex flex-col items-center justify-center py-20 gap-3 text-muted-foreground">
      <Loader2 className="w-8 h-8 animate-spin text-[#3B82F6]" />
      <p className="text-sm">Buscando triagens...</p>
    </div>
  )
}

function Vazio({ texto, sub }: { texto: string; sub: string }) {
  return (
    <div className="rounded-2xl bg-white border border-dashed border-[#D5D8EA] py-16 text-center">
      <ClipboardCheck className="w-10 h-10 mx-auto text-[#C5C8E4]" />
      <p className="mt-3 font-semibold">{texto}</p>
      <p className="text-sm text-muted-foreground mt-1">{sub}</p>
    </div>
  )
}
