'use client'

import { useEffect, useState, useSyncExternalStore } from 'react'
import { getUnidadesAtivas } from '@/lib/unidade-ativa'

// Triagens de retorno — dados do Bubble (workflows base-triagem*).
// A lista fica num estado único compartilhado (tela /triagens e o contador do
// menu), atualizado a cada 2 min e sempre que uma ação muda uma triagem.

// Versão do Bubble chamada: false = live (texto = branch de teste, ex.: '53lgt')
export const VERSAO_BUBBLE: boolean | string = false
const INTERVALO_MS = 2 * 60 * 1000

export type StatusTriagem =
  | 'NOVA'
  | 'EM ANDAMENTO'
  | 'AGUARDANDO APROVAÇÃO'
  | 'AGUARDANDO EDIÇÃO'
  | 'APROVADO'

export type RegistroAvaria = {
  id: string
  codigo: string
  observacao: string
  criadoEm: string
  fotoUrl?: string
}

export type RespostaChecklist = { codigo: string; resposta: string; problema?: boolean }

export type EventoHistorico = {
  evento: string
  usuario: string
  dataHora: string
  observacao?: string
}

export type Triagem = {
  id: string // id da triagem; moto ainda sem triagem: 'v_' + id do veículo
  veiculoId?: string
  placa: string
  modeloTexto: string // como vem do veículo (ex.: Honda/cg 160 Start)
  modelo: string // código do componente: start160-2025, fan160-2024, fan160-2025
  base: string
  entradaRetorno: string // ISO — início do SLA
  slaLimite?: string // ISO — limite gravado ao iniciar (prazo configurado naquele momento), empurrado a cada reprovação
  pausaMs?: number // tempo que a triagem ficou esperando aprovação antes de ser reprovada (não conta no SLA)
  status: StatusTriagem
  operadorId?: string
  operador?: string
  iniciadaEm?: string
  concluidaEm?: string
  kmAnterior?: number
  km?: number
  totalAvarias: number
  problemasChecklist: number
  motivoReprovacao?: string
}

export type TriagemDetalhe = Triagem & {
  registros: RegistroAvaria[]
  checklist: RespostaChecklist[]
  historico: EventoHistorico[]
}

// Prazo do SLA, aviso amarelo, limite de aumento de KM na aprovação da triagem e
// faixas do SLA médio da unidade (amarelo / vermelho a partir de X horas) —
// configurados pelo MASTER (tabela config_sla do Bubble, vem junto no
// base-triagens-listar). Sem configuração: 24 h, 4 h, 5.000 km e média 20 h / 24 h.
// Também guarda o SLA da recolha (da confirmação da recolha até a vistoria de
// devolução) e as faixas da média dele — sem configuração: 24 h, aviso 4 h, média 20 h / 24 h.
export type ConfigSla = {
  prazoHoras: number
  avisoHoras: number
  limiteKm: number
  mediaAmareloHoras: number
  mediaVermelhoHoras: number
  recolhaPrazoHoras: number
  recolhaAvisoHoras: number
  recolhaMediaAmareloHoras: number
  recolhaMediaVermelhoHoras: number
  alteradoEm?: string
}
export const CONFIG_SLA_PADRAO: ConfigSla = {
  prazoHoras: 24, avisoHoras: 4, limiteKm: 5000, mediaAmareloHoras: 20, mediaVermelhoHoras: 24,
  recolhaPrazoHoras: 24, recolhaAvisoHoras: 4, recolhaMediaAmareloHoras: 20, recolhaMediaVermelhoHoras: 24,
}
const HORA_MS = 60 * 60 * 1000
let configSla: ConfigSla = CONFIG_SLA_PADRAO
// Sobe a cada gravação: uma listagem que saiu antes de salvar não traz o valor antigo de volta
let versaoConfig = 0

function lerConfigSla(c: Obj | undefined): ConfigSla {
  const prazo = Number(c?.prazo_horas)
  const aviso = Number(c?.aviso_horas)
  const limite = Number(c?.limite_km)
  const mAmarelo = Number(c?.media_amarelo_horas)
  const mVermelho = Number(c?.media_vermelho_horas)
  const rPrazo = Number(c?.recolha_prazo_horas)
  const rAviso = Number(c?.recolha_aviso_horas)
  const rmAmarelo = Number(c?.recolha_media_amarelo_horas)
  const rmVermelho = Number(c?.recolha_media_vermelho_horas)
  if (!(prazo > 0)) return CONFIG_SLA_PADRAO
  const avisoHoras = aviso >= 0 && aviso < prazo ? aviso : Math.min(CONFIG_SLA_PADRAO.avisoHoras, prazo / 2)
  // Faixas da média ainda não salvas: seguem o prazo e o aviso (como era antes)
  const mediaOk = mAmarelo > 0 && mVermelho > mAmarelo && mVermelho <= 720
  return {
    prazoHoras: prazo,
    avisoHoras,
    limiteKm: limite > 0 ? limite : CONFIG_SLA_PADRAO.limiteKm,
    mediaAmareloHoras: mediaOk ? mAmarelo : prazo - avisoHoras,
    mediaVermelhoHoras: mediaOk ? mVermelho : prazo,
    // SLA da recolha ainda não salvo: padrão
    recolhaPrazoHoras: rPrazo > 0 ? rPrazo : CONFIG_SLA_PADRAO.recolhaPrazoHoras,
    recolhaAvisoHoras: rPrazo > 0 && rAviso >= 0 && rAviso < rPrazo ? rAviso
      : Math.min(CONFIG_SLA_PADRAO.recolhaAvisoHoras, (rPrazo > 0 ? rPrazo : CONFIG_SLA_PADRAO.recolhaPrazoHoras) / 2),
    ...(rmAmarelo > 0 && rmVermelho > rmAmarelo && rmVermelho <= 720
      ? { recolhaMediaAmareloHoras: rmAmarelo, recolhaMediaVermelhoHoras: rmVermelho }
      : { recolhaMediaAmareloHoras: CONFIG_SLA_PADRAO.recolhaMediaAmareloHoras, recolhaMediaVermelhoHoras: CONFIG_SLA_PADRAO.recolhaMediaVermelhoHoras }),
    alteradoEm: iso(c?.alterado_em),
  }
}

export const TOTAL_CHECKLIST = 25 // itens do checklist do componente mc-moto

export const STATUS_PENDENTES: StatusTriagem[] = ['NOVA', 'EM ANDAMENTO', 'AGUARDANDO EDIÇÃO']
export const STATUS_REALIZADAS: StatusTriagem[] = ['AGUARDANDO APROVAÇÃO', 'AGUARDANDO EDIÇÃO', 'APROVADO']

// ---------- usuário logado ----------

// id = _id do User-base (mc_user._id)
export function usuarioAtual(): { id: string; nome: string } {
  try {
    const u = JSON.parse(localStorage.getItem('mc_user') ?? '{}')
    return { id: String(u?._id ?? ''), nome: u?.Nome ?? u?.nome ?? '' }
  } catch {
    return { id: '', nome: '' }
  }
}

// ---------- Bubble ----------

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function chamarBubble(endpoint: string, body: Record<string, unknown>): Promise<any> {
  const res = await fetch('/api/bubble', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ endpoint, body, format: 'json', versionTest: VERSAO_BUBBLE }),
  })
  const text = await res.text()
  if (!res.ok) throw new Error(`HTTP ${res.status} — ${text}`)
  try { return JSON.parse(text) } catch { return text }
}

function iso(v: unknown): string | undefined {
  if (v === undefined || v === null || v === '') return undefined
  const d = new Date(v as string | number)
  return isNaN(d.getTime()) ? undefined : d.toISOString()
}

function urlArquivo(v: unknown): string | undefined {
  if (typeof v !== 'string' || !v) return undefined
  return v.startsWith('//') ? `https:${v}` : v
}

// Modelo do veículo (texto livre + ano-modelo) → código do componente mc-moto
function codigoModelo(texto: string, anoModelo = ''): string {
  const t = `${texto} ${anoModelo}`.toLowerCase()
  if (t.includes('start')) return 'start160-2025'
  if (t.includes('fan')) return /2024\/2024|\/2024/.test(t) ? 'fan160-2024' : 'fan160-2025'
  return 'start160-2025'
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Obj = Record<string, any>

function montarTriagem(t: Obj, nomesBase: Map<string, string>, nomesUsuario: Map<string, string>, anoModelo = ''): Triagem {
  const modeloTexto = String(t.modelo ?? '')
  return {
    id: t._id,
    veiculoId: t.veiculo || undefined,
    placa: String(t.placa ?? '-'),
    modeloTexto,
    modelo: codigoModelo(modeloTexto, anoModelo),
    base: nomesBase.get(t.unidade) ?? '-',
    entradaRetorno: iso(t.sla_inicio) ?? iso(t['Created Date']) ?? new Date().toISOString(),
    slaLimite: iso(t.sla_limite),
    pausaMs: Number(t.pausa_segundos) > 0 ? Number(t.pausa_segundos) * 1000 : undefined,
    status: (t.status ?? 'NOVA') as StatusTriagem,
    operadorId: t.operador || undefined,
    operador: t.operador ? nomesUsuario.get(t.operador) ?? '—' : undefined,
    iniciadaEm: iso(t.iniciada_em),
    concluidaEm: iso(t.concluida_em),
    kmAnterior: typeof t.km_anterior === 'number' ? t.km_anterior : undefined,
    km: typeof t.km_informado === 'number' ? t.km_informado : undefined,
    totalAvarias: Number(t.total_avarias ?? 0),
    problemasChecklist: Number(t.problemas_checklist ?? 0),
    motivoReprovacao: t.motivo_reprovacao || undefined,
  }
}

function nomesDeUnidades(lista: Obj[] | undefined): Map<string, string> {
  const m = new Map<string, string>()
  try {
    for (const u of JSON.parse(localStorage.getItem('mc_unidades') ?? '[]')) m.set(u._id, u['Nome Unidade'])
  } catch {}
  for (const u of lista ?? []) if (u?._id) m.set(u._id, u['Nome Unidade'] ?? m.get(u._id))
  return m
}

function nomesDeUsuarios(base: Obj[] | undefined, users?: Obj[]): Map<string, string> {
  const m = new Map<string, string>()
  for (const u of base ?? []) if (u?._id) m.set(u._id, u.Nome ?? u.nome ?? '—')
  for (const u of users ?? []) if (u?._id) m.set(u._id, u.nome ?? u.Nome ?? '—')
  return m
}

// ---------- SLA ----------

function doisDig(n: number) {
  return String(n).padStart(2, '0')
}

export function fmtDuracao(ms: number) {
  const min = Math.max(0, Math.floor(ms / 60000))
  const h = Math.floor(min / 60)
  const m = min % 60
  if (h >= 24) return `${Math.floor(h / 24)}d ${doisDig(h % 24)}h${doisDig(m)}`
  return `${doisDig(h)}h${doisDig(m)}`
}

export type InfoSla = {
  texto: string
  cor: 'verde' | 'amarelo' | 'vermelho'
  estourado: boolean
  restanteMs: number // negativo quando estourado
  aguardandoMs: number
}

// fim = concluidaEm quando a triagem já foi gravada; senão, agora.
// Reprovada (AGUARDANDO EDIÇÃO) continua de onde parou: o tempo em que ficou
// esperando aprovação não conta. Na reprovação o Bubble empurra o limite por
// esse tempo e soma em pausa_segundos (descontado do tempo aguardando).
// Limite: o gravado na triagem (prazo da época em que foi iniciada); moto ainda
// sem triagem usa o prazo configurado agora.
export function calcularSla(
  t: Pick<Triagem, 'entradaRetorno' | 'concluidaEm' | 'status' | 'pausaMs'> & { slaLimite?: string },
  agora = Date.now(),
): InfoSla {
  const inicio = new Date(t.entradaRetorno).getTime()
  const gravado = t.slaLimite ? new Date(t.slaLimite).getTime() : NaN
  const limite = isNaN(gravado) ? inicio + configSla.prazoHoras * HORA_MS : gravado
  const fimContagem = t.concluidaEm && t.status !== 'AGUARDANDO EDIÇÃO' ? new Date(t.concluidaEm).getTime() : agora
  const restante = limite - fimContagem
  const estourado = restante < 0
  return {
    texto: estourado ? `Estourado há ${fmtDuracao(-restante)}` : `Faltam ${fmtDuracao(restante)}`,
    cor: estourado ? 'vermelho' : restante <= configSla.avisoHoras * HORA_MS ? 'amarelo' : 'verde',
    estourado,
    restanteMs: restante,
    aguardandoMs: Math.max(0, fimContagem - inicio - (t.pausaMs ?? 0)),
  }
}

export function fmtDataHora(iso?: string) {
  if (!iso) return '-'
  const d = new Date(iso)
  if (isNaN(d.getTime())) return '-'
  return d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
}

// ---------- permissões (regras do escopo) ----------

export function podeIniciar(t: Triagem) {
  return t.status === 'NOVA'
}
// Qualquer usuário continua uma triagem em andamento ou edita uma triagem
// concluída/reprovada, não só quem iniciou. O operador passa a ser quem concluir.
// O andamento (KM, avarias, checklist) fica no aparelho de quem está fazendo:
// em outro aparelho a triagem recomeça vazia.
export function podeContinuar(t: Triagem, usuarioId: string) {
  return t.status === 'EM ANDAMENTO' && !!usuarioId
}
export function podeEditar(t: Triagem, usuarioId: string) {
  return (t.status === 'AGUARDANDO APROVAÇÃO' || t.status === 'AGUARDANDO EDIÇÃO') && !!usuarioId
}
// Aguardam ação: NOVA, em andamento e reprovada (de qualquer usuário)
export function aguardaAcao(t: Triagem, usuarioId: string) {
  return podeIniciar(t) || podeContinuar(t, usuarioId) || (t.status === 'AGUARDANDO EDIÇÃO' && !!usuarioId)
}

// ---------- lista (estado compartilhado) ----------

// retorno = motos que estão agora em RETORNO DE LOCAÇÃO (a triagem deste retorno ou a NOVA)
// configOk = a configuração do SLA já veio do Bubble ao menos uma vez (senão é o padrão 24 h / 4 h)
type Estado = { lista: Triagem[]; retorno: Triagem[]; config: ConfigSla; configOk: boolean; carregando: boolean; erro: string | null; carregado: boolean }

let estado: Estado = { lista: [], retorno: [], config: CONFIG_SLA_PADRAO, configOk: false, carregando: false, erro: null, carregado: false }
let usuarios = 0
let timer: ReturnType<typeof setInterval> | null = null
const ouvintes = new Set<() => void>()
const INICIAL: Estado = estado

function definir(parcial: Partial<Estado>) {
  estado = { ...estado, ...parcial }
  ouvintes.forEach((f) => f())
}

export async function recarregarTriagens() {
  if (estado.carregando) return
  definir({ carregando: true, erro: null })
  const versao = versaoConfig
  try {
    const data = await chamarBubble('base-triagens-listar', { unidade: getUnidadesAtivas() })
    const r = data?.response ?? {}
    if (versao === versaoConfig) configSla = lerConfigSla(r.config_sla)
    const nomesBase = nomesDeUnidades(r.unidades)
    const nomesUsuario = nomesDeUsuarios(r.operadores)
    const veiculos = (r.veiculos ?? []) as Obj[]
    const anoPorVeiculo = new Map(veiculos.map((v) => [v._id as string, String(v['ano-modelo'] ?? '')]))
    const triagens = ((r.triagens ?? []) as Obj[]).map((t) =>
      montarTriagem(t, nomesBase, nomesUsuario, anoPorVeiculo.get(t.veiculo)),
    )
    // Triagem deste retorno = mesma moto e mesma data de entrada no status
    const doRetorno = (v: Obj) => {
      const entrada = new Date(v.status_veiculo_date).getTime()
      return triagens.find((t) => t.veiculoId === v._id && Math.abs(new Date(t.entradaRetorno).getTime() - entrada) < 1000)
    }
    // Motos em RETORNO DE LOCAÇÃO sem triagem deste retorno aparecem como NOVA;
    // a triagem nasce ao Iniciar
    const novas: Triagem[] = veiculos
      .filter((v) => !doRetorno(v))
      .map((v) => {
        const modeloTexto = String(v.modelo ?? '')
        return {
          id: `v_${v._id}`,
          veiculoId: v._id,
          placa: String(v.placa ?? '-'),
          modeloTexto,
          modelo: codigoModelo(modeloTexto, String(v['ano-modelo'] ?? '')),
          base: nomesBase.get(v.Unidade) ?? '-',
          entradaRetorno: iso(v.status_veiculo_date) ?? new Date().toISOString(),
          status: 'NOVA' as StatusTriagem,
          kmAnterior: typeof v.km === 'number' ? v.km : undefined,
          totalAvarias: 0,
          problemasChecklist: 0,
        }
      })
    const retorno = veiculos
      .map((v) => doRetorno(v) ?? novas.find((n) => n.veiculoId === v._id))
      .filter((t): t is Triagem => !!t)
    definir({ lista: [...novas, ...triagens], retorno, config: configSla, configOk: true, carregando: false, carregado: true })
  } catch {
    definir({ carregando: false, carregado: true, erro: 'Não foi possível carregar as triagens.' })
  }
}

function assinar(f: () => void) {
  ouvintes.add(f)
  return () => { ouvintes.delete(f) }
}

export function useTriagens(): Estado {
  useEffect(() => {
    usuarios += 1
    if (usuarios === 1) {
      recarregarTriagens()
      timer = setInterval(recarregarTriagens, INTERVALO_MS)
    }
    return () => {
      usuarios -= 1
      if (usuarios === 0 && timer) { clearInterval(timer); timer = null }
    }
  }, [])
  return useSyncExternalStore(assinar, () => estado, () => INICIAL)
}

// Contador do menu: triagens que aguardam ação do usuário logado
export function useTriagensAguardando(): number {
  const { lista } = useTriagens()
  if (lista.length === 0) return 0
  const { id } = usuarioAtual()
  return lista.filter((t) => aguardaAcao(t, id)).length
}

// ---------- SLA da unidade ----------

// Tempo médio das motos que estão agora em RETORNO DE LOCAÇÃO nas unidades
// ativas (ADMIN: todas as selecionadas juntas). Cada moto conta pela regra do
// SLA: até agora, ou até a conclusão quando já aguarda aprovação.
// Cor pelas faixas da configuração: amarelo / vermelho a partir de X horas de média.
export type SlaUnidade = { qtd: number; mediaMs: number; cor: InfoSla['cor'] }

export function calcularSlaUnidade(retorno: Triagem[], agora = Date.now()): SlaUnidade {
  if (retorno.length === 0) return { qtd: 0, mediaMs: 0, cor: 'verde' }
  const soma = retorno.reduce((s, t) => s + calcularSla(t, agora).aguardandoMs, 0)
  const mediaMs = soma / retorno.length
  const cor = mediaMs >= configSla.mediaVermelhoHoras * HORA_MS ? 'vermelho'
    : mediaMs >= configSla.mediaAmareloHoras * HORA_MS ? 'amarelo'
    : 'verde'
  return { qtd: retorno.length, mediaMs, cor }
}

export function useSlaUnidade(): SlaUnidade & { carregado: boolean; config: ConfigSla } {
  const { retorno, carregado, config } = useTriagens()
  const [agora, setAgora] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setAgora(Date.now()), 60 * 1000)
    return () => clearInterval(timer)
  }, [])
  return { ...calcularSlaUnidade(retorno, agora), carregado, config }
}

// ---------- configuração do SLA (só MASTER) ----------

// Grava prazo, aviso amarelo, limite de KM, faixas da média e SLA da recolha (vale para todas as unidades).
// O Bubble só grava se o usuário for MASTER e os valores forem válidos
// (prazo > 0, 0 ≤ aviso < prazo, limite > 0, 0 < média amarelo < média vermelho,
// recolha prazo > 0, 0 ≤ recolha aviso < recolha prazo, 0 < média recolha amarelo < média recolha vermelho).
export type NovaConfigSla = Omit<ConfigSla, 'alteradoEm'>

export async function salvarConfigSla(c: NovaConfigSla): Promise<ConfigSla> {
  const { id: usuarioBase } = usuarioAtual()
  const data = await chamarBubble('base-config-sla-salvar', {
    usuario_base: usuarioBase,
    prazo_horas: c.prazoHoras,
    aviso_horas: c.avisoHoras,
    limite_km: c.limiteKm,
    media_amarelo_horas: c.mediaAmareloHoras,
    media_vermelho_horas: c.mediaVermelhoHoras,
    recolha_prazo_horas: c.recolhaPrazoHoras,
    recolha_aviso_horas: c.recolhaAvisoHoras,
    recolha_media_amarelo_horas: c.recolhaMediaAmareloHoras,
    recolha_media_vermelho_horas: c.recolhaMediaVermelhoHoras,
  })
  const r = data?.response ?? {}
  if (!(r.ok === true || r.ok === 'yes')) throw new Error('A configuração não foi gravada')
  versaoConfig += 1
  // Sem a configuração na resposta: vale o que acabou de ser enviado
  configSla = Number(r.config?.prazo_horas) > 0
    ? lerConfigSla(r.config)
    : { ...c, alteradoEm: new Date().toISOString() }
  definir({ config: configSla })
  recarregarTriagens()
  return configSla
}

// ---------- ações ----------

// Iniciar: cria a triagem do retorno (EM ANDAMENTO) no nome do usuário.
// ok=false se outro já iniciou ou se a moto não está mais em retorno.
export async function iniciarTriagem(t: Triagem): Promise<{ ok: boolean; id?: string }> {
  const { id: usuarioBase } = usuarioAtual()
  const data = await chamarBubble('base-triagem-iniciar', { veiculo: t.veiculoId, usuario_base: usuarioBase })
  recarregarTriagens()
  const r = data?.response ?? {}
  const ok = r.ok === true || r.ok === 'yes'
  const id = typeof r.triagem === 'string' ? r.triagem : r.triagem?._id
  return { ok: ok && !!id, id }
}

// Edição aberta pelo autor: registra "edição iniciada" no histórico
export async function registrarEdicaoIniciada(triagemId: string): Promise<void> {
  const { id: usuarioBase } = usuarioAtual()
  await chamarBubble('base-triagem-edicao-iniciada', { triagem: triagemId, usuario_base: usuarioBase })
}

export async function consultarTriagem(id: string): Promise<TriagemDetalhe | null> {
  const data = await chamarBubble('base-triagem-consultar', { triagem: id })
  const r = data?.response ?? {}
  if (!r.triagem?._id) return null
  const nomesUsuario = nomesDeUsuarios(r.usuarios_base, r.usuarios)
  const base = montarTriagem(r.triagem, nomesDeUnidades(undefined), nomesUsuario)
  // o operador pode não estar no histórico (ex.: ainda sem evento dele)
  if (base.operadorId && base.operador === '—') {
    const daLista = estado.lista.find((t) => t.id === id)
    if (daLista?.operador) base.operador = daLista.operador
  }
  if (base.base === '-') base.base = estado.lista.find((t) => t.id === id)?.base ?? '-'
  return {
    ...base,
    registros: ((r.avarias ?? []) as Obj[]).map((a) => ({
      id: a._id,
      codigo: a.codigo_peca,
      observacao: a.observacao ?? '',
      criadoEm: iso(a.criado_em) ?? iso(a['Created Date']) ?? '',
      fotoUrl: urlArquivo(a.foto),
    })),
    checklist: ((r.checklist ?? []) as Obj[]).map((c) => ({
      codigo: c.codigo_item,
      resposta: c.resposta,
      problema: c.problema === true || c.problema === 'yes',
    })),
    historico: ((r.historico ?? []) as Obj[]).map((h) => ({
      evento: h.evento ?? '',
      usuario: (h.usuario_base && nomesUsuario.get(h.usuario_base)) || (h.usuario && nomesUsuario.get(h.usuario)) || 'Sistema',
      dataHora: iso(h.data_hora) ?? iso(h['Created Date']) ?? '',
      observacao: h.observacao || undefined,
    })),
  }
}

// Dados que chegam no evento triagem-concluida do componente
export type TriagemConcluida = {
  km: number
  edicao?: boolean
  versao?: string
  totalAvarias: number
  problemasChecklist: number
  registrosRemovidos?: string[]
  registros: { id: string; codigo: string; observacao: string; criadoEm: string; foto?: Blob; existente?: boolean }[]
  checklist: RespostaChecklist[]
}

// Avarias já gravadas nesta tentativa (id do componente → id no Bubble):
// se a conclusão falhar no meio, a nova tentativa não duplica as fotos
const CHAVE_ENVIADAS = 'mc_triagem_avarias_enviadas'

function lerEnviadas(triagemId: string): Record<string, string> {
  try { return JSON.parse(sessionStorage.getItem(CHAVE_ENVIADAS) ?? '{}')?.[triagemId] ?? {} } catch { return {} }
}
function gravarEnviada(triagemId: string, regId: string, bubbleId: string) {
  try {
    const tudo = JSON.parse(sessionStorage.getItem(CHAVE_ENVIADAS) ?? '{}')
    tudo[triagemId] = { ...(tudo[triagemId] ?? {}), [regId]: bubbleId }
    sessionStorage.setItem(CHAVE_ENVIADAS, JSON.stringify(tudo))
  } catch {}
}
function limparEnviadas(triagemId: string) {
  try {
    const tudo = JSON.parse(sessionStorage.getItem(CHAVE_ENVIADAS) ?? '{}')
    delete tudo[triagemId]
    sessionStorage.setItem(CHAVE_ENVIADAS, JSON.stringify(tudo))
  } catch {}
}

async function enviarFoto(foto: Blob, nome: string): Promise<string> {
  const form = new FormData()
  form.append('foto', foto, nome)
  const res = await fetch('/api/upload-foto', { method: 'POST', body: form })
  const data = await res.json().catch(() => ({}))
  if (!res.ok || !data?.url) throw new Error('Falha ao enviar a foto')
  return data.url as string
}

// Concluir (ou concluir a edição): sobe as fotos novas, grava as avarias e
// chama base-triagem-concluir (status → AGUARDANDO APROVAÇÃO).
// Erros da conclusão que pedem uma mensagem própria na tela
// checklist: falta responder item; ja-concluida: outra pessoa já concluiu (ou foi aprovada)
export class ErroTriagem extends Error {
  constructor(public codigo: 'checklist' | 'ja-concluida', mensagem: string) {
    super(mensagem)
  }
}

// Confere no Bubble se a triagem ainda pode ser concluída por este aparelho.
// true = já está gravada por este usuário (tentativa anterior chegou ao Bubble).
async function conferirAntesDeConcluir(triagemId: string, edicao: boolean, usuarioBase: string): Promise<boolean> {
  const data = await chamarBubble('base-triagem-consultar', { triagem: triagemId })
  const t = data?.response?.triagem
  if (!t?._id) throw new Error('Triagem não encontrada')
  const status = String(t.status ?? '') as StatusTriagem
  if (edicao) {
    if (status === 'AGUARDANDO APROVAÇÃO' || status === 'AGUARDANDO EDIÇÃO') return false
    throw new ErroTriagem('ja-concluida', 'Esta triagem já foi aprovada e não pode mais ser editada.')
  }
  if (status === 'EM ANDAMENTO') return false
  if (status === 'AGUARDANDO APROVAÇÃO' && t.operador === usuarioBase) return true
  throw new ErroTriagem('ja-concluida', 'Esta triagem já foi concluída por outra pessoa.')
}

export async function gravarTriagemConcluida(
  triagemId: string,
  d: TriagemConcluida,
  progresso?: (texto: string) => void,
) {
  // Checklist completo é obrigatório (o componente já bloqueia; o Bubble também confere)
  if (d.checklist.length < TOTAL_CHECKLIST || d.checklist.some((c) => !c.resposta)) {
    throw new ErroTriagem('checklist', 'Responda todos os itens do checklist antes de concluir.')
  }

  const { id: usuarioBase } = usuarioAtual()
  progresso?.('Conferindo a triagem...')
  if (await conferirAntesDeConcluir(triagemId, !!d.edicao, usuarioBase)) {
    limparEnviadas(triagemId)
    recarregarTriagens()
    return
  }
  const enviadas = lerEnviadas(triagemId)
  const novas = d.registros.filter((r) => !r.existente && r.foto instanceof Blob)

  let n = 0
  for (const r of novas) {
    n += 1
    if (enviadas[r.id]) continue
    progresso?.(`Enviando foto ${n} de ${novas.length}...`)
    const url = await enviarFoto(r.foto as Blob, `triagem_${triagemId}_${r.id}.jpg`)
    const resp = await chamarBubble('base-triagem-avaria-salvar', {
      triagem: triagemId,
      usuario_base: usuarioBase,
      codigo_peca: r.codigo,
      observacao: r.observacao,
      foto: url,
      criado_em: r.criadoEm,
      edicao: !!d.edicao,
    })
    // Sem avaria na resposta: o Bubble recusou (a triagem mudou de status no meio)
    const idBubble = resp?.response?.avaria?._id ?? resp?.response?.avaria
    if (!idBubble) throw new Error('A avaria não foi gravada')
    gravarEnviada(triagemId, r.id, String(idBubble))
  }

  progresso?.('Gravando triagem...')
  const data = await chamarBubble('base-triagem-concluir', {
    triagem: triagemId,
    usuario_base: usuarioBase,
    km: d.km,
    total_avarias: d.totalAvarias,
    problemas_checklist: d.problemasChecklist,
    versao_componente: d.versao ?? '',
    edicao: !!d.edicao,
    checklist: d.checklist.map((c) => `${c.codigo}|${c.resposta}|${c.problema ? 1 : 0}`),
    removidas: d.registrosRemovidos ?? [],
  })
  const ok = data?.response?.ok
  if (!(ok === true || ok === 'yes')) throw new Error('A triagem não foi gravada')
  limparEnviadas(triagemId)
  recarregarTriagens()
}
