'use client'

import { useEffect, useRef } from 'react'
import { usePathname } from 'next/navigation'

// Mantém o portal atualizado sem precisar deslogar:
// - busca os dados atuais do usuário (unidades, tipo, permissões) e grava no
//   lugar dos que o login guardou;
// - confere se saiu uma versão nova do portal.
// Quando algo mudou, a página recarrega na próxima troca de tela, para ninguém
// perder o que está digitando. Sem sessão (usuário removido / expirada) → login.

const INTERVALO_MS = 5 * 60 * 1000 // confere a cada 5 min
const MINIMO_ENTRE_CHECAGENS_MS = 60 * 1000 // ao voltar para a aba, no máximo 1x por min

function telaPublica(pathname: string) {
  return pathname === '/login' || pathname === '/liberacao' || pathname.startsWith('/vistoria-entrega')
}

function lerJson<T>(chave: string, padrao: T): T {
  try { return JSON.parse(localStorage.getItem(chave) ?? '') as T } catch { return padrao }
}

// Compara o usuário sem a data de modificação, que muda sem mudar nada que a tela use
function semData(u: Record<string, unknown>) {
  const { ['Modified Date']: _ignorar, ...resto } = u ?? {}
  void _ignorar
  return JSON.stringify(resto)
}

const idsDe = (lista: { _id?: string }[]) => (Array.isArray(lista) ? lista.map((u) => String(u?._id ?? '')).sort().join(',') : '')

function sairParaLogin() {
  const expirado = 'expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/;'
  for (const c of ['mc_auth', 'mc_unit', 'mc_nome', 'mc_perfil']) document.cookie = `${c}=; ${expirado}`
  window.location.href = '/login'
}

export function Atualizador() {
  const pathname = usePathname()
  // Versão que veio junto com o código desta página (na Vercel, o commit do deploy);
  // fora da Vercel vale a primeira que a rota responder
  const versaoInicial = useRef<string | null>(process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA || null)
  const recarregar = useRef(false)
  const ultimaChecagem = useRef(0)
  const telaAnterior = useRef(pathname)

  // Troca de tela com atualização pendente: recarrega já na tela nova
  useEffect(() => {
    if (telaAnterior.current === pathname) return
    telaAnterior.current = pathname
    if (recarregar.current && !telaPublica(pathname)) window.location.reload()
  }, [pathname])

  const publica = telaPublica(pathname)

  useEffect(() => {
    if (publica) return
    let ativo = true

    async function conferirVersao() {
      const r = await fetch('/api/versao', { cache: 'no-store' }).catch(() => null)
      const versao = r?.ok ? (await r.json().catch(() => null))?.versao : null
      if (!versao) return
      if (versaoInicial.current === null) versaoInicial.current = versao
      else if (versao !== versaoInicial.current) recarregar.current = true
    }

    async function conferirUsuario() {
      const r = await fetch('/api/usuario-atual', { cache: 'no-store' }).catch(() => null)
      if (!r || !ativo) return
      if (r.status === 401) { sairParaLogin(); return }
      if (!r.ok) return
      const data = await r.json().catch(() => null)
      if (!data?.user?._id) return

      const userAntes = lerJson<Record<string, unknown>>('mc_user', {})
      const unidadesAntes = lerJson<{ _id?: string }[]>('mc_unidades', [])
      const unidades: { _id?: string }[] = Array.isArray(data.unidade) ? data.unidade : []

      localStorage.setItem('mc_user', JSON.stringify(data.user))
      localStorage.setItem('mc_unidades', JSON.stringify(unidades))
      document.cookie = `mc_unit=${encodeURIComponent(JSON.stringify(data.user.Unidade ?? []))}; path=/; SameSite=Lax; max-age=86400`

      // Unidade ativa que o usuário perdeu sai da seleção
      const ids = new Set(unidades.map((u) => String(u?._id)))
      const ativas = lerJson<string[] | null>('mc_unidade_ativa', null)
      if (Array.isArray(ativas)) {
        const restantes = ativas.filter((id) => ids.has(id))
        if (restantes.length !== ativas.length) {
          if (restantes.length) localStorage.setItem('mc_unidade_ativa', JSON.stringify(restantes))
          else localStorage.removeItem('mc_unidade_ativa')
          localStorage.removeItem('mc_veiculos')
        }
      }

      if (semData(userAntes) !== semData(data.user) || idsDe(unidadesAntes) !== idsDe(unidades)) {
        localStorage.removeItem('mc_veiculos')
        recarregar.current = true
      }
    }

    function conferir(forcar = false) {
      const agora = Date.now()
      if (!forcar && agora - ultimaChecagem.current < MINIMO_ENTRE_CHECAGENS_MS) return
      ultimaChecagem.current = agora
      void conferirVersao()
      void conferirUsuario()
    }

    conferir(true)
    const intervalo = setInterval(() => conferir(true), INTERVALO_MS)
    const aoVoltar = () => { if (document.visibilityState === 'visible') conferir() }
    document.addEventListener('visibilitychange', aoVoltar)
    window.addEventListener('focus', aoVoltar)
    return () => {
      ativo = false
      clearInterval(intervalo)
      document.removeEventListener('visibilitychange', aoVoltar)
      window.removeEventListener('focus', aoVoltar)
    }
  }, [publica])

  return null
}
