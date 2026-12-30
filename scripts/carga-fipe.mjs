// Carga única: grava a chave da FIPE e a primeira linha da tabela veiculos_fipe
// nas motos que já foram recebidas. Não faz parte do site.
//
//   node --env-file=.env.local scripts/carga-fipe.mjs --placas ZZZ0T
//   node --env-file=.env.local scripts/carga-fipe.mjs --placas ZZZ0T --gravar
//
// Sem --gravar só mostra o que faria (não ativa modelo nem grava).
// --placas  só as placas que começam com este texto; sem ele, todas
// --versao  versão do Bubble (padrão 53lgt = dev-rafael; "live" = produção)

const { NEXT_PUBLIC_BUBBLE_BASE, NEXT_PUBLIC_BUBBLE_KEY, DESENROLAQUI_URL, DESENROLAQUI_KEY_FIPE } = process.env

const args = process.argv.slice(2)
const opcao = (nome) => (args.includes(nome) ? args[args.indexOf(nome) + 1] : undefined)
const gravar = args.includes('--gravar')
const versao = opcao('--versao') ?? '53lgt'
const prefixo = (opcao('--placas') ?? '').toUpperCase()

if (args.includes('--placas') && !/^[A-Z0-9]+$/.test(prefixo)) throw new Error('--placas precisa do começo da placa')
if (!/^[a-z0-9]+$/i.test(versao)) throw new Error('--versao inválida')
if (versao === 'live' && DESENROLAQUI_URL.includes('/homologacao')) {
  throw new Error('A homologação tem valores fictícios: não dá para gravar na live com ela.')
}

const base = new URL(NEXT_PUBLIC_BUBBLE_BASE)
if (versao !== 'live') base.pathname = `/version-${versao}${base.pathname.replace(/^\/version-[^/]+/, '')}`

async function bubble(endpoint, campos) {
  const form = new FormData()
  form.append('apikey', NEXT_PUBLIC_BUBBLE_KEY)
  for (const [k, v] of Object.entries(campos)) form.append(k, String(v))
  const res = await fetch(`${base}/${endpoint}`, { method: 'POST', body: form, signal: AbortSignal.timeout(60000) })
  const data = await res.json().catch(() => null)
  if (!res.ok || data?.status !== 'success') throw new Error(`${endpoint} HTTP ${res.status} ${JSON.stringify(data)?.slice(0, 200)}`)
  return data.response
}

async function fipe(caminho, corpo) {
  const res = await fetch(`${DESENROLAQUI_URL}${caminho}`, {
    method: corpo ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${DESENROLAQUI_KEY_FIPE}`, 'Content-Type': 'application/json' },
    body: corpo && JSON.stringify(corpo),
    signal: AbortSignal.timeout(20000),
  })
  const data = await res.json().catch(() => null)
  if (data?.erro?.codigo === 'nao_encontrado') return null
  if (!res.ok || !data) throw new Error(`FIPE HTTP ${res.status} ${data?.erro?.mensagem ?? ''}`)
  return data
}

const normalizar = (t) =>
  String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim()

// Ano modelo: "2025/2026" → 2026, "2026" → 2026. Outro formato → null (não chuta)
function anoModelo(texto) {
  const m = String(texto ?? '').trim().match(/^(\d{4})(?:\/(\d{4}))?$/)
  return m ? Number(m[2] ?? m[1]) : null
}

// "Honda/cg 160 Start" → marca + modelo. Parte da frota está só como "CG 160 START"
function marcaModelo(texto) {
  const t = String(texto ?? '').trim()
  if (/^CG 160 /i.test(t)) return ['HONDA', normalizar(t)]
  const i = t.indexOf('/')
  return i > 0 ? [normalizar(t.slice(0, i)), normalizar(t.slice(i + 1))] : null
}

const cache = new Map()
const catalogo = async (caminho) => {
  if (!cache.has(caminho)) cache.set(caminho, await fipe(caminho))
  return cache.get(caminho)
}

async function acharNoCatalogo(marcaNome, modeloNome, ano) {
  const marca = (await catalogo('/fipe/catalogo?tipo=motos'))?.marcas?.find((m) => normalizar(m.nome) === marcaNome)
  if (!marca) return { erro: `marca ${marcaNome} não encontrada na FIPE` }
  const url = `/fipe/catalogo?tipo=motos&marca=${encodeURIComponent(marca.marca)}`
  const modelos = (await catalogo(url))?.modelos ?? []
  const iguais = modelos.filter((m) => normalizar(m.nome) === modeloNome)
  const parecidos = modelos.filter((m) => normalizar(m.nome).startsWith(`${modeloNome} `))
  const candidatos = iguais.length > 0 ? iguais : parecidos
  if (candidatos.length === 0) return { erro: `modelo ${modeloNome} não identificado na FIPE` }
  // Mais de um modelo possível: vale o que existe no ano da moto (FAN ESDi até 2017, FAN Flex desde 2018)
  const itens = []
  for (const m of candidatos) itens.push(...((await catalogo(`${url}&modelo=${encodeURIComponent(m.modelo)}`))?.itens ?? []))
  const doAno = itens.filter((i) => i.ano_codigo.startsWith(`${ano}-`))
  return doAno.length === 1 ? { item: doAno[0] } : { erro: `${modeloNome} ${ano} não identificada na FIPE` }
}

// 1. Motos do Bubble (mesma lista do Dashboard, no máximo 50 por página)
const unidades = (await bubble('achar-unidade', {})).unidade.map((u) => u._id)
const motos = new Map()
for (let minimo = 1; ; minimo += 50) {
  const pagina = (await bubble('chamar-veiculos', { unidade: JSON.stringify(unidades), minimo, maximo: minimo + 49 })).veiculos ?? []
  if (pagina.length === 0) break
  for (const m of pagina) if (String(m.placa ?? '').toUpperCase().startsWith(prefixo)) motos.set(m._id, m)
}

// 2. Agrupa por modelo e ano
const grupos = new Map()
const pendentes = []
for (const m of motos.values()) {
  const mm = marcaModelo(m.modelo)
  const ano = anoModelo(m['ano-modelo'])
  if (!mm || !ano) {
    pendentes.push([m.placa, !ano ? `ano inválido: "${m['ano-modelo'] ?? ''}"` : `modelo sem marca: "${m.modelo ?? ''}"`])
    continue
  }
  const nome = `${mm[0]}/${mm[1]} ${ano}`
  if (!grupos.has(nome)) grupos.set(nome, { marca: mm[0], modelo: mm[1], ano, motos: [] })
  grupos.get(nome).motos.push(m)
}

console.log(`Bubble ${versao} · ${motos.size} motos · ${gravar ? 'GRAVANDO' : 'simulação (nada é gravado)'}\n`)

// 3. Acha a chave de cada grupo e grava moto por moto
let gravadas = 0
for (const [nome, g] of grupos) {
  const { item, erro } = await acharNoCatalogo(g.marca, g.modelo, g.ano)
  if (erro) {
    g.motos.forEach((m) => pendentes.push([m.placa, erro]))
    continue
  }
  let tabela = await fipe(`/fipe/modelos/${item.id}`)
  if (gravar && tabela?.status !== 'ativo') {
    await fipe('/fipe/modelos', { ids: [item.id] })
    tabela = await fipe(`/fipe/modelos/${item.id}`)
  }
  const ativo = tabela?.status === 'ativo'
  console.log(`${nome} → ${item.id} (${item.nome}) · ${ativo ? `R$ ${tabela.valor} em ${tabela.mes_referencia}` : 'precisa ativar (cobrado)'} · ${g.motos.length} moto(s)`)
  if (!gravar) continue
  if (!ativo || tabela.valor == null || !tabela.mes_referencia) {
    g.motos.forEach((m) => pendentes.push([m.placa, 'FIPE ainda sem valor']))
    continue
  }
  for (const m of g.motos) {
    try {
      await bubble('base-fipe-gravar', {
        moto: m._id,
        chave_fipe: item.id,
        codigo_fipe: item.codigo_fipe,
        valor_fipe: tabela.valor,
        mes_fipe: tabela.mes_referencia,
      })
      gravadas++
    } catch (err) {
      pendentes.push([m.placa, String(err.message)])
    }
  }
}

console.log(`\n${gravar ? `Gravadas: ${gravadas}` : `Seriam gravadas: ${motos.size - pendentes.length}`} · Pendentes: ${pendentes.length}`)
for (const [placa, motivo] of pendentes) console.log(`  ${placa}: ${motivo}`)
