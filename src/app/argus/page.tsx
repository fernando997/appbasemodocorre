'use client'

import { Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { Bot, Send, Mic, Square, Loader2, LogOut, AlertTriangle, Clock, RotateCcw, Play, X, Sparkles, Eye } from 'lucide-react'
import { PageHeader } from '@/components/layout/page-header'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { getUnidadesAtivas } from '@/lib/unidade-ativa'

// Canal Argus — chat do operador com o Argus, sempre dentro de uma sessão
// vinculada a uma placa (uma sessão aberta por placa; fecha com 10 min sem
// interação ou pelo botão Encerrar sessão).
// Abre por /argus ou /argus?placa=ABC1D23.
// Rotas usadas: /api/argus/sessao, /api/argus/mensagem, /api/argus/historico.

type Opcao = { id: string; rotulo: string }
type Comando = { comando_id: string; acao: string; status: string }
type RespostaArgus = {
  mensagens?: { id: string; texto: string }[]
  opcoes?: Opcao[]
  aguardando?: string | null
  comando?: Comando | null
  transcricao?: string | null
}

type Item = {
  key: string // message_id
  origem: 'OPERADOR' | 'ARGUS'
  texto: string
  audioUrl?: string
  transcricao?: string
  estado?: 'enviando' | 'falhou'
  horario?: number // ms
  // dados para reenviar com o mesmo message_id
  reenvio?: { tipo: 'texto' | 'opcao' | 'audio'; texto?: string; opcao?: string; rotulo?: string; audio?: { mime: string; base64: string } }
}

type MensagemHist = { message_id: string; origem: string; tipo: string; texto: string; horario: number }

// Última sessão do operador (mostrada no header, antes e durante a conversa)
type UltimaSessao = { sessao_id: string; placa: string; aberta: boolean; motivo: string; encerrada_em: number }

// Pergunta ao servidor qual é a última sessão do operador logado
async function buscarUltimaSessao(): Promise<UltimaSessao | null | undefined> {
  try {
    const res = await fetch('/api/argus/sessao', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ acao: 'ultima' }),
    })
    if (!res.ok) return undefined
    const data = await res.json()
    return data.ultima ?? null
  } catch {
    return undefined // falhou: mantém o que a tela já tem
  }
}

const LIMITE_TEXTO = 1000
const LIMITE_AUDIO_S = 120
const LIMITE_AUDIO_BYTES = 3 * 1024 * 1024
const AVISO_LENTO_MS = 8000
const POLL_RAPIDO_MS = 3000 // enquanto há comando aguardando resultado
const POLL_NORMAL_MS = 10000

const INTERVALO_REVELAR_MS = 700 // várias mensagens do Argus aparecem uma de cada vez
const ALERTA_INATIVIDADE_MS = 2 * 60 * 1000 // contador fica laranja nos últimos 2 min
// Comando enviado (status ENVIADO): a conversa fica travada até o resultado
// chegar ou até passar esse tempo
const LIMITE_ESPERA_RESULTADO_MS = 2 * 60 * 1000

const MSG_LENTO = 'O servidor está um pouco lento, tenha paciência com as mensagens.'

function normalizarPlaca(p: string) {
  return p.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 7)
}

function novoMessageId() {
  return `msg-${crypto.randomUUID()}`
}

function dadosOperador(): { nome: string; unidade: string } {
  try {
    const user = JSON.parse(localStorage.getItem('mc_user') ?? '{}')
    const nome = String(user?.Nome ?? user?.nome ?? '').trim()
    const unidades: { _id: string; 'Nome Unidade': string }[] = JSON.parse(localStorage.getItem('mc_unidades') ?? '[]')
    const ativas = getUnidadesAtivas()
    const nomes = unidades.filter((u) => ativas.includes(u._id)).map((u) => u['Nome Unidade'])
    const unidade = (nomes.length ? nomes : unidades.map((u) => u['Nome Unidade'])).join(', ')
    return { nome, unidade }
  } catch {
    return { nome: '', unidade: '' }
  }
}

// Texto com quebras de linha e links clicáveis
function TextoComLinks({ texto }: { texto: string }) {
  const partes = texto.split(/(https?:\/\/[^\s]+)/g)
  return (
    <span className="whitespace-pre-wrap break-words">
      {partes.map((p, i) =>
        /^https?:\/\//.test(p) ? (
          <a key={i} href={p} target="_blank" rel="noopener noreferrer" className="underline font-medium text-[#2563EB] break-all">
            {p}
          </a>
        ) : (
          <span key={i}>{p}</span>
        ),
      )}
    </span>
  )
}

function escolherMimeAudio(): string {
  const opcoes = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/webm', 'audio/mp4']
  if (typeof MediaRecorder === 'undefined') return ''
  return opcoes.find((m) => MediaRecorder.isTypeSupported(m)) ?? ''
}

function blobParaBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const leitor = new FileReader()
    leitor.onload = () => resolve(String(leitor.result).split(',')[1] ?? '')
    leitor.onerror = () => reject(leitor.error)
    leitor.readAsDataURL(blob)
  })
}

// fetch com aviso de lentidão: chama onLento se passar de AVISO_LENTO_MS
async function fetchComAviso(url: string, init: RequestInit, onLento: (lento: boolean) => void) {
  const t = setTimeout(() => onLento(true), AVISO_LENTO_MS)
  try {
    return await fetch(url, init)
  } finally {
    clearTimeout(t)
    onLento(false)
  }
}

// Fim da janela de 10 min a partir de agora (a sessão fecha sem interação)
function daquiADezMinutos() {
  return Date.now() + 10 * 60 * 1000
}

function agoraMs() {
  return Date.now()
}

function fmtHora(ms?: number) {
  if (!ms) return ''
  return new Date(ms).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
}

// Animações próprias da tela (onda da gravação e "respiração" do ícone)
const CSS_ARGUS = `
@keyframes argus-onda { 0%, 100% { transform: scaleY(.3) } 50% { transform: scaleY(1) } }
@keyframes argus-respira { 0%, 100% { transform: scale(1) } 50% { transform: scale(1.07) } }
`

// Placa no estilo Mercosul (faixa azul + letras)
function PlacaVisual({ placa, grande = false }: { placa: string; grande?: boolean }) {
  return (
    <span className={`inline-flex flex-col overflow-hidden rounded-md border-2 border-[#1B2043] bg-white shadow-sm ${grande ? 'min-w-44' : ''}`}>
      <span className={`bg-[#2563EB] text-white font-bold tracking-[0.2em] text-center ${grande ? 'text-[9px] py-0.5' : 'text-[7px] leading-3'}`}>BRASIL</span>
      <span className={`font-mono font-extrabold tracking-[0.18em] text-[#1B2043] text-center ${grande ? 'text-2xl px-4 py-1' : 'text-sm px-2 leading-5'}`}>
        {placa || '-------'}
      </span>
    </span>
  )
}

function AvatarArgus() {
  return (
    <span className="shrink-0 w-8 h-8 rounded-full bg-linear-to-br from-[#3B82F6] to-[#1B2043] text-white flex items-center justify-center shadow-md ring-2 ring-white">
      <Bot className="w-4 h-4" />
    </span>
  )
}

// "Argus está digitando" — três pontinhos
function Digitando() {
  return (
    <div className="flex items-end gap-2 animate-in fade-in slide-in-from-bottom-2 duration-300">
      <AvatarArgus />
      <div className="rounded-2xl rounded-bl-md bg-white border border-[#E2E4F0] px-4 py-3 shadow-sm flex items-center gap-1">
        {[0, 150, 300].map((d) => (
          <span key={d} className="w-2 h-2 rounded-full bg-[#3B82F6]/70 animate-bounce" style={{ animationDelay: `${d}ms` }} />
        ))}
      </div>
    </div>
  )
}

// Hoje: só a hora; outro dia: dd/mm HH:MM
function fmtQuando(ms: number) {
  if (!ms) return ''
  const d = new Date(ms)
  const hora = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
  if (d.toDateString() === new Date().toDateString()) return hora
  return `${d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })} ${hora}`
}

function textoMotivo(motivo: string) {
  if (motivo === 'MANUAL') return 'Encerrada pelo operador'
  if (motivo === 'INATIVIDADE') return 'Encerrada por inatividade'
  return 'Encerrada'
}

function fmtTempo(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

function ArgusConteudo() {
  const params = useSearchParams()
  const [placa, setPlaca] = useState(() => normalizarPlaca(params.get('placa') ?? ''))
  const [sessaoId, setSessaoId] = useState<string | null>(null)
  const [placaSessao, setPlacaSessao] = useState('')
  const [abrindo, setAbrindo] = useState(false)
  const [erroAbrir, setErroAbrir] = useState<string | null>(null)
  const [ultima, setUltima] = useState<UltimaSessao | null>(null)
  // Última sessão encerrada aberta só para leitura (janela) — sessão encerrada não volta
  const [vendo, setVendo] = useState<UltimaSessao | null>(null)
  const [vendoMsgs, setVendoMsgs] = useState<MensagemHist[] | null>(null)
  const [vendoResumo, setVendoResumo] = useState('')
  const [vendoErro, setVendoErro] = useState<string | null>(null)
  const vendoIdRef = useRef<string | null>(null)
  const [voltando, setVoltando] = useState(false)

  const [itens, setItens] = useState<Item[]>([])
  const [opcoes, setOpcoes] = useState<Opcao[]>([])
  const [comando, setComando] = useState<Comando | null>(null)
  // Quando o comando atual foi enviado (ms) — conta os 2 min da trava
  const [esperandoDesde, setEsperandoDesde] = useState<number | null>(null)
  const [aguardando, setAguardando] = useState<string | null>(null)
  const [aviso, setAviso] = useState<string | null>(null) // Argus indisponível etc.
  const [lento, setLento] = useState(false)

  const [texto, setTexto] = useState('')
  const [enviando, setEnviando] = useState(false)
  const [encerrando, setEncerrando] = useState(false)
  const [encerrada, setEncerrada] = useState<{ motivo: string } | null>(null)
  const [expiraEm, setExpiraEm] = useState(0)
  const [agora, setAgora] = useState(() => Date.now())

  const [gravando, setGravando] = useState(false)
  const [segundosGravados, setSegundosGravados] = useState(0)
  const recorderRef = useRef<MediaRecorder | null>(null)
  const chunksRef = useRef<Blob[]>([])
  const cancelarGravacaoRef = useRef(false)

  const [revelando, setRevelando] = useState(0) // mensagens do Argus ainda por aparecer
  const timersRef = useRef<number[]>([])
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  const ultimoResultadoRef = useRef<string>('')
  const fimRef = useRef<HTMLDivElement>(null)
  const operador = useRef<{ nome: string; unidade: string }>({ nome: '', unidade: '' })
  // Sessão que a tela está mostrando agora — respostas atrasadas de outra sessão são ignoradas
  const sessaoIdRef = useRef<string | null>(null)
  // Comando atual (cópia do estado, para ler dentro das funções sem esperar o render)
  const comandoRef = useRef<Comando | null>(null)
  // Status final de cada comando já visto (comando_id → CONCLUIDO, ACATADO...).
  // Evita voltar para ENVIADO quando o resultado chega antes da resposta do envio.
  const finalizadosRef = useRef<Map<string, string>>(new Map())
  // Endereços dos áudios gravados (liberados ao limpar a conversa e ao sair da tela)
  const audioUrlsRef = useRef<string[]>([])

  useEffect(() => {
    operador.current = dadosOperador()
    const timers = timersRef.current
    const audios = audioUrlsRef.current
    return () => {
      timers.forEach((t) => clearTimeout(t))
      // Saiu da tela gravando: desliga o microfone sem enviar
      cancelarGravacaoRef.current = true
      const rec = recorderRef.current
      if (rec && rec.state !== 'inactive') rec.stop()
      rec?.stream.getTracks().forEach((t) => t.stop())
      audios.forEach((u) => URL.revokeObjectURL(u))
    }
  }, [])

  // Guarda o comando no estado e na cópia
  const definirComando = useCallback((cmd: Comando | null) => {
    comandoRef.current = cmd
    setComando(cmd)
  }, [])

  // Se o resultado desse comando já chegou, usa o status final em vez de ENVIADO
  const resolverComando = useCallback((cmd: Comando): Comando => {
    const final = finalizadosRef.current.get(cmd.comando_id)
    return cmd.status === 'ENVIADO' && final ? { ...cmd, status: final } : cmd
  }, [])

  // Rola para a última mensagem
  useEffect(() => {
    fimRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [itens, comando, aviso, revelando, encerrada])

  // Relógio para o contador de inatividade
  useEffect(() => {
    if (!sessaoId || encerrada) return
    const t = setInterval(() => setAgora(Date.now()), 1000)
    return () => clearInterval(t)
  }, [sessaoId, encerrada])

  // Mostra as mensagens do Argus uma de cada vez (com "digitando" entre elas)
  // e só depois os botões
  const aplicarResposta = useCallback((r: RespostaArgus) => {
    const novas = r.mensagens ?? []
    if (novas.length) setRevelando((n) => n + novas.length)
    // Comando enviado: trava a conversa já, sem esperar as mensagens aparecerem
    if (r.comando) {
      const cmd = resolverComando(r.comando)
      definirComando(cmd)
      setEsperandoDesde(cmd.status === 'ENVIADO' ? Date.now() : null)
    }
    novas.forEach((m, idx) => {
      const t = window.setTimeout(() => {
        setItens((atual) =>
          atual.some((i) => i.key === m.id) ? atual : [...atual, { key: m.id, origem: 'ARGUS', texto: m.texto, horario: agoraMs() }],
        )
        setRevelando((n) => Math.max(0, n - 1))
      }, 250 + idx * INTERVALO_REVELAR_MS)
      timersRef.current.push(t)
    })
    const tFim = window.setTimeout(() => {
      // O resultado desse comando já chegou: os botões certos são os do resultado
      if (r.comando && finalizadosRef.current.has(r.comando.comando_id)) return
      setOpcoes(r.opcoes ?? [])
      setAguardando(r.aguardando ?? null)
    }, novas.length ? 250 + (novas.length - 1) * INTERVALO_REVELAR_MS + 200 : 0)
    timersRef.current.push(tFim)
  }, [definirComando, resolverComando])

  // Busca o histórico: mensagens novas (webhook), resultado do comando e se a sessão acabou
  const atualizarHistorico = useCallback(
    async (id: string, primeiraCarga = false) => {
      try {
        const res = await fetch(`/api/argus/historico?sessao_id=${encodeURIComponent(id)}`, { cache: 'no-store' })
        if (!res.ok) return
        const h = await res.json()
        // Resposta de uma sessão que a tela já não mostra (trocou de sessão): ignora
        if (sessaoIdRef.current !== id) return
        setExpiraEm(Number(h.expira_em ?? 0))
        if (h.placa) setPlacaSessao(h.placa)

        const msgs: MensagemHist[] = h.mensagens ?? []
        setItens((atual) => {
          const ids = new Set(atual.map((i) => i.key))
          const novas = msgs
            .filter((m) => m.message_id && !ids.has(m.message_id) && m.texto)
            .map((m) => ({
              key: m.message_id,
              origem: (m.origem === 'OPERADOR' ? 'OPERADOR' : 'ARGUS') as Item['origem'],
              texto: m.texto,
              horario: m.horario || undefined,
            }))
          return novas.length ? [...atual, ...novas] : atual
        })

        // Último resultado gravado (resposta do Argus ou resultado do webhook)
        const r = (h.ultimo_resultado ?? null) as RespostaArgus | null
        if (r) {
          // Comando terminou: guarda o status final (vale mesmo se a tela ainda não conhece o comando)
          if (r.comando && r.comando.status !== 'ENVIADO') {
            finalizadosRef.current.set(r.comando.comando_id, r.comando.status)
          }
          const atual = comandoRef.current
          if (atual) {
            const resolvido = resolverComando(atual)
            if (resolvido !== atual) definirComando(resolvido)
          } else if (primeiraCarga && r.comando) {
            // Retomou a sessão: mostra o estado do último comando (sem travar)
            definirComando(resolverComando(r.comando))
          }

          // Botões: só de um resultado novo, e nunca de um comando antigo
          const ur = JSON.stringify(r)
          if (ur !== ultimoResultadoRef.current) {
            ultimoResultadoRef.current = ur
            const doComandoAtual = !r.comando || !atual || r.comando.comando_id === atual.comando_id
            if (r.opcoes && (doComandoAtual || primeiraCarga)) setOpcoes(r.opcoes)
          }
        }

        if (h.encerrada) setEncerrada({ motivo: String(h.motivo || 'INATIVIDADE') })
      } catch {
        // tenta de novo no próximo ciclo
      }
    },
    [definirComando, resolverComando],
  )

  // Consulta periódica enquanto a sessão está aberta
  useEffect(() => {
    if (!sessaoId || encerrada) return
    const intervalo = comando?.status === 'ENVIADO' ? POLL_RAPIDO_MS : POLL_NORMAL_MS
    const t = setInterval(() => atualizarHistorico(sessaoId), intervalo)
    return () => clearInterval(t)
  }, [sessaoId, encerrada, comando?.status, atualizarHistorico])

  // Passou dos 10 min pelo relógio: confirma no servidor
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (sessaoId && !encerrada && expiraEm && agora > expiraEm + 2000) atualizarHistorico(sessaoId)
  }, [agora, expiraEm, sessaoId, encerrada, atualizarHistorico])

  // Última sessão do operador: busca ao abrir a tela e sempre que a conversa acaba
  // (não busca no meio de uma abertura, para não pisar no valor que a tela acabou de definir)
  useEffect(() => {
    if ((sessaoId && !encerrada) || abrindo || voltando) return
    let cancelado = false
    buscarUltimaSessao().then((u) => {
      if (!cancelado && u !== undefined) setUltima(u)
    })
    return () => {
      cancelado = true
    }
  }, [sessaoId, encerrada, abrindo, voltando])

  function limparConversa() {
    timersRef.current.forEach((t) => clearTimeout(t))
    timersRef.current = []
    setRevelando(0)
    setItens([])
    setOpcoes([])
    definirComando(null)
    setEsperandoDesde(null)
    setAguardando(null)
    setAviso(null)
    setEncerrada(null)
    setExpiraEm(0)
    ultimoResultadoRef.current = ''
    finalizadosRef.current.clear()
    audioUrlsRef.current.forEach((u) => URL.revokeObjectURL(u))
    audioUrlsRef.current.length = 0
  }

  // Troca a sessão mostrada (estado + cópia usada para ignorar respostas atrasadas)
  function trocarSessao(id: string | null) {
    sessaoIdRef.current = id
    setSessaoId(id)
  }

  async function iniciar(placaEscolhida?: string) {
    const p = normalizarPlaca(placaEscolhida ?? placa)
    if (p.length !== 7) {
      setErroAbrir('Digite a placa completa (7 caracteres).')
      return
    }
    if (!operador.current.nome) {
      setErroAbrir('Não foi possível identificar o operador. Saia e entre de novo.')
      return
    }
    setAbrindo(true)
    setErroAbrir(null)
    pararGravacao(true)
    trocarSessao(null)
    limparConversa()
    try {
      const res = await fetchComAviso(
        '/api/argus/sessao',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ acao: 'abrir', placa: p, ...operador.current }),
        },
        setLento,
      )
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setErroAbrir(data?.erro ?? 'Não foi possível iniciar a conversa.')
        return
      }
      trocarSessao(data.sessao_id)
      setPlacaSessao(p)
      setExpiraEm(daquiADezMinutos())
      if (data.retomada) {
        await atualizarHistorico(data.sessao_id, true)
      } else if (data.resposta) {
        aplicarResposta(data.resposta)
      }
      if (data.erro) setAviso(data.erro)
    } catch {
      setErroAbrir(MSG_LENTO)
    } finally {
      setAbrindo(false)
    }
  }

  // Botão da última sessão. Ainda aberta: volta para ela. Encerrada: só visualizar.
  async function verUltima() {
    if (!ultima || voltando || abrindo || enviando || encerrando) return
    let alvo = ultima
    if (alvo.aberta) {
      // Confere de novo: pode ter fechado por inatividade desde que a tela buscou
      const u = await buscarUltimaSessao()
      if (u && u.sessao_id === alvo.sessao_id) {
        alvo = u
        setUltima(u)
      }
    }
    if (alvo.aberta) {
      if (aberta && !window.confirm(`Encerrar a conversa da placa ${placaSessao} e voltar para a placa ${alvo.placa}?`)) return
      novaSessaoComPlaca(alvo.placa)
      return
    }
    const id = alvo.sessao_id
    vendoIdRef.current = id
    setVendo(alvo)
    setVendoMsgs(null)
    setVendoResumo('')
    setVendoErro(null)
    try {
      const res = await fetch(`/api/argus/historico?sessao_id=${encodeURIComponent(id)}`, { cache: 'no-store' })
      const h = await res.json().catch(() => ({}))
      if (vendoIdRef.current !== id) return // abriu outra enquanto carregava
      if (!res.ok) {
        setVendoErro(h?.erro ?? 'Não foi possível carregar a sessão.')
        return
      }
      setVendoMsgs((h.mensagens ?? []).filter((m: MensagemHist) => m.texto))
      setVendoResumo(String(h.resumo ?? ''))
    } catch {
      if (vendoIdRef.current === id) setVendoErro(MSG_LENTO)
    }
  }

  // Volta para a sessão ainda aberta do operador (o servidor devolve a aberta da placa).
  // No meio de outra conversa, encerra a atual antes.
  async function novaSessaoComPlaca(placaNova: string) {
    if (voltando || abrindo) return
    // Valida antes de encerrar a conversa atual (o iniciar valida de novo)
    if (normalizarPlaca(placaNova).length !== 7 || !operador.current.nome) {
      setAviso('Não foi possível identificar o operador. Saia e entre de novo.')
      return
    }
    setVoltando(true)
    setAviso(null)
    const atual = aberta && sessaoId ? { sessao_id: sessaoId, placa: placaSessao } : null
    try {
      if (atual) {
        const erro = await encerrarNoServidor(atual.sessao_id)
        if (erro) {
          setAviso(erro)
          return
        }
        // A conversa que estava aberta vira a "última sessão"
        setUltima({ ...atual, aberta: false, motivo: 'MANUAL', encerrada_em: agoraMs() })
      }
      setPlaca(placaNova)
      await iniciar(placaNova)
    } catch {
      setAviso(MSG_LENTO)
    } finally {
      setVoltando(false)
    }
  }

  async function enviar(item: Item) {
    if (!sessaoId || !item.reenvio) return
    const idEnvio = sessaoId
    setEnviando(true)
    setAviso(null)
    // Nova mensagem depois dos 2 min: some o aviso de resultado atrasado
    // (o comando continua guardado: se o resultado chegar, ainda aparece)
    setEsperandoDesde(null)
    setItens((atual) => atual.map((i) => (i.key === item.key ? { ...i, estado: 'enviando' } : i)))
    try {
      const res = await fetchComAviso(
        '/api/argus/mensagem',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessao_id: sessaoId, message_id: item.key, ...operador.current, ...item.reenvio }),
        },
        setLento,
      )
      const data = await res.json().catch(() => ({}))
      // A tela já trocou de sessão enquanto esperava o Argus: não mistura
      if (sessaoIdRef.current !== idEnvio) return

      if (res.status === 410 || data?.encerrada) {
        setItens((atual) => atual.map((i) => (i.key === item.key ? { ...i, estado: 'falhou' } : i)))
        setEncerrada({ motivo: 'INATIVIDADE' })
        return
      }
      if (!res.ok || data?.erro) {
        setItens((atual) => atual.map((i) => (i.key === item.key ? { ...i, estado: 'falhou' } : i)))
        setAviso(data?.erro ?? 'Não foi possível enviar. Tente novamente.')
        return
      }

      const r: RespostaArgus = data.resposta ?? {}
      setItens((atual) =>
        atual.map((i) =>
          i.key === item.key ? { ...i, estado: undefined, transcricao: r.transcricao ?? i.transcricao } : i,
        ),
      )
      aplicarResposta(r)
      setExpiraEm(daquiADezMinutos())
    } catch {
      if (sessaoIdRef.current !== idEnvio) return
      setItens((atual) => atual.map((i) => (i.key === item.key ? { ...i, estado: 'falhou' } : i)))
      setAviso(MSG_LENTO)
    } finally {
      setEnviando(false)
    }
  }

  function adicionarEEnviar(item: Item) {
    setItens((atual) => [...atual, item])
    enviar(item)
  }

  function enviarTexto() {
    const t = texto.trim()
    if (!t || bloqueado) return
    setTexto('')
    requestAnimationFrame(() => {
      if (textareaRef.current) textareaRef.current.style.height = 'auto'
    })
    adicionarEEnviar({ key: novoMessageId(), origem: 'OPERADOR', texto: t, horario: agoraMs(), reenvio: { tipo: 'texto', texto: t } })
  }

  function clicarOpcao(o: Opcao) {
    if (bloqueado) return
    adicionarEEnviar({ key: novoMessageId(), origem: 'OPERADOR', texto: o.rotulo, horario: agoraMs(), reenvio: { tipo: 'opcao', opcao: o.id, rotulo: o.rotulo } })
  }

  async function comecarGravacao() {
    const mime = escolherMimeAudio()
    if (!mime || !navigator.mediaDevices?.getUserMedia) {
      setAviso('Este navegador não grava áudio. Use o campo de texto.')
      return
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const rec = new MediaRecorder(stream, { mimeType: mime, audioBitsPerSecond: 32000 })
      chunksRef.current = []
      cancelarGravacaoRef.current = false
      rec.ondataavailable = (e) => e.data.size && chunksRef.current.push(e.data)
      rec.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop())
        setGravando(false)
        if (cancelarGravacaoRef.current) return
        const blob = new Blob(chunksRef.current, { type: mime })
        if (!blob.size) return
        if (blob.size > LIMITE_AUDIO_BYTES) {
          setAviso('Áudio muito grande. Grave um áudio mais curto.')
          return
        }
        const base64 = await blobParaBase64(blob)
        const audioUrl = URL.createObjectURL(blob)
        audioUrlsRef.current.push(audioUrl)
        adicionarEEnviar({
          key: novoMessageId(),
          origem: 'OPERADOR',
          texto: '[áudio]',
          horario: agoraMs(),
          audioUrl,
          reenvio: { tipo: 'audio', audio: { mime, base64 } },
        })
      }
      recorderRef.current = rec
      rec.start()
      setSegundosGravados(0)
      setGravando(true)
    } catch {
      setAviso('Não foi possível usar o microfone. Verifique a permissão do navegador.')
    }
  }

  function pararGravacao(cancelar = false) {
    cancelarGravacaoRef.current = cancelar
    if (recorderRef.current?.state === 'recording') recorderRef.current.stop()
  }

  // Contador da gravação e limite de 2 minutos
  useEffect(() => {
    if (!gravando) return
    const t = setInterval(() => {
      setSegundosGravados((s) => {
        if (s + 1 >= LIMITE_AUDIO_S) pararGravacao()
        return s + 1
      })
    }, 1000)
    return () => clearInterval(t)
  }, [gravando])

  // Encerra a sessão no servidor. Devolve null se deu certo, ou a mensagem de erro.
  async function encerrarNoServidor(id: string): Promise<string | null> {
    const res = await fetchComAviso(
      '/api/argus/sessao',
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ acao: 'encerrar', sessao_id: id }) },
      setLento,
    )
    const data = await res.json().catch(() => ({}))
    // Só conta como encerrada se o servidor confirmou
    if (!res.ok || data.status !== 'ENCERRADA') return data.erro || 'Não consegui encerrar a sessão. Tente de novo.'
    return null
  }

  async function encerrar() {
    if (!sessaoId) return
    setEncerrando(true)
    try {
      const erro = await encerrarNoServidor(sessaoId)
      if (erro) {
        setAviso(erro)
        return
      }
      setEncerrada({ motivo: 'MANUAL' })
    } catch {
      setAviso(MSG_LENTO)
    } finally {
      setEncerrando(false)
    }
  }

  function novaConversa() {
    pararGravacao(true)
    trocarSessao(null)
    limparConversa()
  }

  const aberta = !!sessaoId && !encerrada
  const restante = expiraEm ? expiraEm - agora : 0
  // Comando ENVIADO há menos de 2 min: conversa travada até o resultado chegar
  const fimEspera = comando?.status === 'ENVIADO' && esperandoDesde ? esperandoDesde + LIMITE_ESPERA_RESULTADO_MS : 0
  const aguardandoResultado = aberta && fimEspera > 0 && agora < fimEspera
  // Passou dos 2 min sem resultado: destrava e avisa
  const resultadoAtrasado = aberta && fimEspera > 0 && agora >= fimEspera
  const bloqueado = enviando || aguardandoResultado
  const digitando = aberta && (enviando || revelando > 0)
  const quaseExpirando = restante > 0 && restante <= ALERTA_INATIVIDADE_MS

  function ajustarAltura() {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 128)}px`
  }

  // Última sessão do operador: placa, horário, motivo e botão para ver (encerrada, só leitura) ou voltar (ainda aberta).
  // Aparece também durante a conversa.
  const chipUltima =
    ultima && ultima.sessao_id !== sessaoId ? (
      <div className="flex items-center gap-2 sm:gap-3 rounded-xl border border-[#E2E4F0] bg-[#F8F9FD] pl-2 sm:pl-3 pr-1 py-1 animate-in fade-in slide-in-from-top-2 duration-300">
        <div className="hidden md:block text-right leading-tight">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Última sessão</p>
          <p className="text-xs font-medium text-[#1B2043]">
            {ultima.aberta ? 'Em andamento' : `${textoMotivo(ultima.motivo)} · ${fmtQuando(ultima.encerrada_em)}`}
          </p>
        </div>
        <PlacaVisual placa={ultima.placa} />
        <button
          onClick={verUltima}
          disabled={voltando || abrindo || enviando || encerrando}
          title={ultima.aberta ? 'Voltar para a sessão' : 'Ver as mensagens da sessão (só leitura)'}
          className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-semibold text-white bg-[#3B82F6] hover:bg-[#2563EB] active:scale-95 disabled:opacity-50 transition-all"
        >
          {voltando ? <Loader2 className="w-4 h-4 animate-spin" /> : ultima.aberta ? <RotateCcw className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
          <span className="hidden sm:inline">{ultima.aberta ? 'Voltar' : 'Ver'}</span>
        </button>
      </div>
    ) : undefined

  return (
    <div className="flex flex-col h-[calc(100dvh-8rem)] lg:h-dvh">
      <style>{CSS_ARGUS}</style>
      {/* Última sessão encerrada: só leitura */}
      <Dialog open={!!vendo} onOpenChange={(o) => !o && setVendo(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-3">
              Última sessão {vendo && <PlacaVisual placa={vendo.placa} />}
            </DialogTitle>
            {vendo && (
              <DialogDescription className="text-xs">
                {textoMotivo(vendo.motivo)} · {fmtQuando(vendo.encerrada_em)} · só leitura
              </DialogDescription>
            )}
          </DialogHeader>
          <div className="max-h-[60dvh] overflow-y-auto space-y-2 rounded-xl bg-[#F5F7FF] p-3">
            {vendoErro ? (
              <p className="text-sm text-red-600">{vendoErro}</p>
            ) : vendoMsgs === null ? (
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="w-4 h-4 animate-spin" /> Carregando…
              </p>
            ) : vendoMsgs.length ? (
              vendoMsgs.map((m) => (
                <div key={m.message_id} className={`flex ${m.origem === 'OPERADOR' ? 'justify-end' : 'justify-start'}`}>
                  <div
                    className={`max-w-[85%] rounded-2xl px-3 py-2 text-sm ${
                      m.origem === 'OPERADOR' ? 'bg-[#3B82F6] text-white' : 'bg-white border border-[#E2E4F0] text-[#1B2043]'
                    }`}
                  >
                    <TextoComLinks texto={m.texto} />
                    <p className={`mt-1 text-[10px] ${m.origem === 'OPERADOR' ? 'text-white/70' : 'text-muted-foreground'}`}>
                      {fmtHora(m.horario)}
                    </p>
                  </div>
                </div>
              ))
            ) : vendoResumo ? (
              <pre className="whitespace-pre-wrap font-sans text-xs text-[#1B2043]">{vendoResumo}</pre>
            ) : (
              <p className="text-sm text-muted-foreground">Sem mensagens guardadas.</p>
            )}
          </div>
        </DialogContent>
      </Dialog>
      <PageHeader
        title="Argus"
        description={sessaoId ? `Conversa sobre a placa ${placaSessao}` : 'Converse com o Argus sobre uma placa'}
        icon={<Bot className="w-5 h-5 text-white" />}
        actions={
          aberta ? (
            <>
              {/* No celular não cabe junto com o Encerrar: a última sessão some durante a conversa */}
              {chipUltima && <div className="hidden sm:flex">{chipUltima}</div>}
              <button
                onClick={encerrar}
                disabled={encerrando}
                className="flex items-center gap-2 px-3 py-2 rounded-xl text-sm font-medium bg-red-600 text-white hover:bg-red-700 active:scale-95 disabled:opacity-50 transition-all"
              >
                {encerrando ? <Loader2 className="w-4 h-4 animate-spin" /> : <LogOut className="w-4 h-4" />}
                <span className="hidden sm:inline">Encerrar sessão</span>
                <span className="sm:hidden">Encerrar</span>
              </button>
            </>
          ) : (
            chipUltima
          )
        }
      />

      {!sessaoId ? (
        // Tela inicial: placa + iniciar
        <div className="flex-1 overflow-y-auto px-4 sm:px-8 py-8 bg-linear-to-b from-[#F5F7FF] to-[#EAEFFA] flex items-start sm:items-center justify-center">
          <div className="w-full max-w-md rounded-3xl bg-white border border-[#E2E4F0] p-6 sm:p-8 shadow-[0_12px_40px_rgba(27,32,67,0.10)] animate-in fade-in zoom-in-95 slide-in-from-bottom-4 duration-500">
            <div className="flex flex-col items-center text-center">
              <span className="relative flex items-center justify-center">
                <span className="absolute w-20 h-20 rounded-full bg-[#3B82F6]/20 animate-ping [animation-duration:2.5s]" />
                <span
                  className="relative w-20 h-20 rounded-full bg-linear-to-br from-[#3B82F6] to-[#1B2043] text-white flex items-center justify-center shadow-lg"
                  style={{ animation: 'argus-respira 3s ease-in-out infinite' }}
                >
                  <Bot className="w-10 h-10" />
                </span>
              </span>
              <h2 className="mt-5 text-xl font-bold tracking-tight">Converse com o Argus</h2>
              <p className="mt-1 text-sm text-muted-foreground">Digite a placa da moto para começar.</p>
            </div>

            <label className="mt-6 block">
              <span className="sr-only">Placa</span>
              <span className="block overflow-hidden rounded-xl border-2 border-[#1B2043] bg-white shadow-sm focus-within:ring-4 focus-within:ring-[#3B82F6]/25 transition-shadow">
                <span className="block bg-[#2563EB] text-white text-[10px] font-bold tracking-[0.3em] text-center py-1">BRASIL</span>
                <input
                  value={placa}
                  onChange={(e) => setPlaca(normalizarPlaca(e.target.value))}
                  onKeyDown={(e) => e.key === 'Enter' && iniciar()}
                  placeholder="ABC1D23"
                  autoFocus
                  className="w-full px-4 py-3 text-center text-3xl font-mono font-extrabold tracking-[0.25em] uppercase text-[#1B2043] placeholder:text-[#C5C8E4] focus:outline-none"
                />
              </span>
            </label>

            <button
              onClick={() => iniciar()}
              disabled={abrindo || placa.length !== 7}
              className="mt-5 w-full flex items-center justify-center gap-2 px-4 py-3.5 rounded-xl font-semibold text-white bg-linear-to-r from-[#3B82F6] to-[#2563EB] shadow-[0_6px_18px_rgba(59,130,246,0.35)] hover:shadow-[0_8px_24px_rgba(59,130,246,0.45)] hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.98] disabled:opacity-50 disabled:shadow-none disabled:translate-y-0 transition-all"
            >
              {abrindo ? <Loader2 className="w-5 h-5 animate-spin" /> : <Sparkles className="w-5 h-5" />}
              {abrindo ? 'Abrindo conversa…' : 'Iniciar conversa com Argus'}
            </button>
            {lento && abrindo && (
              <p className="mt-3 flex items-center justify-center gap-1.5 text-sm text-amber-700 animate-in fade-in duration-300">
                <Clock className="w-4 h-4" /> {MSG_LENTO}
              </p>
            )}
            {erroAbrir && (
              <div className="mt-4 rounded-xl bg-amber-50 border border-amber-300 px-4 py-3 text-sm font-medium text-amber-900 animate-in fade-in slide-in-from-top-2 duration-300">
                {erroAbrir}
              </div>
            )}
          </div>
        </div>
      ) : (
        <>
          {/* Faixa da sessão: placa, situação e contador de inatividade */}
          <div className="flex items-center gap-3 px-4 sm:px-8 py-2 bg-white/90 backdrop-blur border-b border-[#E2E4F0] animate-in fade-in slide-in-from-top-2 duration-300">
            <PlacaVisual placa={placaSessao} />
            <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <span className="relative flex w-2 h-2">
                {aberta && <span className="absolute inline-flex w-full h-full rounded-full bg-emerald-400 opacity-75 animate-ping" />}
                <span className={`relative inline-flex w-2 h-2 rounded-full ${aberta ? 'bg-emerald-500' : 'bg-slate-400'}`} />
              </span>
              {aberta ? 'Sessão ativa' : 'Sessão encerrada'}
            </span>
            {aberta && restante > 0 && (
              <span
                title="A sessão encerra sozinha sem interação"
                className={`ml-auto flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold tabular-nums transition-colors duration-500 ${
                  quaseExpirando ? 'bg-amber-100 text-amber-800 ring-1 ring-amber-300 animate-pulse' : 'bg-[#EEF2FF] text-[#1B2043]'
                }`}
              >
                <Clock className="w-3.5 h-3.5" /> {fmtTempo(restante)}
              </span>
            )}
          </div>

          {/* Conversa */}
          <div className="flex-1 overflow-y-auto px-3 sm:px-8 py-5 space-y-3 bg-linear-to-b from-[#F5F7FF] to-[#EAEFFA] scroll-smooth">
            {itens.length === 0 && !digitando && !aviso && !encerrada && (
              <div className="flex flex-col items-center justify-center text-center py-10 text-muted-foreground animate-in fade-in duration-700">
                <Sparkles className="w-8 h-8 text-[#3B82F6]/60" />
                <p className="mt-2 text-sm">Diga ao Argus o que precisa sobre a placa {placaSessao}.</p>
              </div>
            )}

            {itens.map((i) => {
              const doOperador = i.origem === 'OPERADOR'
              return (
                <div
                  key={i.key}
                  className={`flex items-end gap-2 animate-in fade-in duration-300 ${
                    doOperador ? 'justify-end slide-in-from-right-4' : 'justify-start slide-in-from-left-4'
                  }`}
                >
                  {!doOperador && <AvatarArgus />}
                  <div
                    className={`max-w-[82%] sm:max-w-[68%] rounded-2xl px-4 py-2.5 text-sm transition-opacity ${
                      doOperador
                        ? 'bg-linear-to-br from-[#3B82F6] to-[#2563EB] text-white rounded-br-md shadow-[0_4px_14px_rgba(59,130,246,0.30)]'
                        : 'bg-white border border-[#E2E4F0] rounded-bl-md shadow-[0_2px_10px_rgba(27,32,67,0.06)]'
                    } ${i.estado === 'enviando' ? 'opacity-70' : ''} ${i.estado === 'falhou' ? 'ring-2 ring-red-400' : ''}`}
                  >
                    {i.audioUrl ? (
                      <div className="space-y-1.5">
                        <audio controls src={i.audioUrl} className="max-w-full h-9" />
                        {i.transcricao && (
                          <p className="text-xs opacity-90 italic animate-in fade-in duration-500">“{i.transcricao}”</p>
                        )}
                      </div>
                    ) : (
                      <TextoComLinks texto={i.texto} />
                    )}
                    <div className={`mt-1 flex items-center justify-end gap-1 text-[10px] ${doOperador ? 'text-white/75' : 'text-muted-foreground'}`}>
                      {i.estado === 'enviando' && <Loader2 className="w-3 h-3 animate-spin" />}
                      <span>{fmtHora(i.horario)}</span>
                    </div>
                    {i.estado === 'falhou' && aberta && (
                      <button
                        onClick={() => enviar(i)}
                        disabled={bloqueado}
                        className="mt-1 flex items-center gap-1 text-[11px] font-semibold underline hover:no-underline"
                      >
                        <RotateCcw className="w-3 h-3" /> não enviada — tentar de novo
                      </button>
                    )}
                  </div>
                </div>
              )
            })}

            {digitando && <Digitando />}

            {aguardandoResultado && revelando === 0 && (
              <div className="flex items-center gap-2 ml-10 text-sm text-[#1B2043] bg-white border border-[#C7D2FE] rounded-full pl-2 pr-4 py-1.5 w-fit shadow-sm animate-in fade-in slide-in-from-bottom-2 duration-300">
                <span className="relative flex w-6 h-6 items-center justify-center">
                  <span className="absolute w-6 h-6 rounded-full bg-[#3B82F6]/25 animate-ping" />
                  <Loader2 className="relative w-4 h-4 animate-spin text-[#3B82F6]" />
                </span>
                Aguardando resultado…
                <span className="tabular-nums text-muted-foreground">{fmtTempo(fimEspera - agora)}</span>
              </div>
            )}
            {resultadoAtrasado && (
              <div className="flex items-start gap-2 ml-10 text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-2xl px-4 py-2 w-fit max-w-full animate-in fade-in slide-in-from-bottom-2 duration-300">
                <Clock className="w-4 h-4 shrink-0 mt-0.5" />
                <span>O resultado não chegou em 2 minutos. Você já pode continuar; se ele chegar, aparece aqui.</span>
              </div>
            )}
            {lento && (
              <div className="flex items-center gap-2 mx-auto text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-full px-4 py-2 w-fit animate-in fade-in slide-in-from-bottom-2 duration-300">
                <Clock className="w-4 h-4" /> {MSG_LENTO}
              </div>
            )}
            {aviso && (
              <div className="flex items-start gap-2 mx-auto text-sm text-red-800 bg-red-50 border border-red-200 rounded-2xl px-4 py-2.5 w-fit max-w-full animate-in fade-in zoom-in-95 duration-300">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span className="flex-1">{aviso}</span>
                <button onClick={() => setAviso(null)} title="Fechar aviso" className="shrink-0 opacity-60 hover:opacity-100">
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}
            {encerrada && (
              <div className="mx-auto max-w-sm rounded-2xl bg-linear-to-br from-[#1B2043] to-[#262B59] text-white px-5 py-4 text-sm text-center shadow-[0_10px_30px_rgba(27,32,67,0.30)] animate-in fade-in zoom-in-95 slide-in-from-bottom-4 duration-500">
                <p className="font-semibold text-base">
                  {encerrada.motivo === 'MANUAL' ? 'Sessão encerrada' : 'Sessão encerrada por inatividade'}
                </p>
                <p className="mt-1 text-white/70 text-xs">
                  {encerrada.motivo === 'MANUAL' ? 'O resumo da conversa foi guardado.' : '10 minutos sem interação. O resumo da conversa foi guardado.'}
                </p>
                <button
                  onClick={novaConversa}
                  className="mt-3 inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#3B82F6] font-medium hover:bg-[#2563EB] hover:-translate-y-0.5 active:scale-95 transition-all"
                >
                  <Play className="w-4 h-4" /> Nova conversa
                </button>
              </div>
            )}
            <div ref={fimRef} />
          </div>

          {/* Botões do Argus + campo de envio */}
          {aberta && (
            <div className="border-t border-[#E2E4F0] bg-white px-3 sm:px-8 py-3 space-y-3 shadow-[0_-4px_16px_rgba(27,32,67,0.04)]">
              {opcoes.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {opcoes.map((o, idx) => (
                    <button
                      key={o.id}
                      onClick={() => clicarOpcao(o)}
                      disabled={bloqueado}
                      style={{ animationDelay: `${idx * 70}ms` }}
                      className={`px-4 py-2 rounded-full text-sm font-medium border shadow-sm animate-in fade-in zoom-in-90 slide-in-from-bottom-2 fill-mode-both duration-300 hover:-translate-y-0.5 hover:shadow-md active:translate-y-0 active:scale-95 transition-all disabled:opacity-50 disabled:hover:translate-y-0 ${
                        aguardando
                          ? 'border-[#3B82F6] bg-[#EEF2FF] text-[#1B2043] hover:bg-[#E0E7FF]'
                          : 'border-[#D5D8EA] bg-white text-[#1B2043] hover:border-[#3B82F6] hover:bg-[#F5F7FF]'
                      }`}
                    >
                      {o.rotulo}
                    </button>
                  ))}
                </div>
              )}

              {gravando ? (
                <div className="flex items-center gap-3 rounded-2xl bg-red-50 border border-red-200 px-3 py-2 animate-in fade-in zoom-in-95 duration-200">
                  <span className="relative flex w-9 h-9 items-center justify-center">
                    <span className="absolute w-9 h-9 rounded-full bg-red-400/40 animate-ping" />
                    <span className="relative w-9 h-9 rounded-full bg-red-600 text-white flex items-center justify-center">
                      <Mic className="w-4 h-4" />
                    </span>
                  </span>
                  <span className="flex items-center gap-[3px] h-6" aria-hidden>
                    {Array.from({ length: 14 }).map((_, k) => (
                      <span
                        key={k}
                        className="w-[3px] h-6 rounded-full bg-red-500 origin-center"
                        style={{ animation: `argus-onda ${0.8 + (k % 4) * 0.15}s ease-in-out ${k * 0.07}s infinite` }}
                      />
                    ))}
                  </span>
                  <span className="text-sm font-semibold text-red-700 tabular-nums">
                    {fmtTempo(segundosGravados * 1000)} <span className="font-normal text-red-500">/ 2:00</span>
                  </span>
                  <div className="ml-auto flex gap-2">
                    <button
                      onClick={() => pararGravacao(true)}
                      title="Cancelar gravação"
                      className="p-2 sm:px-3 sm:py-2 rounded-xl text-sm border border-red-200 bg-white text-red-700 hover:bg-red-100 active:scale-95 transition-all"
                    >
                      <X className="w-4 h-4 sm:hidden" />
                      <span className="hidden sm:inline">Cancelar</span>
                    </button>
                    <button
                      onClick={() => pararGravacao()}
                      className="flex items-center gap-2 px-3 py-2 rounded-xl text-sm font-semibold bg-[#3B82F6] text-white hover:bg-[#2563EB] active:scale-95 transition-all"
                    >
                      <Square className="w-4 h-4" />
                      <span className="hidden sm:inline">Parar e enviar</span>
                      <span className="sm:hidden">Enviar</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex items-end gap-2">
                  <textarea
                    ref={textareaRef}
                    value={texto}
                    onChange={(e) => {
                      setTexto(e.target.value.slice(0, LIMITE_TEXTO))
                      ajustarAltura()
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault()
                        enviarTexto()
                      }
                    }}
                    rows={1}
                    disabled={aguardandoResultado}
                    placeholder={aguardandoResultado ? 'Aguardando o resultado do comando…' : 'Escreva para o Argus…'}
                    className="flex-1 resize-none max-h-32 px-4 py-2.5 rounded-2xl border border-[#D5D8EA] bg-[#F8F9FD] text-sm focus:outline-none focus:bg-white focus:border-[#3B82F6] focus:ring-4 focus:ring-[#3B82F6]/15 disabled:opacity-60 disabled:cursor-not-allowed transition-all"
                  />
                  <button
                    onClick={comecarGravacao}
                    disabled={bloqueado}
                    title="Gravar áudio"
                    className="p-2.5 rounded-2xl border border-[#D5D8EA] text-[#1B2043] bg-white hover:bg-[#F5F7FF] hover:border-[#3B82F6] hover:text-[#3B82F6] active:scale-90 disabled:opacity-50 transition-all"
                  >
                    <Mic className="w-5 h-5" />
                  </button>
                  <button
                    onClick={enviarTexto}
                    disabled={bloqueado || !texto.trim()}
                    title="Enviar"
                    className={`p-2.5 rounded-2xl text-white transition-all active:scale-90 disabled:opacity-40 ${
                      texto.trim() && !bloqueado
                        ? 'bg-linear-to-br from-[#3B82F6] to-[#2563EB] shadow-[0_4px_14px_rgba(59,130,246,0.40)] scale-105'
                        : 'bg-[#94A3B8]'
                    }`}
                  >
                    {enviando ? <Loader2 className="w-5 h-5 animate-spin" /> : <Send className={`w-5 h-5 transition-transform ${texto.trim() ? 'translate-x-0.5 -translate-y-0.5' : ''}`} />}
                  </button>
                </div>
              )}

              {texto.length > 0 && !gravando && (
                <div className={`text-right text-[11px] animate-in fade-in duration-200 ${texto.length > LIMITE_TEXTO - 100 ? 'text-amber-700' : 'text-muted-foreground'}`}>
                  {texto.length}/{LIMITE_TEXTO}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  )
}

export default function ArgusPage() {
  return (
    <Suspense fallback={<div className="p-8 text-sm text-muted-foreground">Carregando…</div>}>
      <ArgusConteudo />
    </Suspense>
  )
}
