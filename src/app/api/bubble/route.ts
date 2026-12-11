import { NextRequest, NextResponse } from 'next/server'
import { BUBBLE_BASE, BUBBLE_KEY, BUBBLE_PRIVATE_KEY } from '@/lib/config'
import { COOKIE_SESSAO, verificarToken } from '@/lib/sessao'

// Sem sessão: só o envio do código de login e os endpoints das telas
// /vistoria-entrega*, que o cliente abre sem login
const ENDPOINTS_PUBLICOS = new Set([
  'enviar-codigo',
  'vistoria-entrega',
  'vistoria-entrega-sub',
  'base_vistoria_entrega-base',
  'consulta-veiculo-funcoes',
  'NOVO-sub-incluir',
  'NOVO-sub-retirar',
])

// Com sessão: só os endpoints que o site usa (valida-codigo vai pelo /api/login)
const ENDPOINTS_PERMITIDOS = new Set([
  ...ENDPOINTS_PUBLICOS,
  'achar-moto-base', 'achar-unidade', 'base_vistoria_disponibilidade', 'base-chamar-status',
  'base-confirmar-recolha', 'base-consulta-parcelas', 'base-contratos-pendentes', 'base-fechar-ocorrencia', 'base-permanece-com-locatario',
  'base-solicitacao-compra-listar', 'base-solicitacao-compra-salvar', 'base-solicitacao-compra-cancelar',
  'chamar-locadoras', 'chamar-recolhas-pendencias', 'chamar-veiculos',
  'check-in-base', 'confirmar-instalação', 'instalacao-motos', 'liberacao_veiculo', 'liberar_moto',
  'NOVO-bateria-abertas', 'NOVO-bateria-assumir', 'NOVO-bateria-finalizar', 'receber-moto',
  'recebimento-de-motos', 'registrar-solicitacao-base', 'resumo-moto-base', 'saida-entrada',
  'status-de-movimentação', 'teste-rastreamento', 'vistoria_devolucao',
  'base-triagens-listar', 'base-triagem-iniciar', 'base-triagem-consultar', 'base-triagem-avaria-salvar', 'base-triagem-concluir', 'base-triagem-edicao-iniciada',
  'base-config-sla-salvar', 'base-ocorrencias-recolhas',
])

// Só o MASTER grava; o usuário vem da sessão, não do navegador
const ENDPOINTS_MASTER = new Set(['base-config-sla-salvar'])

// Proxy server-side para o Bubble — esconde o BUBBLE_PRIVATE_KEY (e a apikey)
// do navegador. O client manda { endpoint, body, format } e essa rota monta
// a chamada real, injetando apikey e o Authorization: Bearer aqui dentro.
// Monta a URL da versão de desenvolvimento do Bubble (version-test) — usada
// enquanto um workflow novo ainda não foi promovido pra live
// (true = version-test; texto = branch, ex.: '53lgt' → version-53lgt)
function bubbleUrl(endpoint: string, versionTest?: boolean | string): string {
  if (!versionTest) return `${BUBBLE_BASE}/${endpoint}`
  const versao = typeof versionTest === 'string' && /^[a-z0-9]+$/i.test(versionTest) ? versionTest : 'test'
  const base = new URL(BUBBLE_BASE)
  // BUBBLE_BASE pode já apontar para uma versão (ex.: /version-test/api/...) — troca por esta
  base.pathname = `/version-${versao}${base.pathname.replace(/^\/version-[^/]+/, '')}`
  return `${base.toString().replace(/\/$/, '')}/${endpoint}`
}

export async function POST(req: NextRequest) {
  try {
    const { endpoint, body, format, versionTest } = await req.json()
    if (!endpoint || typeof endpoint !== 'string') {
      return NextResponse.json({ erro: 'endpoint obrigatório' }, { status: 400 })
    }

    const sessao = await verificarToken(req.cookies.get(COOKIE_SESSAO)?.value)
    const permitido = sessao ? ENDPOINTS_PERMITIDOS.has(endpoint) : ENDPOINTS_PUBLICOS.has(endpoint)
    if (!permitido) {
      return NextResponse.json({ erro: sessao ? 'endpoint não permitido' : 'não autenticado' }, { status: sessao ? 403 : 401 })
    }

    if (ENDPOINTS_MASTER.has(endpoint) && String(sessao?.tipo ?? '').toUpperCase() !== 'MASTER') {
      return NextResponse.json({ erro: 'sem permissão' }, { status: 403 })
    }

    const bodyComApikey = {
      apikey: BUBBLE_KEY,
      ...(body ?? {}),
      ...(ENDPOINTS_MASTER.has(endpoint) ? { usuario_base: sessao?.uid } : {}),
    }
    const url = bubbleUrl(endpoint, versionTest)
    let res: Response

    if (format === 'json') {
      res = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${BUBBLE_PRIVATE_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(bodyComApikey),
      })
    } else {
      const form = new FormData()
      for (const [key, value] of Object.entries(bodyComApikey)) {
        if (value !== undefined && value !== null) form.append(key, String(value))
      }
      res = await fetch(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${BUBBLE_PRIVATE_KEY}` },
        body: form,
      })
    }

    const text = await res.text()
    return new NextResponse(text, {
      status: res.status,
      headers: { 'Content-Type': res.headers.get('content-type') ?? 'application/json' },
    })
  } catch (err) {
    return NextResponse.json({ erro: String(err) }, { status: 500 })
  }
}
