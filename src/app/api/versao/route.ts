import { NextResponse } from 'next/server'

// Identifica a versão publicada do portal (o commit do deploy na Vercel).
// O navegador compara com a versão que abriu para saber se precisa recarregar.
export const dynamic = 'force-dynamic'

export function GET() {
  const versao = process.env.VERCEL_GIT_COMMIT_SHA || 'local'
  return NextResponse.json({ versao }, { headers: { 'Cache-Control': 'no-store' } })
}
