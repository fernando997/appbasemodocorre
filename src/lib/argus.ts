// Canal Argus — funções do servidor (rotas /api/argus/*).
// Só roda no servidor — nunca importar em componente 'use client'.
//
// - chamarBubbleArgus: workflows NOVO-argus-* (sessões e mensagens no Bubble)
// - enviarAoArgus: POST da mensagem do operador ao Argus (X-Argus-Token)
// - gravarMensagem / gravarRespostaArgus: guarda as mensagens da sessão

import { ARGUS_BUBBLE_VERSAO, ARGUS_TOKEN, ARGUS_URL, BUBBLE_BASE, BUBBLE_KEY, BUBBLE_PRIVATE_KEY } from '@/lib/config'
import { ARGUS_SIMULADO_ATIVO, simularArgus } from '@/lib/argus-simulado'

export type ArgusOpcao = { id: string; rotulo: string }
export type ArgusMensagem = { id: string; texto: string }
export type ArgusComando = {
  comando_id: string
  acao: string
  status: string
  enviado_em?: string
  finalizado_em?: string
}
export type ArgusResposta = {
  ok?: boolean
  sessao_id?: string
  em_resposta_a?: string
  transcricao?: string | null
  mensagens?: ArgusMensagem[]
  opcoes?: ArgusOpcao[]
  aguardando?: string | null
  comando?: ArgusComando | null
}

export type Operador = { id: string; nome: string; unidade: string }

export type TipoMensagem = 'inicio' | 'texto' | 'audio' | 'opcao'

export type EnvioArgus = {
  sessao_id: string
  message_id: string
  placa: string
  operador: Operador
  tipo: TipoMensagem
  texto?: string | null
  opcao?: string | null
  audio?: { mime: string; base64?: string; url?: string } | null
}

// Resultado do envio: ok, ou o tipo de falha que a tela mostra
// - indisponivel: HTTP 503 ou sem resposta em 30 s ("Argus indisponível...")
// - config: HTTP 400/401 (token, IP ou formato errado do nosso lado)
// - erro: qualquer outra falha
export type ResultadoEnvio =
  | { ok: true; resposta: ArgusResposta }
  | { ok: false; falha: 'indisponivel' | 'config' | 'erro'; status?: number; detalhe?: string }

const TIMEOUT_ARGUS_MS = 30_000

// Horário atual em ISO 8601 com fuso de Brasília (-03:00), como o PDF pede
export function agoraBrasilia(): string {
  const d = new Date(Date.now() - 3 * 60 * 60 * 1000)
  return d.toISOString().slice(0, 19) + '-03:00'
}

// sessao_id gerado pelo portal: BASE-AAAAMMDD-<aleatório>
export function gerarSessaoId(): string {
  const dia = agoraBrasilia().slice(0, 10).replace(/-/g, '')
  const aleatorio = crypto.randomUUID().replace(/-/g, '').slice(0, 10).toUpperCase()
  return `BASE-${dia}-${aleatorio}`
}

export function gerarMessageId(): string {
  return `msg-${crypto.randomUUID()}`
}

// Placa sem hífen, maiúscula
export function normalizarPlaca(placa: unknown): string {
  return String(placa ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')
}

function urlBubble(endpoint: string): string {
  if (!ARGUS_BUBBLE_VERSAO) return `${BUBBLE_BASE}/${endpoint}`
  const base = new URL(BUBBLE_BASE)
  base.pathname = `/version-${ARGUS_BUBBLE_VERSAO}${base.pathname}`
  return `${base.toString().replace(/\/$/, '')}/${endpoint}`
}

// Chama um workflow NOVO-argus-* e devolve o `response` do Bubble (ou lança erro)
export async function chamarBubbleArgus(
  endpoint: string,
  body: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const res = await fetch(urlBubble(endpoint), {
    method: 'POST',
    headers: { Authorization: `Bearer ${BUBBLE_PRIVATE_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ apikey: BUBBLE_KEY, ...body }),
  })
  const texto = await res.text()
  let data: { status?: string; response?: Record<string, unknown> } | null = null
  try { data = JSON.parse(texto) } catch {}
  if (!res.ok || data?.status !== 'success') {
    throw new Error(`Bubble ${endpoint} falhou (HTTP ${res.status}): ${texto.slice(0, 300)}`)
  }
  return data.response ?? {}
}

// Envia a mensagem do operador ao Argus
export async function enviarAoArgus(envio: EnvioArgus): Promise<ResultadoEnvio> {
  // Respostas prontas para ver o fluxo (ARGUS_SIMULADO=1, nunca em produção)
  if (ARGUS_SIMULADO_ATIVO) return simularArgus(envio)

  const corpo = {
    sessao_id: envio.sessao_id,
    message_id: envio.message_id,
    placa: envio.placa,
    operador: envio.operador,
    tipo: envio.tipo,
    texto: envio.texto ?? null,
    opcao: envio.opcao ?? null,
    audio: envio.audio ?? null,
    enviado_em: agoraBrasilia(),
  }
  let res: Response
  try {
    res = await fetch(ARGUS_URL, {
      method: 'POST',
      headers: { 'X-Argus-Token': ARGUS_TOKEN ?? '', 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify(corpo),
      signal: AbortSignal.timeout(TIMEOUT_ARGUS_MS),
    })
  } catch (err) {
    // Timeout (30 s) ou falha de rede
    return { ok: false, falha: 'indisponivel', detalhe: String(err) }
  }

  if (res.status === 503) return { ok: false, falha: 'indisponivel', status: 503 }
  if (res.status === 400 || res.status === 401) {
    const detalhe = await res.text().catch(() => '')
    console.error('[argus] erro de configuração', res.status, detalhe.slice(0, 300))
    return { ok: false, falha: 'config', status: res.status, detalhe: detalhe.slice(0, 300) }
  }
  if (!res.ok) {
    const detalhe = await res.text().catch(() => '')
    return { ok: false, falha: 'erro', status: res.status, detalhe: detalhe.slice(0, 300) }
  }

  try {
    const resposta = (await res.json()) as ArgusResposta
    return { ok: true, resposta }
  } catch (err) {
    return { ok: false, falha: 'erro', status: res.status, detalhe: `resposta inválida: ${String(err)}` }
  }
}

// Grava uma mensagem na sessão (NOVO-argus-gravar). Devolve o status da sessão
// depois da gravação (ABERTA / ENCERRADA), ou '' se o Bubble ignorou (message_id repetido).
export async function gravarMensagem(dados: {
  sessao_id: string
  message_id: string
  origem: 'OPERADOR' | 'ARGUS'
  tipo: string
  texto: string
  ultimo_resultado?: string
}): Promise<string> {
  const resp = await chamarBubbleArgus('NOVO-argus-gravar', dados)
  return String(resp.status ?? '')
}

// Grava as mensagens que o Argus devolveu (resposta direta ou webhook)
export async function gravarRespostaArgus(
  sessao_id: string,
  resposta: ArgusResposta,
  ultimoResultado?: string,
): Promise<void> {
  const mensagens = resposta.mensagens ?? []
  for (let i = 0; i < mensagens.length; i++) {
    const m = mensagens[i]
    await gravarMensagem({
      sessao_id,
      message_id: m.id || `arg-${crypto.randomUUID()}`,
      origem: 'ARGUS',
      tipo: 'texto',
      texto: m.texto ?? '',
      // O resultado completo vai junto com a última mensagem
      ...(ultimoResultado && i === mensagens.length - 1 ? { ultimo_resultado: ultimoResultado } : {}),
    })
  }
  // Resultado sem mensagens: guarda só o último resultado. O id é fixo por
  // comando + status, para um reenvio do webhook não gravar duas vezes.
  if (mensagens.length === 0 && ultimoResultado) {
    const cmd = resposta.comando
    await gravarMensagem({
      sessao_id,
      message_id: cmd?.comando_id ? `res-${cmd.comando_id}-${cmd.status}` : `res-${crypto.randomUUID()}`,
      origem: 'ARGUS',
      tipo: 'texto',
      texto: cmd ? `[comando ${cmd.acao} ${cmd.status}]` : '[resultado]',
      ultimo_resultado: ultimoResultado,
    })
  }
}

export const MSG_ARGUS_INDISPONIVEL = 'Argus indisponível, tente novamente em instantes'
export const MSG_ARGUS_CONFIG = 'Erro de configuração do portal com o Argus. Avise o suporte.'

export function mensagemDeFalha(falha: 'indisponivel' | 'config' | 'erro'): string {
  if (falha === 'indisponivel') return MSG_ARGUS_INDISPONIVEL
  if (falha === 'config') return MSG_ARGUS_CONFIG
  return 'Não foi possível falar com o Argus. Tente novamente.'
}
