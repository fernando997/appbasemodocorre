'use client'

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useParams, useRouter, useSearchParams } from 'next/navigation'
import { ArrowLeft, ClipboardCheck, Loader2, CheckCircle2, AlertCircle, Lock, History } from 'lucide-react'
import { PageHeader } from '@/components/layout/page-header'
import { McMoto, MC_MOTO_VERSAO, type McMotoElemento } from '@/components/triagem/mc-moto'
import { cn } from '@/lib/utils'
import {
  type TriagemDetalhe, type TriagemConcluida,
  consultarTriagem, usuarioAtual, podeContinuar, podeEditar, calcularSla, fmtDataHora,
  gravarTriagemConcluida, registrarEdicaoIniciada, ErroTriagem,
} from '@/lib/triagens'

type Modo = 'executar' | 'editar' | 'consulta'
// 'retomar' (só na URL): abre a triagem pendente do aparelho no modo que a regra permitir
type Etapa = 'tela' | 'gravando' | 'sucesso' | 'erro' | 'ja-concluida'

const TITULO: Record<Modo, string> = {
  executar: 'Triagem de retorno',
  editar: 'Editar triagem',
  consulta: 'Consultar triagem',
}

export default function TriagemPage() {
  return (
    <Suspense fallback={<Carregando />}>
      <TriagemConteudo />
    </Suspense>
  )
}

function Carregando() {
  return (
    <div className="flex flex-col items-center justify-center py-20 gap-3 text-muted-foreground">
      <Loader2 className="w-8 h-8 animate-spin text-[#3B82F6]" />
      <p className="text-sm">Carregando triagem...</p>
    </div>
  )
}

function TriagemConteudo() {
  const { id } = useParams<{ id: string }>()
  const busca = useSearchParams()
  const router = useRouter()
  const modoPedido = (busca.get('modo') ?? 'consulta') as Modo | 'retomar'

  const [triagem, setTriagem] = useState<TriagemDetalhe | null | undefined>(undefined)
  const [usuario, setUsuario] = useState('')
  const [etapa, setEtapa] = useState<Etapa>('tela')
  const [aviso, setAviso] = useState<string | null>(null)
  const [erroComp, setErroComp] = useState<string | null>(null)
  const [erroCarga, setErroCarga] = useState(false)
  const [progresso, setProgresso] = useState('')
  const [erroMsg, setErroMsg] = useState<string | null>(null)
  const elRef = useRef<McMotoElemento | null>(null)

  useEffect(() => {
    let ativo = true
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setTriagem(undefined) // troca de triagem (ex.: abrir a pendente): desmonta o componente antes
    setEtapa('tela'); setAviso(null)
    setUsuario(usuarioAtual().id)
    consultarTriagem(id)
      .then((t) => { if (ativo) setTriagem(t) })
      .catch(() => { if (ativo) { setErroCarga(true); setTriagem(null) } })
    return () => { ativo = false }
  }, [id])

  // O modo só vale se a regra permitir; senão cai em consulta (ou bloqueio)
  const modo: Modo | 'bloqueado' = useMemo(() => {
    if (!triagem || !usuario) return 'consulta'
    if (modoPedido === 'executar') return podeContinuar(triagem, usuario) ? 'executar' : 'bloqueado'
    if (modoPedido === 'editar') return podeEditar(triagem, usuario) ? 'editar' : 'bloqueado'
    if (modoPedido === 'retomar') return podeContinuar(triagem, usuario) ? 'executar' : podeEditar(triagem, usuario) ? 'editar' : 'bloqueado'
    return 'consulta'
  }, [triagem, usuario, modoPedido])

  const aoPronto = useCallback(async (el: McMotoElemento) => {
    elRef.current = el
    if (!triagem) return
    if (modo === 'editar') {
      const ok = await el.editarTriagem({
        id: triagem.id, placa: triagem.placa, base: triagem.base, modelo: triagem.modelo,
        km: triagem.km, iniciadaEm: triagem.iniciadaEm, motivoReprovacao: triagem.motivoReprovacao,
        registros: triagem.registros, checklist: triagem.checklist,
      })
      if (!ok) setAviso('Existe outra triagem pendente neste aparelho. Conclua-a antes de editar esta.')
    } else if (modo === 'consulta') {
      el.carregarTriagem({
        placa: triagem.placa, base: triagem.base, modelo: triagem.modelo, km: triagem.km,
        registros: triagem.registros, checklist: triagem.checklist,
      })
    }
  }, [triagem, modo])

  const aoConcluir = useCallback(async (detail: unknown) => {
    if (!triagem) return
    // Segurança: só grava se o que foi concluído é esta triagem
    const idConcluida = (detail as { id?: string })?.id
    if (idConcluida && idConcluida !== triagem.id) {
      router.replace(`/triagens/${idConcluida}?modo=retomar`)
      return
    }
    setEtapa('gravando')
    setErroMsg(null)
    setProgresso('Gravando triagem...')
    try {
      await gravarTriagemConcluida(triagem.id, detail as TriagemConcluida, setProgresso)
      // Só depois de gravar: libera o aparelho para a próxima moto
      await elRef.current?.finalizarTriagem()
      setEtapa('sucesso')
    } catch (e) {
      if (e instanceof ErroTriagem && e.codigo === 'ja-concluida') {
        // Outra pessoa concluiu: descarta o que estava guardado neste aparelho
        try { await elRef.current?.finalizarTriagem() } catch {}
        setErroMsg(e.message)
        setEtapa('ja-concluida')
        return
      }
      setErroMsg(e instanceof ErroTriagem ? e.message : null)
      setEtapa('erro')
    }
  }, [triagem, router])

  // Pendente de outra placa no aparelho: avisa e abre a pendente na tela dela
  const abrirPendente = useCallback((d: unknown) => {
    const p = d as { id?: string; placa?: string }
    if (!triagem || !p?.id || p.id === triagem.id) return
    setAviso(`A triagem da placa ${p.placa ?? ''} está pendente neste aparelho. Abrindo a triagem pendente...`)
    router.replace(`/triagens/${p.id}?modo=retomar`)
  }, [triagem, router])

  const eventos = useMemo(() => ({
    'triagem-concluida': aoConcluir,
    'triagem-pendente': abrirPendente,
    'triagem-retomada': abrirPendente,
    'edicao-iniciada': () => { if (triagem) registrarEdicaoIniciada(triagem.id).catch(() => {}) },
  }), [aoConcluir, abrirPendente, triagem])

  if (triagem === undefined) return <Carregando />

  if (triagem === null) {
    return (
      <Moldura titulo="Triagem" onVoltar={() => router.push('/triagens')}>
        <Caixa icone={<AlertCircle className="w-10 h-10 text-red-400" />} titulo={erroCarga ? 'Não foi possível carregar a triagem' : 'Triagem não encontrada'} />
      </Moldura>
    )
  }

  if (modo === 'bloqueado') {
    return (
      <Moldura titulo={triagem.placa} onVoltar={() => router.push('/triagens')}>
        <Caixa
          icone={<Lock className="w-10 h-10 text-[#C5C8E4]" />}
          titulo="Você não pode abrir esta triagem nesse modo"
          sub={triagem.status === 'EM ANDAMENTO' ? `Em andamento por ${triagem.operador}.` : `Status atual: ${triagem.status}.`}
          acao={<button onClick={() => router.replace(`/triagens/${triagem.id}?modo=consulta`)} className="mt-4 px-4 py-2 rounded-xl text-sm font-semibold bg-muted hover:bg-muted/70">Ver em modo consulta</button>}
        />
      </Moldura>
    )
  }

  const sla = calcularSla(triagem)

  return (
    <Moldura titulo={`${TITULO[modo]} · ${triagem.placa}`} sub={`${triagem.modeloTexto} · ${triagem.base}`} onVoltar={() => router.push('/triagens')}>
      {aviso && (
        <div className="mb-4 rounded-xl bg-orange-50 border border-orange-200 px-4 py-3 text-sm text-orange-800 flex items-start gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" /> {aviso}
        </div>
      )}
      {modo === 'executar' && triagem.operadorId && triagem.operadorId !== usuario && (
        <div className="mb-4 rounded-xl bg-blue-50 border border-blue-200 px-4 py-3 text-sm text-blue-800 flex items-start gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          Triagem iniciada por {triagem.operador}. O que foi feito no aparelho dessa pessoa não aparece aqui: preencha KM, avarias e checklist.
        </div>
      )}
      {erroComp && (
        <div className="mb-4 rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">{erroComp}</div>
      )}

      {etapa === 'ja-concluida' ? (
        <Caixa
          icone={<Lock className="w-12 h-12 text-[#C5C8E4]" />}
          titulo={erroMsg ?? 'Esta triagem já foi concluída.'}
          sub="O que estava salvo neste aparelho foi descartado. O aparelho está livre para a próxima triagem."
          acao={<button onClick={() => router.push('/triagens')} className="mt-5 px-5 py-2.5 rounded-xl text-sm font-semibold bg-[#3B82F6] text-white hover:bg-[#2563EB]">Voltar para Triagens</button>}
        />
      ) : etapa === 'sucesso' ? (
        <Caixa
          icone={<CheckCircle2 className="w-12 h-12 text-emerald-500" />}
          titulo="Triagem gravada"
          sub="Status: AGUARDANDO APROVAÇÃO. O supervisor ou gerente vai analisar."
          acao={<button onClick={() => router.push('/triagens')} className="mt-5 px-5 py-2.5 rounded-xl text-sm font-semibold bg-[#3B82F6] text-white hover:bg-[#2563EB]">Voltar para Triagens</button>}
        />
      ) : (
        <div className={cn('grid gap-4', modo === 'consulta' && 'lg:grid-cols-[minmax(0,1fr)_320px]')}>
          <div className="relative min-w-0 rounded-2xl bg-white border border-[#E2E4F0] p-2 sm:p-3 shadow-[0_2px_10px_rgba(27,32,67,0.06)]">
            <McMoto
              atributos={{
                'id-triagem': triagem.id,
                placa: triagem.placa,
                base: triagem.base,
                modelo: triagem.modelo,
                'km-anterior': modo === 'executar' ? triagem.kmAnterior : undefined,
                'somente-leitura': modo === 'consulta',
              }}
              eventos={modo === 'consulta' ? undefined : eventos}
              onPronto={aoPronto}
              onErro={setErroComp}
            />

            {etapa === 'gravando' && (
              <div className="absolute inset-0 rounded-2xl bg-white/85 backdrop-blur-sm flex flex-col items-center justify-center gap-3">
                <Loader2 className="w-8 h-8 animate-spin text-[#3B82F6]" />
                <p className="text-sm font-medium">{progresso || 'Gravando triagem...'}</p>
              </div>
            )}
            {etapa === 'erro' && (
              <div className="mt-3 rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">
                {erroMsg ?? 'Não foi possível gravar. Nada foi perdido: a triagem continua salva neste aparelho. Tente concluir de novo.'}
              </div>
            )}
          </div>

          {modo === 'consulta' && <PainelConsulta t={triagem} slaTexto={sla.texto} slaEstourado={sla.estourado} />}
        </div>
      )}
      <p className="mt-3 text-[11px] text-muted-foreground text-right">mc-moto v{MC_MOTO_VERSAO}</p>
    </Moldura>
  )
}

function PainelConsulta({ t, slaTexto, slaEstourado }: { t: TriagemDetalhe; slaTexto: string; slaEstourado: boolean }) {
  const linhas: [string, React.ReactNode][] = [
    ['Status', t.status],
    ['Operador', t.operador ?? '-'],
    ['KM informado', t.km?.toLocaleString('pt-BR') ?? '-'],
    ['Entrada em retorno', fmtDataHora(t.entradaRetorno)],
    ['Concluída', fmtDataHora(t.concluidaEm)],
    ['SLA', <span key="sla" className={slaEstourado ? 'text-red-600 font-semibold' : 'text-emerald-700 font-semibold'}>{slaTexto}</span>],
    ['Avarias', t.totalAvarias],
    ['Problemas no checklist', t.problemasChecklist],
  ]
  return (
    <div className="space-y-4">
      {t.status === 'AGUARDANDO EDIÇÃO' && t.motivoReprovacao && (
        <div className="rounded-2xl bg-orange-50 border border-orange-200 p-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-orange-700">Reprovada</p>
          <p className="mt-1 text-sm text-orange-900">{t.motivoReprovacao}</p>
        </div>
      )}

      <div className="rounded-2xl bg-white border border-[#E2E4F0] p-4 shadow-[0_2px_10px_rgba(27,32,67,0.06)]">
        <p className="text-sm font-bold mb-2">Dados da triagem</p>
        <dl className="text-sm divide-y divide-[#EEF0F6]">
          {linhas.map(([k, v]) => (
            <div key={k} className="flex justify-between gap-3 py-1.5">
              <dt className="text-muted-foreground">{k}</dt>
              <dd className="text-right font-medium">{v}</dd>
            </div>
          ))}
        </dl>
      </div>

      <div className="rounded-2xl bg-white border border-[#E2E4F0] p-4 shadow-[0_2px_10px_rgba(27,32,67,0.06)]">
        <p className="text-sm font-bold mb-3 flex items-center gap-2"><History className="w-4 h-4 text-[#3B82F6]" /> Histórico</p>
        <ol className="space-y-3">
          {[...t.historico].reverse().map((h, i) => (
            <li key={i} className="relative pl-4 border-l-2 border-[#E2E4F0]">
              <span className={cn(
                'absolute -left-[5px] top-1.5 w-2 h-2 rounded-full',
                h.evento === 'reprovada' ? 'bg-orange-500' : h.evento === 'aprovada' ? 'bg-emerald-500' : 'bg-[#3B82F6]'
              )} />
              <p className="text-sm font-semibold capitalize">{h.evento}</p>
              <p className="text-xs text-muted-foreground">{h.usuario} · {fmtDataHora(h.dataHora)}</p>
              {h.observacao && (
                <p className={cn('mt-1 text-xs rounded-lg px-2 py-1', h.evento === 'reprovada' ? 'bg-orange-50 text-orange-800' : 'bg-muted text-foreground')}>{h.observacao}</p>
              )}
            </li>
          ))}
        </ol>
      </div>
    </div>
  )
}

function Moldura({ titulo, sub, onVoltar, children }: { titulo: string; sub?: string; onVoltar: () => void; children: React.ReactNode }) {
  return (
    <div className="min-h-full">
      <PageHeader
        title={titulo}
        description={sub}
        icon={<ClipboardCheck className="w-5 h-5 text-white" />}
        actions={
          <button onClick={onVoltar} className="flex items-center gap-2 px-3 py-2 rounded-xl text-sm font-medium bg-muted hover:bg-muted/70 transition-colors">
            <ArrowLeft className="w-4 h-4" />
            <span className="hidden sm:inline">Triagens</span>
          </button>
        }
      />
      <div className="px-2 sm:px-8 py-3 sm:py-6">{children}</div>
    </div>
  )
}

function Caixa({ icone, titulo, sub, acao }: { icone: React.ReactNode; titulo: string; sub?: string; acao?: React.ReactNode }) {
  return (
    <div className="rounded-2xl bg-white border border-dashed border-[#D5D8EA] py-14 px-4 text-center flex flex-col items-center">
      {icone}
      <p className="mt-3 font-semibold">{titulo}</p>
      {sub && <p className="text-sm text-muted-foreground mt-1 max-w-md">{sub}</p>}
      {acao}
    </div>
  )
}
