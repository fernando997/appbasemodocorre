'use client'

import { useState } from 'react'
import { Search, Camera, Loader2, X } from 'lucide-react'
import { PlacaCameraPicker } from '@/components/placa-camera-picker'
import { cn } from '@/lib/utils'

// Busca por placa na tela Triagens: digitando ou pela foto da placa.
// A foto passa pela mesma leitura da Liberação/Recebimento (/api/ler-placa),
// sem consultar a FIPE; a placa lida vai para o campo.

// Reduz a foto antes de enviar (mesmo tamanho usado na Liberação)
function comprimir(dataUrl: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => {
      const MAX = 1280
      const escala = Math.min(1, MAX / Math.max(img.width, img.height))
      const canvas = document.createElement('canvas')
      canvas.width = Math.round(img.width * escala)
      canvas.height = Math.round(img.height * escala)
      canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height)
      resolve(canvas.toDataURL('image/jpeg', 0.7).split(',')[1])
    }
    img.onerror = reject
    img.src = dataUrl
  })
}

export function normalizarPlaca(v: string) {
  return v.toUpperCase().replace(/[^A-Z0-9]/g, '')
}

export function BuscaPlaca({ valor, onChange, className }: { valor: string; onChange: (v: string) => void; className?: string }) {
  const [camera, setCamera] = useState(false)
  const [lendo, setLendo] = useState(false)
  const [erro, setErro] = useState<string | null>(null)

  async function lerFoto(dataUrl: string) {
    setCamera(false)
    setLendo(true)
    setErro(null)
    try {
      const image = await comprimir(dataUrl)
      const res = await fetch('/api/ler-placa', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image, semFipe: true }),
      })
      const data = await res.json().catch(() => ({}))
      if (res.ok && data?.placa) onChange(normalizarPlaca(String(data.placa)))
      else setErro('Não foi possível ler a placa na foto. Tente de novo ou digite.')
    } catch {
      setErro('Não foi possível ler a placa na foto. Tente de novo ou digite.')
    } finally {
      setLendo(false)
    }
  }

  return (
    <div className={cn('space-y-2', className)}>
      <div className="flex items-center gap-2">
        <label className="flex-1 flex items-center gap-2 px-3 py-2 rounded-xl border border-[#E2E4F0] bg-white focus-within:border-[#3B82F6]">
          <Search className="w-4 h-4 text-muted-foreground shrink-0" />
          <input
            value={valor}
            onChange={(e) => { onChange(normalizarPlaca(e.target.value)); setErro(null) }}
            placeholder="Buscar placa"
            maxLength={8}
            className="w-full bg-transparent text-sm outline-none uppercase placeholder:normal-case"
          />
          {valor && (
            <button type="button" onClick={() => onChange('')} title="Limpar" className="text-muted-foreground hover:text-foreground">
              <X className="w-4 h-4" />
            </button>
          )}
        </label>
        <button
          type="button"
          onClick={() => { setErro(null); setCamera((c) => !c) }}
          disabled={lendo}
          title="Buscar pela foto da placa"
          className="shrink-0 inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#E2E4F0] bg-white text-sm font-medium hover:border-[#3B82F6] disabled:opacity-60"
        >
          {lendo ? <Loader2 className="w-4 h-4 animate-spin" /> : <Camera className="w-4 h-4" />}
          <span className="hidden sm:inline">{lendo ? 'Lendo placa...' : 'Foto da placa'}</span>
        </button>
      </div>

      {erro && <p className="text-xs text-red-600">{erro}</p>}

      {camera && (
        <div className="space-y-2 max-w-md">
          <PlacaCameraPicker autoStart onCapture={lerFoto} />
          <button type="button" onClick={() => setCamera(false)} className="text-xs text-muted-foreground hover:text-foreground underline">
            Cancelar
          </button>
        </div>
      )}
    </div>
  )
}
