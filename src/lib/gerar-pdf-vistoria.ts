import jsPDF from 'jspdf'

interface DadosVistoriaPDF {
  placa: string
  km: string
  contrato?: string
  cliente?: string
  vistoriadorNome?: string
  vistoriadorCpf?: string
  vistoriadorWhatsapp?: string
  fotos: { label: string; dataUrl: string | null }[]
  perguntas: { label: string; resposta: boolean | null }[]
  violacaoRastreamento: boolean | null
  observacao?: string
  localizacao?: { lat: number; lng: number } | 'negado' | null
  videos?: { label: string; url: string }[]
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = reject
    img.src = url
  })
}

let logoCache: { dataUrl: string; ratio: number } | null = null

async function carregarLogoComprimida(): Promise<{ dataUrl: string; ratio: number }> {
  if (logoCache) return logoCache
  const img = await loadImage('/LOGO-PDF.png')
  // Reduz a logo (o arquivo original é 8000px) e achata a transparência
  // sobre fundo branco, senão o jsPDF embute o PNG sem compressão (~137MB)
  const maxW = 600
  const scale = Math.min(1, maxW / img.width)
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(img.width * scale)
  canvas.height = Math.round(img.height * scale)
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
  logoCache = { dataUrl: canvas.toDataURL('image/jpeg', 0.85), ratio: img.width / img.height }
  return logoCache
}

async function drawLogo(doc: jsPDF, centerX: number, y: number): Promise<number> {
  try {
    const logo = await carregarLogoComprimida()
    const logoH = 26
    const logoW = logo.ratio * logoH
    doc.addImage(logo.dataUrl, 'JPEG', centerX - logoW / 2, y, logoW, logoH)
    return y + logoH + 10
  } catch {
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(18)
    doc.setTextColor(27, 32, 67)
    doc.text('MODO CORRE', centerX, y + 15, { align: 'center' })
    doc.setTextColor(0, 0, 0)
    return y + 24
  }
}

// Desenha a imagem reduzida e devolve em JPEG. Falha com erro se o navegador
// não abrir a imagem ou não gerar o JPEG (acontece no iPhone com pouca memória).
async function reduzirImagem(origem: string, maxDim: number, quality: number): Promise<string> {
  const img = await loadImage(origem)
  const scale = Math.min(1, maxDim / Math.max(img.width, img.height))
  const canvas = document.createElement('canvas')
  try {
    canvas.width = Math.round(img.width * scale)
    canvas.height = Math.round(img.height * scale)
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('sem contexto 2d')
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    const resultado = canvas.toDataURL('image/jpeg', quality)
    if (!resultado.startsWith('data:image/jpeg')) throw new Error('navegador não gerou o JPEG')
    return resultado
  } finally {
    // Safari só devolve a memória do canvas quando ele é zerado
    canvas.width = 0
    canvas.height = 0
  }
}

// Reduz a foto; se falhar, tenta de novo menor. Nunca devolve a original: ela
// deixa o PDF acima dos ~4,5MB que a hospedagem aceita (HTTP 413).
async function compressImage(dataUrl: string, label = 'selfie'): Promise<string> {
  for (const [maxDim, quality] of [[900, 0.5], [600, 0.5]]) {
    try {
      return await reduzirImagem(dataUrl, maxDim, quality)
    } catch (err) {
      console.error('[compressImage] falhou', { label, maxDim }, err)
    }
  }
  throw new Error(`Não foi possível processar a foto "${label}". Tire essa foto novamente.`)
}

// Uma por vez: abrir todas juntas estoura a memória do iPhone
async function comprimirFotos<T extends { label: string; dataUrl: string | null }>(fotos: T[]): Promise<T[]> {
  const resultado: T[] = []
  for (const f of fotos) {
    resultado.push(f.dataUrl ? { ...f, dataUrl: await compressImage(f.dataUrl, f.label) } : f)
  }
  return resultado
}

// Reduz a foto assim que é tirada, para a tela não guardar a original
export async function reduzirFotoTirada(file: File): Promise<string> {
  const url = URL.createObjectURL(file)
  try {
    return await reduzirImagem(url, 1280, 0.8)
  } finally {
    URL.revokeObjectURL(url)
  }
}

async function obterEndereco(lat: number, lng: number): Promise<string> {
  try {
    const res = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}`)
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const data = await res.json()
    return (data.display_name as string) || `${lat.toFixed(6)}, ${lng.toFixed(6)}`
  } catch {
    return `${lat.toFixed(6)}, ${lng.toFixed(6)}`
  }
}

async function textoLocalizacao(localizacao: { lat: number; lng: number } | 'negado' | null | undefined): Promise<string> {
  if (localizacao === 'negado') return 'Usuário negou o compartilhamento de localização'
  if (!localizacao) return 'Não disponível'
  return obterEndereco(localizacao.lat, localizacao.lng)
}

function drawField(doc: jsPDF, label: string, value: unknown, x: number, y: number, w: number, url?: string) {
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(10)
  doc.setTextColor(0, 0, 0)
  doc.text(String(label), x, y)

  doc.setFont('helvetica', 'normal')
  doc.setFontSize(10)
  const txt = value ? String(value) : '-'
  const lines = doc.splitTextToSize(txt, w - 6)
  const lineH = 5
  const boxY = y + 3
  const boxH = Math.max(10, lines.length * lineH + 4)

  doc.setDrawColor(180, 180, 180)
  doc.setLineWidth(0.3)
  doc.rect(x, boxY, w, boxH)

  if (url) {
    // doc.textWithLink() só aceita string única — se o texto quebrar em várias
    // linhas (link comprido), precisa chamar uma vez por linha, senão o jsPDF
    // quebra com "t.charCodeAt is not a function" ao receber um array
    doc.setTextColor(37, 99, 235)
    lines.forEach((line: string, i: number) => {
      doc.textWithLink(line, x + 3, boxY + 7 + i * lineH, { url })
    })
  } else {
    doc.text(lines, x + 3, boxY + 7)
  }
  doc.setTextColor(0, 0, 0)

  return boxY + boxH + 6
}

function drawPhotoWithBorder(doc: jsPDF, title: string, dataUrl: string, x: number, y: number, maxW: number, maxH: number): number {
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(12)
  doc.setTextColor(0, 0, 0)
  doc.text(title, doc.internal.pageSize.getWidth() / 2, y, { align: 'center' })

  const boxY = y + 4
  const boxX = x
  doc.setDrawColor(200, 200, 200)
  doc.setLineWidth(0.3)
  doc.rect(boxX, boxY, maxW, maxH)

  try {
    const availW = maxW - 8
    const availH = maxH - 8
    const props = doc.getImageProperties(dataUrl)
    const scale = Math.min(availW / props.width, availH / props.height)
    const imgW = props.width * scale
    const imgH = props.height * scale
    const imgX = boxX + 4 + (availW - imgW) / 2
    const imgY = boxY + 4 + (availH - imgH) / 2

    doc.addImage(dataUrl, 'JPEG', imgX, imgY, imgW, imgH)
  } catch {
    doc.setFont('helvetica', 'italic')
    doc.setFontSize(9)
    doc.setTextColor(150, 150, 150)
    doc.text('Foto não disponível', boxX + maxW / 2, boxY + maxH / 2, { align: 'center' })
    doc.setTextColor(0, 0, 0)
  }

  return boxY + maxH + 8
}

function addPageNumber(doc: jsPDF, page: number, total: number) {
  const pw = doc.internal.pageSize.getWidth()
  const ph = doc.internal.pageSize.getHeight()
  doc.setFont('courier', 'normal')
  doc.setFontSize(8)
  doc.setTextColor(100, 100, 100)
  doc.text(`Page ${page} of ${total}.`, pw - 15, ph - 8, { align: 'right' })
}

export async function gerarPdfVistoria(dados: DadosVistoriaPDF): Promise<Blob> {
  const doc = new jsPDF('p', 'mm', 'a4')
  const pw = doc.internal.pageSize.getWidth() // 210
  const margin = 20
  const contentW = pw - margin * 2
  const halfW = (contentW - 6) / 2

  const now = new Date()
  const dataHora = `${String(now.getDate()).padStart(2, '0')}/${String(now.getMonth() + 1).padStart(2, '0')}/${now.getFullYear()} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`

  const fotosComprimidas = await comprimirFotos(dados.fotos)

  // ═══ PÁGINA 1: Cabeçalho ═══
  let y = 20
  y = await drawLogo(doc, pw / 2, y)

  // Título
  y += 10
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(20)
  doc.setTextColor(0, 0, 0)
  doc.text('Relatório de Vistoria', pw / 2, y, { align: 'center' })
  y += 14

  // Campos em 2 colunas
  const leftX = margin
  const rightX = margin + halfW + 6

  // Linha 1: Contrato + Cliente
  const yBeforeContrato = y
  y = drawField(doc, 'Número do Contrato:', dados.contrato || '-', leftX, y, halfW)
  drawField(doc, 'Cliente:', dados.cliente || '-', rightX, yBeforeContrato, halfW)

  // Linha 2: Data e Hora (full width)
  y = drawField(doc, 'Data e Hora:', dataHora, leftX, y, contentW)

  // Linha 3: Placa + KM
  const yBeforePlaca = y
  y = drawField(doc, 'Placa:', dados.placa, leftX, y, halfW)
  drawField(doc, 'KM Atual:', `${dados.km} km`, rightX, yBeforePlaca, halfW)

  // Linha 4: Vistoriador Nome + CPF
  const yBeforeVist = y
  y = drawField(doc, 'Nome do Vistoriador:', dados.vistoriadorNome || '-', leftX, y, halfW)
  drawField(doc, 'CPF do Vistoriador:', dados.vistoriadorCpf || '-', rightX, yBeforeVist, halfW)

  // Linha 5: WhatsApp do Vistoriador (full width)
  y = drawField(doc, 'WhatsApp do Vistoriador:', dados.vistoriadorWhatsapp || '-', leftX, y, contentW)

  // Localização
  const locText = await textoLocalizacao(dados.localizacao)
  y = drawField(doc, 'Localização da Vistoria:', locText, leftX, y, contentW)

  // Vídeos
  for (const video of dados.videos ?? []) {
    if (!video.url) continue
    y = drawField(doc, `${video.label}:`, video.url, leftX, y, contentW, video.url)
  }

  // ═══ PÁGINAS SEGUINTES: 2 fotos por página ═══
  const remainingFotos = fotosComprimidas.filter(f => f.dataUrl)
  let fotoIndex = 0

  while (fotoIndex < remainingFotos.length) {
    doc.addPage()
    let pageY = 15

    // Foto 1 da página
    const fotoA = remainingFotos[fotoIndex]
    if (fotoA?.dataUrl) {
      const fotoH = 120
      pageY = drawPhotoWithBorder(doc, fotoA.label.toUpperCase(), fotoA.dataUrl, margin, pageY, contentW, fotoH)
    }
    fotoIndex++

    // Foto 2 da página
    if (fotoIndex < remainingFotos.length) {
      pageY += 4
      const fotoB = remainingFotos[fotoIndex]
      if (fotoB?.dataUrl) {
        const fotoH = 120
        pageY = drawPhotoWithBorder(doc, fotoB.label.toUpperCase(), fotoB.dataUrl, margin, pageY, contentW, fotoH)
      }
      fotoIndex++
    }
  }

  // ═══ PÁGINA DE PERGUNTAS / RESPOSTAS ═══
  doc.addPage()
  let qy = 20

  doc.setFont('helvetica', 'bold')
  doc.setFontSize(16)
  doc.setTextColor(27, 32, 67)
  doc.text('Respostas da Vistoria', pw / 2, qy, { align: 'center' })
  qy += 12

  // Tabela de perguntas
  const colLabelW = contentW - 30
  const colRespW = 30

  // Cabeçalho da tabela
  doc.setFillColor(27, 32, 67)
  doc.rect(margin, qy, contentW, 9, 'F')
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(9)
  doc.setTextColor(255, 255, 255)
  doc.text('Pergunta', margin + 3, qy + 6)
  doc.text('Resposta', margin + colLabelW + 3, qy + 6)
  qy += 9

  doc.setFontSize(9)
  dados.perguntas.forEach((p, i) => {
    if (p.resposta === null) return

    const isEven = i % 2 === 0
    if (isEven) {
      doc.setFillColor(245, 245, 245)
      doc.rect(margin, qy, contentW, 8, 'F')
    }

    doc.setDrawColor(220, 220, 220)
    doc.setLineWidth(0.2)
    doc.line(margin, qy + 8, margin + contentW, qy + 8)

    doc.setFont('helvetica', 'normal')
    doc.setTextColor(50, 50, 50)
    doc.text(p.label, margin + 3, qy + 5.5)

    const resp = p.resposta ? 'SIM' : 'NÃO'
    if (p.resposta) {
      doc.setTextColor(220, 38, 38) // red
    } else {
      doc.setTextColor(22, 163, 74) // green
    }
    doc.setFont('helvetica', 'bold')
    doc.text(resp, margin + colLabelW + 3, qy + 5.5)

    qy += 8
  })

  // Violação rastreamento
  qy += 8
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(11)
  doc.setTextColor(27, 32, 67)
  doc.text('Violação do Rastreamento:', margin, qy)

  doc.setFont('helvetica', 'bold')
  doc.setFontSize(11)
  if (dados.violacaoRastreamento) {
    doc.setTextColor(220, 38, 38)
    doc.text('SIM', margin + 60, qy)
  } else {
    doc.setTextColor(22, 163, 74)
    doc.text('NÃO', margin + 60, qy)
  }
  qy += 10

  // Observação
  if (dados.observacao?.trim()) {
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(11)
    doc.setTextColor(27, 32, 67)
    doc.text('Observações:', margin, qy)
    qy += 6

    doc.setFont('helvetica', 'normal')
    doc.setFontSize(10)
    doc.setTextColor(50, 50, 50)
    const lines = doc.splitTextToSize(dados.observacao.trim(), contentW)
    doc.text(lines, margin, qy)
  }

  // Numerar todas as páginas
  const totalPages = doc.getNumberOfPages()
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i)
    addPageNumber(doc, i, totalPages)
  }

  const blob = doc.output('blob')
  console.log('[gerarPdfVistoria] tamanho final do PDF (MB):', (blob.size / 1024 / 1024).toFixed(2))
  return blob
}

// ═══════════════════════════════════════════════════════════
// Vistoria de Entrega (página pública)
// ═══════════════════════════════════════════════════════════

interface DadosVistoriaEntregaPDF {
  placa: string
  contrato: string
  km: string
  selfieDataUrl: string | null
  fotos: { label: string; dataUrl: string | null }[]
  geoLocation: { lat: number; lng: number } | 'negado' | null
  videoUrl?: string
}

export async function gerarPdfVistoriaEntrega(dados: DadosVistoriaEntregaPDF): Promise<Blob> {
  const doc = new jsPDF('p', 'mm', 'a4')
  const pw = doc.internal.pageSize.getWidth()
  const ph = doc.internal.pageSize.getHeight()
  const margin = 20
  const contentW = pw - margin * 2
  const halfW = (contentW - 6) / 2

  const now = new Date()
  const dataHora = `${String(now.getDate()).padStart(2, '0')}/${String(now.getMonth() + 1).padStart(2, '0')}/${now.getFullYear()} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`

  const selfieComprimida = dados.selfieDataUrl ? await compressImage(dados.selfieDataUrl) : null
  const fotosComprimidas = await comprimirFotos(dados.fotos)

  // ═══ PÁGINA 1: Cabeçalho + Selfie ═══
  let y = 20
  y = await drawLogo(doc, pw / 2, y)

  y += 10
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(18)
  doc.setTextColor(0, 0, 0)
  doc.text('Relatório de Vistoria de Entrega', pw / 2, y, { align: 'center' })
  y += 14

  const leftX = margin
  const rightX = margin + halfW + 6

  // Contrato + Placa
  const yBeforeContrato = y
  y = drawField(doc, 'Contrato:', dados.contrato, leftX, y, halfW)
  drawField(doc, 'Placa:', dados.placa, rightX, yBeforeContrato, halfW)

  // KM + Data/Hora
  const yBeforeKm = y
  y = drawField(doc, 'KM:', `${dados.km} km`, leftX, y, halfW)
  drawField(doc, 'Data e Hora:', dataHora, rightX, yBeforeKm, halfW)

  // Localização
  const locText = await textoLocalizacao(dados.geoLocation)
  y = drawField(doc, 'Localização:', locText, leftX, y, contentW)

  // Vídeo
  if (dados.videoUrl) {
    y = drawField(doc, 'Vídeo da Vistoria:', dados.videoUrl, leftX, y, contentW, dados.videoUrl)
  }

  // Selfie
  if (selfieComprimida) {
    y += 4
    const fotoH = Math.min(120, ph - y - 20)
    y = drawPhotoWithBorder(doc, 'SELFIE DO LOCATÁRIO', selfieComprimida, margin, y, contentW, fotoH)
  }

  // ═══ PÁGINAS SEGUINTES: 2 fotos por página ═══
  const fotosComDados = fotosComprimidas.filter(f => f.dataUrl)
  let fotoIndex = 0

  while (fotoIndex < fotosComDados.length) {
    doc.addPage()
    let pageY = 15

    const fotoA = fotosComDados[fotoIndex]
    if (fotoA?.dataUrl) {
      pageY = drawPhotoWithBorder(doc, fotoA.label.toUpperCase(), fotoA.dataUrl, margin, pageY, contentW, 120)
    }
    fotoIndex++

    if (fotoIndex < fotosComDados.length) {
      pageY += 4
      const fotoB = fotosComDados[fotoIndex]
      if (fotoB?.dataUrl) {
        drawPhotoWithBorder(doc, fotoB.label.toUpperCase(), fotoB.dataUrl, margin, pageY, contentW, 120)
      }
      fotoIndex++
    }
  }

  // Numerar todas as páginas
  const totalPages = doc.getNumberOfPages()
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i)
    addPageNumber(doc, i, totalPages)
  }

  const blob = doc.output('blob')
  console.log('[gerarPdfVistoriaEntrega] tamanho final do PDF (MB):', (blob.size / 1024 / 1024).toFixed(2))
  return blob
}

// ═══════════════════════════════════════════════════════════
// Vistoria de Entrega — modelo novo (só /vistoria-entrega).
// Substituição e retirada continuam no gerarPdfVistoriaEntrega acima.
// ═══════════════════════════════════════════════════════════

export const TERMO_RASTREADOR_TITULO = 'Termo de aceite do rastreador e bloqueador'
export const TERMO_RASTREADOR_TEXTO =
  'Declaro estar ciente de que o veículo locado possui rastreador e bloqueador instalados, de propriedade da locadora, que permitem o monitoramento da localização do veículo em tempo real e o bloqueio remoto em caso de inadimplência, uso indevido, roubo, furto ou descumprimento do contrato. Autorizo a coleta e o tratamento dos dados de localização do veículo para fins de segurança, gestão da frota e execução do contrato, nos termos da Lei nº 13.709/2018 (LGPD). Comprometo-me a não remover, violar, desconectar ou interferir no funcionamento do equipamento, sob pena das sanções previstas em contrato e na lei.'

export const TERMO_CIENCIA_TITULO = 'Declaração do locatário'
export const TERMO_CIENCIA_TEXTO =
  'EU DECLARO QUE TESTEI O SISTEMA DE BLOQUEIO DO VEÍCULO E O MESMO SE ENCONTRA COM RASTREADOR E BLOQUEADOR ATIVO, BEM COMO DECLARO QUE ESSA VISTORIA FOI FEITA DO MEU PRÓPRIO CELULAR E POR MIM, SEM A INTERFERÊNCIA DE TERCEIROS.'

const TEXTO_REGISTRO_ACEITE =
  'Aceite eletrônico realizado pelo próprio locatário no aplicativo Modo Corre, vinculado à selfie, ao IP, ao modelo do aparelho e à geolocalização registrados acima, com validade nos termos da MP nº 2.200-2/2001 e da Lei nº 14.063/2020.'

export interface DadosVistoriaEntregaNovoPDF {
  placa: string
  contrato: string
  km: string
  dataHora: Date
  locatario: string
  cpf: string
  modeloMoto: string
  unidade: string
  selfieDataUrl: string | null
  // Na ordem da grade: placa, frente, traseira, lado direito, lado esquerdo
  fotos: { label: string; dataUrl: string | null }[]
  geoLocation: { lat: number; lng: number } | 'negado' | null
  rastreador: { lat: number; lng: number; dataHora: string | null } | null
  rastreadorAtivo: boolean
  dispositivo: { modelo: string; sistema: string }
  ip: string
  videoUrl?: string
  aceiteRastreador: Date | null
  aceiteCiencia: Date | null
}

type RGB = [number, number, number]
const COR_ESCURA: RGB = [22, 30, 43]
const COR_VERDE: RGB = [16, 168, 107]
const COR_VERMELHA: RGB = [220, 38, 38]
const COR_TEXTO: RGB = [33, 37, 41]
const COR_ROTULO: RGB = [108, 117, 125]
const COR_CARTAO: RGB = [244, 246, 249]
const COR_BORDA: RGB = [222, 226, 232]
const COR_LINK: RGB = [37, 99, 235]

function fmtDataHora(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`
}

// CPF (11 dígitos) ou CNPJ (14 dígitos) com pontuação; outro formato fica como veio
function fmtCpfCnpj(valor: string): string {
  const d = valor.replace(/\D/g, '')
  if (d.length === 11) return d.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4')
  if (d.length === 14) return d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5')
  return valor
}

function fmtCoord(lat: number, lng: number): string {
  return `${lat.toFixed(6)}, ${lng.toFixed(6)}`
}

function linkMapa(lat: number, lng: number): string {
  return `https://www.google.com/maps?q=${lat},${lng}`
}

// Distância em metros entre dois pontos (haversine)
function distanciaMetros(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371000
  const rad = (g: number) => (g * Math.PI) / 180
  const dLat = rad(b.lat - a.lat)
  const dLng = rad(b.lng - a.lng)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}

function fmtDistancia(m: number): string {
  return m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1).replace('.', ',')} km`
}

async function cabecalhoNovo(doc: jsPDF, subtitulo: string, direita1: string, direita2: string) {
  const pw = doc.internal.pageSize.getWidth()
  const alturaFaixa = 24

  doc.setFillColor(...COR_ESCURA)
  doc.rect(0, 0, pw, alturaFaixa, 'F')
  doc.setFillColor(...COR_VERDE)
  doc.rect(0, alturaFaixa, pw, 1.2, 'F')

  // Logo dentro de um quadro branco
  const boxX = 14, boxY = 4.5, boxW = 27, boxH = 15
  doc.setFillColor(255, 255, 255)
  doc.roundedRect(boxX, boxY, boxW, boxH, 2, 2, 'F')
  try {
    const logo = await carregarLogoComprimida()
    const maxW = boxW - 4, maxH = boxH - 3
    let w = maxW, h = w / logo.ratio
    if (h > maxH) { h = maxH; w = h * logo.ratio }
    doc.addImage(logo.dataUrl, 'JPEG', boxX + (boxW - w) / 2, boxY + (boxH - h) / 2, w, h)
  } catch {
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(9)
    doc.setTextColor(...COR_ESCURA)
    doc.text('MODO CORRE', boxX + boxW / 2, boxY + boxH / 2 + 1.5, { align: 'center' })
  }

  doc.setTextColor(255, 255, 255)
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(15)
  doc.text('Relatório de Vistoria de Entrega', 46, 11.5)
  doc.setFont('helvetica', 'normal')
  doc.setFontSize(8.5)
  doc.setTextColor(190, 198, 210)
  doc.text(subtitulo, 46, 17.5)

  doc.setFont('helvetica', 'bold')
  doc.setFontSize(10)
  doc.setTextColor(255, 255, 255)
  doc.text(direita1, pw - 14, 11.5, { align: 'right' })
  doc.setFont('helvetica', 'normal')
  doc.setFontSize(8.5)
  doc.setTextColor(190, 198, 210)
  doc.text(direita2, pw - 14, 17.5, { align: 'right' })
}

function tituloSecao(doc: jsPDF, texto: string, x: number, y: number): number {
  doc.setFillColor(...COR_VERDE)
  doc.rect(x, y - 4.2, 1.3, 5.6, 'F')
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(11)
  doc.setTextColor(...COR_TEXTO)
  doc.text(texto, x + 4, y)
  return y + 5
}

interface ItemCartao {
  rotulo: string
  valor: string
  cor?: RGB
  // false = texto normal (endereço, link do vídeo); padrão negrito
  negrito?: boolean
  // link pequeno ao lado do valor (ex: "ver no mapa")
  link?: { texto: string; url: string }
  // o próprio valor vira link (ex: vídeo)
  valorLink?: string
}

const ALTURA_LINHA_NEGRITO = 4.6
const ALTURA_LINHA_NORMAL = 4.2

function linhasDoCartao(doc: jsPDF, item: ItemCartao, w: number): string[] {
  const negrito = item.negrito ?? true
  doc.setFont('helvetica', negrito ? 'bold' : 'normal')
  doc.setFontSize(negrito ? 10 : 9)
  return doc.splitTextToSize(item.valor || '-', w - 8)
}

function alturaCartao(doc: jsPDF, item: ItemCartao, w: number): number {
  const n = linhasDoCartao(doc, item, w).length
  return 9.5 + n * ((item.negrito ?? true) ? ALTURA_LINHA_NEGRITO : ALTURA_LINHA_NORMAL)
}

// Cartão cinza com rótulo pequeno em cima e valor embaixo
function desenharCartao(doc: jsPDF, item: ItemCartao, x: number, y: number, w: number, h: number) {
  const negrito = item.negrito ?? true
  const linhas = linhasDoCartao(doc, item, w)
  const alturaLinha = negrito ? ALTURA_LINHA_NEGRITO : ALTURA_LINHA_NORMAL

  doc.setFillColor(...COR_CARTAO)
  doc.setDrawColor(...COR_BORDA)
  doc.setLineWidth(0.25)
  doc.roundedRect(x, y, w, h, 1.5, 1.5, 'FD')

  doc.setFont('helvetica', 'normal')
  doc.setFontSize(7)
  doc.setTextColor(...COR_ROTULO)
  doc.text(item.rotulo.toUpperCase(), x + 4, y + 5)

  doc.setFont('helvetica', negrito ? 'bold' : 'normal')
  doc.setFontSize(negrito ? 10 : 9)
  doc.setTextColor(...(item.valorLink ? COR_LINK : item.cor ?? COR_TEXTO))
  linhas.forEach((l, i) => {
    const ly = y + 10.5 + i * alturaLinha
    if (item.valorLink) doc.textWithLink(l, x + 4, ly, { url: item.valorLink })
    else doc.text(l, x + 4, ly)
  })

  if (item.link && linhas.length === 1) {
    const larguraValor = doc.getTextWidth(linhas[0])
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(7.5)
    doc.setTextColor(...COR_LINK)
    doc.textWithLink(item.link.texto, x + 4 + larguraValor + 3, y + 10.5, { url: item.link.url })
  }

  doc.setTextColor(...COR_TEXTO)
}

// Linha de cartões lado a lado, todos com a altura do maior. Devolve a altura.
function linhaCartoes(doc: jsPDF, itens: ItemCartao[], x: number, y: number, larguraTotal: number, espaco = 3.5): number {
  const w = (larguraTotal - espaco * (itens.length - 1)) / itens.length
  const h = Math.max(...itens.map((it) => alturaCartao(doc, it, w)))
  itens.forEach((it, i) => desenharCartao(doc, it, x + i * (w + espaco), y, w, h))
  return h
}

function iconeCheck(doc: jsPDF, x: number, y: number, tam = 3.6) {
  doc.setFillColor(...COR_VERDE)
  doc.roundedRect(x, y, tam, tam, 0.6, 0.6, 'F')
  doc.setDrawColor(255, 255, 255)
  doc.setLineWidth(0.5)
  doc.line(x + tam * 0.22, y + tam * 0.52, x + tam * 0.42, y + tam * 0.72)
  doc.line(x + tam * 0.42, y + tam * 0.72, x + tam * 0.78, y + tam * 0.3)
}

function linhaAceite(doc: jsPDF, quando: Date | null, x: number, y: number) {
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(8)
  if (quando) {
    iconeCheck(doc, x, y - 3)
    doc.setTextColor(...COR_VERDE)
    doc.text(`ACEITO PELO LOCATÁRIO EM ${fmtDataHora(quando)}`, x + 6, y)
  } else {
    doc.setTextColor(...COR_VERMELHA)
    doc.text('NÃO ACEITO', x, y)
  }
  doc.setTextColor(...COR_TEXTO)
}

function desenharImagemAjustada(doc: jsPDF, dataUrl: string, x: number, y: number, w: number, h: number) {
  const props = doc.getImageProperties(dataUrl)
  const escala = Math.min(w / props.width, h / props.height)
  const iw = props.width * escala
  const ih = props.height * escala
  doc.addImage(dataUrl, 'JPEG', x + (w - iw) / 2, y + (h - ih) / 2, iw, ih)
}

// Cartão de termo: título, texto e linha "Aceito pelo locatário em ...". Devolve a altura.
function cartaoTermo(doc: jsPDF, titulo: string, texto: string, textoNegrito: boolean, destaque: boolean, aceite: Date | null, x: number, y: number, w: number): number {
  const lineH = 4.6
  doc.setFont('helvetica', textoNegrito ? 'bold' : 'normal')
  doc.setFontSize(9.5)
  const linhas: string[] = doc.splitTextToSize(texto, w - 16)
  const h = 14 + linhas.length * lineH + 10

  if (destaque) {
    doc.setFillColor(236, 248, 241)
    doc.setDrawColor(...COR_VERDE)
    doc.setLineWidth(0.5)
  } else {
    doc.setFillColor(...COR_CARTAO)
    doc.setDrawColor(...COR_BORDA)
    doc.setLineWidth(0.25)
  }
  doc.roundedRect(x, y, w, h, 1.5, 1.5, 'FD')

  doc.setFont('helvetica', 'bold')
  doc.setFontSize(10)
  doc.setTextColor(...COR_TEXTO)
  doc.text(titulo, x + 8, y + 8)

  doc.setFont('helvetica', textoNegrito ? 'bold' : 'normal')
  doc.setFontSize(9.5)
  linhas.forEach((l, i) => doc.text(l, x + 8, y + 14 + i * lineH))

  linhaAceite(doc, aceite, x + 8, y + h - 5)
  return h
}

export async function gerarPdfVistoriaEntregaNovo(dados: DadosVistoriaEntregaNovoPDF): Promise<Blob> {
  const doc = new jsPDF('p', 'mm', 'a4')
  const pw = doc.internal.pageSize.getWidth()
  const ph = doc.internal.pageSize.getHeight()
  const margem = 14
  const largura = pw - margem * 2
  const gap = 3.5

  const dataHora = fmtDataHora(dados.dataHora)
  const direita1 = `Contrato ${dados.contrato}  ·  ${dados.placa}`

  const selfie = dados.selfieDataUrl ? await compressImage(dados.selfieDataUrl) : null
  const fotos = await comprimirFotos(dados.fotos)
  const endereco = await textoLocalizacao(dados.geoLocation)

  const celular = dados.geoLocation && dados.geoLocation !== 'negado' ? dados.geoLocation : null
  const moto = dados.rastreador
  const textoCelular = celular
    ? fmtCoord(celular.lat, celular.lng)
    : dados.geoLocation === 'negado' ? 'Localização negada pelo locatário' : 'Não disponível'

  // ═══ PÁGINA 1: dados, geolocalização, dispositivo, vídeo ═══
  await cabecalhoNovo(doc, 'Modo Corre · Gestão de frota', direita1, dataHora)
  let y = 36

  y = tituloSecao(doc, 'DADOS DA ENTREGA', margem, y) + 1
  y += linhaCartoes(doc, [
    { rotulo: 'Contrato', valor: dados.contrato },
    { rotulo: 'Placa', valor: dados.placa },
    { rotulo: 'KM', valor: `${dados.km} km` },
    { rotulo: 'Data e hora', valor: dataHora },
  ], margem, y, largura) + gap
  y += linhaCartoes(doc, [
    { rotulo: 'Locatário', valor: dados.locatario },
    { rotulo: 'CPF / CNPJ', valor: fmtCpfCnpj(dados.cpf) },
    { rotulo: 'Modelo da moto', valor: dados.modeloMoto },
    { rotulo: 'Unidade', valor: dados.unidade },
  ], margem, y, largura) + gap
  y += linhaCartoes(doc, [
    { rotulo: 'Endereço da vistoria', valor: endereco, negrito: false },
  ], margem, y, largura) + 8

  y = tituloSecao(doc, 'GEOLOCALIZAÇÃO', margem, y) + 1
  y += linhaCartoes(doc, [
    {
      rotulo: 'Celular do locatário (lat, long)',
      valor: textoCelular,
      link: celular ? { texto: 'ver no mapa', url: linkMapa(celular.lat, celular.lng) } : undefined,
    },
    {
      rotulo: 'Moto — rastreador (lat, long)',
      valor: moto ? fmtCoord(moto.lat, moto.lng) : 'Não disponível',
      link: moto ? { texto: 'ver no mapa', url: linkMapa(moto.lat, moto.lng) } : undefined,
    },
  ], margem, y, largura) + gap
  y += linhaCartoes(doc, [
    {
      rotulo: 'Distância celular × moto',
      valor: celular && moto ? fmtDistancia(distanciaMetros(celular, moto)) : 'Não disponível',
      cor: celular && moto ? COR_VERDE : undefined,
    },
    {
      rotulo: 'Posição do rastreador em',
      valor: moto?.dataHora ? fmtDataHora(new Date(moto.dataHora)) : 'Não disponível',
    },
  ], margem, y, largura) + 8

  y = tituloSecao(doc, 'DISPOSITIVO DO LOCATÁRIO', margem, y) + 1
  y += linhaCartoes(doc, [
    { rotulo: 'Modelo do celular', valor: dados.dispositivo.modelo },
    { rotulo: 'Endereço IP', valor: dados.ip },
  ], margem, y, largura) + gap
  y += linhaCartoes(doc, [
    { rotulo: 'Sistema / navegador', valor: dados.dispositivo.sistema },
    {
      rotulo: 'Status do rastreador',
      valor: dados.rastreadorAtivo ? 'Rastreador e bloqueador ativos' : 'Rastreador sem sinal',
      cor: dados.rastreadorAtivo ? COR_VERDE : COR_VERMELHA,
    },
  ], margem, y, largura) + 8

  if (dados.videoUrl) {
    y = tituloSecao(doc, 'VÍDEO DA VISTORIA', margem, y) + 1
    linhaCartoes(doc, [
      { rotulo: 'Link do vídeo', valor: dados.videoUrl, negrito: false, valorLink: dados.videoUrl },
    ], margem, y, largura)
  }

  // ═══ PÁGINA 2: fotos em grade 3×2 ═══
  doc.addPage()
  await cabecalhoNovo(doc, 'Registro fotográfico', direita1, dataHora)
  y = tituloSecao(doc, 'FOTOS DA VISTORIA', margem, 36) + 1

  const grade = [{ label: 'Selfie do locatário', dataUrl: selfie }, ...fotos]
  const colunas = 3
  const espacoFoto = 5
  const celW = (largura - espacoFoto * (colunas - 1)) / colunas
  const celH = 106
  const legendaH = 9
  grade.forEach((f, i) => {
    const cx = margem + (i % colunas) * (celW + espacoFoto)
    const cy = y + Math.floor(i / colunas) * (celH + espacoFoto)
    const areaH = celH - legendaH - 2
    doc.setFillColor(...COR_CARTAO)
    doc.setDrawColor(...COR_BORDA)
    doc.setLineWidth(0.25)
    doc.roundedRect(cx, cy, celW, celH, 1.5, 1.5, 'FD')
    let desenhou = false
    if (f.dataUrl) {
      try {
        desenharImagemAjustada(doc, f.dataUrl, cx + 1, cy + 1, celW - 2, areaH)
        desenhou = true
      } catch { /* cai no aviso abaixo */ }
    }
    if (!desenhou) {
      doc.setFont('helvetica', 'italic')
      doc.setFontSize(8)
      doc.setTextColor(...COR_ROTULO)
      doc.text('Foto não disponível', cx + celW / 2, cy + areaH / 2, { align: 'center' })
    }
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(7.5)
    doc.setTextColor(...COR_TEXTO)
    doc.text(f.label.toUpperCase(), cx + celW / 2, cy + celH - 3.5, { align: 'center' })
  })

  // ═══ PÁGINA 3: termos e registro do aceite ═══
  doc.addPage()
  await cabecalhoNovo(doc, 'Termos de aceite', direita1, dataHora)

  y = tituloSecao(doc, 'TERMO DE ACEITE DO RASTREADOR', margem, 36) + 1
  y += cartaoTermo(doc, TERMO_RASTREADOR_TITULO, TERMO_RASTREADOR_TEXTO, false, false, dados.aceiteRastreador, margem, y, largura) + 8

  y = tituloSecao(doc, 'TERMO DE CIÊNCIA', margem, y) + 1
  y += cartaoTermo(doc, TERMO_CIENCIA_TITULO, TERMO_CIENCIA_TEXTO, true, true, dados.aceiteCiencia, margem, y, largura) + 8

  // Data do aceite = o último dos dois aceites
  const aceites = [dados.aceiteRastreador, dados.aceiteCiencia].filter((d): d is Date => !!d)
  const dataAceite = aceites.length ? new Date(Math.max(...aceites.map((d) => d.getTime()))) : null

  y = tituloSecao(doc, 'REGISTRO ELETRÔNICO DO ACEITE', margem, y) + 1
  y += linhaCartoes(doc, [
    { rotulo: 'Locatário', valor: dados.locatario },
    { rotulo: 'CPF / CNPJ', valor: fmtCpfCnpj(dados.cpf) },
  ], margem, y, largura) + gap
  y += linhaCartoes(doc, [
    { rotulo: 'Data e hora do aceite', valor: dataAceite ? fmtDataHora(dataAceite) : 'Não aceito' },
    { rotulo: 'Endereço IP', valor: dados.ip },
  ], margem, y, largura) + gap
  y += linhaCartoes(doc, [
    { rotulo: 'Modelo do celular', valor: dados.dispositivo.modelo },
    { rotulo: 'Localização do celular', valor: textoCelular },
  ], margem, y, largura) + 6

  // Selfie pequena + texto legal
  const selfieTam = 38
  let xTexto = margem
  if (selfie) {
    doc.setDrawColor(...COR_BORDA)
    doc.setLineWidth(0.25)
    doc.rect(margem, y, selfieTam, selfieTam)
    try { desenharImagemAjustada(doc, selfie, margem + 0.5, y + 0.5, selfieTam - 1, selfieTam - 1) } catch { /* sem selfie */ }
    xTexto = margem + selfieTam + 6
  }
  doc.setFont('helvetica', 'normal')
  doc.setFontSize(8)
  doc.setTextColor(...COR_ROTULO)
  const linhasLegal: string[] = doc.splitTextToSize(TEXTO_REGISTRO_ACEITE, pw - margem - xTexto)
  linhasLegal.forEach((l, i) => doc.text(l, xTexto, y + 4 + i * 3.8))

  // Rodapé em todas as páginas
  const total = doc.getNumberOfPages()
  const textoRodape = `Modo Corre · Vistoria de entrega · Contrato ${dados.contrato} · ${dados.placa}`
  for (let i = 1; i <= total; i++) {
    doc.setPage(i)
    doc.setDrawColor(...COR_BORDA)
    doc.setLineWidth(0.25)
    doc.line(margem, ph - 13, pw - margem, ph - 13)
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(7.5)
    doc.setTextColor(...COR_ROTULO)
    doc.text(textoRodape, margem, ph - 8)
    doc.text(`Página ${i} de ${total}`, pw - margem, ph - 8, { align: 'right' })
  }

  const blob = doc.output('blob')
  console.log('[gerarPdfVistoriaEntregaNovo] tamanho final do PDF (MB):', (blob.size / 1024 / 1024).toFixed(2))
  return blob
}
