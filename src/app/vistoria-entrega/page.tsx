'use client'

import { useState, useRef, useEffect, useCallback, Suspense } from 'react'
import { useSearchParams } from 'next/navigation'
import { Camera, Video, Gauge, MapPin, CheckCircle2, AlertTriangle, ChevronLeft, ChevronRight, Loader2, XCircle, ImageIcon, UserCircle, FileCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import {
  gerarPdfVistoriaEntregaNovo,
  reduzirFotoTirada,
  TERMO_RASTREADOR_TITULO,
  TERMO_RASTREADOR_TEXTO,
  TERMO_CIENCIA_TITULO,
  TERMO_CIENCIA_TEXTO,
} from '@/lib/gerar-pdf-vistoria'
import { MSG_POSICAO_DESATUALIZADA, posicaoDesatualizada, posicaoValida, type LocalizacaoRastreador } from '@/lib/rastreador'

// Situação de cada rastreador no teste: posição recente, posição com mais de 4h, ou nenhuma
type SinalRastreador = 'ok' | 'desatualizado' | 'sem-sinal'
function sinalRastreador(loc?: LocalizacaoRastreador): SinalRastreador {
  if (posicaoValida(loc)) return 'ok'
  return posicaoDesatualizada(loc) ? 'desatualizado' : 'sem-sinal'
}
import { GravadorVideo } from '@/components/gravador-video'

// Proxy server-side — esconde apikey/BUBBLE_PRIVATE_KEY do navegador
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function chamarBubble(endpoint: string, body: Record<string, unknown>, format?: 'json' | 'form'): Promise<any> {
  const res = await fetch('/api/bubble', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ endpoint, body, format }),
  })
  const text = await res.text()
  if (!res.ok) throw new Error(`HTTP ${res.status} — ${text}`)
  try { return JSON.parse(text) } catch { return text }
}

const FOTOS_ENTREGA = [
  { id: 'frente', label: 'Foto da Frente' },
  { id: 'ladoDireito', label: 'Lado Direito (lado do pesinho)' },
  { id: 'traseira', label: 'Foto da Traseira' },
  { id: 'ladoEsquerdo', label: 'Lado Esquerdo (lado do escapamento)' },
] as const

// Mesma correção de posição do /api/ler-placa (5º caractere vira letra), aplicada
// nos dois lados — senão placa no formato antigo (ABC1234) nunca bateria
const DIGITO_PARA_LETRA: Record<string, string> = { '0': 'O', '1': 'I', '2': 'Z', '3': 'E', '4': 'A', '5': 'S', '6': 'G', '7': 'T', '8': 'B' }
function normalizarPlaca(p: string): string {
  const s = p.toUpperCase().replace(/[^A-Z0-9]/g, '')
  if (s.length !== 7) return s
  return s.slice(0, 4) + (DIGITO_PARA_LETRA[s[4]] ?? s[4]) + s.slice(5)
}

const ETAPAS = [
  { label: 'Selfie', icon: UserCircle },
  { label: 'Placa', icon: Camera },
  { label: 'Fotos', icon: ImageIcon },
  { label: 'Avarias', icon: AlertTriangle },
  { label: 'Video', icon: Video },
  { label: 'KM', icon: Gauge },
  { label: 'Local', icon: MapPin },
  { label: 'Termos', icon: FileCheck },
  { label: 'Envio', icon: Loader2 },
  { label: 'Fim', icon: CheckCircle2 },
]

// Índices das etapas que têm tratamento especial
const ETAPA_TERMOS = 7
const ETAPA_ENVIO = 8
const ETAPA_FIM = 9

const STEP_THEMES = [
  { color: '#3B82F6', name: 'purple' },
  { color: '#F97316', name: 'orange' },
  { color: '#3B82F6', name: 'blue' },
  { color: '#F59E0B', name: 'yellow' },
  { color: '#EC4899', name: 'pink' },
  { color: '#14B8A6', name: 'teal' },
  { color: '#8B5CF6', name: 'violet' },
  { color: '#22C55E', name: 'green' },
  { color: '#3B82F6', name: 'purple' },
  { color: '#22C55E', name: 'green' },
]

// Modelo do celular e sistema/navegador para o PDF. No Android (Chrome) o
// userAgentData devolve o modelo; no iPhone o navegador não informa o modelo exato.
async function detectarDispositivo(): Promise<{ modelo: string; sistema: string }> {
  const ua = navigator.userAgent

  let sistema = 'Desconhecido'
  const android = ua.match(/Android\s([\d.]+)/)
  const ios = ua.match(/(?:iPhone|iPad|iPod).*?OS\s([\d_]+)/)
  if (android) sistema = `Android ${android[1]}`
  else if (ios) sistema = `iOS ${ios[1].replace(/_/g, '.')}`
  else if (/Windows NT/.test(ua)) sistema = 'Windows'
  else if (/Mac OS X/.test(ua)) sistema = 'macOS'
  else if (/Linux/.test(ua)) sistema = 'Linux'

  let navegador = 'Navegador desconhecido'
  const nav: [RegExp, string][] = [
    [/SamsungBrowser\/(\d+)/, 'Samsung Internet'],
    [/EdgA?\/(\d+)/, 'Edge'],
    [/OPR\/(\d+)/, 'Opera'],
    [/CriOS\/(\d+)/, 'Chrome'],
    [/FxiOS\/(\d+)/, 'Firefox'],
    [/Firefox\/(\d+)/, 'Firefox'],
    [/Chrome\/(\d+)/, 'Chrome'],
    [/Version\/(\d+).*Safari/, 'Safari'],
  ]
  for (const [re, nome] of nav) {
    const m = ua.match(re)
    if (m) { navegador = `${nome} ${m[1]}`; break }
  }

  let modelo = ''
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const uaData = (navigator as any).userAgentData
    if (uaData?.getHighEntropyValues) {
      const v = await uaData.getHighEntropyValues(['model'])
      if (v?.model) modelo = String(v.model)
    }
  } catch { /* sem userAgentData */ }
  if (!modelo && android) {
    const m = ua.match(/Android[^;)]*;\s*([^;)]+?)(?:\sBuild\/[^;)]*)?\)/)
    if (m && m[1].trim() !== 'K') modelo = m[1].trim()
  }
  if (!modelo) {
    if (/iPhone/.test(ua)) modelo = 'iPhone'
    else if (/iPad/.test(ua)) modelo = 'iPad'
    else if (android) modelo = 'Android'
    else modelo = 'Computador'
  }

  return { modelo, sistema: `${sistema} · ${navegador}` }
}

function GradientBorderCard({ children, etapaKey, themeColor }: { children: React.ReactNode; etapaKey: number; themeColor: string }) {
  return (
    <div
      key={etapaKey}
      className="rounded-2xl p-[1px] mx-4"
      style={{
        background: `linear-gradient(135deg, ${themeColor}60, transparent 50%, ${themeColor}30)`,
        animation: 'cardEnter 0.5s cubic-bezier(0.16, 1, 0.3, 1)',
      }}
    >
      <div className="bg-[#0D1229] rounded-2xl p-6">
        {children}
      </div>
    </div>
  )
}

function InfoCard({ children, etapaKey, themeColor }: { children: React.ReactNode; etapaKey: number; themeColor: string }) {
  return (
    <div
      key={etapaKey}
      className="bg-white/10 backdrop-blur-md rounded-2xl border border-white/15 shadow-[0_8px_32px_rgba(0,0,0,0.2)] mx-4"
      style={{
        borderTopWidth: '2px',
        borderTopColor: themeColor,
        animation: 'cardEnter 0.5s cubic-bezier(0.16, 1, 0.3, 1)',
      }}
    >
      <div className="p-6">
        {children}
      </div>
    </div>
  )
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = reject
    reader.readAsDataURL(file)
  })
}

function VistoriaEntregaContent() {
  const searchParams = useSearchParams()
  const placa = searchParams.get('placa')
  const contrato = searchParams.get('contrato')

  const [etapa, setEtapa] = useState(0)
  const [etapaKey, setEtapaKey] = useState(0)
  const [vistoriaEncerrada, setVistoriaEncerrada] = useState(false)

  const mudarEtapa = useCallback((novaEtapa: number) => {
    setEtapa(novaEtapa)
    setEtapaKey(k => k + 1)
  }, [])

  // Validacao do contrato
  const [contratoApto, setContratoApto] = useState<boolean | null>(null)
  const [validandoContrato, setValidandoContrato] = useState(true)
  const [fotoCnhUrl, setFotoCnhUrl] = useState<string | null>(null)
  const [pularVerificacaoFacial, setPularVerificacaoFacial] = useState(false)

  // Dados do locatario e do contrato (para o PDF)
  const [locatarioNome, setLocatarioNome] = useState('')
  const [locatarioCpf, setLocatarioCpf] = useState('')
  const [unidadeId, setUnidadeId] = useState('')

  // Dados do veiculo
  const [veiculoKm, setVeiculoKm] = useState<number | null>(null)
  const [veiculoModelo, setVeiculoModelo] = useState('')
  const [carregandoVeiculo, setCarregandoVeiculo] = useState(true)

  // Etapa Termos - horario de cada aceite (null = nao aceito)
  const [aceiteRastreador, setAceiteRastreador] = useState<Date | null>(null)
  const [aceiteCiencia, setAceiteCiencia] = useState<Date | null>(null)

  // Etapa 0 - Selfie
  const [selfie, setSelfie] = useState<string | null>(null)
  const [cameraSelfieAtiva, setCameraSelfieAtiva] = useState(false)
  const [erroCameraSelfie, setErroCameraSelfie] = useState('')
  const previewSelfieRef = useRef<HTMLVideoElement>(null)
  const streamSelfieRef = useRef<MediaStream | null>(null)
  const canvasSelfieRef = useRef<HTMLCanvasElement>(null)

  // Validacao facial
  const [validandoFacial, setValidandoFacial] = useState(false)
  const [facialStatus, setFacialStatus] = useState<'idle' | 'aprovado' | 'reprovado'>('idle')
  const [facialErro, setFacialErro] = useState('')
  const [facialStep, setFacialStep] = useState(0) // 0=idle, 1=enviando, 2=analisando, 3=comparando

  // Etapa 1 - Foto da placa (IA lê e confere com a placa da vistoria)
  const [fotoPlaca, setFotoPlaca] = useState<string | null>(null)
  const [lendoPlaca, setLendoPlaca] = useState(false)
  const [placaConferida, setPlacaConferida] = useState(false)
  const [erroPlaca, setErroPlaca] = useState('')
  const fotoPlacaRef = useRef<HTMLInputElement>(null)

  // Etapa 2 - Fotos
  const [fotos, setFotos] = useState<Record<string, string>>({})
  const [fotoAtualIdx, setFotoAtualIdx] = useState(0)
  const [processandoFoto, setProcessandoFoto] = useState(false)
  const [erroFoto, setErroFoto] = useState('')
  const fotoRef = useRef<HTMLInputElement>(null)

  // Etapa 4 - Video
  const [videoAvarias, setVideoAvarias] = useState<string | null>(null)
  const [videoAvariasFile, setVideoAvariasFile] = useState<File | null>(null)

  // Etapa 5 - KM
  const [km, setKm] = useState('')
  const [kmErro, setKmErro] = useState('')

  // Etapa 6 - Geolocation
  const [geoLocation, setGeoLocation] = useState<{ lat: number; lng: number } | 'negado' | null>(null)
  const [geoErro, setGeoErro] = useState('')
  const [geoCarregando, setGeoCarregando] = useState(false)

  // Etapa 7 - Envio
  const [enviando, setEnviando] = useState(false)
  const [erroEnvio, setErroEnvio] = useState('')

  const theme = STEP_THEMES[etapa] || STEP_THEMES[0]

  // Valida contrato na API
  useEffect(() => {
    if (!placa || !contrato) return
    setValidandoContrato(true)
    chamarBubble('vistoria-entrega', { placa: placa.trim().toUpperCase(), contrato })
      .then(data => {
        console.log('[vistoria-entrega] Resposta da API:', data)
        const cliente = data.response?.cliente
        const isEmpty = cliente == null || (typeof cliente === 'object' && Object.keys(cliente).length === 0)
        setContratoApto(!isEmpty)
        setPularVerificacaoFacial(String(data.response?.contrato?.['Verificação-facial']).toUpperCase() === 'FALSO')
        if (!isEmpty) {
          setLocatarioNome(String(cliente.nome_completo ?? ''))
          setLocatarioCpf(String(cliente.cpf ?? ''))
        }
        setUnidadeId(String(data.response?.contrato?.unidade ?? ''))
        if (!isEmpty && cliente.foto_cnh) {
          const url = cliente.foto_cnh.startsWith('//') ? `https:${cliente.foto_cnh}` : cliente.foto_cnh
          setFotoCnhUrl(url)
        }
      })
      .catch((err) => {
        console.error('[vistoria-entrega] Erro na chamada:', err)
        setContratoApto(false)
      })
      .finally(() => setValidandoContrato(false))
  }, [placa, contrato])

  // Busca KM do veiculo
  useEffect(() => {
    if (!placa) return
    setCarregandoVeiculo(true)
    chamarBubble('consulta-veiculo-funcoes', { placa: placa.trim().toUpperCase() })
      .then(data => {
        const kmVal = data.response?.veiculo?.km
        if (kmVal != null) setVeiculoKm(Number(kmVal))
        setVeiculoModelo(String(data.response?.veiculo?.modelo ?? ''))
      })
      .catch(() => {})
      .finally(() => setCarregandoVeiculo(false))
  }, [placa])

  // Testa os rastreadores (GETRAK + ModoTrack) — principal e backup precisam
  // devolver posição com no máximo 4h, senão a vistoria não começa (mesma regra da substituição)
  const [rastreador, setRastreador] = useState<{
    status: 'testando' | 'ok' | 'falhou'
    principal: SinalRastreador
    backup: SinalRastreador
  }>({ status: 'testando', principal: 'sem-sinal', backup: 'sem-sinal' })

  const testarRastreador = useCallback(async () => {
    if (!placa) return
    setRastreador({ status: 'testando', principal: 'sem-sinal', backup: 'sem-sinal' })
    try {
      const res = await fetch('/api/rastreador', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ placa: placa.trim().toUpperCase() }),
      })
      const data = await res.json()
      const principal = sinalRastreador(data?.localizacoes?.principal)
      const backup = sinalRastreador(data?.localizacoes?.backup)
      setRastreador({
        status: principal === 'ok' && backup === 'ok' ? 'ok' : 'falhou',
        principal,
        backup,
      })
    } catch {
      setRastreador({ status: 'falhou', principal: 'sem-sinal', backup: 'sem-sinal' })
    }
  }, [placa])

  useEffect(() => {
    testarRastreador()
  }, [testarRastreador])

  // Desliga a camera da selfie se o componente desmontar com ela ligada
  useEffect(() => {
    return () => {
      streamSelfieRef.current?.getTracks().forEach((t) => t.stop())
    }
  }, [])

  async function iniciarCameraSelfie() {
    setErroCameraSelfie('')
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: 'user', width: { ideal: 720 }, height: { ideal: 720 } },
      })
      streamSelfieRef.current = stream
      if (previewSelfieRef.current) {
        previewSelfieRef.current.srcObject = stream
        await previewSelfieRef.current.play().catch(() => {})
      }
      setCameraSelfieAtiva(true)
    } catch (err) {
      setErroCameraSelfie(`Erro ao acessar a camera: ${String(err)}`)
    }
  }

  function pararCameraSelfie() {
    streamSelfieRef.current?.getTracks().forEach((t) => t.stop())
    streamSelfieRef.current = null
    setCameraSelfieAtiva(false)
  }

  function capturarSelfie() {
    const video = previewSelfieRef.current
    const canvas = canvasSelfieRef.current
    if (!video || !canvas) return
    if (video.videoWidth < 100 || video.videoHeight < 100) {
      setErroCameraSelfie('Camera ainda carregando, aguarde um instante e tente novamente.')
      return
    }
    canvas.width = video.videoWidth
    canvas.height = video.videoHeight
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    // Espelha a captura pra bater com o preview (efeito selfie)
    ctx.translate(canvas.width, 0)
    ctx.scale(-1, 1)
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
    const dataUrl = canvas.toDataURL('image/jpeg', 0.85)
    setFacialStatus('idle')
    setFacialErro('')
    setSelfie(dataUrl)
    pararCameraSelfie()
  }

  if (!placa || !contrato) {
    return (
      <div className="min-h-screen bg-gradient-to-b from-[#080C1F] via-[#1B2043] to-[#2E4080] flex items-center justify-center p-4">
        <div className="bg-white/10 backdrop-blur-md rounded-2xl border border-white/15 shadow-[0_8px_32px_rgba(0,0,0,0.2)] p-6 text-center max-w-sm">
          <div className="w-16 h-16 rounded-2xl bg-red-500/20 flex items-center justify-center mx-auto mb-4">
            <XCircle className="w-8 h-8 text-red-400" />
          </div>
          <h2 className="text-lg font-bold text-white mb-2">Link invalido</h2>
          <p className="text-sm text-white/60">Este link precisa conter os parametros <code className="bg-white/10 px-1.5 py-0.5 rounded text-white/80">placa</code> e <code className="bg-white/10 px-1.5 py-0.5 rounded text-white/80">contrato</code>.</p>
        </div>
      </div>
    )
  }

  if (rastreador.status === 'testando') {
    return (
      <div className="min-h-screen bg-gradient-to-b from-[#080C1F] via-[#1B2043] to-[#2E4080] flex items-center justify-center p-4">
        <div className="flex flex-col items-center gap-4">
          <Loader2 className="w-10 h-10 animate-spin text-[#3B82F6]" />
          <p className="text-sm text-white/60">Verificando rastreadores da moto...</p>
        </div>
      </div>
    )
  }

  if (rastreador.status === 'falhou') {
    const desatualizado = rastreador.principal === 'desatualizado' || rastreador.backup === 'desatualizado'
    return (
      <div className="min-h-screen bg-gradient-to-b from-[#080C1F] via-[#1B2043] to-[#2E4080] flex items-center justify-center p-4">
        <div className="bg-white/10 backdrop-blur-md rounded-2xl border border-white/15 shadow-[0_8px_32px_rgba(0,0,0,0.2)] p-6 text-center max-w-sm w-full">
          <div className="w-16 h-16 rounded-2xl bg-red-500/20 flex items-center justify-center mx-auto mb-4">
            <XCircle className="w-8 h-8 text-red-400" />
          </div>
          <h2 className="text-lg font-bold text-white mb-2">{desatualizado ? MSG_POSICAO_DESATUALIZADA : 'Rastreador sem sinal'}</h2>
          <p className="text-sm text-white/60 mb-4">
            {desatualizado
              ? `A vistoria nao pode ser iniciada porque a ultima posicao do rastreador da moto ${placa.toUpperCase()} tem mais de 4 horas. Comunique o responsavel da base.`
              : `A vistoria nao pode ser iniciada porque o rastreador da moto ${placa.toUpperCase()} nao respondeu. Comunique o responsavel da base.`}
          </p>
          <div className="space-y-2 mb-4 text-left">
            {([['Principal', rastreador.principal], ['Backup', rastreador.backup]] as const).map(([nome, sinal]) => (
              <div key={nome} className={`flex items-center justify-between rounded-lg px-3 py-2 ${sinal === 'ok' ? 'bg-[#22C55E]/10' : sinal === 'desatualizado' ? 'bg-white/10' : 'bg-red-500/10'}`}>
                <span className="text-sm text-white/80">{nome}</span>
                <span className={`text-xs font-semibold ${sinal === 'ok' ? 'text-[#4ADE80]' : sinal === 'desatualizado' ? 'text-white/60' : 'text-red-300'}`}>
                  {sinal === 'ok' ? 'Respondeu' : sinal === 'desatualizado' ? 'Desatualizado' : 'Sem sinal'}
                </span>
              </div>
            ))}
          </div>
          <Button onClick={testarRastreador} className="bg-white/10 border border-white/20 text-white hover:bg-white/20 min-h-[44px] w-full">
            Testar novamente
          </Button>
        </div>
      </div>
    )
  }

  if (validandoContrato) {
    return (
      <div className="min-h-screen bg-gradient-to-b from-[#080C1F] via-[#1B2043] to-[#2E4080] flex items-center justify-center p-4">
        <div className="flex flex-col items-center gap-4">
          <Loader2 className="w-10 h-10 animate-spin text-[#3B82F6]" />
          <p className="text-sm text-white/60">Validando contrato...</p>
        </div>
      </div>
    )
  }

  if (contratoApto === false) {
    return (
      <div className="min-h-screen bg-gradient-to-b from-[#080C1F] via-[#1B2043] to-[#2E4080] flex items-center justify-center p-4">
        <div className="bg-white/10 backdrop-blur-md rounded-2xl border border-white/15 shadow-[0_8px_32px_rgba(0,0,0,0.2)] p-6 text-center max-w-sm">
          <div className="w-16 h-16 rounded-2xl bg-red-500/20 flex items-center justify-center mx-auto mb-4">
            <XCircle className="w-8 h-8 text-red-400" />
          </div>
          <h2 className="text-lg font-bold text-white mb-2">Vistoria indisponivel</h2>
          <p className="text-sm text-white/60">A vistoria nao pode ser iniciada pois o contrato nao esta apto. Entre em contato com a empresa para mais informacoes.</p>
        </div>
      </div>
    )
  }

  if (vistoriaEncerrada) {
    return (
      <div className="min-h-screen bg-gradient-to-b from-[#080C1F] via-[#1B2043] to-[#2E4080] flex items-center justify-center p-4">
        <div className="bg-white/10 backdrop-blur-md rounded-2xl border border-white/15 shadow-[0_8px_32px_rgba(0,0,0,0.2)] p-6 text-center max-w-sm">
          <div className="w-16 h-16 rounded-2xl bg-red-500/20 flex items-center justify-center mx-auto mb-4">
            <XCircle className="w-8 h-8 text-red-400" />
          </div>
          <h2 className="text-lg font-bold text-white mb-2">Vistoria encerrada</h2>
          <p className="text-sm text-white/60">Entre em contato com a empresa para mais informacoes.</p>
        </div>
      </div>
    )
  }

  const fotosCount = Object.keys(fotos).length

  async function validarFacial() {
    if (!selfie) return
    if (!fotoCnhUrl) {
      setFacialStatus('reprovado')
      setFacialErro('Não foi possível validar: CNH não encontrada para este cliente. Contate a empresa.')
      return
    }
    setValidandoFacial(true)
    setFacialErro('')
    setFacialStatus('idle')
    setFacialStep(1)
    try {
      const selfieRes = await fetch(selfie)
      const selfieBlob = await selfieRes.blob()
      const cnhRes = await fetch(fotoCnhUrl)
      if (!cnhRes.ok || !cnhRes.headers.get('content-type')?.startsWith('image/')) {
        throw new Error('Nao foi possivel carregar a foto da CNH cadastrada.')
      }
      const cnhBlob = await cnhRes.blob()
      setFacialStep(2)
      const form = new FormData()
      form.append('selfie', selfieBlob, 'selfie.jpg')
      form.append('cnh_imagem', cnhBlob, 'cnh.jpg')
      setFacialStep(3)
      const res = await fetch('/api/validar-facial', { method: 'POST', body: form })
      const data = await res.json()
      console.log('[vistoria-entrega] Validacao facial:', data)
      const status = data.dados_extraidos?.status
      if (status === 'APROVADO') {
        setFacialStatus('aprovado')
        await new Promise(r => setTimeout(r, 600))
        mudarEtapa(1)
      } else {
        setFacialStatus('reprovado')
        setFacialErro('Erro na validacao facial. Tente novamente.')
      }
    } catch (err) {
      console.error('[vistoria-entrega] Erro validacao facial:', err)
      setFacialErro('Erro na validacao facial. Tente novamente.')
    } finally {
      setValidandoFacial(false)
      setFacialStep(0)
    }
  }

  function podeAvancar(): boolean {
    switch (etapa) {
      case 0: return !!selfie && !validandoFacial
      case 1: return placaConferida && !lendoPlaca
      case 2: return fotosCount === 4 && !processandoFoto
      case 3: return true
      case 4: return !!videoAvarias
      case 5: {
        if (!km) return false
        if (veiculoKm != null && Number(km) < veiculoKm) return false
        return true
      }
      case ETAPA_TERMOS: return !!aceiteRastreador && !!aceiteCiencia
      default: return true
    }
  }

  async function onFotoPlaca(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file || !placa) return
    setPlacaConferida(false)
    setErroPlaca('')
    setLendoPlaca(true)
    try {
      // Comprime antes de mandar pra IA (mesmo padrão da movimentação)
      const dataUrl = await readFileAsDataUrl(file)
      const img = new Image()
      await new Promise<void>((resolve, reject) => { img.onload = () => resolve(); img.onerror = reject; img.src = dataUrl })
      const scale = Math.min(1, 800 / Math.max(img.width, img.height))
      const canvas = document.createElement('canvas')
      canvas.width = Math.round(img.width * scale)
      canvas.height = Math.round(img.height * scale)
      canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height)
      const compressed = canvas.toDataURL('image/jpeg', 0.7)
      setFotoPlaca(compressed)

      const res = await fetch('/api/ler-placa', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image: compressed.split(',')[1], semFipe: true }),
      })
      const data = await res.json().catch(() => null)
      const lida = String(data?.placa ?? '')
      if (!lida) {
        setErroPlaca('Não foi possível ler a placa. Tire outra foto mais de perto e com boa iluminação.')
      } else if (normalizarPlaca(lida) !== normalizarPlaca(placa)) {
        setErroPlaca(`A placa da foto (${lida}) não confere com a placa da vistoria (${placa.toUpperCase()}). Tire a foto da placa correta.`)
      } else {
        setPlacaConferida(true)
      }
    } catch {
      setErroPlaca('Erro ao ler a placa. Tente novamente.')
    } finally {
      setLendoPlaca(false)
    }
  }

  async function onFoto(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    const foto = FOTOS_ENTREGA[fotoAtualIdx]
    setErroFoto('')
    setProcessandoFoto(true)
    try {
      const dataUrl = await reduzirFotoTirada(file)
      setFotos(prev => ({ ...prev, [foto.id]: dataUrl }))
      if (fotoAtualIdx < 3) setFotoAtualIdx(fotoAtualIdx + 1)
    } catch {
      setErroFoto(`Não foi possível processar a foto "${foto.label}". Tire novamente.`)
    } finally {
      setProcessandoFoto(false)
    }
  }

  async function onVideoGravado(arquivo: File) {
    const dataUrl = await readFileAsDataUrl(arquivo)
    setVideoAvarias(dataUrl)
    setVideoAvariasFile(arquivo)
  }

  function capturarLocalizacao() {
    setGeoCarregando(true)
    setGeoErro('')
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGeoLocation({ lat: pos.coords.latitude, lng: pos.coords.longitude })
        setGeoCarregando(false)
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          setGeoLocation('negado')
        } else {
          setGeoErro(`Erro ao obter localizacao: ${err.message}`)
        }
        setGeoCarregando(false)
      },
      { enableHighAccuracy: true, timeout: 15000 }
    )
  }

  async function finalizarVistoria() {
    setEnviando(true)
    setErroEnvio('')
    try {
      let localizacaoAtual = geoLocation
      if (!localizacaoAtual) {
        try {
          localizacaoAtual = await new Promise<{ lat: number; lng: number }>((resolve, reject) => {
            navigator.geolocation.getCurrentPosition(
              (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
              (err) => reject(err),
              { enableHighAccuracy: true, timeout: 10000 }
            )
          })
          setGeoLocation(localizacaoAtual)
        } catch (err) {
          if (err instanceof GeolocationPositionError && err.code === err.PERMISSION_DENIED) {
            localizacaoAtual = 'negado'
            setGeoLocation('negado')
          }
        }
      }

      async function uploadArquivo(file: File): Promise<string> {
        const form = new FormData()
        form.append('foto', file, file.name)
        const res = await fetch('/api/upload-foto', { method: 'POST', body: form })
        const text = await res.text()
        if (!res.ok) throw new Error(`HTTP ${res.status} (${(file.size / 1024 / 1024).toFixed(1)}MB) — ${text.slice(0, 200)}`)
        const data = JSON.parse(text)
        return data.url as string
      }

      let videoUrl = ''
      if (videoAvariasFile) {
        try {
          videoUrl = await uploadArquivo(videoAvariasFile)
        } catch (err) {
          throw new Error(`Erro ao enviar video: ${String(err)}`)
        }
      }

      // Dados extras do PDF: IP + nome da unidade (servidor), posição atual
      // da moto (rastreador) e aparelho do locatário. Falha em qualquer um
      // não impede a vistoria — o PDF mostra "Não disponível".
      const placaFmt = placa!.trim().toUpperCase()
      const [infoServidor, posicaoMoto, dispositivo] = await Promise.all([
        fetch('/api/meu-ip', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ unidade: unidadeId }),
        })
          .then(r => r.json())
          .catch(() => null) as Promise<{ ip?: string | null; unidade?: string | null } | null>,
        fetch('/api/rastreador', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ placa: placaFmt }),
        })
          .then(r => r.json())
          .then(data => {
            const principal: LocalizacaoRastreador | undefined = data?.localizacoes?.principal
            const backup: LocalizacaoRastreador | undefined = data?.localizacoes?.backup
            const loc = posicaoValida(principal) ? principal : posicaoValida(backup) ? backup : null
            return loc && loc.lat != null && loc.long != null
              ? { lat: Number(loc.lat), lng: Number(loc.long), dataHora: loc.dataHora ?? null }
              : null
          })
          .catch(() => null),
        detectarDispositivo().catch(() => ({ modelo: 'Não identificado', sistema: 'Não identificado' })),
      ])

      const fotoPorId = (id: (typeof FOTOS_ENTREGA)[number]['id']) => fotos[id] || null

      let pdfBlob: Blob
      try {
        pdfBlob = await gerarPdfVistoriaEntregaNovo({
          placa: placaFmt,
          contrato: contrato!,
          km,
          dataHora: new Date(),
          locatario: locatarioNome || 'Não informado',
          cpf: locatarioCpf || 'Não informado',
          modeloMoto: veiculoModelo || 'Não informado',
          unidade: infoServidor?.unidade || 'Não informada',
          selfieDataUrl: selfie,
          fotos: [
            { label: 'Placa', dataUrl: fotoPlaca },
            { label: 'Frente', dataUrl: fotoPorId('frente') },
            { label: 'Traseira', dataUrl: fotoPorId('traseira') },
            { label: 'Lado direito (pesinho)', dataUrl: fotoPorId('ladoDireito') },
            { label: 'Lado esquerdo (escapamento)', dataUrl: fotoPorId('ladoEsquerdo') },
          ],
          geoLocation: localizacaoAtual,
          rastreador: posicaoMoto,
          // A vistoria só começa com principal e backup respondendo (teste do início)
          rastreadorAtivo: rastreador.status === 'ok',
          dispositivo,
          ip: infoServidor?.ip || 'Não identificado',
          videoUrl,
          aceiteRastreador,
          aceiteCiencia,
        })
      } catch (err) {
        throw new Error(`Erro ao gerar PDF: ${String(err)}`)
      }

      let pdfUrl: string
      try {
        pdfUrl = await uploadArquivo(
          new File([pdfBlob], `VISTORIA-ENTREGA-${placa!.trim().toUpperCase()}.pdf`, { type: 'application/pdf' })
        )
      } catch (err) {
        throw new Error(`Erro ao enviar PDF: ${String(err)}`)
      }

      const body = {
        PLACA: placa!.trim().toUpperCase(),
        KM: km,
        TIPO: 'ENTREGA',
        VIDEO: videoUrl,
        CONTRATO: contrato!,
        PDF: pdfUrl,
      }

      try {
        await chamarBubble('base_vistoria_entrega-base', body, 'json')
      } catch (err) {
        throw new Error(`Erro ao registrar vistoria: ${String(err)}`)
      }

      mudarEtapa(ETAPA_FIM)
    } catch (err) {
      setErroEnvio(String(err))
    } finally {
      setEnviando(false)
    }
  }

  function handleAvancar() {
    if (etapa === 0) {
      if (pularVerificacaoFacial) {
        mudarEtapa(1)
        return
      }
      validarFacial()
      return
    }
    if (etapa === 5) {
      if (veiculoKm != null && Number(km) < veiculoKm) {
        setKmErro(`KM nao pode ser inferior ao ultimo registrado (${veiculoKm} km)`)
        return
      }
      setKmErro('')
    }
    if (etapa === ETAPA_ENVIO) {
      finalizarVistoria()
      return
    }
    mudarEtapa(etapa + 1)
  }

  function Stepper() {
    const progress = (etapa / (ETAPAS.length - 1)) * 100
    const prevStep = etapa > 0 ? ETAPAS[etapa - 1] : null
    const currentStep = ETAPAS[etapa]
    const nextStep = etapa < ETAPAS.length - 1 ? ETAPAS[etapa + 1] : null

    return (
      <div className="mx-4 mt-3">
        {/* Progress bar */}
        <div className="h-1.5 bg-white/10 rounded-full overflow-hidden mb-3">
          <div
            className="h-full rounded-full transition-all duration-500 ease-out"
            style={{
              width: `${progress}%`,
              background: `linear-gradient(90deg, ${STEP_THEMES[0].color}, ${theme.color})`,
            }}
          />
        </div>
        {/* Pills */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            {prevStep && (
              <span className="text-xs text-white/40 bg-white/5 px-2.5 py-1 rounded-full">
                {prevStep.label}
              </span>
            )}
            <span
              className="text-xs font-bold px-3 py-1.5 rounded-full text-white"
              style={{ backgroundColor: `${theme.color}30`, color: theme.color, boxShadow: `0 0 12px ${theme.color}30` }}
            >
              {currentStep.label}
            </span>
            {nextStep && (
              <span className="text-xs text-white/40 bg-white/5 px-2.5 py-1 rounded-full">
                {nextStep.label}
              </span>
            )}
          </div>
          <span className="text-xs text-white/50 font-mono">{etapa + 1}/{ETAPAS.length}</span>
        </div>
      </div>
    )
  }

  function StepIcon({ icon: Icon }: { icon: typeof UserCircle }) {
    return (
      <div className="relative">
        <div
          className="w-20 h-20 rounded-3xl flex items-center justify-center"
          style={{
            backgroundColor: `${theme.color}20`,
            boxShadow: `0 0 30px ${theme.color}25`,
          }}
        >
          <Icon className="w-10 h-10" style={{ color: theme.color }} />
        </div>
        <div
          className="absolute inset-0 w-20 h-20 rounded-3xl animate-[pulse-ring_2s_ease-out_infinite]"
          style={{ border: `2px solid ${theme.color}40` }}
        />
      </div>
    )
  }


  function renderEtapa() {
    switch (etapa) {
      case 0:
        return (
          <div
            key={etapaKey}
            className="mx-4 rounded-2xl p-6 bg-[#1E2233] flex flex-col items-center gap-4"
            style={{ animation: 'cardEnter 0.5s cubic-bezier(0.16, 1, 0.3, 1)' }}
          >
            <div className="text-center">
              <h2 className="text-xl font-bold text-white">Tire uma selfie</h2>
              <p className="text-sm text-white/60 mt-1">Precisamos de uma foto sua para identificacao.</p>
            </div>
            {selfie ? (
              <div className="relative">
                <img
                  src={selfie}
                  alt="Selfie"
                  className="w-56 aspect-[3/4] object-cover rounded-full transition-all duration-500"
                  style={{
                    border: facialStatus === 'aprovado'
                      ? '3px solid #22C55E'
                      : facialStatus === 'reprovado'
                        ? '3px solid #EF4444'
                        : '3px solid #3B82F6',
                  }}
                />
                {/* Approved checkmark overlay */}
                {facialStatus === 'aprovado' && (
                  <div className="absolute inset-0 rounded-full flex items-center justify-center" style={{ animation: 'scaleIn 0.4s cubic-bezier(0.16, 1, 0.3, 1)' }}>
                    <div className="w-16 h-16 rounded-full bg-[#22C55E] flex items-center justify-center shadow-[0_0_30px_rgba(34,197,94,0.5)]">
                      <CheckCircle2 className="w-10 h-10 text-white" />
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div
                className="relative w-56 aspect-[3/4] rounded-full overflow-hidden bg-black"
                style={{ border: '3px solid #3B82F6' }}
              >
                <video
                  ref={previewSelfieRef}
                  muted
                  playsInline
                  className="w-full h-full object-cover"
                  style={{ transform: 'scaleX(-1)' }}
                />
                {!cameraSelfieAtiva && (
                  <div className="absolute inset-0 flex items-center justify-center bg-black/60 text-white/50 text-xs text-center px-4">
                    Camera desligada
                  </div>
                )}
              </div>
            )}
            <canvas ref={canvasSelfieRef} className="hidden" />
            {/* Facial analysis steps */}
            {validandoFacial && (
              <div className="w-full space-y-2" style={{ animation: 'fadeInUp 0.3s ease-out' }}>
                <div className="flex items-center gap-3 px-3 py-2 rounded-lg bg-white/5">
                  {facialStep >= 1 ? (
                    <div className={`w-5 h-5 rounded-full flex items-center justify-center ${facialStep > 1 ? 'bg-[#22C55E]' : 'bg-[#3B82F6] animate-pulse'}`}>
                      {facialStep > 1 ? <CheckCircle2 className="w-3 h-3 text-white" /> : <Loader2 className="w-3 h-3 text-white animate-spin" />}
                    </div>
                  ) : <div className="w-5 h-5 rounded-full bg-white/10" />}
                  <span className={`text-xs ${facialStep >= 1 ? 'text-white/80' : 'text-white/40'}`}>Enviando imagens...</span>
                </div>
                <div className="flex items-center gap-3 px-3 py-2 rounded-lg bg-white/5">
                  {facialStep >= 2 ? (
                    <div className={`w-5 h-5 rounded-full flex items-center justify-center ${facialStep > 2 ? 'bg-[#22C55E]' : 'bg-[#3B82F6] animate-pulse'}`}>
                      {facialStep > 2 ? <CheckCircle2 className="w-3 h-3 text-white" /> : <Loader2 className="w-3 h-3 text-white animate-spin" />}
                    </div>
                  ) : <div className="w-5 h-5 rounded-full bg-white/10" />}
                  <span className={`text-xs ${facialStep >= 2 ? 'text-white/80' : 'text-white/40'}`}>Analisando rosto...</span>
                </div>
                <div className="flex items-center gap-3 px-3 py-2 rounded-lg bg-white/5">
                  {facialStep >= 3 ? (
                    <div className="w-5 h-5 rounded-full flex items-center justify-center bg-[#3B82F6] animate-pulse">
                      <Loader2 className="w-3 h-3 text-white animate-spin" />
                    </div>
                  ) : <div className="w-5 h-5 rounded-full bg-white/10" />}
                  <span className={`text-xs ${facialStep >= 3 ? 'text-white/80' : 'text-white/40'}`}>Comparando com CNH...</span>
                </div>
              </div>
            )}
            {!validandoFacial && (
              selfie ? (
                <Button
                  onClick={() => { setSelfie(null); setFacialStatus('idle'); setFacialErro(''); iniciarCameraSelfie() }}
                  className="bg-white/10 border border-white/20 text-white hover:bg-white/20 min-h-[44px]"
                >
                  <Camera className="w-4 h-4 mr-2" />
                  Tirar novamente
                </Button>
              ) : cameraSelfieAtiva ? (
                <Button
                  onClick={capturarSelfie}
                  className="bg-[#22C55E] hover:bg-[#16A34A] shadow-[0_4px_15px_rgba(34,197,94,0.4)] text-white min-h-[44px]"
                >
                  <Camera className="w-4 h-4 mr-2" />
                  Tirar foto
                </Button>
              ) : (
                <Button
                  onClick={iniciarCameraSelfie}
                  className="bg-[#22C55E] hover:bg-[#16A34A] shadow-[0_4px_15px_rgba(34,197,94,0.4)] text-white min-h-[44px]"
                >
                  <Camera className="w-4 h-4 mr-2" />
                  Ligar Camera
                </Button>
              )
            )}
            {erroCameraSelfie && (
              <div className="bg-red-500/10 border border-red-500/20 rounded-xl p-4 w-full">
                <p className="text-sm text-red-300 text-center">{erroCameraSelfie}</p>
              </div>
            )}
            {facialStatus === 'reprovado' && (
              <div className="bg-red-500/10 border border-red-500/20 rounded-xl p-4 w-full" style={{ animation: 'shakeX 0.5s ease-out' }}>
                <p className="text-sm text-red-300 text-center">{facialErro}</p>
              </div>
            )}
            {facialErro && facialStatus === 'idle' && (
              <div className="bg-red-500/10 border border-red-500/20 rounded-xl p-4 w-full" style={{ animation: 'shakeX 0.5s ease-out' }}>
                <p className="text-sm text-red-300 text-center">{facialErro}</p>
              </div>
            )}
          </div>
        )

      case 1:
        return (
          <GradientBorderCard etapaKey={etapaKey} themeColor={theme.color}>
            <div className="flex flex-col items-center gap-4">
              <div className="text-center">
                <h2 className="text-xl font-bold text-white">Foto da Placa</h2>
                <p className="text-sm text-white/60 mt-1">Fotografe a placa da moto para confirmar que é a <strong className="text-white">{placa?.toUpperCase()}</strong>.</p>
              </div>
              <button
                onClick={() => fotoPlacaRef.current?.click()}
                disabled={lendoPlaca}
                className={`relative w-full rounded-2xl flex flex-col items-center justify-center min-h-[180px] overflow-hidden transition-all duration-200 ${
                  placaConferida
                    ? 'border-2 border-[#22C55E]/50 bg-white/5 shadow-[0_0_15px_rgba(34,197,94,0.15)]'
                    : erroPlaca
                      ? 'border-2 border-red-500/50 bg-white/5'
                      : 'border-2 border-dashed border-[#F97316]/40 bg-white/5 hover:border-[#F97316]/60 hover:bg-white/10'
                }`}
              >
                {fotoPlaca ? (
                  <img src={fotoPlaca} alt="Foto da placa" className="w-full h-full object-cover absolute inset-0" />
                ) : (
                  <>
                    <Camera className="w-8 h-8 text-white/30 mb-1" />
                    <span className="text-xs text-white/50 text-center">Fotografar placa</span>
                  </>
                )}
                {placaConferida && (
                  <div className="absolute top-2 right-2 bg-[#22C55E] rounded-full p-0.5 shadow-[0_0_8px_rgba(34,197,94,0.4)]">
                    <CheckCircle2 className="w-4 h-4 text-white" />
                  </div>
                )}
              </button>
              <input ref={fotoPlacaRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={onFotoPlaca} />
              {lendoPlaca && (
                <div className="flex items-center gap-2 text-sm text-white/60">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Conferindo placa...
                </div>
              )}
              {placaConferida && (
                <div className="bg-[#22C55E]/10 border border-[#22C55E]/30 rounded-xl p-3 w-full">
                  <p className="text-sm text-[#4ADE80] text-center">Placa conferida: {placa?.toUpperCase()}</p>
                </div>
              )}
              {erroPlaca && !lendoPlaca && (
                <>
                  <div className="bg-red-500/10 border border-red-500/20 rounded-xl p-4 w-full" style={{ animation: 'shakeX 0.5s ease-out' }}>
                    <p className="text-sm text-red-300 text-center">{erroPlaca}</p>
                  </div>
                  <Button
                    onClick={() => fotoPlacaRef.current?.click()}
                    className="bg-white/10 border border-white/20 text-white hover:bg-white/20 min-h-[44px]"
                  >
                    <Camera className="w-4 h-4 mr-2" />
                    Tirar outra foto
                  </Button>
                </>
              )}
            </div>
          </GradientBorderCard>
        )

      case 2:
        return (
          <GradientBorderCard etapaKey={etapaKey} themeColor={theme.color}>
            <div className="flex flex-col gap-4">
              <div className="bg-yellow-500/10 border border-yellow-500/20 rounded-xl p-3">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-yellow-400 mt-0.5 shrink-0" />
                  <p className="text-xs text-yellow-200/80">Tire fotos nitidas e bem iluminadas. Certifique-se de que o veiculo esteja totalmente visivel.</p>
                </div>
              </div>
              <div className="flex items-center justify-between">
                <h2 className="text-xl font-bold text-white">Fotos do Veiculo</h2>
                <Badge className="bg-[#3B82F6]/20 text-[#3B82F6] border-[#3B82F6]/30 hover:bg-[#3B82F6]/30">{fotosCount}/4 fotos</Badge>
              </div>
              <div className="grid grid-cols-2 gap-3">
                {FOTOS_ENTREGA.map((foto, i) => {
                  const dataUrl = fotos[foto.id]
                  return (
                    <button
                      key={foto.id}
                      disabled={processandoFoto}
                      onClick={() => { setFotoAtualIdx(i); fotoRef.current?.click() }}
                      className={`relative rounded-2xl flex flex-col items-center justify-center p-3 min-h-[140px] transition-all duration-200 ${
                        dataUrl
                          ? 'border-2 border-[#22C55E]/50 bg-white/5 shadow-[0_0_15px_rgba(34,197,94,0.15)]'
                          : 'border-2 border-dashed border-[#3B82F6]/40 bg-white/5 hover:border-[#3B82F6]/60 hover:bg-white/10'
                      }`}
                    >
                      {dataUrl ? (
                        <img src={dataUrl} alt={foto.label} className="w-full h-full object-cover rounded-xl absolute inset-0 hover:scale-[1.03] transition-transform" />
                      ) : (
                        <>
                          <Camera className="w-8 h-8 text-white/30 mb-1" />
                          <span className="text-xs text-white/50 text-center">{foto.label}</span>
                        </>
                      )}
                      {dataUrl && (
                        <div className="absolute top-2 right-2 bg-[#22C55E] rounded-full p-0.5 shadow-[0_0_8px_rgba(34,197,94,0.4)]">
                          <CheckCircle2 className="w-4 h-4 text-white" />
                        </div>
                      )}
                    </button>
                  )
                })}
              </div>
              <input ref={fotoRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={onFoto} />
              {processandoFoto && (
                <div className="flex items-center justify-center gap-2 text-sm text-white/60">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Processando foto...
                </div>
              )}
              {erroFoto && !processandoFoto && (
                <div className="bg-red-500/10 border border-red-500/20 rounded-xl p-4 w-full">
                  <p className="text-sm text-red-300 text-center">{erroFoto}</p>
                </div>
              )}
            </div>
          </GradientBorderCard>
        )

      case 3:
        return (
          <InfoCard etapaKey={etapaKey} themeColor={theme.color}>
            <div className="flex flex-col items-center gap-5">
              <StepIcon icon={AlertTriangle} />
              <div className="text-center">
                <h2 className="text-xl font-bold text-white">Concordancia de Avarias</h2>
              </div>
              <div className="bg-white/5 backdrop-blur-sm rounded-xl p-4 border border-white/10">
                <p className="text-sm text-white/80 text-center leading-relaxed">
                  Voce concorda que se nao apontar as avarias e porque a moto esta em perfeito estado?
                </p>
              </div>
              <div className="flex gap-3 w-full">
                <Button
                  className="flex-1 bg-[#22C55E] hover:bg-[#16A34A] shadow-[0_4px_15px_rgba(34,197,94,0.4)] text-white font-bold min-h-[48px] text-base"
                  onClick={() => mudarEtapa(4)}
                >
                  SIM
                </Button>
                <Button
                  className="flex-1 bg-red-500/80 hover:bg-red-500 shadow-[0_4px_15px_rgba(239,68,68,0.3)] text-white font-bold min-h-[48px] text-base"
                  onClick={() => {
                    if (confirm('A vistoria sera encerrada. Deseja continuar?')) {
                      setVistoriaEncerrada(true)
                    }
                  }}
                >
                  NAO
                </Button>
              </div>
            </div>
          </InfoCard>
        )

      case 4:
        return (
          <GradientBorderCard etapaKey={etapaKey} themeColor={theme.color}>
            <div className="flex flex-col items-center gap-4">
              <StepIcon icon={Video} />
              <div className="text-center">
                <h2 className="text-xl font-bold text-white">Video de Avarias</h2>
                <p className="text-sm text-white/60 mt-1">Grave um video mostrando possiveis avarias do veiculo.</p>
              </div>
              {videoAvarias && (
                <div className="w-full">
                  <video src={videoAvarias} controls className="w-full rounded-2xl border border-white/20" />
                </div>
              )}
              <GravadorVideo onGravado={onVideoGravado} label="Gravar Video" labelRegravar="Gravar novamente" variant="dark" />
            </div>
          </GradientBorderCard>
        )

      case 5:
        return (
          <InfoCard etapaKey={etapaKey} themeColor={theme.color}>
            <div className="flex flex-col items-center gap-4">
              <StepIcon icon={Gauge} />
              <h2 className="text-xl font-bold text-white text-center">Quilometragem Atual</h2>
              {carregandoVeiculo ? (
                <Loader2 className="w-6 h-6 animate-spin text-white/40" />
              ) : veiculoKm != null ? (
                <div className="bg-white/10 text-white/70 rounded-lg px-3 py-2 text-sm">
                  Ultimo KM registrado: <strong className="text-white">{veiculoKm} km</strong>
                </div>
              ) : null}
              <input
                type="number"
                inputMode="numeric"
                value={km}
                onChange={(e) => { setKm(e.target.value); setKmErro('') }}
                placeholder="Digite o KM atual"
                className="w-full bg-white/10 border border-white/20 text-white placeholder:text-white/30 rounded-xl px-4 py-3 text-center text-lg font-bold focus:outline-none focus:ring-2 focus:ring-[#14B8A6]/50 focus:border-[#14B8A6] transition-all"
              />
              {kmErro && (
                <div className="bg-red-500/10 border border-red-500/20 rounded-lg px-3 py-2 w-full">
                  <p className="text-sm text-red-300 text-center">{kmErro}</p>
                </div>
              )}
            </div>
          </InfoCard>
        )

      case 6:
        return (
          <InfoCard etapaKey={etapaKey} themeColor={theme.color}>
            <div className="flex flex-col items-center gap-4">
              <StepIcon icon={MapPin} />
              <div className="text-center">
                <h2 className="text-xl font-bold text-white">Localizacao</h2>
                <p className="text-sm text-white/60 mt-1">Precisamos da sua localizacao para registrar a vistoria.</p>
              </div>
              {geoLocation && geoLocation !== 'negado' ? (
                <div className="bg-[#22C55E]/10 border border-[#22C55E]/30 rounded-xl p-4 text-center w-full">
                  <CheckCircle2 className="w-6 h-6 text-[#22C55E] mx-auto mb-2" />
                  <p className="text-sm font-mono text-white/80">{geoLocation.lat.toFixed(6)}, {geoLocation.lng.toFixed(6)}</p>
                </div>
              ) : geoLocation === 'negado' ? (
                <div className="bg-red-500/10 border border-red-500/20 rounded-xl p-4 text-center w-full">
                  <AlertTriangle className="w-6 h-6 text-red-400 mx-auto mb-2" />
                  <p className="text-sm text-red-300">Localização negada — isso vai constar no PDF da vistoria.</p>
                </div>
              ) : geoCarregando ? (
                <div className="flex flex-col items-center gap-2">
                  <Loader2 className="w-8 h-8 animate-spin text-[#8B5CF6]" />
                  <p className="text-sm text-white/60">Obtendo localizacao...</p>
                </div>
              ) : (
                <Button onClick={capturarLocalizacao} className="bg-[#22C55E] hover:bg-[#16A34A] shadow-[0_4px_15px_rgba(34,197,94,0.4)] text-white min-h-[44px]">
                  <MapPin className="w-4 h-4 mr-2" />
                  Obter Localizacao
                </Button>
              )}
              {geoErro && (
                <div className="bg-red-500/10 border border-red-500/20 rounded-lg px-3 py-2 w-full">
                  <p className="text-sm text-red-300 text-center">{geoErro}</p>
                </div>
              )}
            </div>
          </InfoCard>
        )

      case ETAPA_TERMOS: {
        const termos = [
          { titulo: TERMO_RASTREADOR_TITULO, texto: TERMO_RASTREADOR_TEXTO, aceite: aceiteRastreador, setAceite: setAceiteRastreador, destaque: false },
          { titulo: TERMO_CIENCIA_TITULO, texto: TERMO_CIENCIA_TEXTO, aceite: aceiteCiencia, setAceite: setAceiteCiencia, destaque: true },
        ]
        return (
          <InfoCard etapaKey={etapaKey} themeColor={theme.color}>
            <div className="flex flex-col items-center gap-4">
              <StepIcon icon={FileCheck} />
              <div className="text-center">
                <h2 className="text-xl font-bold text-white">Termos de aceite</h2>
                <p className="text-sm text-white/60 mt-1">Leia e aceite os dois termos para continuar.</p>
              </div>
              {termos.map((t) => (
                <div
                  key={t.titulo}
                  className={`w-full rounded-xl p-4 border ${t.destaque ? 'bg-[#22C55E]/10 border-[#22C55E]/40' : 'bg-white/5 border-white/10'}`}
                >
                  <p className="text-sm font-bold text-white mb-2">{t.titulo}</p>
                  <p className={`text-xs leading-relaxed ${t.destaque ? 'text-white font-semibold' : 'text-white/75'}`}>{t.texto}</p>
                  <label className="flex items-center gap-3 mt-3 cursor-pointer select-none min-h-[44px]">
                    <input
                      type="checkbox"
                      checked={!!t.aceite}
                      onChange={(e) => t.setAceite(e.target.checked ? new Date() : null)}
                      className="w-5 h-5 accent-[#22C55E] shrink-0"
                    />
                    <span className={`text-sm font-semibold ${t.aceite ? 'text-[#4ADE80]' : 'text-white/80'}`}>Li e aceito</span>
                  </label>
                </div>
              ))}
            </div>
          </InfoCard>
        )
      }

      case ETAPA_ENVIO:
        return (
          <div
            key={etapaKey}
            className="rounded-2xl border border-white/15 shadow-[0_8px_32px_rgba(0,0,0,0.2)] p-6 mx-4"
            style={{
              background: 'linear-gradient(135deg, rgba(59,130,246,0.08), rgba(13,18,41,0.95), rgba(59,130,246,0.05))',
              animation: 'cardEnter 0.5s cubic-bezier(0.16, 1, 0.3, 1)',
            }}
          >
            <div className="flex flex-col items-center gap-4">
              {enviando ? (
                <>
                  <Loader2 className="w-16 h-16 animate-spin text-[#3B82F6]" />
                  <h2 className="text-xl font-bold text-white text-center animate-pulse">Gerando PDF...</h2>
                  <p className="text-sm text-white/60">Aguarde enquanto preparamos o relatorio.</p>
                </>
              ) : erroEnvio ? (
                <>
                  <div className="w-16 h-16 rounded-2xl bg-red-500/20 flex items-center justify-center">
                    <XCircle className="w-8 h-8 text-red-400" />
                  </div>
                  <div className="bg-red-500/10 border border-red-500/20 rounded-xl p-4 w-full">
                    <p className="text-sm text-red-300 text-center">{erroEnvio}</p>
                  </div>
                  <Button onClick={finalizarVistoria} className="bg-[#22C55E] hover:bg-[#16A34A] shadow-[0_4px_15px_rgba(34,197,94,0.4)] text-white min-h-[44px]">
                    Tentar novamente
                  </Button>
                </>
              ) : (
                <>
                  <StepIcon icon={CheckCircle2} />
                  <div className="text-center">
                    <h2 className="text-xl font-bold text-white">Pronto para finalizar</h2>
                    <p className="text-sm text-white/60 mt-1">Clique em &quot;Finalizar&quot; para gerar o PDF da vistoria.</p>
                  </div>
                  <Button
                    onClick={finalizarVistoria}
                    className="bg-[#22C55E] hover:bg-[#16A34A] shadow-[0_4px_15px_rgba(34,197,94,0.4)] text-white text-lg px-8 py-3 min-h-[48px] font-bold"
                  >
                    Finalizar Vistoria
                  </Button>
                </>
              )}
            </div>
          </div>
        )

      case ETAPA_FIM:
        return (
          <div
            key={etapaKey}
            className="rounded-2xl border border-white/15 shadow-[0_8px_32px_rgba(0,0,0,0.2)] p-8 mx-4"
            style={{
              background: 'linear-gradient(135deg, rgba(34,197,94,0.08), rgba(13,18,41,0.95), rgba(34,197,94,0.05))',
              animation: 'cardEnter 0.5s cubic-bezier(0.16, 1, 0.3, 1)',
            }}
          >
            <div className="flex flex-col items-center gap-5">
              {/* Celebration icon with concentric rings */}
              <div className="relative flex items-center justify-center">
                <div className="w-28 h-28 rounded-full bg-[#22C55E] flex items-center justify-center shadow-[0_0_60px_rgba(34,197,94,0.5)] z-10">
                  <CheckCircle2 className="w-14 h-14 text-white" />
                </div>
                <div className="absolute w-28 h-28 rounded-full border-2 border-[#22C55E]/50 animate-ping" />
                <div className="absolute w-36 h-36 rounded-full border border-[#22C55E]/25 animate-[pulse-ring_2.5s_ease-out_infinite]" />
                <div className="absolute w-44 h-44 rounded-full border border-[#22C55E]/15 animate-[pulse-ring_3s_ease-out_infinite_0.5s]" />
                {/* Confetti dots */}
                <div className="absolute w-3 h-3 rounded-full bg-[#3B82F6] animate-[confetti-float_2s_ease-in-out_infinite]" style={{ top: '-8px', left: '20%' }} />
                <div className="absolute w-2 h-2 rounded-full bg-[#F59E0B] animate-[confetti-float_2.5s_ease-in-out_infinite_0.3s]" style={{ top: '10%', right: '-4px' }} />
                <div className="absolute w-3 h-3 rounded-full bg-[#EC4899] animate-[confetti-float_2s_ease-in-out_infinite_0.6s]" style={{ bottom: '5%', left: '-8px' }} />
                <div className="absolute w-2 h-2 rounded-full bg-[#3B82F6] animate-[confetti-float_2.2s_ease-in-out_infinite_0.9s]" style={{ bottom: '-4px', right: '25%' }} />
                <div className="absolute w-2.5 h-2.5 rounded-full bg-[#14B8A6] animate-[confetti-float_1.8s_ease-in-out_infinite_0.4s]" style={{ top: '20%', left: '-6px' }} />
              </div>
              <h2 className="text-2xl font-bold text-center bg-gradient-to-r from-[#22C55E] to-[#4ADE80] bg-clip-text text-transparent">
                Vistoria concluida!
              </h2>
              <p className="text-sm text-white/60 text-center">O PDF foi gerado e baixado automaticamente.</p>
            </div>
          </div>
        )

      default:
        return null
    }
  }

  const showNav = etapa !== 3 && etapa !== ETAPA_ENVIO && etapa !== ETAPA_FIM

  return (
    <div className="min-h-screen bg-gradient-to-b from-[#080C1F] via-[#1B2043] to-[#2E4080] flex flex-col relative overflow-hidden">
      {/* Decorative blurs */}
      <div className="fixed top-[-20%] left-[-10%] w-[50vw] h-[50vw] rounded-full opacity-30 pointer-events-none" style={{ background: 'radial-gradient(circle, rgba(59,130,246,0.3), transparent 70%)' }} />
      <div className="fixed bottom-[-15%] right-[-10%] w-[45vw] h-[45vw] rounded-full opacity-25 pointer-events-none" style={{ background: 'radial-gradient(circle, rgba(34,197,94,0.25), transparent 70%)' }} />

      <style>{`
        @keyframes cardEnter {
          0% { opacity: 0; transform: translateY(30px) scale(0.97); filter: blur(4px); }
          100% { opacity: 1; transform: translateY(0) scale(1); filter: blur(0); }
        }
        @keyframes fadeIn {
          from { opacity: 0; }
          to { opacity: 1; }
        }
        @keyframes fadeInUp {
          from { opacity: 0; transform: translateY(8px); }
          to { opacity: 1; transform: translateY(0); }
        }
        @keyframes scaleIn {
          from { opacity: 0; transform: scale(0.5); }
          to { opacity: 1; transform: scale(1); }
        }
        @keyframes pulse-ring {
          0% { transform: scale(1); opacity: 0.6; }
          100% { transform: scale(1.15); opacity: 0; }
        }
        @keyframes confetti-float {
          0%, 100% { transform: translateY(0) rotate(0deg); opacity: 0.8; }
          50% { transform: translateY(-12px) rotate(180deg); opacity: 1; }
        }
        @keyframes scan-line {
          0% { top: 0%; }
          50% { top: 100%; }
          100% { top: 0%; }
        }
        @keyframes scan-border {
          0% { border-color: rgba(59,130,246,0.3); }
          50% { border-color: rgba(59,130,246,0.8); }
          100% { border-color: rgba(59,130,246,0.3); }
        }
        @keyframes shakeX {
          0%, 100% { transform: translateX(0); }
          15% { transform: translateX(-6px); }
          30% { transform: translateX(5px); }
          45% { transform: translateX(-4px); }
          60% { transform: translateX(3px); }
          75% { transform: translateX(-1px); }
        }
      `}</style>

      <div className="max-w-md mx-auto w-full flex flex-col min-h-screen relative z-10">
        {/* Header */}
        <div className="sticky top-0 z-50 bg-gradient-to-b from-[#0D1229]/95 to-[#0D1229]/80 backdrop-blur-2xl border-b border-white/[0.08] px-4 pt-3 pb-3" style={{ animation: 'fadeIn 0.3s ease-out' }}>
          <div className="flex items-center gap-3">
            <div className="relative">
              <div className="w-20 h-20 rounded-2xl bg-gradient-to-br from-[#3B82F6]/20 to-[#22C55E]/20 border border-white/10 flex items-center justify-center overflow-hidden">
                <img src="/logo.png" alt="Logo" className="w-16 h-16 object-contain" />
              </div>
              <div className="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full bg-[#22C55E] border-2 border-[#0D1229]" />
            </div>
            <div className="flex flex-col">
              <span className="font-extrabold text-[15px] tracking-wide bg-gradient-to-r from-white via-white to-[#22C55E] bg-clip-text text-transparent">
                MODO CORRE
              </span>
              <span className="text-[10px] uppercase tracking-[0.15em] text-[#8E92B3] font-medium">Vistoria de Entrega</span>
            </div>
            <div className="ml-auto flex flex-col items-end gap-1.5">
              <Badge className="bg-gradient-to-r from-[#3B82F6]/20 to-[#3B82F6]/10 text-[#93C5FD] border-[#3B82F6]/25 hover:bg-[#3B82F6]/30 text-[11px] font-bold tracking-wider px-2.5 py-0.5">{placa.toUpperCase()}</Badge>
              <Badge className="bg-gradient-to-r from-[#22C55E]/15 to-[#22C55E]/5 text-[#4ADE80] border-[#22C55E]/20 hover:bg-[#22C55E]/25 text-[10px] font-medium px-2 py-0">Contrato #{contrato}</Badge>
            </div>
          </div>
        </div>

        {/* Stepper */}
        <Stepper />

        {/* Conteudo */}
        <div className="flex-1 flex flex-col justify-center py-4">
          {renderEtapa()}
        </div>

        {/* Navegacao */}
        {showNav && (
          <div className="bg-[#0D1229]/90 backdrop-blur-xl border-t border-white/10 px-4 py-3">
            {/* Thin progress bar at top */}
            <div className="h-[2px] bg-white/5 rounded-full mb-3 -mt-1 overflow-hidden">
              <div
                className="h-full rounded-full transition-all duration-500"
                style={{
                  width: `${((etapa + 1) / ETAPAS.length) * 100}%`,
                  background: `linear-gradient(90deg, ${STEP_THEMES[0].color}, #22C55E)`,
                }}
              />
            </div>
            <div className="flex gap-3">
              {etapa > 0 && (
                <Button
                  onClick={() => mudarEtapa(etapa - 1)}
                  className="bg-white/5 border border-white/10 text-white/60 hover:bg-white/10 hover:text-white min-h-[44px] px-4"
                >
                  <ChevronLeft className="w-4 h-4 mr-1" />
                  Voltar
                </Button>
              )}
              <Button
                onClick={handleAvancar}
                disabled={!podeAvancar() || enviando}
                className="flex-1 bg-gradient-to-r from-[#22C55E] to-[#16A34A] hover:shadow-[0_0_25px_rgba(34,197,94,0.5)] shadow-[0_4px_15px_rgba(34,197,94,0.4)] text-white disabled:opacity-30 min-h-[52px] text-base font-bold transition-all duration-200"
              >
                {etapa === ETAPA_ENVIO ? 'Finalizar' : 'Proximo'}
                {etapa < ETAPA_ENVIO && <ChevronRight className="w-4 h-4 ml-1" />}
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

export default function Page() {
  return (
    <Suspense fallback={
      <div className="min-h-screen bg-gradient-to-b from-[#080C1F] via-[#1B2043] to-[#2E4080] flex items-center justify-center">
        <div className="relative">
          <Loader2 className="w-10 h-10 animate-spin text-[#3B82F6]" />
          <div className="absolute inset-0 w-10 h-10 rounded-full shadow-[0_0_20px_rgba(59,130,246,0.4)]" />
        </div>
      </div>
    }>
      <VistoriaEntregaContent />
    </Suspense>
  )
}
