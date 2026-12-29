/** Histórico local no workspace: uma pasta por geração, metadados e ficheiros seguros. */
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import crypto from 'node:crypto'

export const GEN_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/
const MIME_BY_EXT = {
  glb: 'model/gltf-binary',
  gltf: 'model/gltf+json',
  obj: 'text/plain; charset=utf-8',
  mtl: 'text/plain; charset=utf-8',
  stl: 'model/stl',
  fbx: 'application/octet-stream',
  bin: 'application/octet-stream',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  usdz: 'model/vnd.usdz+zip',
  mp4: 'video/mp4',
  zip: 'application/zip',
  json: 'application/json; charset=utf-8',
  txt: 'text/plain; charset=utf-8',
  md: 'text/markdown; charset=utf-8',
}
const EXT_BY_MIME = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }
const TYPE_TO_EXT = { GLB: 'glb', GLTF: 'gltf', OBJ: 'obj', STL: 'stl', FBX: 'fbx', USDZ: 'usdz', MP4: 'mp4', ZIP: 'zip' }

export function extForType(type) {
  const key = String(type ?? '').toUpperCase()
  if (TYPE_TO_EXT[key]) return TYPE_TO_EXT[key]
  const cleaned = String(type ?? '').toLowerCase().replace(/[^a-z0-9]/g, '')
  return cleaned.length > 0 && cleaned.length <= 6 ? cleaned : 'bin'
}

export function extForMime(mime) {
  return EXT_BY_MIME[mime] ?? 'bin'
}

export function mimeForFile(filePath) {
  const ext = path.extname(filePath).slice(1).toLowerCase()
  return MIME_BY_EXT[ext] ?? 'application/octet-stream'
}

function sanitizeRelative(relativePath) {
  const parts = String(relativePath).replace(/\\/g, '/').split('/')
  const safe = []
  for (const part of parts) {
    if (part === '' || part === '.') continue
    if (part === '..') throw new Error('Caminho relativo inválido (..)')
    if (part.includes('\0')) throw new Error('Caminho relativo inválido')
    safe.push(part)
  }
  if (safe.length === 0) throw new Error('Caminho relativo vazio')
  return safe
}

export function safeFilename(name, fallback = 'file') {
  const base = path.basename(String(name ?? ''))
  const cleaned = base.replace(/[^A-Za-z0-9._-]/g, '_').replace(/^\.+/, '')
  return cleaned.length > 0 ? cleaned.slice(0, 80) : fallback
}

/** Extrai um ZIP simples (métodos stored/deflate) para destDir, sem path traversal. */
export function extractZip(zipBuffer, destDir, { maxFiles = 2000, maxTotalBytes = 1024 * 1024 * 1024 } = {}) {
  if (!Buffer.isBuffer(zipBuffer) || zipBuffer.length < 22) throw new Error('ZIP inválido')
  let eocd = -1
  const minPos = Math.max(0, zipBuffer.length - 22 - 65535)
  for (let i = zipBuffer.length - 22; i >= minPos; i -= 1) {
    if (zipBuffer.readUInt32LE(i) === 0x06054b50) { eocd = i; break }
  }
  if (eocd < 0) throw new Error('ZIP inválido (sem EOCD)')
  const entries = zipBuffer.readUInt16LE(eocd + 10)
  if (entries > maxFiles) throw new Error(`ZIP com demasiados ficheiros (${entries})`)
  let offset = zipBuffer.readUInt32LE(eocd + 16)
  const written = []
  let total = 0
  for (let index = 0; index < entries; index += 1) {
    if (zipBuffer.readUInt32LE(offset) !== 0x02014b50) throw new Error('ZIP inválido (cabeçalho central)')
    const method = zipBuffer.readUInt16LE(offset + 10)
    const compressedSize = zipBuffer.readUInt32LE(offset + 20)
    const uncompressedSize = zipBuffer.readUInt32LE(offset + 24)
    const nameLen = zipBuffer.readUInt16LE(offset + 28)
    const extraLen = zipBuffer.readUInt16LE(offset + 30)
    const commentLen = zipBuffer.readUInt16LE(offset + 32)
    const localOffset = zipBuffer.readUInt32LE(offset + 42)
    const name = zipBuffer.subarray(offset + 46, offset + 46 + nameLen).toString('utf8')
    offset += 46 + nameLen + extraLen + commentLen
    if (name.endsWith('/')) continue
    if (zipBuffer.readUInt32LE(localOffset) !== 0x04034b50) throw new Error('ZIP inválido (cabeçalho local)')
    const localNameLen = zipBuffer.readUInt16LE(localOffset + 26)
    const localExtraLen = zipBuffer.readUInt16LE(localOffset + 28)
    const dataStart = localOffset + 30 + localNameLen + localExtraLen
    const compressed = zipBuffer.subarray(dataStart, dataStart + compressedSize)
    let data
    if (method === 0) data = compressed
    else if (method === 8) data = zlib.inflateRawSync(compressed)
    else throw new Error(`ZIP: método de compressão ${method} não suportado`)
    if (data.length !== uncompressedSize) throw new Error('ZIP: tamanho descomprimido inesperado')
    total += data.length
    if (total > maxTotalBytes) throw new Error('ZIP demasiado grande após extração')
    const safeParts = sanitizeRelative(name)
    const target = path.join(destDir, ...safeParts)
    const resolved = path.resolve(target)
    const root = path.resolve(destDir)
    if (resolved !== root && !resolved.startsWith(root + path.sep)) throw new Error('ZIP: caminho fora da pasta de destino')
    fs.mkdirSync(path.dirname(resolved), { recursive: true })
    fs.writeFileSync(resolved, data)
    written.push(safeParts.join('/'))
  }
  return written
}

export class HistoryStore {
  constructor(rootDir) {
    this.rootDir = rootDir
  }

  ensure() {
    fs.mkdirSync(this.rootDir, { recursive: true })
  }

  genDir(genId) {
    if (!GEN_ID_RE.test(String(genId))) throw new Error('Identificador de geração inválido')
    const dir = path.join(this.rootDir, genId)
    return dir
  }

  createGeneration({ now = new Date(), model, normalized, estimate }) {
    this.ensure()
    const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z').replace('T', '-').replace('Z', '')
    const genId = `${stamp}-${crypto.randomBytes(3).toString('hex')}`
    const dir = this.genDir(genId)
    fs.mkdirSync(dir, { recursive: true })
    const metadata = {
      schemaVersion: 1,
      id: genId,
      modelId: model.id,
      modelName: model.name,
      category: model.category,
      mode: normalized.mode,
      inputKind: normalized.inputKind,
      prompt: normalized.input.prompt ?? '',
      options: normalized.options,
      activeParameters: normalized.activeParameters,
      warnings: normalized.warnings ?? [],
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
      status: 'submitting',
      jobId: null,
      requestId: null,
      estimatedCredits: estimate?.currency === 'credits' ? estimate.estimate : null,
      estimateCurrency: estimate?.currency ?? null,
      estimate: estimate ?? null,
      actualCredits: null,
      creditDetails: null,
      error: null,
      files: [],
      mainFile: null,
      previewFile: null,
      input: { prompt: normalized.input.prompt ?? '', front: null, views: [] },
    }
    this.writeMetadata(genId, metadata)
    return { genId, dir, metadata }
  }

  writeMetadata(genId, metadata) {
    const dir = this.genDir(genId)
    fs.mkdirSync(dir, { recursive: true })
    const next = { ...metadata, updatedAt: new Date().toISOString() }
    const tmp = path.join(dir, 'metadata.json.tmp')
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2), 'utf8')
    fs.renameSync(tmp, path.join(dir, 'metadata.json'))
    return next
  }

  readMetadata(genId) {
    try {
      const raw = fs.readFileSync(path.join(this.genDir(genId), 'metadata.json'), 'utf8')
      const parsed = JSON.parse(raw)
      return parsed && typeof parsed === 'object' ? parsed : null
    } catch {
      return null
    }
  }

  /** Guarda a imagem de entrada (quando existir) e registra-a nos metadados. */
  saveInputs(genId, normalizedInput) {
    const dir = this.genDir(genId)
    const input = { prompt: normalizedInput.prompt ?? '', front: null, views: [] }
    const persist = (img, fileName, role) => {
      if (!img) return null
      const record = {
        source: img.source,
        mime: img.mime,
        width: img.width,
        height: img.height,
        bytes: img.bytes,
        url: img.url,
        fileName: null,
        role,
      }
      if (img.base64) {
        fs.writeFileSync(path.join(dir, fileName), Buffer.from(img.base64, 'base64'))
        record.fileName = fileName
      }
      return record
    }
    if (normalizedInput.front) {
      input.front = persist(normalizedInput.front, `input.${extForMime(normalizedInput.front.mime)}`, 'front')
    }
    for (const view of normalizedInput.views ?? []) {
      const record = persist(view, `input-${safeFilename(view.viewType, 'view')}.${extForMime(view.mime)}`, 'view')
      if (record) input.views.push({ viewType: view.viewType, ...record })
    }
    return input
  }

  list() {
    this.ensure()
    let names = []
    try {
      names = fs.readdirSync(this.rootDir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name)
    } catch {
      return []
    }
    const entries = []
    for (const name of names) {
      if (!GEN_ID_RE.test(name)) continue
      const meta = this.readMetadata(name)
      if (meta) entries.push(this.publicEntry(meta))
    }
    entries.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    return entries
  }

  publicEntry(meta) {
    const enc = (rel) => String(rel).split('/').map(encodeURIComponent).join('/')
    return {
      ...meta,
      modelUrl: meta.mainFile ? `/api/hy3d/files/${meta.id}/${enc(meta.mainFile)}` : null,
      previewUrl: meta.previewFile ? `/api/hy3d/files/${meta.id}/${enc(meta.previewFile)}` : null,
      inputImageUrl: meta.input?.front?.fileName ? `/api/hy3d/files/${meta.id}/${encodeURIComponent(meta.input.front.fileName)}` : null,
      files: (meta.files ?? []).map((file) => ({ ...file, url: `/api/hy3d/files/${meta.id}/${enc(file.name)}` })),
    }
  }

  /** Resolve um ficheiro dentro da pasta da geração, sem sair dela. */
  resolveFile(genId, relativePath) {
    const dir = path.resolve(this.genDir(genId))
    let decoded
    try { decoded = decodeURIComponent(relativePath) } catch { throw new Error('Caminho inválido') }
    const parts = sanitizeRelative(decoded)
    const resolved = path.resolve(path.join(dir, ...parts))
    if (resolved !== dir && !resolved.startsWith(dir + path.sep)) throw new Error('Caminho fora da pasta da geração')
    return resolved
  }

  /** Regista um ficheiro final e atualiza os metadados. */
  addFile(genId, relativeName, meta = {}) {
    const metaPath = this.readMetadata(genId)
    if (!metaPath) throw new Error('Geração não encontrada')
    const full = path.join(this.genDir(genId), ...sanitizeRelative(relativeName))
    const stat = fs.existsSync(full) ? fs.statSync(full) : null
    const entry = {
      name: relativeName,
      type: meta.type ?? null,
      role: meta.role ?? 'asset',
      size: stat ? stat.size : (meta.size ?? 0),
      mime: mimeForFile(full),
    }
    const files = (metaPath.files ?? []).filter((file) => file.name !== relativeName)
    files.push(entry)
    metaPath.files = files
    return this.writeMetadata(genId, metaPath)
  }
}
