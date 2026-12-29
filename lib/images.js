/** Deteção de formato/dimensões e decodificação de imagens de entrada. */

export class ImageValidationError extends Error {
  constructor(message, code = 'InvalidImage') {
    super(message)
    this.name = 'ImageValidationError'
    this.code = code
  }
}

export function sniffImageMime(buffer) {
  if (!buffer || buffer.length < 12) return null
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return 'image/png'
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg'
  if (buffer.subarray(0, 4).toString('latin1') === 'RIFF' && buffer.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp'
  return null
}

function pngDimensions(buffer) {
  if (buffer.length < 24) return null
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) }
}

function jpegDimensions(buffer) {
  let offset = 2
  while (offset + 9 < buffer.length) {
    if (buffer[offset] !== 0xff) { offset += 1; continue }
    let marker = buffer[offset + 1]
    while (marker === 0xff) { offset += 1; marker = buffer[offset + 1] }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { offset += 2; continue }
    if (marker === 0xd9 || marker === 0xda) break
    const segmentLength = buffer.readUInt16BE(offset + 2)
    if (segmentLength < 2) break
    const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc
    if (isSof) {
      if (offset + 9 > buffer.length) return null
      return { height: buffer.readUInt16BE(offset + 5), width: buffer.readUInt16BE(offset + 7) }
    }
    offset += 2 + segmentLength
  }
  return null
}

function webpDimensions(buffer) {
  const chunk = buffer.subarray(12, 16).toString('latin1')
  if (chunk === 'VP8X' && buffer.length >= 30) {
    return { width: 1 + buffer.readUIntLE(24, 3), height: 1 + buffer.readUIntLE(27, 3) }
  }
  if (chunk === 'VP8 ' && buffer.length >= 30) {
    if (buffer[23] !== 0x9d || buffer[24] !== 0x01 || buffer[25] !== 0x2a) return null
    return { width: buffer.readUInt16LE(26) & 0x3fff, height: buffer.readUInt16LE(28) & 0x3fff }
  }
  if (chunk === 'VP8L' && buffer.length >= 25) {
    const bits = buffer.readUInt32LE(21)
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 }
  }
  return null
}

/** Devolve {mime, width, height} ou null se não reconhecer a imagem. */
export function inspectImageBuffer(buffer) {
  const mime = sniffImageMime(buffer)
  if (!mime) return null
  let dims = null
  if (mime === 'image/png') dims = pngDimensions(buffer)
  else if (mime === 'image/jpeg') dims = jpegDimensions(buffer)
  else if (mime === 'image/webp') dims = webpDimensions(buffer)
  if (!dims || !dims.width || !dims.height) return { mime, width: null, height: null }
  return { mime, width: dims.width, height: dims.height }
}

export function formatBytes(bytes) {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes)) return '—'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function assertPublicImageUrl(value) {
  let url
  try {
    url = new URL(value)
  } catch {
    throw new ImageValidationError('URL de imagem inválido')
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new ImageValidationError('A URL da imagem tem de ser http(s)')
  if (value.length > 4096) throw new ImageValidationError('URL de imagem demasiado longo')
  const host = url.hostname.toLowerCase()
  const isPrivate = host === 'localhost' || host === '::1' || host === '[::1]' || host.endsWith('.local')
    || /^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host) || /^169\.254\./.test(host)
    || /^172\.(1[6-9]|2\d|3[01])\./.test(host) || host === '0.0.0.0'
  if (isPrivate) throw new ImageValidationError('A URL tem de ser pública: a Tencent precisa de a descarregar (localhost/redes privadas não servem)')
  return url.href
}

/**
 * Normaliza uma imagem recebida da UI: {dataUrl?, base64?, url?, name?}.
 * Devolve {mime, width, height, bytes, base64|url, source}.
 * Lança ImageValidationError com mensagem clara.
 */
export function normalizeImageInput(raw, limits = {}, label = 'Imagem') {
  if (!raw || typeof raw !== 'object') throw new ImageValidationError(`${label}: dados em falta`)
  const maxBytes = limits.maxImageBytes ?? 6291456
  const maxBase64Chars = limits.maxBase64Chars ?? 8388608
  const minSide = limits.minSide ?? 128
  const maxSide = limits.maxSide ?? 5000
  const formats = limits.formats ?? ['image/png', 'image/jpeg', 'image/webp']

  if (typeof raw.url === 'string' && raw.url.trim().length > 0) {
    const url = assertPublicImageUrl(raw.url.trim())
    return { mime: null, width: null, height: null, bytes: null, base64: null, url, source: 'url' }
  }

  let base64 = ''
  let declaredMime = null
  if (typeof raw.dataUrl === 'string' && raw.dataUrl.trim().length > 0) {
    const match = /^data:([a-z0-9.+-]+\/[a-z0-9.+-]+);base64,(.*)$/is.exec(raw.dataUrl.trim())
    if (!match) throw new ImageValidationError(`${label}: data URL inválido`)
    declaredMime = match[1].toLowerCase()
    base64 = match[2]
  } else if (typeof raw.base64 === 'string' && raw.base64.trim().length > 0) {
    base64 = raw.base64.trim()
  } else {
    throw new ImageValidationError(`${label}: ficheiro ou URL em falta`)
  }
  base64 = base64.replace(/\s+/g, '')
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64) || base64.length % 4 !== 0) {
    throw new ImageValidationError(`${label}: Base64 inválido`)
  }
  if (base64.length > maxBase64Chars) {
    throw new ImageValidationError(`${label}: imagem codificada demasiado grande (${formatBytes(base64.length)}; máximo ${formatBytes(maxBase64Chars)} em Base64)`)
  }
  const buffer = Buffer.from(base64, 'base64')
  if (buffer.length > maxBytes) {
    throw new ImageValidationError(`${label}: imagem demasiado grande (${formatBytes(buffer.length)}; máximo ${formatBytes(maxBytes)})`)
  }
  const info = inspectImageBuffer(buffer)
  if (!info) throw new ImageValidationError(`${label}: formato não suportado (use PNG, JPG/JPEG ou WEBP)`)
  if (declaredMime && declaredMime.startsWith('image/') && declaredMime !== info.mime) {
    throw new ImageValidationError(`${label}: o conteúdo não corresponde ao tipo declarado (${declaredMime}); detetado ${info.mime}`)
  }
  if (!formats.includes(info.mime)) {
    throw new ImageValidationError(`${label}: formato ${info.mime.replace('image/', '').toUpperCase()} não suportado nesta entrada (permitidos: ${formats.map((f) => f.replace('image/', '').toUpperCase()).join(', ')})`)
  }
  if (info.width === null || info.height === null) {
    throw new ImageValidationError(`${label}: não foi possível ler as dimensões da imagem`)
  }
  for (const [name, value] of [['largura', info.width], ['altura', info.height]]) {
    if (value < minSide || value > maxSide) {
      throw new ImageValidationError(`${label}: ${name} ${value}px fora do intervalo permitido (${minSide}–${maxSide}px)`)
    }
  }
  return { mime: info.mime, width: info.width, height: info.height, bytes: buffer.length, base64, url: null, source: 'upload' }
}
