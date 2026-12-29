/**
 * Adaptador Tencent HY 3D — ÚNICO sítio que conhece acções, caminhos e nomes
 * de campos da API Tencent (fora de config/models.json).
 *
 * Dois transportes oficiais, ambos executados apenas no host:
 *  - `tc3-cloud-api`: ai3d.tencentcloudapi.com com TC3-HMAC-SHA256
 *    (SecretId/SecretKey). Usado por Hy3D 3.1 e Hy3D Express.
 *  - `tokenhub-bearer`: tokenhub.tencentmaas.com/v1/api/3d/{submit,query}
 *    com API Key `Authorization: Bearer`. Usado por Hy3D 3.6, 3.6 flash,
 *    Polygen Image 3.0 e Polygen Image 3.0 flash (documentação oficial).
 *
 * Conforme o `api` de cada entrada em config/models.json, os campos são
 * mapeados por `paramStyle` (pro | rapid | hy3d36 | polygen). Para adaptar a
 * outro exemplo da consola, altere apenas os mapeamentos deste ficheiro e a
 * secção `api` do catálogo.
 */
import { parameterApplicability } from '../lib/catalog.js'
import { TencentApiError, tc3PostJson } from '../lib/tc3.js'
import { tokenhubPostJson } from '../lib/tokenhub.js'

export class TencentContractError extends Error {
  constructor(message, code = 'ContractNotConfirmed') {
    super(message)
    this.name = 'TencentContractError'
    this.code = code
  }
}

function isActive(model, key, mode, inputKind) {
  return parameterApplicability(model, key, { mode, inputKind }).applicable
}

const STATUS_MAP = {
  WAIT: 'queued', RUN: 'running', DONE: 'done', FAIL: 'failed',
  queued: 'queued', in_progress: 'running', completed: 'done', failed: 'failed',
  succeeded: 'done',
}

export function describeContract(model) {
  const api = model.api ?? {}
  const transport = api.transport === 'tokenhub-bearer' ? 'tokenhub-bearer' : (api.transport ?? 'tc3-cloud-api')
  const hasCloudActions = typeof api.submitAction === 'string' && typeof api.queryAction === 'string'
  const hasTokenHubPaths = typeof api.submitPath === 'string' && typeof api.queryPath === 'string' && typeof api.apiModel === 'string'
  const confirmed = api.confirmed === true && (transport === 'tokenhub-bearer' ? hasTokenHubPaths : hasCloudActions)
  return {
    transport,
    confirmed,
    host: api.host ?? (transport === 'tokenhub-bearer' ? 'tokenhub.tencentmaas.com' : 'ai3d.tencentcloudapi.com'),
    service: api.service ?? 'ai3d',
    version: api.version ?? '2025-05-13',
    region: api.region ?? 'ap-guangzhou',
    submitAction: api.submitAction ?? null,
    queryAction: api.queryAction ?? null,
    submitPath: api.submitPath ?? null,
    queryPath: api.queryPath ?? null,
    paramStyle: api.paramStyle ?? null,
    apiModel: api.apiModel ?? null,
    multiViewStyle: api.multiViewStyle ?? null,
    requiresUrlsForMultiView: api.requiresUrlsForMultiView === true,
    credential: transport === 'tokenhub-bearer' ? 'tokenhub-api-key' : 'secret-id-secret-key',
    reference: api.reference ?? api.source ?? null,
  }
}

function mapImagePayload(payload, image, base64Field, urlField) {
  if (image.url) payload[urlField] = image.url
  else payload[base64Field] = image.base64
}

function buildPayload(model, normalized, style, contract) {
  const { input, options, mode } = normalized
  const inputKind = input.kind
  const active = (key) => isActive(model, key, mode, inputKind)
  const payload = {}
  const format = String(options.result_format ?? 'glb').toLowerCase()

  if (style === 'pro' || style === 'rapid') {
    if (style === 'pro' && contract.apiModel !== null && contract.apiModel !== undefined) payload.Model = contract.apiModel
    if (inputKind === 'text') {
      payload.Prompt = input.prompt
    } else if (inputKind === 'single_image') {
      if (style === 'pro' && mode === 'Sketch' && input.prompt) payload.Prompt = input.prompt
      mapImagePayload(payload, input.front, 'ImageBase64', 'ImageUrl')
    } else if (inputKind === 'multi_view') {
      if (style === 'rapid') throw new TencentContractError('O modelo rápido não suporta multi-vista.', 'UnsupportedInput')
      mapImagePayload(payload, input.front, 'ImageBase64', 'ImageUrl')
      payload.MultiViewImages = input.views.map((view) => {
        const entry = { ViewType: view.viewType }
        if (view.url) entry.ViewImageUrl = view.url
        else entry.ViewImageBase64 = view.base64
        return entry
      })
    }
    if (style === 'pro') {
      payload.GenerateType = mode
      if (mode !== 'LowPoly' && active('face_count')) payload.FaceCount = options.face_count
      if (mode !== 'Geometry' && active('enable_pbr') && options.enable_pbr === true) payload.EnablePBR = true
      if (mode === 'LowPoly' && active('polygon_type')) payload.PolygonType = options.polygon_type
      // ResultFormat no Pro só restringe a UM formato (STL/USDZ/FBX); omitir devolve OBJ+GLB.
      if (format === 'stl' || format === 'usdz' || format === 'fbx') payload.ResultFormat = format.toUpperCase()
    } else {
      if (mode === 'Geometry') payload.EnableGeometry = true
      else if (active('enable_pbr')) payload.EnablePBR = options.enable_pbr === true
      payload.ResultFormat = format.toUpperCase()
    }
    return payload
  }

  if (style === 'hy3d36') {
    // Hy3D 3.6 / 3.6 flash — TokenHub (snake_case), conforme guia oficial.
    if (contract.apiModel !== null && contract.apiModel !== undefined) payload.model = contract.apiModel
    if (inputKind === 'text') {
      payload.prompt = input.prompt
    } else if (inputKind === 'single_image') {
      if (input.front.url) payload.image_url = input.front.url
      else payload.image_base64 = input.front.base64
    } else if (inputKind === 'multi_view') {
      if (!input.front?.url) {
        throw new TencentContractError('Este modelo exige URLs públicas para todas as imagens multi-vista.', 'UnsupportedInput')
      }
      if (contract.multiViewStyle === 'all-views') {
        // 3.6 flash: multi_view_images inclui a vista frontal (view_type=front).
        payload.multi_view_images = [
          { view_type: 'front', view_image_url: input.front.url },
          ...input.views.map((view) => {
            if (!view.url) throw new TencentContractError('Este modelo exige URLs públicas para todas as imagens multi-vista.', 'UnsupportedInput')
            return { view_type: view.viewType, view_image_url: view.url }
          }),
        ]
      } else {
        // 3.6: image_url é a vista frontal; multi_view_images traz as adicionais.
        payload.image_url = input.front.url
        payload.multi_view_images = input.views.map((view) => {
          if (!view.url) throw new TencentContractError('Este modelo exige URLs públicas para todas as imagens multi-vista.', 'UnsupportedInput')
          return { view_type: view.viewType, view_image_url: view.url }
        })
      }
    }
    payload.generate_type = mode
    if (active('face_count')) payload.face_count = options.face_count
    if (active('face_strict_mode')) payload.face_strict_mode = options.face_strict_mode === true
    if (mode === 'Normal' && active('enable_pbr') && options.enable_pbr === true) payload.enable_pbr = true
    if (mode === 'Normal' && active('tex_res')) payload.tex_res = options.tex_res
    if (mode === 'Normal' && active('tex_fmt')) payload.tex_fmt = options.tex_fmt
    if (mode === 'Normal' && active('seam_less') && options.seam_less === true) payload.seam_less = true
    if (mode === 'Normal' && active('bake_lighting') && options.bake_lighting === true) payload.bake_lighting = true
    if (mode === 'Normal' && active('ao_strength') && typeof options.ao_strength === 'number' && options.ao_strength > 0) payload.ao_strength = options.ao_strength
    if (active('style') && typeof options.style === 'string' && options.style.length > 0) payload.style = options.style
    if (inputKind === 'multi_view' && mode === 'Geometry' && active('render_preview') && options.render_preview === true) payload.render_preview = true
    if (active('result_format') && format !== 'glb' && format !== 'obj') payload.result_format = format.toUpperCase()
    return payload
  }

  if (style === 'polygen') {
    // Hy3D Polygen Image 3.0 / flash — TokenHub: imagem por URL pública.
    if (contract.apiModel !== null && contract.apiModel !== undefined) payload.model = contract.apiModel
    if (inputKind !== 'single_image' || !input.front?.url) {
      throw new TencentContractError('O Polygen exige uma imagem por URL pública (image_url).', 'UnsupportedInput')
    }
    payload.image_url = input.front.url
    if (active('num_of_faces')) payload.num_of_faces = options.num_of_faces
    if (active('polygon_type')) payload.polygon_type = options.polygon_type
    return payload
  }

  throw new TencentContractError(`Estilo de parâmetros Tencent desconhecido para ${model.name}: ${String(style)}`, 'UnsupportedContract')
}

/**
 * Traduz o pedido normalizado (lib/validate.js) para o pedido Tencent.
 * Em dry-run mostra também um payload proposto para modelos cujo contrato
 * ainda não esteja confirmado no catálogo, claramente marcado como pendente.
 */
export function buildSubmitRequest(model, normalized, { dryRun = false } = {}) {
  const contract = describeContract(model)
  const inferred = contract.submitAction
    ? (contract.submitAction.includes('ProJob') ? 'pro' : contract.submitAction.includes('RapidJob') ? 'rapid' : null)
    : null
  const style = contract.paramStyle ?? inferred
  const supportedStyle = style === 'pro' || style === 'rapid' || style === 'hy3d36' || style === 'polygen'
  if (!contract.confirmed) {
    if (!dryRun) {
      throw new TencentContractError(
        `O contrato Tencent de ${model.name} ainda não está confirmado em config/models.json. `
        + 'Valide os dados com o dry-run; nenhum pedido foi enviado e nenhum crédito foi gasto.',
      )
    }
    const proposedPayload = supportedStyle ? buildPayload(model, normalized, style, contract) : null
    return {
      confirmed: false,
      transport: contract.transport,
      host: contract.host,
      service: contract.service,
      version: contract.version,
      region: contract.region,
      action: null,
      path: contract.transport === 'tokenhub-bearer' ? contract.submitPath : null,
      paramStyle: style ?? null,
      payload: proposedPayload,
      proposed: proposedPayload !== null,
      reference: contract.reference,
    }
  }
  if (!supportedStyle) {
    throw new TencentContractError(`Estilo de parâmetros Tencent desconhecido para ${model.name}: ${String(style)}`, 'UnsupportedContract')
  }
  const payload = buildPayload(model, normalized, style, contract)
  return {
    confirmed: true,
    transport: contract.transport,
    host: contract.host,
    service: contract.service,
    version: contract.version,
    region: contract.region,
    action: contract.transport === 'tokenhub-bearer' ? null : contract.submitAction,
    path: contract.transport === 'tokenhub-bearer' ? contract.submitPath : null,
    credential: contract.credential,
    paramStyle: style,
    apiModel: contract.apiModel,
    payload,
    proposed: false,
    reference: contract.reference,
  }
}

export function buildQueryRequest(model, jobId) {
  const contract = describeContract(model)
  if (!contract.confirmed) {
    throw new TencentContractError(`O contrato de consulta de ${model.name} ainda não está confirmado.`, 'ContractNotConfirmed')
  }
  if (contract.transport === 'tokenhub-bearer') {
    return {
      transport: 'tokenhub-bearer',
      action: null,
      host: contract.host,
      path: contract.queryPath,
      payload: { model: contract.apiModel, id: String(jobId) },
      credential: contract.credential,
    }
  }
  return {
    transport: 'tc3-cloud-api',
    action: contract.queryAction,
    host: contract.host,
    service: contract.service,
    version: contract.version,
    region: contract.region,
    payload: { JobId: String(jobId) },
    credential: contract.credential,
  }
}

export function interpretSubmitResponse(body) {
  const status = String(body?.status ?? body?.Status ?? '')
  const error = body?.error ?? body?.Error
  if (status.toLowerCase() === 'failed' || error) {
    const code = error?.code ?? body?.ErrorCode ?? 'SubmitFailed'
    const message = error?.message ?? body?.ErrorMessage ?? 'A tarefa falhou na submissão à Tencent.'
    throw new TencentApiError(code, message, { requestId: body?.request_id ?? body?.RequestId ?? null })
  }
  const jobId = body?.JobId ?? body?.id
  if (jobId === undefined || jobId === null || String(jobId).length === 0) {
    throw new TencentApiError('MissingJobId', 'A API Tencent respondeu sem id/JobId; a tarefa não foi aceite.')
  }
  return { jobId: String(jobId), requestId: body?.RequestId ?? body?.request_id ?? null }
}

function extractQueryFiles(body) {
  const files = []
  const push = (type, url, previewImageUrl) => {
    if (typeof url !== 'string' || url.length === 0) return
    if (files.some((file) => file.url === url)) return
    files.push({ type: String(type ?? '').toUpperCase(), url, previewImageUrl: typeof previewImageUrl === 'string' ? previewImageUrl : null })
  }
  if (Array.isArray(body?.ResultFile3Ds)) {
    for (const file of body.ResultFile3Ds) {
      if (file && typeof file.Url === 'string') push(file.Type, file.Url, file.PreviewImageUrl)
    }
  }
  if (Array.isArray(body?.data)) {
    for (const item of body.data) {
      if (!item || typeof item !== 'object') continue
      if (typeof item.url === 'string') push(item.type, item.url, item.preview_image_url)
      const preview = typeof item.image_url === 'string' ? item.image_url : null
      if (typeof item.glb_url === 'string') push('GLB', item.glb_url, preview)
      if (typeof item.obj_url === 'string') push('OBJ', item.obj_url, preview)
      if (typeof item.fbx_url === 'string') push('FBX', item.fbx_url, preview)
    }
  }
  return files
}

export function interpretQueryResponse(body) {
  const primaryStatus = String(body?.Status ?? '')
  const fallbackStatus = String(body?.status ?? '')
  const statusKey = STATUS_MAP[primaryStatus] ? primaryStatus : fallbackStatus
  const rawStatus = primaryStatus || fallbackStatus
  const creditsConsumed = typeof body?.ResultCreditConsumed === 'number'
    ? body.ResultCreditConsumed
    : (typeof body?.result_credit_consumed === 'number' ? body.result_credit_consumed : null)
  return {
    status: STATUS_MAP[statusKey] ?? 'unknown',
    rawStatus,
    files: extractQueryFiles(body),
    errorCode: body?.ErrorCode ?? body?.error?.code ?? null,
    errorMessage: body?.ErrorMessage ?? body?.error?.message ?? null,
    creditsConsumed,
    creditsDetails: body?.ResultCreditDetails ?? body?.result_credit_details ?? null,
    requestId: body?.RequestId ?? body?.request_id ?? null,
  }
}

/* ----------------------------- chamadas HTTP ----------------------------- */

export class TencentHy3dAdapter {
  constructor({ credentials, config = {}, fetchImpl = fetch }) {
    this.credentials = credentials
    this.config = config
    this.fetch = fetchImpl
  }

  async request({ host, service, action, version, region, payload, signal, timeoutMs }) {
    if (!this.credentials?.configured) {
      throw new TencentApiError('MissingCredentials', 'Credenciais Tencent em falta no host (variáveis de ambiente SecretId/SecretKey).')
    }
    return tc3PostJson({
      secretId: this.credentials.secretId,
      secretKey: this.credentials.secretKey,
      service,
      host,
      action,
      version,
      region,
      payload,
      signal,
      timeoutMs: timeoutMs ?? this.config.requestTimeoutMs ?? 60000,
      fetchImpl: this.fetch,
    })
  }

  async tokenhubRequest({ host, path, payload, signal, timeoutMs }) {
    if (!this.credentials?.tokenhubConfigured || !this.credentials?.tokenhubApiKey) {
      throw new TencentApiError('TokenHubKeyMissing', 'API Key do TokenHub em falta no host (TENCENT_TOKENHUB_API_KEY).')
    }
    return tokenhubPostJson({
      apiKey: this.credentials.tokenhubApiKey,
      host,
      path,
      payload,
      signal,
      timeoutMs: timeoutMs ?? this.config.requestTimeoutMs ?? 60000,
      fetchImpl: this.fetch,
    })
  }

  async submit(model, requestSpec, signal) {
    const body = requestSpec.transport === 'tokenhub-bearer'
      ? await this.tokenhubRequest({ ...requestSpec, signal })
      : await this.request({ ...requestSpec, signal })
    return interpretSubmitResponse(body)
  }

  async query(model, requestSpec, signal) {
    const body = requestSpec.transport === 'tokenhub-bearer'
      ? await this.tokenhubRequest({ ...requestSpec, signal })
      : await this.request({ ...requestSpec, signal })
    return interpretQueryResponse(body)
  }

  /** Consulta opcional do saldo real (requer permissão de faturação na chave CAM). */
  async balance(signal) {
    const cfg = this.config
    const body = await this.request({
      host: cfg.billingHost ?? 'billing.intl.tencentcloudapi.com',
      service: 'billing',
      action: 'DescribeAccountBalance',
      version: '2018-07-09',
      region: undefined,
      payload: {},
      signal,
      timeoutMs: 20000,
    })
    const cents = typeof body.RealBalance === 'number' ? body.RealBalance : (typeof body.Balance === 'number' ? body.Balance : null)
    const pick = (key) => (typeof body[key] === 'number' ? body[key] : null)
    return {
      ok: true,
      currency: 'USD',
      cents,
      amount: cents === null ? null : cents / 100,
      realBalance: cents,
      cashAccountBalance: pick('CashAccountBalance'),
      incomeIntoAccountBalance: pick('IncomeIntoAccountBalance'),
      presentAccountBalance: pick('PresentAccountBalance'),
      freezeAmount: pick('FreezeAmount'),
      oweAmount: pick('OweAmount'),
      creditAmount: pick('CreditAmount'),
      realCreditBalance: pick('RealCreditBalance'),
      uin: body.Uin ?? null,
      requestId: body.RequestId ?? null,
      note: 'Saldo real devolvido por billing.intl.tencentcloudapi.com (DescribeAccountBalance); os valores estão em unidades de 1/100 da moeda da conta (USD nesta conta internacional).',
    }
  }
}
