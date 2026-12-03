import { NextRequest, NextResponse } from 'next/server'
import { COOKIE_SESSAO, verificarToken } from '@/lib/sessao'
import {
  chamarBubbleArgus,
  enviarAoArgus,
  gerarMessageId,
  gravarMensagem,
  gravarRespostaArgus,
  mensagemDeFalha,
  type TipoMensagem,
} from '@/lib/argus'

// Espera o Argus (até 30 s) + gravações no Bubble: precisa de mais que o padrão da Vercel
export const maxDuration = 60

// POST /api/argus/mensagem — envia uma mensagem do operador ao Argus.
//
// Body: { sessao_id, nome, unidade, tipo: 'texto' | 'opcao' | 'audio',
//         texto?, opcao?, rotulo?, audio?: { mime, base64 }, message_id? }
//   - texto: até 1.000 caracteres
//   - opcao: id do botão (como veio em `opcoes`) + rotulo (vai para o resumo)
//   - audio: ogg/opus, webm, mp3, m4a ou wav, até 3 MB (o PDF aceita 10 MB, mas a
//     Vercel limita o corpo da requisição a ~4,5 MB e o base64 aumenta ~33%.
//     2 min de áudio gravado pela tela ficam bem abaixo disso)
//   - message_id (opcional): para reenviar a mesma mensagem sem executar de novo
//
// 200 { message_id, resposta }       resposta do Argus (mensagens, opcoes, comando...)
// 200 { message_id, erro }           Argus indisponível / erro de configuração
// 410 { erro, encerrada: true }      sessão encerrada (inatividade ou manual)
// 403 sessão de outro operador · 404 sessão não existe · 400 dados inválidos
//
// A placa e o dono da sessão vêm do Bubble, não do navegador.

const LIMITE_TEXTO = 1000
const LIMITE_AUDIO_BYTES = 3 * 1024 * 1024
const DEZ_MINUTOS_MS = 10 * 60 * 1000

const MIMES_AUDIO = new Set([
  'audio/ogg', 'audio/opus', 'audio/webm', 'audio/mpeg', 'audio/mp3',
  'audio/mp4', 'audio/m4a', 'audio/x-m4a', 'audio/aac', 'audio/wav', 'audio/x-wav', 'audio/wave',
])

function erro(mensagem: string, status: number, extra: Record<string, unknown> = {}) {
  return NextResponse.json({ erro: mensagem, ...extra }, { status })
}

export async function POST(req: NextRequest) {
  const sessaoLogin = await verificarToken(req.cookies.get(COOKIE_SESSAO)?.value)
  if (!sessaoLogin) return erro('não autenticado', 401)
  const operadorId = sessaoLogin.uid

  const body = await req.json().catch(() => null)
  const sessaoId = String(body?.sessao_id ?? '').trim()
  const tipo = String(body?.tipo ?? '') as TipoMensagem
  const nome = String(body?.nome ?? '').trim()
  const unidade = String(body?.unidade ?? '').trim()
  if (!sessaoId) return erro('sessao_id obrigatório', 400)
  if (tipo !== 'texto' && tipo !== 'opcao' && tipo !== 'audio') return erro('tipo inválido', 400)

  const idCliente = String(body?.message_id ?? '')
  const messageId = /^msg-[A-Za-z0-9-]{8,64}$/.test(idCliente) ? idCliente : gerarMessageId()

  // Monta o conteúdo conforme o tipo (e o texto que vai para o resumo)
  let texto: string | null = null
  let opcao: string | null = null
  let audio: { mime: string; base64: string } | null = null
  let textoResumo = ''

  if (tipo === 'texto') {
    texto = String(body?.texto ?? '').trim()
    if (!texto) return erro('Mensagem vazia', 400)
    if (texto.length > LIMITE_TEXTO) return erro(`Mensagem com mais de ${LIMITE_TEXTO} caracteres`, 400)
    textoResumo = texto
  } else if (tipo === 'opcao') {
    opcao = String(body?.opcao ?? '').trim()
    if (!opcao) return erro('Opção obrigatória', 400)
    textoResumo = String(body?.rotulo ?? '').trim() || opcao
  } else {
    const mime = String(body?.audio?.mime ?? '').split(';')[0].trim().toLowerCase()
    const base64 = String(body?.audio?.base64 ?? '')
    if (!MIMES_AUDIO.has(mime)) return erro('Formato de áudio não aceito (use ogg, webm, mp3, m4a ou wav)', 400)
    if (!base64) return erro('Áudio vazio', 400)
    const bytes = Math.floor((base64.length * 3) / 4)
    if (bytes > LIMITE_AUDIO_BYTES) return erro('Áudio muito grande (máximo 3 MB)', 400)
    audio = { mime, base64 }
  }

  try {
    // Confere no Bubble: sessão existe, é deste operador e ainda está ativa
    const hist = await chamarBubbleArgus('NOVO-argus-historico', { sessao_id: sessaoId })
    const sessao = (hist.sessao ?? {}) as Record<string, unknown>
    if (!sessao._id) return erro('Sessão não encontrada', 404)
    if (String(sessao.operador_id ?? '') !== operadorId) return erro('Esta sessão é de outro operador', 403)
    const ultima = Number(sessao.ultima_interacao ?? 0)
    if (sessao.status !== 'ABERTA' || !ultima || Date.now() - ultima > DEZ_MINUTOS_MS) {
      return erro('Sessão encerrada. Inicie uma nova conversa.', 410, { encerrada: true })
    }
    const placa = String(sessao.placa ?? '')

    const envio = await enviarAoArgus({
      sessao_id: sessaoId,
      message_id: messageId,
      placa,
      operador: { id: operadorId, nome, unidade },
      tipo,
      texto,
      opcao,
      audio,
    })
    if (!envio.ok) return NextResponse.json({ message_id: messageId, erro: mensagemDeFalha(envio.falha) })

    // Áudio entra no resumo com a transcrição, quando o Argus devolver
    if (tipo === 'audio') {
      const transcricao = String(envio.resposta.transcricao ?? '').trim()
      textoResumo = transcricao ? `[áudio] ${transcricao}` : '[áudio]'
    }

    const status = await gravarMensagem({
      sessao_id: sessaoId,
      message_id: messageId,
      origem: 'OPERADOR',
      tipo,
      texto: textoResumo,
    })
    // Guarda também a resposta imediata como último estado (botões voltam ao recarregar a tela).
    // Não guarda: sem mensagens (criaria a linha "[comando …]") nem comando ENVIADO — o resultado
    // desse comando vem pelo webhook e pode já ter sido gravado; gravar agora apagaria o resultado.
    const guardar = !!envio.resposta.mensagens?.length && envio.resposta.comando?.status !== 'ENVIADO'
    await gravarRespostaArgus(sessaoId, envio.resposta, guardar ? JSON.stringify(envio.resposta) : undefined)

    return NextResponse.json({ message_id: messageId, resposta: envio.resposta, status })
  } catch (err) {
    console.error('[argus/mensagem]', err)
    return erro('O servidor está um pouco lento, tenha paciência com as mensagens. Tente novamente.', 502)
  }
}
