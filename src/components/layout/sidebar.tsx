'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import {
  Home,
  LayoutDashboard,
  KeyRound,
  Bike,
  Activity,
  AlertTriangle,
  FileSignature,
  ShoppingCart,
  Bot,
  ClipboardCheck,
  Timer,
  X,
  LogOut,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { setUnidadeAtiva } from '@/lib/unidade-ativa'
import { useContratosPendentes } from '@/lib/use-contratos-pendentes'
import { podeSolicitarCompra, ehAdmin, ehMaster } from '@/lib/permissoes'
import { useTriagensAguardando } from '@/lib/triagens'

type Unidade = { _id: string; 'Nome Unidade': string }

const navItems = [
  { href: '/home', label: 'Início', icon: Home },
  { href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { href: '/liberacao-cpf', label: 'Liberação de Veículos', icon: KeyRound },
  { href: '/recebimento', label: 'Recebimento de Motos', icon: Bike },
  { href: '/movimentacao', label: 'Funções', icon: Activity },
  { href: '/triagens', label: 'Triagens', icon: ClipboardCheck },
  { href: '/ocorrencias', label: 'Ocorrências', icon: AlertTriangle },
  { href: '/contratos-pendentes', label: 'Contratos Pendentes', icon: FileSignature },
  { href: '/solicitar-compra', label: 'Solicitar Compra', icon: ShoppingCart },
  { href: '/argus', label: 'Argus', icon: Bot },
  { href: '/config-sla', label: 'Configurar SLA', icon: Timer },
]

export function Sidebar({ onClose }: { onClose?: () => void }) {
  const pathname = usePathname()
  const router = useRouter()
  const [labelUnidade, setLabelUnidade] = useState('Base Central')
  const [isAdmin, setIsAdmin] = useState(false)
  const [unidades, setUnidades] = useState<Unidade[]>([])
  const [unidadeAtiva, setUnidadeAtivaState] = useState<string>('todas')
  const [podeCompra, setPodeCompra] = useState(false)
  const [master, setMaster] = useState(false)
  const contratosPendentes = useContratosPendentes()
  const triagensAguardando = useTriagensAguardando()

  useEffect(() => {
    try {
      setPodeCompra(podeSolicitarCompra())
      setMaster(ehMaster())
      const user = JSON.parse(localStorage.getItem('mc_user') ?? '{}')
      const tipo = user?.Tipo ?? ''
      const raw: Unidade[] = JSON.parse(localStorage.getItem('mc_unidades') ?? '[]')

      if (ehAdmin(tipo)) {
        setIsAdmin(true)
        setLabelUnidade(String(tipo).toUpperCase())
        setUnidades(raw)

        const ativa = localStorage.getItem('mc_unidade_ativa')
        if (ativa) {
          const ids: string[] = JSON.parse(ativa)
          if (ids.length === 1) setUnidadeAtivaState(ids[0])
          else setUnidadeAtivaState('todas')
        }
      } else {
        const nome = raw[0]?.['Nome Unidade']
        if (nome) setLabelUnidade(nome)
      }
    } catch {}
  }, [])

  function trocarUnidade(valor: string) {
    setUnidadeAtivaState(valor)
    if (valor === 'todas') {
      const ids = unidades.map((u) => u._id)
      setUnidadeAtiva(ids)
    } else {
      setUnidadeAtiva([valor])
    }
    window.location.reload()
  }

  async function deslogar() {
    // O cookie de sessão é HttpOnly — só o servidor apaga
    await fetch('/api/logout', { method: 'POST' }).catch(() => {})
    const expirado = 'expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/;'
    document.cookie = `mc_auth=; ${expirado}`
    document.cookie = `mc_unit=; ${expirado}`
    document.cookie = `mc_nome=; ${expirado}`
    document.cookie = `mc_perfil=; ${expirado}`
    router.push('/login')
  }

  return (
    <aside className="flex flex-col w-64 h-full min-h-screen bg-[#1B2043] text-slate-100 shrink-0">
      <div className="flex items-center justify-between px-5 py-5 border-b border-[#2A2F5B]">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/logo.png" alt="Modo Corre" className="h-24 w-auto object-contain" />
        {onClose && (
          <button onClick={onClose} className="lg:hidden p-1 text-[#8E92B3] hover:text-slate-100">
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      <nav className="flex-1 px-3 py-5 space-y-1">
        {navItems.filter((i) => (i.href !== '/solicitar-compra' || podeCompra) && (i.href !== '/config-sla' || master)).map(({ href, label, icon: Icon }) => (
          <Link
            key={href}
            href={href}
            onClick={onClose}
            className={cn(
              'flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-all duration-150',
              pathname === href || (href === '/triagens' && pathname.startsWith('/triagens/'))
                ? 'bg-[#3B82F6] text-white shadow-[0_4px_12px_rgba(59,130,246,0.35)]'
                : 'text-[#8E92B3] hover:bg-[#262B59] hover:text-slate-100'
            )}
          >
            <Icon className="w-4 h-4 shrink-0" />
            {label}
            {href === '/contratos-pendentes' && contratosPendentes > 0 && (
              <span className="ml-auto min-w-5 h-5 px-1.5 rounded-full bg-[#4FB648] text-white text-[11px] font-bold flex items-center justify-center">
                {contratosPendentes}
              </span>
            )}
            {href === '/triagens' && triagensAguardando > 0 && (
              <span className="ml-auto min-w-5 h-5 px-1.5 rounded-full bg-[#F59E0B] text-white text-[11px] font-bold flex items-center justify-center">
                {triagensAguardando}
              </span>
            )}
          </Link>
        ))}
      </nav>

      <div className="px-4 py-4 border-t border-[#2A2F5B] space-y-3">
        {isAdmin && unidades.length > 0 ? (
          <div className="space-y-1.5">
            <p className="text-[10px] text-[#4A5078] uppercase tracking-widest font-semibold">Unidade visualizada</p>
            <select
              value={unidadeAtiva}
              onChange={(e) => trocarUnidade(e.target.value)}
              className="w-full px-2 py-1.5 text-xs rounded-lg bg-[#262B59] border border-[#353C6B] text-[#C5C8E4] focus:outline-none focus:border-[#60A5FA]"
            >
              <option value="todas">Todas as unidades</option>
              {unidades.map((u) => (
                <option key={u._id} value={u._id}>{u['Nome Unidade']}</option>
              ))}
            </select>
          </div>
        ) : (
          <div>
            <p className="text-[10px] text-[#4A5078] uppercase tracking-widest font-semibold">Unidade</p>
            <p className="text-sm font-semibold text-[#C5C8E4] mt-0.5">{labelUnidade}</p>
          </div>
        )}
        <button
          onClick={deslogar}
          className="flex items-center gap-2 text-sm text-[#8E92B3] hover:text-red-400 transition-colors w-full"
        >
          <LogOut className="w-4 h-4" />
          Sair
        </button>
      </div>
    </aside>
  )
}
