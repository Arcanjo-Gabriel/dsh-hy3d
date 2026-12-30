/**
 * Host half of dsh-hy3d (Tencent HY 3D).
 *
 * - Lê SecretId/SecretKey apenas do processo do host (env ou config do plugin).
 * - Assina TC3-HMAC-SHA256 via adapters/tencent_hy3d.js + lib/tc3.js.
 * - Expõe rotas HTTP autenticadas (mesmo peer do Harness) para a UI:
 *   /api/hy3d/*. As credenciais nunca são devolvidas por nenhuma rota.
 * - Guarda cada geração em <workspace>/data/hy3d/history/<id>/.
 */
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { loadCatalog } from './lib/catalog.js'
import { HistoryStore, GEN_ID_RE, mimeForFile } from './lib/history.js'
import { Hy3dService, Hy3dError } from './lib/service.js'
import { TencentHy3dAdapter } from './adapters/tencent_hy3d.js'

export const name = 'dsh-hy3d'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const CATALOG_PATH = path.join(HERE, 'config', 'models.json')
const API_PREFIX = '/api/hy3d'
const MAX_BODY_BYTES = 24 * 1024 * 1024

function resolveDataDir(ctx, config) {
  const configured = typeof config.dataDir === 'string' && config.dataDir.trim().length > 0
    ? config.dataDir.trim()
    : path.join('data', 'hy3d')
  if (path.isAbsolute(configured)) return configured
  let base = process.cwd()
  try {
    const workingDirectory = typeof ctx.get === 'function' ? ctx.get('workingDirectory') : undefined
    if (workingDirectory && typeof workingDirectory.defaultDirectory === 'string' && workingDirectory.defaultDirectory.length > 0) {
      base = workingDirectory.defaultDirectory
    }
  } catch { /* usar cwd */ }
  return path.resolve(base, configured)
}

/** Lê as credenciais sem nunca as registar nem devolver para a UI. */
export function readCredentials(config = {}) {
  const env = process.env
  const idEnv = typeof config.secretIdEnv === 'string' && config.secretIdEnv ? config.secretIdEnv : 'TENCENTCLOUD_SECRET_ID'
  const keyEnv = typeof config.secretKeyEnv === 'string' && config.secretKeyEnv ? config.secretKeyEnv : 'TENCENTCLOUD_SECRET_KEY'
  const tokenhubKeyEnv = typeof config.tokenhubApiKeyEnv === 'string' && config.tokenhubApiKeyEnv
    ? config.tokenhubApiKeyEnv
    : 'TENCENT_TOKENHUB_API_KEY'
  const tokenhubApiKey = env[tokenhubKeyEnv]
    || (typeof config.tokenhubApiKey === 'string' && config.tokenhubApiKey.length > 0 ? config.tokenhubApiKey : null)
  const tokenhubSource = tokenhubApiKey ? (env[tokenhubKeyEnv] ? `env:${tokenhubKeyEnv}` : 'plugin-config') : null
  const tokenhub = {
    tokenhubConfigured: Boolean(tokenhubApiKey),
    tokenhubApiKey,
    tokenhubSource,
    tokenhubKeyEnv,
  }
  const candidates = [
    [idEnv, keyEnv, 'env'],
    ['TENCENTCLOUD_SECRET_ID', 'TENCENTCLOUD_SECRET_KEY', 'env'],
    ['TENCENT_SECRET_ID', 'TENCENT_SECRET_KEY', 'env'],
  ]
  for (const [idName, keyName, kind] of candidates) {
    if (env[idName] && env[keyName]) {
      return { ...tokenhub, configured: true, secretId: env[idName], secretKey: env[keyName], source: `env:${idName}`, idEnv, keyEnv, missing: [] }
    }
  }
  if (typeof config.secretId === 'string' && typeof config.secretKey === 'string' && config.secretId.length > 0 && config.secretKey.length > 0) {
    return { ...tokenhub, configured: true, secretId: config.secretId, secretKey: config.secretKey, source: 'plugin-config', idEnv, keyEnv, missing: [] }
  }
  const hasId = Boolean(env[idEnv] || env.TENCENTCLOUD_SECRET_ID || env.TENCENT_SECRET_ID || config.secretId)
  const hasKey = Boolean(env[keyEnv] || env.TENCENTCLOUD_SECRET_KEY || env.TENCENT_SECRET_KEY || config.secretKey)
  const missing = []
  if (!hasId) missing.push(idEnv)
  if (!hasKey) missing.push(keyEnv)
  // Pares cruzados (ex.: ID num par e Key noutro) não são aceites; pedir o par completo.
  if (missing.length === 0) missing.push(idEnv, keyEnv)
  return { ...tokenhub, configured: false, secretId: null, secretKey: null, source: null, idEnv, keyEnv, missing }
}

/** Caminho do cordis.patch.yml do perfil ativo (o ficheiro onde o utilizador põe a config). */
export function resolveProfilePatchPath(env = process.env) {
  const profileDir = typeof env.DSH_PROFILE_DIR === 'string' && env.DSH_PROFILE_DIR.length > 0 ? env.DSH_PROFILE_DIR : null
  if (!profileDir) return null
  return path.join(profileDir, 'cordis.patch.yml')
}

const WINDOWS_EDITOR_CANDIDATES = [
  { name: 'Notepad++', path: 'C:\\Program Files\\Notepad++\\notepad++.exe' },
  { name: 'Notepad++', path: 'C:\\Program Files (x86)\\Notepad++\\notepad++.exe' },
  { name: 'VS Code', path: 'C:\\Program Files\\Microsoft VS Code\\Code.exe' },
  { name: 'VS Code', path: 'C:\\Program Files (x86)\\Microsoft VS Code\\Code.exe' },
]

/**
 * Escolhe um editor utilizável. No Windows o `.yml` pode não ter associação
 * nenhuma (nesse caso `explorer.exe ficheiro.yml` não faz nada), por isso
 * procura-se primeiro um editor conhecido instalado.
 */
export function resolveEditor({ platform = process.platform, env = process.env, exists = fs.existsSync } = {}) {
  const configured = typeof env.HY3D_EDITOR === 'string' && env.HY3D_EDITOR.trim().length > 0 ? env.HY3D_EDITOR.trim() : null
  if (configured) return { command: configured, args: [], name: path.basename(configured), source: 'HY3D_EDITOR' }
  if (platform === 'win32') {
    for (const candidate of WINDOWS_EDITOR_CANDIDATES) {
      if (exists(candidate.path)) return { command: candidate.path, args: [], name: candidate.name, source: 'installed' }
    }
    const localAppData = env.LOCALAPPDATA ? path.join(env.LOCALAPPDATA, 'Programs', 'Microsoft VS Code', 'Code.exe') : null
    if (localAppData && exists(localAppData)) return { command: localAppData, args: [], name: 'VS Code', source: 'installed' }
    const notepad = path.join(env.SystemRoot ?? 'C:\\Windows', 'System32', 'notepad.exe')
    if (exists(notepad)) return { command: notepad, args: [], name: 'Notepad', source: 'fallback' }
    return { command: 'explorer.exe', args: [], name: 'Explorer', source: 'shell' }
  }
  if (platform === 'darwin') return { command: 'open', args: [], name: 'open', source: 'shell' }
  return { command: 'xdg-open', args: [], name: 'xdg-open', source: 'shell' }
}

/**
 * Abre um ficheiro num editor (sem shell e sem interpretar o caminho).
 * Devolve {ok, editor} ou lança um erro com a causa real — o `spawn` falha de
 * forma assíncrona, por isso espera-se um pouco para apanhar ENOENT.
 */
export async function openWithSystem(filePath, {
  platform = process.platform,
  env = process.env,
  spawnImpl = spawn,
  exists = fs.existsSync,
  settleMs = 350,
} = {}) {
  const editor = resolveEditor({ platform, env, exists })
  if (!editor) throw new Error('Nenhum editor disponível')
  const attempt = (command, args, name, source) => new Promise((resolve, reject) => {
    let settled = false
    let child
    try {
      child = spawnImpl(command, [...args, filePath], { detached: true, stdio: 'ignore', windowsHide: false })
    } catch (error) {
      reject(new Error(`${name}: ${error?.message ?? error}`))
      return
    }
    child.once('error', (error) => {
      if (settled) return
      settled = true
      reject(new Error(`${name} não arrancou (${error?.code ?? error?.message ?? error})`))
    })
    child.once('spawn', () => {
      if (settled) return
      settled = true
      if (typeof child.unref === 'function') child.unref()
      resolve({ ok: true, editor: name, source, command })
    })
    setTimeout(() => {
      if (settled) return
      settled = true
      if (typeof child.unref === 'function') child.unref()
      resolve({ ok: true, editor: name, source, command })
    }, settleMs).unref?.()
  })

  try {
    return await attempt(editor.command, editor.args, editor.name, editor.source)
  } catch (error) {
    // Último recurso no Windows: mostrar o ficheiro selecionado no Explorador,
    // que funciona mesmo sem associação para .yml.
    if (platform === 'win32') {
      try {
        return await attempt('explorer.exe', ['/select,'], 'Explorer', 'shell')
      } catch { /* cair no erro original */ }
    }
    throw error
  }
}

function sendJson(res, status, payload) {
  if (res.writableEnded) return
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body),
    'x-content-type-options': 'nosniff',
  })
  res.end(body)
}

function readJsonBody(req, maxBytes = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > maxBytes) {
        reject(new Hy3dError('PayloadTooLarge', `Pedido demasiado grande (máximo ${Math.round(maxBytes / (1024 * 1024))} MB).`, 413))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (chunks.length === 0) { resolve({}); return }
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
          reject(new Hy3dError('InvalidJson', 'O corpo do pedido tem de ser um objeto JSON.', 400))
          return
        }
        resolve(parsed)
      } catch {
        reject(new Hy3dError('InvalidJson', 'Corpo JSON inválido.', 400))
      }
    })
    req.on('error', (error) => reject(new Hy3dError('RequestError', error.message, 400)))
  })
}

function errorPayload(error) {
  const status = Number.isInteger(error?.status) ? error.status : (error?.network ? 502 : 500)
  return {
    status,
    body: {
      error: error?.message ?? String(error),
      code: error?.code ?? 'InternalError',
      ...(error?.details !== undefined ? { details: error.details } : {}),
    },
  }
}

export function apply(ctx, config = {}) {
  const catalog = loadCatalog(CATALOG_PATH)
  const dataDir = resolveDataDir(ctx, config)
  const history = new HistoryStore(path.join(dataDir, 'history'))
  try {
    history.ensure()
  } catch (error) {
    throw new Error(`[dsh-hy3d] Não foi possível criar a pasta de histórico '${history.rootDir}': ${error.message}`)
  }
  // Gerações que ficaram a meio quando o processo do Harness reiniciou.
  try {
    for (const entry of history.list()) {
      const meta = history.readMetadata(entry.id)
      if (meta && ['submitting', 'queued', 'running', 'downloading'].includes(meta.status)) {
        history.writeMetadata(entry.id, {
          ...meta,
          status: 'interrupted',
          finishedAt: new Date().toISOString(),
          error: {
            code: 'Interrupted',
            message: 'O processo do Harness reiniciou durante a geração; consulte o JobId na consola Tencent.',
          },
        })
      }
    }
  } catch { /* histórico ilegível não deve impedir o plugin de carregar */ }
  const credentials = readCredentials(config)
  const adapter = new TencentHy3dAdapter({ credentials, config })
  const service = new Hy3dService({
    config: {
      pollIntervalMs: config.pollIntervalMs ?? 5000,
      pollTimeoutMs: config.pollTimeoutMs ?? 1800000,
      pollMaxNetworkErrors: config.pollMaxNetworkErrors ?? 5,
      requestTimeoutMs: config.requestTimeoutMs ?? 60000,
      downloadTimeoutMs: config.downloadTimeoutMs ?? 900000,
      maxDownloadBytes: config.maxDownloadBytes ?? 1024 * 1024 * 1024,
      billingHost: config.billingHost ?? 'billing.intl.tencentcloudapi.com',
      tokenhubHost: config.tokenhubHost ?? null,
      ai3dHost: config.ai3dHost ?? null,
    },
    catalog,
    history,
    adapter,
  })

  const serverStatus = () => ({
    plugin: 'dsh-hy3d',
    ok: true,
    catalog: {
      models: catalog.models.length,
      active: catalog.models.filter((model) => model.state === 'active').length,
      prepared: catalog.models.filter((model) => model.state === 'prepared').length,
      updatedAt: catalog.updatedAt ?? null,
      vendor: catalog.vendor ?? 'Tencent Cloud',
    },
    credentials: {
      configured: credentials.configured,
      source: credentials.source,
      secretIdConfigured: Boolean(credentials.secretId),
      secretKeyConfigured: Boolean(credentials.secretKey),
      secretIdEnv: credentials.idEnv,
      secretKeyEnv: credentials.keyEnv,
      missing: credentials.missing,
      tokenhubConfigured: credentials.tokenhubConfigured,
      tokenhubSource: credentials.tokenhubSource,
      tokenhubKeyEnv: credentials.tokenhubKeyEnv,
    },
    dataDir,
    historyDir: history.rootDir,
    configFile: resolveProfilePatchPath(),
    config: {
      pollIntervalMs: service.config.pollIntervalMs,
      pollTimeoutMs: service.config.pollTimeoutMs,
      pollMaxNetworkErrors: service.config.pollMaxNetworkErrors,
      region: config.region ?? 'ap-guangzhou',
      billingHost: service.config.billingHost,
      tokenhubHost: service.config.tokenhubHost ?? 'tokenhub.tencentmaas.com',
      ai3dHost: service.config.ai3dHost ?? 'ai3d.tencentcloudapi.com',
    },
    disclaimer: catalog.disclaimer,
  })

  ctx.effect(() => () => service.dispose(), 'hy3d: dispose service')

  ctx.inject(['webServer'], (webCtx) => {
    const webServer = typeof webCtx.get === 'function' ? webCtx.get('webServer') : undefined
    if (webServer === undefined) return

    const register = (route, label) => {
      webCtx.effect(() => webServer.register(route), `hy3d: ${label}`)
    }
    const guarded = (fn) => async (req, res) => {
      try {
        await fn(req, res)
      } catch (error) {
        const { status, body } = errorPayload(error)
        if (!res.headersSent) sendJson(res, status, body)
        else if (!res.writableEnded) res.end()
      }
    }

    register({
      kind: 'exact',
      path: `${API_PREFIX}/catalog`,
      handler: guarded(async (req, res) => {
        if (req.method !== 'GET') { res.writeHead(405, { allow: 'GET' }); res.end(); return }
        sendJson(res, 200, { catalog, server: serverStatus() })
      }),
    }, 'catalog')

    register({
      kind: 'exact',
      path: `${API_PREFIX}/dry-run`,
      handler: guarded(async (req, res) => {
        if (req.method !== 'POST') { res.writeHead(405, { allow: 'POST' }); res.end(); return }
        const body = await readJsonBody(req)
        sendJson(res, 200, service.dryRun(body))
      }),
    }, 'dry-run')

    register({
      kind: 'exact',
      path: `${API_PREFIX}/generate`,
      handler: guarded(async (req, res) => {
        if (req.method !== 'POST') { res.writeHead(405, { allow: 'POST' }); res.end(); return }
        const body = await readJsonBody(req)
        const job = await service.submit(body)
        sendJson(res, 202, { job })
      }),
    }, 'generate')

    register({
      kind: 'prefix',
      path: `${API_PREFIX}/jobs`,
      handler: guarded(async (req, res) => {
        let pathname = '/'
        try { pathname = new URL(req.url ?? '/', 'http://localhost').pathname } catch { /* manter */ }
        const rest = decodeURIComponent(pathname.slice(`${API_PREFIX}/jobs`.length)).replace(/^\/+/, '')
        const parts = rest.split('/').filter(Boolean)
        if (parts.length === 0 || !GEN_ID_RE.test(parts[0])) { sendJson(res, 404, { error: 'Trabalho não encontrado', code: 'JobNotFound' }); return }
        const genId = parts[0]
        if (parts.length === 1) {
          if (req.method !== 'GET') { res.writeHead(405, { allow: 'GET' }); res.end(); return }
          const job = service.getJob(genId)
          if (!job) { sendJson(res, 404, { error: 'Trabalho não encontrado neste processo (verifique o histórico).', code: 'JobNotFound' }); return }
          sendJson(res, 200, { job })
          return
        }
        if (parts.length === 2 && parts[1] === 'cancel') {
          if (req.method !== 'POST') { res.writeHead(405, { allow: 'POST' }); res.end(); return }
          await readJsonBody(req)
          sendJson(res, 200, { job: service.cancelJob(genId) })
          return
        }
        sendJson(res, 404, { error: 'Rota de trabalho desconhecida', code: 'NotFound' })
      }),
    }, 'jobs')

    register({
      kind: 'exact',
      path: `${API_PREFIX}/history`,
      handler: guarded(async (req, res) => {
        if (req.method !== 'GET') { res.writeHead(405, { allow: 'GET' }); res.end(); return }
        sendJson(res, 200, { entries: service.listHistory() })
      }),
    }, 'history')

    register({
      kind: 'exact',
      path: `${API_PREFIX}/balance`,
      handler: guarded(async (req, res) => {
        if (req.method !== 'POST') { res.writeHead(405, { allow: 'POST' }); res.end(); return }
        await readJsonBody(req)
        sendJson(res, 200, { balance: await service.balance() })
      }),
    }, 'balance')

    register({
      kind: 'exact',
      path: `${API_PREFIX}/open-config`,
      handler: guarded(async (req, res) => {
        if (req.method !== 'POST') { res.writeHead(405, { allow: 'POST' }); res.end(); return }
        await readJsonBody(req)
        const configPath = resolveProfilePatchPath()
        if (configPath === null) {
          sendJson(res, 404, {
            error: 'Não foi possível localizar o perfil do Harness (DSH_PROFILE_DIR em falta). Abra manualmente o cordis.patch.yml do perfil.',
            code: 'ProfileUnknown',
          })
          return
        }
        if (!fs.existsSync(configPath)) {
          sendJson(res, 404, {
            error: `O ficheiro de configuração ainda não existe: ${configPath}`,
            code: 'ConfigFileMissing',
            details: { path: configPath },
          })
          return
        }
        const opener = typeof config.openConfig === 'function' ? config.openConfig : openWithSystem
        let opened = null
        try {
          opened = await opener(configPath)
        } catch (error) {
          sendJson(res, 500, {
            error: `Não foi possível abrir o ficheiro no editor predefinido: ${error?.message ?? error}`,
            code: 'OpenFailed',
            details: { path: configPath },
          })
          return
        }
        const editorName = opened && typeof opened === 'object' && typeof opened.editor === 'string' ? opened.editor : null
        sendJson(res, 200, {
          ok: true,
          opened: true,
          path: configPath,
          editor: editorName,
          message: editorName ? `Aberto em ${editorName}: ${configPath}` : `Ficheiro aberto: ${configPath}`,
        })
      }),
    }, 'open-config')

    register({
      kind: 'prefix',
      path: `${API_PREFIX}/files`,
      handler: guarded(async (req, res) => {
        if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { allow: 'GET, HEAD' }); res.end(); return }
        let url
        try { url = new URL(req.url ?? '/', 'http://localhost') } catch {
          sendJson(res, 400, { error: 'URL inválido', code: 'BadRequest' }); return
        }
        const rest = url.pathname.slice(`${API_PREFIX}/files/`.length)
        const slash = rest.indexOf('/')
        if (slash <= 0) { sendJson(res, 404, { error: 'Ficheiro não encontrado', code: 'NotFound' }); return }
        const genId = rest.slice(0, slash)
        const relative = rest.slice(slash + 1)
        let filePath
        try {
          if (!GEN_ID_RE.test(genId)) throw new Error('Identificador inválido')
          filePath = history.resolveFile(genId, relative)
        } catch (error) {
          sendJson(res, 400, { error: error.message, code: 'InvalidPath' })
          return
        }
        let stat
        try { stat = fs.statSync(filePath) } catch {
          sendJson(res, 404, { error: 'Ficheiro não encontrado', code: 'NotFound' }); return
        }
        if (!stat.isFile()) { sendJson(res, 404, { error: 'Ficheiro não encontrado', code: 'NotFound' }); return }
        const download = url.searchParams.get('download') === '1'
        const headers = {
          'content-type': mimeForFile(filePath),
          'cache-control': 'no-store',
          'content-length': stat.size,
          'x-content-type-options': 'nosniff',
          ...(download ? { 'content-disposition': `attachment; filename="${path.basename(filePath).replace(/[^A-Za-z0-9._-]/g, '_')}"` } : {}),
        }
        res.writeHead(200, headers)
        if (req.method === 'HEAD') { res.end(); return }
        try {
          const stream = fs.createReadStream(filePath)
          stream.on('error', () => { if (!res.writableEnded) res.destroy() })
          stream.pipe(res)
        } catch (error) {
          if (!res.writableEnded) res.destroy()
        }
      }),
    }, 'files')
  })
}
