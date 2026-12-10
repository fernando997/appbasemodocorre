import { NextRequest, NextResponse } from 'next/server'
import { BUBBLE_BASE, BUBBLE_KEY, BUBBLE_PRIVATE_KEY } from '@/lib/config'
import { COOKIE_SESSAO, DURACAO_SESSAO_S, criarToken, verificarToken } from '@/lib/sessao'

// Versão do Bubble do base-usuario-atual: '' = live (texto = branch de teste, ex.: '53lgt')
const VERSAO_BUBBLE = ''

function bubbleUrl(endpoint: string): string {
  if (!VERSAO_BUBBLE) return `${BUBBLE_BASE}/${endpoint}`
  const base = new URL(BUBBLE_BASE)
  base.pathname = `/version-${VERSAO_BUBBLE}${base.pathname}`
  return `${base.toString().replace(/\/$/, '')}/${endpoint}`
}

// Dados atuais do usuário logado (o mesmo user / unidade que o login devolve),
// para o portal se atualizar sem precisar deslogar. O usuário vem da sessão.
// Usuário que não existe mais no Bubble: a sessão é encerrada (401).
export async function GET(req: NextRequest) {
  const sessao = await verificarToken(req.cookies.get(COOKIE_SESSAO)?.value)
  if (!sessao) return NextResponse.json({ erro: 'não autenticado' }, { status: 401 })

  try {
    const res = await fetch(bubbleUrl('base-usuario-atual'), {
      method: 'POST',
      headers: { Authorization: `Bearer ${BUBBLE_PRIVATE_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ apikey: BUBBLE_KEY, usuario_base: sessao.uid }),
      cache: 'no-store',
    })
    const data = await res.json().catch(() => null)

    // O Bubble recusa um usuario_base que não existe mais
    if (data?.body?.status === 'MISSING_DATA' || data?.status === 'MISSING_DATA') {
      const resposta = NextResponse.json({ erro: 'usuário não encontrado' }, { status: 401 })
      resposta.cookies.set(COOKIE_SESSAO, '', { httpOnly: true, path: '/', maxAge: 0 })
      return resposta
    }

    const user = data?.response?.user
    if (!res.ok || !user?._id) return NextResponse.json({ erro: 'falha ao consultar o usuário' }, { status: 502 })

    const resposta = NextResponse.json({ user, unidade: data.response.unidade ?? [] })
    // Tipo mudou no Bubble (ex.: virou MASTER): a sessão passa a valer o tipo novo
    const tipo = String(user.Tipo ?? '')
    if (tipo !== sessao.tipo) {
      resposta.cookies.set(COOKIE_SESSAO, await criarToken({ uid: sessao.uid, tipo }), {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        path: '/',
        maxAge: DURACAO_SESSAO_S,
      })
    }
    return resposta
  } catch (err) {
    return NextResponse.json({ erro: String(err) }, { status: 500 })
  }
}
