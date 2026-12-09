// Permissões do usuário da base (User-base), gravadas no mc_user pelo login.
// Mudou no Bubble? Só vale depois que a pessoa sair e entrar de novo.

// Tipo do User-base (ADMIN, MASTER, ...). MASTER fica acima do ADMIN:
// faz tudo que o ADMIN faz e também configura o SLA.
export function tipoUsuario(): string {
  try {
    return String(JSON.parse(localStorage.getItem('mc_user') ?? '{}')?.Tipo ?? '').toUpperCase()
  } catch {
    return ''
  }
}

export function ehMaster(tipo: string = tipoUsuario()): boolean {
  return String(tipo).toUpperCase() === 'MASTER'
}

export function ehAdmin(tipo: string = tipoUsuario()): boolean {
  const t = String(tipo).toUpperCase()
  return t === 'ADMIN' || t === 'MASTER'
}

export function podeSolicitarCompra(): boolean {
  try {
    return JSON.parse(localStorage.getItem('mc_user') ?? '{}')?.solicitar_compra === true
  } catch {
    return false
  }
}
