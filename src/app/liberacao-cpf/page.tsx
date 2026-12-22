'use client'

import { Suspense, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import {
  Camera,
  CheckCircle2,
  KeyRound,
  Loader2,
  MapPin,
  RotateCcw,
  Search,
  X,
  XCircle,
} from 'lucide-react'
import { PageHeader } from '@/components/layout/page-header'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import { PlacaCameraPicker } from '@/components/placa-camera-picker'
import { format } from 'date-fns'
import { ptBR } from 'date-fns/locale'
import { MSG_POSICAO_DESATUALIZADA, posicaoDesatualizada, posicaoValida, type LocalizacaoRastreador } from '@/lib/rastreador'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function chamarBubble(endpoint: string, body: Record<string, unknown>): Promise<any> {
  const res = await fetch('/api/bubble', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ endpoint, body }),
  })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.json()
}

const USUARIO_LOGADO = 'Operador Teste'

type Registro = Record<string, unknown>

type ResultadoLiberacao = {
  contrato: Registro | null
  parcelas: Registro[]
  vistorias: Registro[]
  fast_entrega: Registro[]
  indicacao: Registro[]
}

type Validacao = {
  podeLiberar: boolean
  carregando: boolean
  motivos: string[]
}

// 'desatualizado' = principal ou backup devolveu posição com mais de 4h
type StatusRastreador = 'testando' | 'ok' | 'falhou' | 'desatualizado'

// OS de manutenção em aberto na ModoTrack: 'aberta' trava; 'falhou' (ModoTrack
// não respondeu) só avisa
type StatusOrdem = 'testando' | 'sem_os' | 'aberta' | 'falhou'

async function consultarOrdemManutencao(placa: string): Promise<StatusOrdem> {
  try {
    const res = await fetch('/api/modotrack-verificar-placa', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ placa }),
      signal: AbortSignal.timeout(25000),
    })
    const data = await res.json()
    if (data?.ordemAberta) return 'aberta'
    return data?.ordemConsultada ? 'sem_os' : 'falhou'
  } catch {
    return 'falhou'
  }
}

// Mesmas regras da operacional_consulta_de_veiculo-v2 do Bubble, mais a trava de OS da ModoTrack
function validarLiberacao(r: ResultadoLiberacao, rastreador: StatusRastreador, ordem: StatusOrdem): Validacao {
  const motivos: string[] = []
  const agora = Date.now()

  // vencida = GERADO com vencimento até agora (a que vence hoje já trava)
  const parcelaVencida = r.parcelas.some((p) => {
    const vencimento = p['vencimento']
    return p['status'] === 'GERADO' && typeof vencimento === 'number' && vencimento <= agora
  })
  if (parcelaVencida) {
    motivos.push('Existe uma parcela vencida para este contrato.')
  }

  if (r.vistorias.length === 0 && r.fast_entrega.length === 0) {
    motivos.push('Nenhuma vistoria foi realizada nesta moto nas últimas 24 horas.')
  }

  // vale a indicação mais recente pela data — a ordem da lista do Bubble não é garantida
  const dataIndicacao = (i: Registro) => Number(i['data e hora'] ?? i['Created Date'] ?? 0)
  const ultimaIndicacao = [...r.indicacao].sort((a, b) => dataIndicacao(b) - dataIndicacao(a))[0]
  const tipoIndicacao = String(ultimaIndicacao?.['tipo'] ?? '').trim().toUpperCase()
  if (tipoIndicacao !== 'INCLUSÃO' && tipoIndicacao !== 'INCLUSAO') {
    motivos.push('Não há indicação de condutor ativa para este contrato.')
  }

  if (rastreador === 'desatualizado') {
    motivos.push(MSG_POSICAO_DESATUALIZADA + ': a última posição do principal e do backup precisa ter no máximo 4 horas.')
  }

  if (rastreador === 'falhou') {
    motivos.push('Rastreador sem comunicação: o principal e o backup precisam devolver posição (ModoTrack ou Getrak).')
  }

  if (ordem === 'aberta') {
    motivos.push('Moto com ordem de serviço de manutenção em aberto na ModoTrack.')
  }

  const carregando = rastreador === 'testando' || ordem === 'testando'
  return { podeLiberar: motivos.length === 0 && !carregando, carregando, motivos }
}

// Rastreamento trava a liberação: principal e backup precisam devolver
// posição com no máximo 4h (ModoTrack ou Getrak); a tag é só informativa
type LocRastreador = LocalizacaoRastreador

async function testarRastreador(placa: string): Promise<{ status: StatusRastreador; localizacoes: Record<string, LocRastreador> }> {
  try {
    const res = await fetch('/api/rastreador', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ placa }),
    })
    const data = await res.json()
    const localizacoes = (data?.localizacoes ?? {}) as Record<string, LocRastreador>
    const obrigatorios = [localizacoes.principal, localizacoes.backup]
    const status: StatusRastreador = obrigatorios.every((l) => posicaoValida(l))
      ? 'ok'
      : obrigatorios.some((l) => posicaoDesatualizada(l)) ? 'desatualizado' : 'falhou'
    return { status, localizacoes }
  } catch {
    return { status: 'falhou', localizacoes: {} }
  }
}

type RegistroLiberado = {
  resultado: ResultadoLiberacao
  placa: string
  cpf: string
  operador: string
  hora: string
}

function obterUsuarioBubble(): string {
  try {
    const raw = JSON.parse(localStorage.getItem('mc_user') ?? '{}')
    return raw?.user ?? ''
  } catch {
    return ''
  }
}

function obterNomeUsuario(): string {
  try {
    const raw = JSON.parse(localStorage.getItem('mc_user') ?? '{}')
    return String(raw?.Nome ?? raw?.nome ?? '')
  } catch {
    return ''
  }
}

async function consultarLiberacao(placa: string, cpf: string): Promise<ResultadoLiberacao> {
  const data = await chamarBubble('liberacao_veiculo', { placa, cpf })
  const response = data.response ?? data
  return {
    contrato: response.contrato ?? null,
    parcelas: response.parcelas ?? [],
    vistorias: response.vistorias ?? [],
    fast_entrega: response.fast_entrega ?? [],
    indicacao: response.indicao ?? [],
  }
}

async function liberarMoto(contratoId: string): Promise<void> {
  const user = obterUsuarioBubble()
  // nome vai pro "validador fast nome" do registro de liberação
  await chamarBubble('liberar_moto', { contrato: contratoId, user, nome: obterNomeUsuario() })
}

function LiberacaoCpfContent() {
  const searchParams = useSearchParams()
  const [placa, setPlaca] = useState(() => searchParams.get('placa')?.toUpperCase() ?? '')
  const [cpf, setCpf] = useState(() => searchParams.get('cpf') ?? '')
  // Guardado pela tela de tratamento de agendados — não é exibido, só fica disponível pro fluxo de liberação
  const [agendadoOrigem] = useState<Registro | null>(() => {
    try {
      const raw = localStorage.getItem('mc_agendado_liberacao')
      return raw ? JSON.parse(raw) : null
    } catch {
      return null
    }
  })
  const [consultando, setConsultando] = useState(false)
  const [resultado, setResultado] = useState<ResultadoLiberacao | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [liberando, setLiberando] = useState(false)
  const [liberado, setLiberado] = useState<RegistroLiberado | null>(null)
  const [lendoPlaca, setLendoPlaca] = useState(false)
  const [foto, setFoto] = useState<string | null>(null)
  const [fotoBase64, setFotoBase64] = useState<string | null>(null)
  const [placaCameraAberta, setPlacaCameraAberta] = useState(false)
  const [rastreador, setRastreador] = useState<StatusRastreador>('testando')
  const [locsRastreador, setLocsRastreador] = useState<Record<string, LocRastreador>>({})

  const [ordemManutencao, setOrdemManutencao] = useState<StatusOrdem>('testando')

  async function consultar() {
    if (!placa.trim() || !cpf.trim()) {
      setErro('Preencha CPF e Placa para buscar.')
      return
    }
    setConsultando(true)
    setErro(null)
    setResultado(null)
    setLiberado(null)
    try {
      const res = await consultarLiberacao(placa.trim().toUpperCase(), cpf.trim())
      setResultado(res)
      if (res.contrato) {
        setRastreador('testando')
        setLocsRastreador({})
        setOrdemManutencao('testando')
        consultarOrdemManutencao(placa.trim().toUpperCase()).then(setOrdemManutencao)
        testarRastreador(placa.trim().toUpperCase()).then((r) => {
          setRastreador(r.status)
          setLocsRastreador(r.localizacoes)
        })
      }
    } catch {
      setErro('Não foi possível consultar. Verifique a conexão e tente novamente.')
    } finally {
      setConsultando(false)
    }
  }

  async function confirmarLiberacao() {
    if (!resultado?.contrato) return
    setLiberando(true)
    setErro(null)
    try {
      await liberarMoto(String(resultado.contrato['_id'] ?? ''))
      setLiberado({
        resultado,
        placa,
        cpf,
        operador: USUARIO_LOGADO,
        hora: format(new Date(), "dd/MM/yyyy 'às' HH:mm", { locale: ptBR }),
      })
    } catch {
      setErro('Não foi possível confirmar a liberação. Tente novamente.')
    } finally {
      setLiberando(false)
    }
  }

  function novaConsulta() {
    setPlaca('')
    setCpf('')
    setResultado(null)
    setErro(null)
    setLiberado(null)
    limparFoto()
  }

  const validacao = resultado?.contrato ? validarLiberacao(resultado, rastreador, ordemManutencao) : null

  function processarFotoDataUrl(dataUrl: string) {
    setErro(null)
    const img = new Image()
    img.onload = () => {
      const MAX = 800
      const scale = Math.min(1, MAX / Math.max(img.width, img.height))
      const canvas = document.createElement('canvas')
      canvas.width = Math.round(img.width * scale)
      canvas.height = Math.round(img.height * scale)
      const ctx = canvas.getContext('2d')!
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
      const compressed = canvas.toDataURL('image/jpeg', 0.7)
      const b64 = compressed.split(',')[1]
      setFoto(compressed)
      setFotoBase64(b64)
      lerPlacaDaFoto(b64)
    }
    img.src = dataUrl
  }

  async function lerPlacaDaFoto(b64: string) {
    setLendoPlaca(true)
    setErro(null)
    setPlaca('')
    try {
      const res = await fetch('/api/ler-placa', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image: b64, semFipe: true }),
      })
      const data = await res.json()
      if (data.placa) setPlaca(data.placa)
      else setErro('Não foi possível identificar a placa na foto.')
    } catch {
      setErro('Não foi possível identificar a placa na foto.')
    } finally {
      setLendoPlaca(false)
    }
  }

  function limparFoto() {
    setFoto(null)
    setFotoBase64(null)
    setPlacaCameraAberta(false)
  }

  return (
    <>
    <PageHeader
      title="Liberação de Veículos"
      description="Base Central"
      icon={<KeyRound className="w-5 h-5 text-white" />}
    />
    <div className="max-w-3xl mx-auto space-y-6 pt-6">

      <div className="px-4 sm:px-6 pb-6 space-y-6">

        {/* Busca */}
        <div className="bg-white rounded-2xl shadow-sm border p-8 sm:p-10 space-y-6">
          <div className="grid sm:grid-cols-[1fr_auto] gap-6 items-start">
            <div className="space-y-4 min-w-0">
              <div className="flex items-center gap-3">
                <Search className="w-6 h-6 text-[#3B82F6]" />
                <h2 className="text-xl font-bold">Busca de Veículos</h2>
              </div>
              <p className="text-sm text-muted-foreground">
                Para liberar a moto, informe o <strong className="text-foreground">CPF</strong> do cliente e a{' '}
                <strong className="text-foreground">Placa</strong> do veículo. Caso não tenha a placa em mãos, use a opção{' '}
                <strong className="text-foreground">Foto da placa</strong> para que o sistema identifique automaticamente.
              </p>

              {foto && (
                <div className="relative rounded-xl overflow-hidden h-32">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={foto} alt="Placa capturada" className="w-full h-full object-contain rounded-xl bg-black" />
                  <button
                    type="button"
                    onClick={limparFoto}
                    className="absolute top-2 right-2 bg-black/60 text-white rounded-full p-1.5 hover:bg-black/80"
                    title="Remover foto"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}

              {!foto && placaCameraAberta && (
                <div className="space-y-2">
                  <PlacaCameraPicker
                    autoStart
                    onCapture={(dataUrl) => { setPlacaCameraAberta(false); processarFotoDataUrl(dataUrl) }}
                  />
                  <button
                    type="button"
                    onClick={() => setPlacaCameraAberta(false)}
                    className="text-xs text-muted-foreground hover:text-foreground underline"
                  >
                    Cancelar
                  </button>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-sm font-medium">CPF <span className="text-red-500">*</span></label>
                  <input
                    type="text"
                    value={cpf}
                    onChange={(e) => setCpf(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && consultar()}
                    placeholder="Digite o CPF"
                    disabled={consultando}
                    className="w-full mt-1 px-3 py-2 text-sm border rounded-md bg-background focus:outline-none focus:ring-2 focus:ring-[#3B82F6]/30 disabled:opacity-50"
                  />
                </div>
                <div>
                  <label className="text-sm font-medium">Placa <span className="text-red-500">*</span></label>
                  <div className="flex gap-2 mt-1 min-w-0 max-w-[180px]">
                    <input
                      type="text"
                      value={placa}
                      onChange={(e) => setPlaca(e.target.value.toUpperCase())}
                      onKeyDown={(e) => e.key === 'Enter' && consultar()}
                      placeholder={lendoPlaca ? 'Analisando...' : 'Digite a Placa'}
                      maxLength={8}
                      disabled={consultando || lendoPlaca}
                      className="flex-1 min-w-0 px-3 py-2 text-sm font-mono uppercase border rounded-md bg-background focus:outline-none focus:ring-2 focus:ring-[#3B82F6]/30 disabled:opacity-50"
                    />
                    {foto && (
                      <Button
                        variant="outline"
                        size="icon"
                        title="Reanalisar foto"
                        onClick={() => fotoBase64 && lerPlacaDaFoto(fotoBase64)}
                        disabled={lendoPlaca || !fotoBase64}
                      >
                        <RotateCcw className="w-4 h-4" />
                      </Button>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex gap-3">
                <Button
                  variant="outline"
                  className="flex-1"
                  title="Tirar foto da placa"
                  onClick={() => setPlacaCameraAberta(true)}
                  disabled={consultando || lendoPlaca || placaCameraAberta}
                >
                  <Camera className="w-4 h-4 mr-2" />
                  {foto ? 'Nova foto' : 'Foto da placa'}
                </Button>
                <Button
                  className="flex-1 bg-[#3B82F6] hover:brightness-110"
                  onClick={() => consultar()}
                  disabled={consultando || lendoPlaca || !placa.trim() || !cpf.trim()}
                >
                  {consultando
                    ? <Loader2 className="w-4 h-4 animate-spin" />
                    : <><Search className="w-4 h-4 mr-2" />Buscar</>
                  }
                </Button>
              </div>
            </div>

            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/busca-veiculo.png"
              alt=""
              className="hidden sm:block w-64 h-auto justify-self-center self-start"
            />
          </div>

          {erro && (
            <p className="text-sm text-red-500 bg-red-50 rounded-md px-3 py-2">{erro}</p>
          )}

          {/* Resultado da busca */}
          {resultado && !liberado && (
            <>
              <Separator />
              <div className="space-y-4">
                {resultado.contrato ? (
                  <div className="rounded-xl border-l-4 border-l-[#3B82F6] bg-[#3B82F6]/5 px-4 py-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <p className="font-semibold text-lg">Contrato Nº {String(resultado.contrato['Numero ctr'] ?? '-')}</p>
                      <Badge className="bg-[#3B82F6]/20 text-[#3B82F6] border-[#3B82F6]/25">
                        {String(resultado.contrato['status'] ?? '-')}
                      </Badge>
                    </div>
                    <p className="text-sm font-mono text-muted-foreground">Placa: {placa}</p>
                    <p className="text-sm text-muted-foreground">CPF: {cpf}</p>
                    <p className="text-sm text-muted-foreground">Tipo de entrega: {String(resultado.contrato['tipo_de_entrega'] ?? '-')}</p>
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground bg-muted rounded-md px-3 py-2">
                    Nenhum contrato encontrado para os dados informados.
                  </p>
                )}

                {validacao && (
                  <div className={`rounded-lg px-3 py-2.5 border ${validacao.podeLiberar ? 'bg-[#3B82F6]/5 border-[#3B82F6]/20' : 'bg-red-50 border-red-200'}`}>
                    <div className="flex items-center gap-1.5">
                      {validacao.podeLiberar ? (
                        <>
                          <CheckCircle2 className="w-4 h-4 text-[#3B82F6]" />
                          <span className="text-sm font-semibold text-[#3B82F6]">Liberado</span>
                        </>
                      ) : validacao.carregando && validacao.motivos.length === 0 ? (
                        <>
                          <Loader2 className="w-4 h-4 text-[#3B82F6] animate-spin" />
                          <span className="text-sm font-semibold text-[#3B82F6]">{rastreador === 'testando' ? 'Verificando rastreador...' : 'Verificando OS de manutenção...'}</span>
                        </>
                      ) : (
                        <>
                          <XCircle className="w-4 h-4 text-red-500" />
                          <span className="text-sm font-semibold text-red-600">Bloqueado</span>
                        </>
                      )}
                    </div>
                    {!validacao.podeLiberar && validacao.motivos.length > 0 && (
                      <ul className="mt-2 space-y-1">
                        {validacao.motivos.map((m) => (
                          <li key={m} className="text-sm text-red-600">• {m}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}

                {validacao && ordemManutencao === 'falhou' && (
                  <p className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2.5">
                    Não foi possível consultar a ModoTrack. Confira se a moto tem ordem de serviço de manutenção em aberto antes de liberar.
                  </p>
                )}

                {validacao && rastreador !== 'testando' && (
                  <div className="border rounded-lg overflow-hidden">
                    <div className="bg-zinc-100 px-3 py-2">
                      <p className="text-xs font-medium text-zinc-600">Resposta dos rastreadores</p>
                    </div>
                    {(['principal', 'backup', 'tag'] as const).map((tipo) => {
                      const loc = locsRastreador[tipo]
                      const ok = posicaoValida(loc)
                      // devolveu posição, mas com mais de 4h — cinza, com link para conferir no mapa
                      const desatualizada = posicaoDesatualizada(loc)
                      // tag sem posição não trava: fica neutra em vez de vermelha
                      const opcional = tipo === 'tag'
                      return (
                        <div key={tipo} className={`flex items-center justify-between gap-2 px-3 py-2.5 border-t ${ok ? 'bg-green-50' : opcional || desatualizada ? 'bg-zinc-50' : 'bg-red-50'}`}>
                          <div className="min-w-0">
                            <span className="text-sm font-medium capitalize">{tipo}</span>
                            {(ok || desatualizada) && loc?.plataforma && <span className="ml-2 text-xs text-muted-foreground">{loc.plataforma}</span>}
                          </div>
                          {ok ? (
                            <a
                              href={`https://www.google.com/maps?q=${loc!.lat},${loc!.long}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="flex items-center gap-1 text-xs font-semibold text-green-700 hover:underline shrink-0"
                            >
                              <MapPin className="w-3.5 h-3.5" />
                              Ver localização
                            </a>
                          ) : desatualizada ? (
                            <a
                              href={`https://www.google.com/maps?q=${loc!.lat},${loc!.long}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="flex items-center gap-1 text-xs font-semibold text-zinc-600 hover:underline shrink-0 text-right"
                            >
                              <MapPin className="w-3.5 h-3.5 shrink-0" />
                              {MSG_POSICAO_DESATUALIZADA}
                            </a>
                          ) : (
                            <span className={`flex items-center gap-1 text-xs font-semibold shrink-0 ${opcional ? 'text-zinc-500' : 'text-red-600'}`}>
                              <XCircle className="w-3.5 h-3.5" />
                              {opcional ? 'Sem posição (não obrigatório)' : 'Sem posição'}
                            </span>
                          )}
                        </div>
                      )
                    })}
                  </div>
                )}

                <div className="flex gap-3">
                  <Button variant="outline" className="flex-1" onClick={novaConsulta}>
                    Cancelar
                  </Button>
                  {validacao?.podeLiberar && (
                    <Button
                      className="flex-1 bg-[#3B82F6] hover:brightness-110"
                      onClick={confirmarLiberacao}
                      disabled={liberando}
                    >
                      {liberando
                        ? <><Loader2 className="w-4 h-4 mr-2 animate-spin" />Liberando...</>
                        : 'Confirmar Liberação'
                      }
                    </Button>
                  )}
                </div>
              </div>
            </>
          )}

          {/* Confirmação de liberado */}
          {liberado && (
            <>
              <Separator />
              <div className="space-y-4">
                <div className="flex items-center gap-3 bg-[#3B82F6]/5 border border-[#3B82F6]/20 rounded-lg px-4 py-3">
                  <CheckCircle2 className="w-6 h-6 text-[#3B82F6] shrink-0" />
                  <div>
                    <p className="font-semibold text-[#3B82F6]">Moto liberada com sucesso</p>
                    <p className="text-xs text-[#3B82F6]">
                      Operador: <span className="font-medium">{liberado.operador}</span> — {liberado.hora}
                    </p>
                  </div>
                </div>
                <div className="space-y-1">
                  <p className="text-sm font-mono text-muted-foreground">Placa: {liberado.placa}</p>
                  <p className="text-sm text-muted-foreground">CPF: {liberado.cpf}</p>
                  <p className="text-sm text-muted-foreground">
                    Contrato: {String(liberado.resultado.contrato?.['Numero ctr'] ?? '-')}
                  </p>
                </div>
                <Button className="w-full bg-[#3B82F6] hover:brightness-110" onClick={novaConsulta}>
                  Nova Liberação
                </Button>
              </div>
            </>
          )}
        </div>

      </div>
    </div>
    </>
  )
}

export default function LiberacaoPage() {
  return (
    <Suspense fallback={
      <div className="flex items-center justify-center h-64 text-muted-foreground text-sm">
        <Loader2 className="w-5 h-5 mr-2 animate-spin" />
        Carregando...
      </div>
    }>
      <LiberacaoCpfContent />
    </Suspense>
  )
}
