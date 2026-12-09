'use client'

import { useEffect, useRef } from 'react'

// Ponte React do componente mc-moto (pacote em public/mc-moto/v1).
// O script é carregado uma vez; o elemento <mc-moto> é criado à mão para
// controlar atributos e eventos sem depender de como o React trata custom elements.

export const MC_MOTO_VERSAO = '1.6.0'
const PASTA = '/mc-moto/v1/'

export type McMotoElemento = HTMLElement & {
  triagem: () => unknown
  concluir: () => boolean
  finalizarTriagem: () => Promise<void> | void
  descartarTriagem: () => Promise<void> | void
  editarTriagem: (t: unknown) => Promise<boolean>
  carregarTriagem: (t: unknown) => void
  etapa: (e: 'avarias' | 'checklist') => void
}

let carregando: Promise<void> | null = null

function carregarScript(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve()
  if (customElements.get('mc-moto')) return Promise.resolve()
  if (!carregando) {
    carregando = new Promise<void>((resolve, reject) => {
      const s = document.createElement('script')
      s.src = `${PASTA}mc-moto.js?v=${MC_MOTO_VERSAO}`
      s.async = true
      s.onload = () => customElements.whenDefined('mc-moto').then(() => resolve())
      s.onerror = () => { carregando = null; reject(new Error('Falha ao carregar o componente da triagem')) }
      document.head.appendChild(s)
    })
  }
  return carregando
}

type Props = {
  atributos: Record<string, string | number | boolean | undefined>
  eventos?: Record<string, (detail: unknown) => void>
  onPronto?: (el: McMotoElemento) => void
  onErro?: (msg: string) => void
}

export function McMoto({ atributos, eventos, onPronto, onErro }: Props) {
  const caixa = useRef<HTMLDivElement>(null)
  const eventosRef = useRef(eventos)
  const prontoRef = useRef(onPronto)
  const erroRef = useRef(onErro)

  useEffect(() => {
    eventosRef.current = eventos
    prontoRef.current = onPronto
    erroRef.current = onErro
  })

  // Recria o elemento só quando os atributos mudam de verdade
  const chave = JSON.stringify(atributos)

  useEffect(() => {
    let ativo = true
    let el: McMotoElemento | null = null
    const removedores: (() => void)[] = []

    carregarScript()
      .then(() => {
        if (!ativo || !caixa.current) return
        el = document.createElement('mc-moto') as McMotoElemento
        el.setAttribute('url-arquivos', PASTA)
        const attrs = JSON.parse(chave) as Props['atributos']
        for (const [k, v] of Object.entries(attrs)) {
          if (v === undefined || v === false || v === '') continue
          el.setAttribute(k, v === true ? '' : String(v))
        }
        const nomes = Object.keys(eventosRef.current ?? {})
        for (const nome of nomes) {
          const h = (e: Event) => eventosRef.current?.[nome]?.((e as CustomEvent).detail)
          el.addEventListener(nome, h)
          removedores.push(() => el?.removeEventListener(nome, h))
        }
        caixa.current.appendChild(el)
        prontoRef.current?.(el)
      })
      .catch((e: Error) => erroRef.current?.(e.message))

    return () => {
      ativo = false
      removedores.forEach((f) => f())
      el?.remove()
    }
  }, [chave])

  return <div ref={caixa} className="w-full" />
}
