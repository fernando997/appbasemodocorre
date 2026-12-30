// Usadas em componentes client — precisam de NEXT_PUBLIC_
export const BUBBLE_BASE        = process.env.NEXT_PUBLIC_BUBBLE_BASE!
export const BUBBLE_KEY         = process.env.NEXT_PUBLIC_BUBBLE_KEY!

export const SUPABASE_URL        = process.env.NEXT_PUBLIC_SUPABASE_URL!
export const SUPABASE_ANON_KEY   = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
export const SUPABASE_AUTH_TOKEN = process.env.NEXT_PUBLIC_SUPABASE_AUTH_TOKEN!

// Usadas só em API routes (server) — sem NEXT_PUBLIC_
// BUBBLE_PRIVATE_KEY nunca deve ser importada por um componente 'use client'
export const BUBBLE_PRIVATE_KEY = process.env.BUBBLE_PRIVATE_KEY!
export const BUBBLE_FILEUPLOAD  = process.env.BUBBLE_FILEUPLOAD!
export const OPENAI_KEY         = process.env.OPENAI_KEY!
// DesenrolaQUI (dados da placa + Tabela FIPE). Em produção cada módulo tem a
// sua chave; na homologação a mesma chave serve para os dois.
export const DESENROLAQUI_URL       = process.env.DESENROLAQUI_URL!
export const DESENROLAQUI_KEY_PLACA = process.env.DESENROLAQUI_KEY_PLACA!
export const DESENROLAQUI_KEY_FIPE  = process.env.DESENROLAQUI_KEY_FIPE!
export const DESENROLAQUI_WEBHOOK_SECRET = process.env.DESENROLAQUI_WEBHOOK_SECRET! // HMAC do X-Desenrola-Assinatura
// Mesma versão do Bubble usada pela tela de recebimento (vazio = live)
export const FIPE_BUBBLE_VERSAO = process.env.NEXT_PUBLIC_BUBBLE_VERSAO_RECEBIMENTO ?? ''
export const FACIAL_API_URL      = process.env.FACIAL_API_URL ?? 'http://168.231.89.190:8000/validar-facial'
export const FACIAL_API_KEY      = process.env.FACIAL_API_KEY!
export const HELENA_API_KEY      = process.env.HELENA_API_KEY!
export const RASTREADOR_SUPABASE_URL      = process.env.RASTREADOR_SUPABASE_URL!
export const RASTREADOR_SUPABASE_KEY      = process.env.RASTREADOR_SUPABASE_KEY!
export const RASTREADOR_SUPABASE_ANON_KEY = process.env.RASTREADOR_SUPABASE_ANON_KEY!

// Canal Argus (chat do portal da base) — token e segredo entregues pela Modo Corre
export const ARGUS_URL            = process.env.ARGUS_URL ?? 'https://webhook.modocorre.online/webhook/argus-base-mensagem'
export const ARGUS_TOKEN          = process.env.ARGUS_TOKEN!          // cabeçalho X-Argus-Token
export const ARGUS_WEBHOOK_SECRET = process.env.ARGUS_WEBHOOK_SECRET! // HMAC do X-Argus-Assinatura
// Versão do Bubble onde estão os workflows NOVO-argus-* (ex.: 53lgt = dev-rafael).
// Vazio = live. Tirar do .env quando os workflows forem para a live.
export const ARGUS_BUBBLE_VERSAO  = process.env.ARGUS_BUBBLE_VERSAO ?? ''
