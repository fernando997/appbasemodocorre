import { NextRequest, NextResponse } from 'next/server'
import { DESENROLAQUI_URL, DESENROLAQUI_KEY_FIPE } from '@/lib/config'

export const maxDuration = 60

type ItemCatalogo = { id: string; marca: string; modelo: string; ano: string; ano_codigo: string; codigo_fipe: string }
type Opcao = { modelo: string; nome: string }

// Erro com texto pronto para a tela
class ErroFipe extends Error {
  constructor(mensagem: string, readonly status: number, readonly extra: Record<string, unknown> = {}) {
    super(mensagem)
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function chamarFipe(caminho: string, init?: RequestInit): Promise<any> {
  const res = await fetch(`${DESENROLAQUI_URL}${caminho}`, {
    ...init,
    headers: { Authorization: `Bearer ${DESENROLAQUI_KEY_FIPE}`, 'Content-Type': 'application/json' },
    cache: 'no-store',
    signal: AbortSignal.timeout(20000),
  })
  const data = await res.json().catch(() => null)
  if (data?.erro?.codigo === 'nao_encontrado') return null
  if (!res.ok || !data) {
    console.error('[fipe] DesenrolaQUI respondeu erro:', res.status, data?.erro?.codigo, data?.erro?.mensagem)
    throw new ErroFipe(
      data?.erro?.codigo === 'saldo_insuficiente'
        ? 'Sem créditos na DesenrolaQUI para consultar a FIPE. Avise o suporte.'
        : `Erro na consulta da FIPE: ${data?.erro?.mensagem ?? `HTTP ${res.status}`}`,
      502,
    )
  }
  return data
}

const normalizar = (texto: string) =>
  texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim()

// Modelos do catálogo que podem ser o da placa: nome igual ou, se não houver, os
// que começam com ele ("CG 160 FAN" → "CG 160 FAN Flex" e "CG 160 FAN ESDi FLEXONE").
function acharModelos(modelos: Opcao[], modeloPlaca: string): Opcao[] {
  const alvo = normalizar(modeloPlaca)
  if (!alvo) return []
  const iguais = modelos.filter((m) => normalizar(m.nome) === alvo)
  return iguais.length > 0 ? iguais : modelos.filter((m) => normalizar(m.nome).startsWith(`${alvo} `))
}

// POST /api/fipe { marca_modelo: "HONDA/CG 160 START", ano: 2026, modelo?: "7525" }
// Acha o modelo e o ano no catálogo (grátis), ativa no monitoramento se ainda
// não estiver ativo (cobrado) e devolve a chave FP..., o valor e o mês.
// `ano` é o ano modelo. `modelo` é o código do catálogo, para quando o nome da
// placa não bate com um modelo só.
export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null)
    const marcaModelo = String(body?.marca_modelo ?? '').trim()
    const ano = Number(body?.ano ?? 0)
    const barra = marcaModelo.indexOf('/')
    if (barra < 1 || !Number.isInteger(ano) || ano < 1900) {
      throw new ErroFipe('marca_modelo (MARCA/MODELO) e ano são obrigatórios', 400)
    }
    const marcaPlaca = marcaModelo.slice(0, barra)
    const modeloPlaca = marcaModelo.slice(barra + 1)

    const marcas: { marca: string; nome: string }[] = (await chamarFipe('/fipe/catalogo?tipo=motos'))?.marcas ?? []
    const marca = marcas.find((m) => normalizar(m.nome) === normalizar(marcaPlaca))
    if (!marca) throw new ErroFipe(`Marca ${marcaPlaca} não encontrada na FIPE.`, 404)

    const catalogo = `/fipe/catalogo?tipo=motos&marca=${encodeURIComponent(marca.marca)}`
    const modelos: Opcao[] = (await chamarFipe(catalogo))?.modelos ?? []
    const candidatos = body?.modelo
      ? modelos.filter((m) => m.modelo === String(body.modelo))
      : acharModelos(modelos, modeloPlaca)

    // Com mais de um modelo possível, vale o que existe no ano da moto (a FAN ESDi
    // vai até 2017 e a FAN Flex começa em 2018). Se ainda sobrar mais de um, não
    // escolhe sozinho: manda as opções para a tela.
    const itens: ItemCatalogo[] = (await Promise.all(
      candidatos.map(async (m) => (await chamarFipe(`${catalogo}&modelo=${encodeURIComponent(m.modelo)}`))?.itens ?? []),
    )).flat()
    const doAno = itens.filter((i) => i.ano_codigo.startsWith(`${ano}-`))
    if (doAno.length !== 1) {
      if (candidatos.length === 1) throw new ErroFipe(`${candidatos[0].nome} ${ano} não identificada na FIPE.`, 404)
      throw new ErroFipe(`Modelo ${modeloPlaca} não identificado na FIPE.`, 404, { opcoes: modelos })
    }
    const item = doAno[0]

    // Já ativo: só lê o valor gravado (grátis)
    let tabela = await chamarFipe(`/fipe/modelos/${item.id}`)
    const ativadoAgora = tabela?.status !== 'ativo'
    if (ativadoAgora) {
      await chamarFipe('/fipe/modelos', { method: 'POST', body: JSON.stringify({ ids: [item.id] }) })
      tabela = await chamarFipe(`/fipe/modelos/${item.id}`)
    }
    if (tabela?.valor == null || !tabela.mes_referencia) {
      throw new ErroFipe('A FIPE deste modelo ainda não tem valor. Tente novamente em alguns minutos.', 502)
    }

    return NextResponse.json({
      ok: true,
      chave: item.id,
      codigo_fipe: item.codigo_fipe,
      marca: item.marca,
      modelo: item.modelo,
      ano,
      ano_fipe: item.ano,
      valor: tabela.valor,
      mes_referencia: tabela.mes_referencia,
      ativado_agora: ativadoAgora,
    })
  } catch (err) {
    if (err instanceof ErroFipe) {
      return NextResponse.json({ ok: false, erro: err.message, ...err.extra }, { status: err.status })
    }
    console.error('[fipe] falha:', err)
    return NextResponse.json({ ok: false, erro: 'Não foi possível consultar a FIPE agora. Tente novamente.' }, { status: 502 })
  }
}
