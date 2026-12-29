/**
 * Serviço HY 3D do host: validação, dry-run, submissão paga, polling,
 * descarga para o workspace, histórico e saldo.
 *
 * As credenciais nunca passam por aqui: o adaptador recebe-as directamente
 * do host e só devolve resultados/erros sem segredos.
 */
import fs from 'node:fs'
import path from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { validateRequest } from './validate.js'
import { getModel } from './catalog.js'
import { TencentApiError } from './tc3.js'
import {
  TencentContractError, buildQueryRequest, buildSubmitRequest, describeContract,
} from '../adapters/tencent_hy3d.js'
import { extractZip, extForType, GEN_ID_RE, mimeForFile, safeFilename } from './history.js'

export class Hy3dError extends Error {
  constructor(code, message, status = 400, details = undefined) {
    super(message)
    this.name = 'Hy3dError'
    this.code = code
    this.status = status
    if (details !== undefined) this.details = details
  }
}

const TERMINAL = new Set(['completed', 'failed', 'timeout', 'canceled', 'interrupted'])
const VIEWER_PREFERENCE = ['glb', 'gltf', 'fbx', 'obj', 'stl', 'usdz', 'mp4']

function redactPayload(value, key = '') {
  if (Array.isArray(value)) return value.map((item) => redactPayload(item, key))
  if (value && typeof value === 'object') {
    const out = {}
    for (const [k, v] of Object.entries(value)) out[k] = redactPayload(v, k)
    return out
  }
  if (typeof value === 'string' && /base64/i.test(key)) {
    return `<base64 omitido: ${value.length} caracteres>`
  }
  if (typeof value === 'string' && value.length > 4096) {
    return `<texto omitido: ${value.length} caracteres>`
  }
  return value
}

function imageSummary(image) {
  if (!image) return null
  if (image.url) return { source: 'url', url: image.url }
  return {
    source: 'upload',
    mime: image.mime,
    width: image.width,
    height: image.height,
    bytes: image.bytes,
    base64Chars: typeof image.base64 === 'string' ? image.base64.length : 0,
  }
}

function nowIso(nowMs) {
  return new Date(nowMs).toISOString()
}

async function downloadToFile(fetchImpl, url, destPath, { maxBytes, timeoutMs, signal }) {
  let parsed
  try { parsed = new URL(url) } catch { throw new Error('URL de descarga inválida') }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw new Error('URL de descarga não suportada')
  const timeoutSignal = AbortSignal.timeout(timeoutMs)
  const merged = signal && typeof AbortSignal.any === 'function' ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal
  let response
  try {
    response = await fetchImpl(url, { redirect: 'follow', signal: merged })
  } catch (error) {
    if (error?.name === 'TimeoutError' || error?.name === 'AbortError') throw new Error(`tempo de descarga excedido (${Math.round(timeoutMs / 1000)} s)`)
    throw new Error(`falha de rede: ${error?.message ?? error}`)
  }
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const declared = Number(response.headers.get('content-length') ?? 0)
  if (Number.isFinite(declared) && declared > maxBytes) throw new Error('ficheiro demasiado grande')
  if (!response.body) throw new Error('resposta sem conteúdo')
  fs.mkdirSync(path.dirname(destPath), { recursive: true })
  let total = 0
  const limiter = new Transform({
    transform(chunk, _encoding, callback) {
      total += chunk.length
      if (total > maxBytes) callback(new Error('ficheiro demasiado grande'))
      else callback(null, chunk)
    },
  })
  await pipeline(Readable.fromWeb(response.body), limiter, fs.createWriteStream(destPath))
  return { bytes: total, contentType: String(response.headers.get('content-type') ?? '').toLowerCase() }
}

function extensionFromUrlOrType(url, contentType) {
  const typeMap = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }
  for (const [mime, ext] of Object.entries(typeMap)) if (contentType.includes(mime)) return ext
  try {
    const pathname = new URL(url).pathname
    const match = /\.(png|jpe?g|webp)$/i.exec(pathname)
    if (match) return match[1].toLowerCase() === 'jpeg' ? 'jpg' : match[1].toLowerCase()
  } catch { /* ignorar */ }
  return 'png'
}

export class Hy3dService {
  constructor({ config = {}, catalog, history, adapter, fetchImpl = fetch, now = () => Date.now(), logger = console }) {
    this.config = {
      pollIntervalMs: 5000,
      pollTimeoutMs: 1800000,
      pollMaxNetworkErrors: 5,
      requestTimeoutMs: 60000,
      downloadTimeoutMs: 900000,
      maxDownloadBytes: 1024 * 1024 * 1024,
      tokenhubHost: null,
      ai3dHost: null,
      ...config,
    }
    this.catalog = catalog
    this.history = history
    this.adapter = adapter
    this.fetch = fetchImpl
    this.now = typeof now === 'function' ? now : () => Date.now()
    this.logger = logger
    this.jobs = new Map()
    this.active = new Map()
    this.disposed = false
  }

  nowMs() {
    const value = this.now()
    return value instanceof Date ? value.getTime() : Number(value)
  }

  /** Permite apontar para o site internacional via config (tokenhubHost / ai3dHost). */
  withTransportOverrides(spec) {
    if (!spec) return spec
    const overrideHost = spec.transport === 'tokenhub-bearer' ? this.config.tokenhubHost : this.config.ai3dHost
    return overrideHost && overrideHost !== spec.host ? { ...spec, host: overrideHost } : spec
  }

  /* --------------------------- utilidades públicas --------------------------- */

  publicJob(entry) {
    const job = { ...entry.public }
    const start = Date.parse(job.createdAt)
    const end = job.finishedAt ? Date.parse(job.finishedAt) : this.nowMs()
    job.elapsedMs = Number.isFinite(start) && Number.isFinite(end) ? Math.max(0, end - start) : 0
    return job
  }

  getJob(genId) {
    const entry = this.jobs.get(genId)
    return entry ? this.publicJob(entry) : null
  }

  listHistory() {
    return this.history.list()
  }

  resolveFile(genId, relativePath) {
    return this.history.resolveFile(genId, relativePath)
  }

  /** Valida e monta o pedido completo sem contactar a Tencent (não gasta créditos). */
  dryRun(raw = {}) {
    const validation = validateRequest(this.catalog, raw.modelId, raw)
    let spec = null
    let contract = null
    if (validation.model) {
      const described = describeContract(validation.model)
      contract = {
        transport: described.transport,
        confirmed: described.confirmed,
        host: described.host,
        service: described.service,
        version: described.version,
        region: described.region,
        submitAction: described.submitAction,
        queryAction: described.queryAction,
        submitPath: described.submitPath,
        queryPath: described.queryPath,
        apiModel: described.apiModel,
        credential: described.credential,
        requiresUrlsForMultiView: described.requiresUrlsForMultiView,
        reference: described.reference,
      }
      if (validation.ok) {
        try {
          spec = this.withTransportOverrides(buildSubmitRequest(validation.model, validation, { dryRun: true }))
        } catch (error) {
          validation.errors.push({ field: 'api', message: error.message })
          validation.ok = false
        }
      }
    }
    let redactedRequest = null
    if (spec && (spec.action || spec.payload)) {
      if (spec.transport === 'tokenhub-bearer') {
        redactedRequest = {
          transport: 'tokenhub-bearer',
          pending: spec.confirmed !== true && spec.proposed === true,
          method: 'POST',
          url: `https://${spec.host}${spec.path}`,
          headers: {
            Authorization: 'Bearer <omitida — a API Key fica apenas no host>',
            'Content-Type': 'application/json; charset=utf-8',
            Accept: 'application/json',
          },
          body: redactPayload(spec.payload),
        }
      } else {
        redactedRequest = {
        action: spec.action,
        pending: spec.confirmed !== true && spec.proposed === true,
        host: spec.host,
        version: spec.version,
        region: spec.region ?? null,
        method: 'POST',
        url: `https://${spec.host}/`,
        headers: {
          Authorization: 'TC3-HMAC-SHA256 Credential=<SecretId>/.../tc3_request, SignedHeaders=..., Signature=<omitida>',
          'Content-Type': 'application/json; charset=utf-8',
          'Host': spec.host,
          'X-TC-Action': spec.action ?? '<a confirmar — contrato pendente>',
          'X-TC-Timestamp': '<agora>',
          'X-TC-Version': spec.version,
          ...(spec.region ? { 'X-TC-Region': spec.region } : {}),
        },
        body: redactPayload(spec.payload),
        }
      }
    }
    const warnings = [...validation.warnings]
    if (validation.model && contract && !contract.confirmed) {
      warnings.push(spec?.proposed
        ? 'Contrato Tencent por confirmar: o payload abaixo é uma proposta e não é enviado. A submissão paga fica bloqueada até preencher a secção api em config/models.json e api.confirmed=true.'
        : 'Contrato Tencent por confirmar para este modelo: o dry-run valida os dados mas não monta o payload Tencent final. A submissão paga fica bloqueada até preencher a secção api em config/models.json.')
    }
    return {
      ok: validation.ok,
      dryRun: true,
      sent: false,
      note: 'Dry-run: nenhum pedido foi enviado à Tencent e nenhum crédito foi gasto.',
      errors: validation.errors,
      warnings: [...new Set(warnings)],
      model: validation.model ? { id: validation.model.id, name: validation.model.name, state: validation.model.state } : null,
      mode: validation.mode,
      inputKind: validation.inputKind,
      contract,
      request: redactedRequest,
      normalized: validation.input ? {
        prompt: validation.input.prompt ?? '',
        front: imageSummary(validation.input.front),
        views: (validation.input.views ?? []).map((view) => ({ viewType: view.viewType, ...imageSummary(view) })),
      } : null,
      options: validation.options,
      activeParameters: validation.activeParameters,
      inactiveParameters: validation.inactiveParameters,
      estimate: validation.estimate,
      debug: {
        modelId: raw.modelId ?? null,
        mode: validation.mode,
        inputKind: validation.inputKind,
        options: validation.options,
        activeParameters: validation.activeParameters,
        inactiveParameters: validation.inactiveParameters,
        rawRequestKeys: Object.keys(raw ?? {}),
      },
    }
  }

  /* ------------------------------- geração paga ------------------------------ */

  async submit(raw = {}) {
    if (raw?.confirm !== true) {
      throw new Hy3dError('ConfirmationRequired', 'A submissão paga exige confirmação explícita (confirm: true) de que vai consumir saldo.', 400)
    }
    const validation = validateRequest(this.catalog, raw.modelId, raw)
    if (!validation.ok) {
      throw new Hy3dError('ValidationFailed', validation.errors.map((error) => error.message).join(' | ') || 'Pedido inválido', 400, { errors: validation.errors, warnings: validation.warnings })
    }
    const model = validation.model
    const described = describeContract(model)
    if (described.transport === 'tokenhub-bearer') {
      if (!this.adapter.credentials?.tokenhubConfigured) {
        throw new Hy3dError('TokenHubKeyMissing', 'API Key do TokenHub em falta no host. Defina TENCENT_TOKENHUB_API_KEY (ou tokenhubApiKey na configuração segura do plugin) e recarregue o plugin. Nenhum pedido foi enviado.', 400)
      }
    } else if (!this.adapter.credentials?.configured) {
      throw new Hy3dError('CredentialsMissing', 'SecretId/SecretKey em falta no host. Defina as variáveis de ambiente TENCENTCLOUD_SECRET_ID e TENCENTCLOUD_SECRET_KEY (ou a configuração segura do plugin) e recarregue o plugin. Nenhum pedido foi enviado.', 400)
    }
    if (!described.confirmed) {
      throw new Hy3dError('ContractNotConfirmed', `O contrato Tencent de ${model.name} ainda não está confirmado em config/models.json. Use o dry-run para validar os dados. Nenhum pedido foi enviado à Tencent e nenhum crédito foi gasto.`, 400, { reference: described.reference })
    }
    let spec
    try {
      spec = this.withTransportOverrides(buildSubmitRequest(model, validation))
    } catch (error) {
      if (error instanceof TencentContractError) throw new Hy3dError(error.code, error.message, 400)
      throw error
    }

    const createdAtMs = this.nowMs()
    const { genId, metadata } = this.history.createGeneration({
      now: new Date(createdAtMs), model, normalized: validation, estimate: validation.estimate,
    })
    const inputMeta = this.history.saveInputs(genId, validation.input)
    this.history.writeMetadata(genId, { ...metadata, transport: spec.transport, input: inputMeta })

    const entry = {
      public: {
        id: genId,
        historyId: genId,
        modelId: model.id,
        modelName: model.name,
        status: 'submitting',
        message: 'A submeter a tarefa à Tencent…',
        jobId: null,
        requestId: null,
        createdAt: nowIso(createdAtMs),
        updatedAt: nowIso(createdAtMs),
        finishedAt: null,
        estimatedCredits: validation.estimate?.currency === 'credits' ? validation.estimate.estimate : null,
        estimateCurrency: validation.estimate?.currency ?? null,
        estimate: validation.estimate,
        actualCredits: null,
        creditDetails: null,
        error: null,
        result: null,
        warnings: validation.warnings,
      },
      networkErrors: 0,
      unknownStatuses: 0,
    }
    this.jobs.set(genId, entry)

    let submitted
    try {
      submitted = await this.adapter.submit(model, spec)
    } catch (error) {
      const code = error?.code ?? 'SubmitFailed'
      const message = this.describeApiError(error, 'Falha ao submeter a tarefa')
      this.finishFailed(genId, code, message)
      throw new Hy3dError(code, message, error?.network ? 502 : 400)
    }
    if (this.disposed) return this.getJob(genId)
    if (entry.public.status === 'canceled') {
      // O utilizador cancelou enquanto o pedido de submissão estava em voo:
      // a tarefa pode ter sido aceite pela Tencent, por isso guardamos o JobId
      // mas não iniciamos polling nem descargas.
      entry.public.jobId = submitted.jobId
      entry.public.requestId = submitted.requestId ?? null
      entry.public.updatedAt = nowIso(this.nowMs())
      const latest = this.history.readMetadata(genId) ?? metadata
      this.history.writeMetadata(genId, {
        ...latest, jobId: submitted.jobId, requestId: submitted.requestId ?? null, status: 'canceled',
      })
      return this.getJob(genId)
    }
    const updatedAt = nowIso(this.nowMs())
    entry.public.status = 'queued'
    entry.public.jobId = submitted.jobId
    entry.public.requestId = submitted.requestId ?? null
    entry.public.updatedAt = updatedAt
    entry.public.message = 'Tarefa aceite pela Tencent; a aguardar execução…'
    const latest = this.history.readMetadata(genId) ?? metadata
    this.history.writeMetadata(genId, {
      ...latest, status: 'queued', jobId: submitted.jobId, requestId: submitted.requestId ?? null,
    })
    this.schedulePoll(genId, this.config.pollIntervalMs)
    return this.getJob(genId)
  }

  describeApiError(error, prefix) {
    if (!error) return prefix
    const code = error.code ? ` [${error.code}]` : ''
    const requestId = error.requestId ? ` (RequestId: ${error.requestId})` : ''
    const raw = error.message ?? String(error)
    let friendly = raw
    if (error instanceof TencentApiError || typeof error?.code === 'string') {
      if (/AuthFailure|UnauthorizedOperation/.test(String(error.code))) {
        friendly = 'Credenciais sem permissão ou inválidas para esta operação. Verifique SecretId/SecretKey e as políticas QcloudAI3DFullAccess / faturação. Detalhe'
      } else if (/InvalidParameter|MissingParameter/.test(String(error.code))) {
        friendly = 'A API rejeitou um parâmetro. Verifique os valores no dry-run. Detalhe'
      } else if (/LimitExceeded|RequestLimitExceeded/.test(String(error.code))) {
        friendly = 'Limite de pedidos/concorrência da Tencent atingido. Tente novamente dentro de momentos. Detalhe'
      }
    }
    return `${prefix}: ${friendly}${friendly === raw ? '' : ''} — ${raw}${code}${requestId}`
  }

  /* ---------------------------------- polling -------------------------------- */

  schedulePoll(genId, delayMs) {
    if (this.disposed) return
    const current = this.active.get(genId)
    if (current?.timer) clearTimeout(current.timer)
    const entry = this.active.get(genId) ?? { timer: null, controller: new AbortController(), canceled: false }
    entry.timer = setTimeout(() => {
      entry.timer = null
      this.pollJob(genId).catch((error) => {
        this.logger?.error?.('hy3d: erro inesperado no polling', error)
      })
    }, Math.max(0, delayMs))
    if (typeof entry.timer.unref === 'function') entry.timer.unref()
    this.active.set(genId, entry)
  }

  remainingPollMs(entry) {
    return Date.parse(entry.public.createdAt) + this.config.pollTimeoutMs - this.nowMs()
  }

  async pollJob(genId) {
    const entry = this.jobs.get(genId)
    const active = this.active.get(genId)
    if (!entry || !active || active.canceled || this.disposed) return
    if (TERMINAL.has(entry.public.status)) return
    if (this.remainingPollMs(entry) <= 0) {
      this.finishTimeout(genId)
      return
    }
    const model = getModel(this.catalog, entry.public.modelId)
    let result
    try {
      const spec = this.withTransportOverrides(buildQueryRequest(model, entry.public.jobId))
      result = await this.adapter.query(model, spec, active.controller.signal)
    } catch (error) {
      if (active.canceled || this.disposed) return
      const network = error?.network === true || error?.code === 'NetworkTimeout' || error?.code === 'NetworkError'
      if (network && entry.networkErrors + 1 <= this.config.pollMaxNetworkErrors) {
        entry.networkErrors += 1
        entry.public.message = `Erro de rede temporário a consultar o estado (${entry.networkErrors}/${this.config.pollMaxNetworkErrors}): ${error.message}. Nova tentativa dentro de ${Math.round(this.config.pollIntervalMs / 1000)} s.`
        entry.public.updatedAt = nowIso(this.nowMs())
        this.schedulePoll(genId, this.config.pollIntervalMs)
        return
      }
      if (network) {
        this.finishFailed(genId, 'PollingNetworkError', `Polling interrompido após ${entry.networkErrors + 1} falhas de rede consecutivas: ${error.message}. A tarefa pode continuar na Tencent (JobId: ${entry.public.jobId}).`)
      } else {
        this.finishFailed(genId, error?.code ?? 'QueryFailed', this.describeApiError(error, 'Falha ao consultar o estado da tarefa'))
      }
      return
    }
    if (active.canceled || this.disposed) return
    entry.networkErrors = 0
    entry.public.updatedAt = nowIso(this.nowMs())
    entry.public.rawStatus = result.rawStatus
    if (result.requestId) entry.public.requestId = result.requestId

    if (result.status === 'queued' || result.status === 'running') {
      entry.public.status = result.status
      entry.public.message = result.status === 'queued'
        ? 'Na fila da Tencent (WAIT)…'
        : 'A Tencent está a gerar o modelo (RUN)…'
      const meta = this.history.readMetadata(genId)
      if (meta) this.history.writeMetadata(genId, { ...meta, status: result.status, rawStatus: result.rawStatus })
      const remaining = this.remainingPollMs(entry)
      if (remaining <= 0) this.finishTimeout(genId)
      else this.schedulePoll(genId, Math.min(this.config.pollIntervalMs, remaining))
      return
    }
    if (result.status === 'failed') {
      this.finishFailed(genId, result.errorCode ?? 'JobFailed', `A tarefa falhou na Tencent: ${result.errorMessage ?? 'sem mensagem de erro'}`, {
        creditsConsumed: result.creditsConsumed, creditsDetails: result.creditsDetails,
      })
      return
    }
    if (result.status === 'done') {
      entry.public.status = 'downloading'
      entry.public.message = 'Modelo gerado; a descarregar ficheiros para o workspace…'
      try {
        await this.finishDone(genId, entry, result)
      } catch (error) {
        if (active.canceled || this.disposed) return
        this.finishFailed(genId, error?.code ?? 'DownloadFailed', `Falha ao guardar os resultados: ${error?.message ?? error}`, {
          creditsConsumed: result.creditsConsumed, creditsDetails: result.creditsDetails,
        })
      }
      return
    }
    entry.unknownStatuses += 1
    if (entry.unknownStatuses > 5) {
      this.finishFailed(genId, 'UnknownStatus', `A Tencent devolveu um estado desconhecido (${result.rawStatus || 'vazio'}); polling interrompido.`)
    } else {
      entry.public.message = `Estado desconhecido da Tencent (${result.rawStatus || 'vazio'}); a tentar novamente…`
      this.schedulePoll(genId, this.config.pollIntervalMs)
    }
  }

  finishFailed(genId, code, message, extra = {}) {
    const entry = this.jobs.get(genId)
    this.clearActive(genId)
    if (!entry) return
    const finishedAt = this.nowMs()
    entry.public.status = 'failed'
    entry.public.error = { code, message }
    entry.public.message = message
    entry.public.finishedAt = nowIso(finishedAt)
    entry.public.updatedAt = nowIso(finishedAt)
    if (extra.creditsConsumed !== undefined) entry.public.actualCredits = extra.creditsConsumed
    if (extra.creditsDetails !== undefined) entry.public.creditDetails = extra.creditsDetails
    const meta = this.history.readMetadata(genId)
    if (meta) {
      this.history.writeMetadata(genId, {
        ...meta,
        status: 'failed',
        error: { code, message },
        finishedAt: nowIso(finishedAt),
        actualCredits: extra.creditsConsumed ?? null,
        creditDetails: extra.creditsDetails ?? null,
      })
    }
  }

  finishTimeout(genId) {
    const entry = this.jobs.get(genId)
    const minutes = Math.round(this.config.pollTimeoutMs / 60000)
    const message = `Tempo limite de acompanhamento (${minutes} min) atingido. A tarefa pode continuar na Tencent (JobId: ${entry?.public.jobId ?? '?'}); verifique o resultado no histórico da consola. Nenhum crédito extra foi gasto por este timeout.`
    this.clearActive(genId)
    if (!entry) return
    const finishedAt = this.nowMs()
    entry.public.status = 'timeout'
    entry.public.error = { code: 'PollingTimeout', message }
    entry.public.message = message
    entry.public.finishedAt = nowIso(finishedAt)
    entry.public.updatedAt = nowIso(finishedAt)
    const meta = this.history.readMetadata(genId)
    if (meta) this.history.writeMetadata(genId, { ...meta, status: 'timeout', error: { code: 'PollingTimeout', message }, finishedAt: nowIso(finishedAt) })
  }

  async finishDone(genId, entry, result) {
    const dir = this.history.genDir(genId)
    const meta = this.history.readMetadata(genId)
    if (!meta) throw new Error('metadados da geração desapareceram')
    const active = this.active.get(genId)
    const warnings = []
    const collected = []
    const downloadOptions = { maxBytes: this.config.maxDownloadBytes, timeoutMs: this.config.downloadTimeoutMs, signal: active?.controller?.signal }
    const record = (relativeName, type, role) => {
      const full = path.join(dir, ...relativeName.split('/'))
      let size = 0
      try { size = fs.statSync(full).size } catch { /* ficheiro ausente */ }
      collected.push({ name: relativeName, type: type ?? null, role, size, mime: mimeForFile(full) })
    }

    for (let index = 0; index < result.files.length; index += 1) {
      const file = result.files[index]
      const urlExt = (() => {
        try { return path.extname(new URL(file.url).pathname).slice(1).toLowerCase() } catch { return '' }
      })()
      let ext = extForType(file.type)
      if (urlExt === 'zip' || ext === 'zip') ext = 'zip'
      else if (urlExt && urlExt.length <= 6 && /^[a-z0-9]+$/.test(urlExt)) ext = urlExt
      const relativeName = `downloads/result-${index + 1}.${ext}`
      const target = path.join(dir, 'downloads', `result-${index + 1}.${ext}`)
      try {
        const downloaded = await downloadToFile(this.fetch, file.url, target, downloadOptions)
        record(relativeName, file.type, ext === 'zip' ? 'archive' : 'model')
        const isZip = ext === 'zip' || downloaded.contentType.includes('zip')
        if (isZip) {
          try {
            const buffer = fs.readFileSync(target)
            const extracted = extractZip(buffer, dir)
            for (const relative of extracted) record(relative, null, 'extracted')
          } catch (error) {
            warnings.push(`Não foi possível extrair o ZIP ${file.type || index + 1}: ${error.message}`)
          }
        }
      } catch (error) {
        if (active?.canceled || this.disposed) throw error
        warnings.push(`Falha ao descarregar ${file.type || `ficheiro ${index + 1}`}: ${error.message}`)
      }
    }

    let previewFile = null
    const previewUrl = result.files.find((file) => file.previewImageUrl)?.previewImageUrl
    if (previewUrl) {
      try {
        const ext = extensionFromUrlOrType(previewUrl, '')
        const relative = `preview.${ext}`
        const downloaded = await downloadToFile(this.fetch, previewUrl, path.join(dir, relative), { ...downloadOptions, maxBytes: 64 * 1024 * 1024, timeoutMs: 120000 })
        const realExt = extensionFromUrlOrType(previewUrl, downloaded.contentType)
        if (realExt !== ext) {
          const renamed = `preview.${realExt}`
          fs.renameSync(path.join(dir, relative), path.join(dir, renamed))
          previewFile = renamed
        } else previewFile = relative
        record(previewFile, 'PNG', 'preview')
      } catch (error) {
        warnings.push(`Pré-visualização não descarregada: ${error.message}`)
      }
    }

    const requested = String(meta.options?.result_format ?? 'glb').toLowerCase()
    const preference = [requested, ...VIEWER_PREFERENCE.filter((ext) => ext !== requested)]
    let mainFile = null
    const candidates = collected.filter((file) => file.role !== 'archive')
    for (const ext of preference) {
      const matches = candidates
        .filter((file) => file.name.toLowerCase().endsWith(`.${ext}`))
        .sort((a, b) => a.name.length - b.name.length || a.name.localeCompare(b.name))
      if (matches.length > 0) { mainFile = matches[0].name; break }
    }
    if (!mainFile) {
      mainFile = candidates.find((file) => !/\.(png|jpe?g|webp|mtl|bin|txt|json)$/i.test(file.name))?.name ?? null
    }

    const finishedMs = this.nowMs()
    const updated = this.history.writeMetadata(genId, {
      ...meta,
      status: 'completed',
      finishedAt: nowIso(finishedMs),
      files: collected,
      mainFile,
      previewFile,
      actualCredits: result.creditsConsumed ?? null,
      creditDetails: result.creditsDetails ?? null,
      warnings,
      error: null,
    })

    if (!mainFile) {
      entry.public.warnings = warnings
      this.finishFailed(genId, 'NoResultFile', 'A tarefa terminou, mas nenhum ficheiro 3D foi descarregado. Veja os avisos e tente novamente.', {
        creditsConsumed: result.creditsConsumed, creditsDetails: result.creditsDetails,
      })
      return
    }

    this.clearActive(genId)
    entry.public.status = 'completed'
    entry.public.message = 'Modelo 3D pronto.'
    entry.public.finishedAt = nowIso(finishedMs)
    entry.public.updatedAt = nowIso(finishedMs)
    entry.public.actualCredits = result.creditsConsumed ?? null
    entry.public.creditDetails = result.creditsDetails ?? null
    entry.public.warnings = warnings
    entry.public.result = this.history.publicEntry(updated)
  }

  clearActive(genId) {
    const active = this.active.get(genId)
    if (!active) return
    if (active.timer) clearTimeout(active.timer)
    active.timer = null
    active.controller.abort()
    this.active.delete(genId)
  }

  cancelJob(genId) {
    const entry = this.jobs.get(genId)
    if (!entry) throw new Hy3dError('JobNotFound', 'Trabalho não encontrado (pode ter sido criado antes de reiniciar o plugin).', 404)
    if (TERMINAL.has(entry.public.status)) return this.publicJob(entry)
    const active = this.active.get(genId)
    if (active) {
      active.canceled = true
      if (active.timer) clearTimeout(active.timer)
      active.controller.abort()
      this.active.delete(genId)
    }
    const finishedAt = this.nowMs()
    const message = 'Acompanhamento cancelado localmente. A tarefa pode continuar na Tencent e consumir créditos.'
    entry.public.status = 'canceled'
    entry.public.message = message
    entry.public.error = { code: 'Canceled', message }
    entry.public.finishedAt = nowIso(finishedAt)
    entry.public.updatedAt = nowIso(finishedAt)
    const meta = this.history.readMetadata(genId)
    if (meta) this.history.writeMetadata(genId, { ...meta, status: 'canceled', error: { code: 'Canceled', message }, finishedAt: nowIso(finishedAt) })
    return this.publicJob(entry)
  }

  async balance() {
    if (!this.adapter.credentials?.configured) {
      throw new Hy3dError('CredentialsMissing', 'SecretId/SecretKey em falta no host.', 400)
    }
    try {
      return await this.adapter.balance()
    } catch (error) {
      const message = this.describeApiError(error, 'Não foi possível obter o saldo real')
      throw new Hy3dError(error?.code ?? 'BalanceQueryFailed', `${message} (a chave pode não ter permissão de faturação)`, 502)
    }
  }

  /** Marca trabalhos em curso como interrompidos aquando do descarregamento do plugin. */
  dispose() {
    if (this.disposed) return
    this.disposed = true
    for (const [genId, active] of this.active.entries()) {
      if (active.timer) clearTimeout(active.timer)
      active.canceled = true
      active.controller.abort()
      const entry = this.jobs.get(genId)
      if (entry && !TERMINAL.has(entry.public.status)) {
        entry.public.status = 'interrupted'
        entry.public.message = 'Plugin recarregado durante a geração; o acompanhamento foi interrompido. Consulte o JobId no histórico/consola Tencent.'
        entry.public.finishedAt = nowIso(this.nowMs())
        const meta = this.history.readMetadata(genId)
        if (meta) this.history.writeMetadata(genId, { ...meta, status: 'interrupted', error: { code: 'Interrupted', message: entry.public.message } })
      }
    }
    this.active.clear()
  }
}
