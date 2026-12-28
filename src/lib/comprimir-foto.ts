// A hospedagem recusa (HTTP 413) corpo de requisição acima de ~4,5MB, e a foto
// original de câmera de celular passa disso. Reduz antes de subir.
const LADO_MAXIMO = 1920
const QUALIDADE = 0.8
const TAMANHO_SEM_COMPRIMIR = 1024 * 1024

// Vídeo, PDF e foto já pequena voltam como vieram. Se o navegador não conseguir
// abrir a imagem, devolve a original em vez de travar o envio.
export async function comprimirFoto(file: File): Promise<File> {
  if (!file.type.startsWith('image/') || file.size <= TAMANHO_SEM_COMPRIMIR) return file

  const url = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image()
      i.onload = () => resolve(i)
      i.onerror = () => reject(new Error('imagem não abriu'))
      i.src = url
    })
    const escala = Math.min(1, LADO_MAXIMO / Math.max(img.width, img.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(img.width * escala)
    canvas.height = Math.round(img.height * escala)
    const ctx = canvas.getContext('2d')
    if (!ctx) return file
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)

    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', QUALIDADE))
    if (!blob || blob.size >= file.size) return file
    return new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' })
  } catch {
    return file
  } finally {
    URL.revokeObjectURL(url)
  }
}
