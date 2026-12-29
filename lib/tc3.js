/**
 * Assinatura TC3-HMAC-SHA256 (Tencent Cloud API v3) e pedido JSON assinado.
 *
 * Implementação própria sobre node:crypto porque o SDK oficial
 * (`tencentcloud-sdk-nodejs`) não está disponível no runtime do Harness.
 * As credenciais nunca saem deste módulo: só o Authorization assinado é
 * enviado para a Tencent.
 *
 * Referência: https://cloud.tencent.com/document/api/1379/138336
 */
import crypto from 'node:crypto'

export class TencentApiError extends Error {
  constructor(code, message, extra = {}) {
    super(message || code || 'Erro da API Tencent')
    this.name = 'TencentApiError'
    this.code = code || 'TencentApiError'
    Object.assign(this, extra)
  }
}

export const TC3_ALGORITHM = 'TC3-HMAC-SHA256'

function sha256Hex(value) {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex')
}

function hmacSha256(key, value) {
  return crypto.createHmac('sha256', key).update(value, 'utf8').digest()
}

function utcDate(timestampSeconds) {
  return new Date(timestampSeconds * 1000).toISOString().slice(0, 10)
}

/**
 * Assina um POST JSON para um serviço Tencent Cloud API 3.0.
 * Devolve os cabeçalhos completos e um bloco de depuração sem segredos.
 */
export function signTc3Request({
  secretId,
  secretKey,
  service,
  host,
  action,
  version,
  region,
  payload = {},
  timestamp,
  contentType = 'application/json; charset=utf-8',
  extraHeaders = {},
}) {
  if (!secretId || !secretKey) throw new TencentApiError('MissingCredentials', 'SecretId/SecretKey não configurados no host')
  if (!service || !host || !action || !version) {
    throw new TencentApiError('InvalidSignRequest', 'Pedido de assinatura incompleto (service/host/action/version)')
  }
  const ts = Number.isInteger(timestamp) ? timestamp : Math.floor(Date.now() / 1000)
  const date = utcDate(ts)
  const payloadString = typeof payload === 'string' ? payload : JSON.stringify(payload)

  const signedHeaderValues = {
    'content-type': contentType.toLowerCase(),
    host: String(host).toLowerCase(),
    'x-tc-action': String(action).toLowerCase(),
  }
  const signedKeys = Object.keys(signedHeaderValues).sort()
  const canonicalHeaders = signedKeys.map((key) => `${key}:${signedHeaderValues[key]}\n`).join('')
  const signedHeaders = signedKeys.join(';')
  const hashedRequestPayload = sha256Hex(payloadString)
  const canonicalRequest = [
    'POST',
    '/',
    '',
    canonicalHeaders,
    signedHeaders,
    hashedRequestPayload,
  ].join('\n')
  const credentialScope = `${date}/${service}/tc3_request`
  const hashedCanonicalRequest = sha256Hex(canonicalRequest)
  const stringToSign = [TC3_ALGORITHM, String(ts), credentialScope, hashedCanonicalRequest].join('\n')
  const secretDate = hmacSha256(`TC3${secretKey}`, date)
  const secretService = hmacSha256(secretDate, service)
  const secretSigning = hmacSha256(secretService, 'tc3_request')
  const signature = crypto.createHmac('sha256', secretSigning).update(stringToSign, 'utf8').digest('hex')
  const authorization = `${TC3_ALGORITHM} Credential=${secretId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`

  const headers = {
    authorization,
    'content-type': contentType,
    host,
    'x-tc-action': action,
    'x-tc-timestamp': String(ts),
    'x-tc-version': version,
    ...(region ? { 'x-tc-region': region } : {}),
    ...extraHeaders,
  }
  return {
    headers,
    payloadString,
    timestamp: ts,
    debug: {
      service,
      host,
      action,
      version,
      region: region ?? null,
      credentialScope,
      signedHeaders,
      hashedRequestPayload,
      hashedCanonicalRequest,
      stringToSign,
      signature,
    },
  }
}

/**
 * Executa uma acção Tencent Cloud API 3.0 com assinatura TC3 e devolve o
 * objeto `Response` já validado (sem o envelope).
 */
export async function tc3PostJson({
  secretId,
  secretKey,
  service,
  host,
  action,
  version,
  region,
  payload = {},
  signal,
  timeoutMs = 60000,
  fetchImpl = fetch,
  timestamp,
}) {
  const signed = signTc3Request({ secretId, secretKey, service, host, action, version, region, payload, timestamp })
  const timeoutSignal = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
    ? AbortSignal.timeout(timeoutMs)
    : undefined
  const mergedSignal = signal && timeoutSignal && typeof AbortSignal.any === 'function'
    ? AbortSignal.any([signal, timeoutSignal])
    : (signal ?? timeoutSignal)

  let response
  try {
    response = await fetchImpl(`https://${host}/`, {
      method: 'POST',
      headers: signed.headers,
      body: signed.payloadString,
      signal: mergedSignal,
    })
  } catch (error) {
    if (error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
      throw new TencentApiError('NetworkTimeout', `Sem resposta de ${host} em ${Math.round(timeoutMs / 1000)} s`, { network: true })
    }
    throw new TencentApiError('NetworkError', `Falha de rede ao contactar ${host}: ${error?.message ?? error}`, { network: true })
  }

  const text = await response.text()
  let data
  try {
    data = text.length > 0 ? JSON.parse(text) : {}
  } catch {
    throw new TencentApiError('InvalidResponse', `${host} devolveu uma resposta não-JSON (HTTP ${response.status})`, { status: response.status })
  }
  const body = data?.Response ?? data
  if (body && body.Error) {
    const code = body.Error.Code ?? 'ApiError'
    const message = body.Error.Message ?? 'Erro devolvido pela API Tencent'
    throw new TencentApiError(code, message, { requestId: body.RequestId, status: response.status })
  }
  if (!response.ok) {
    throw new TencentApiError(`Http${response.status}`, `${host} respondeu HTTP ${response.status}`, { status: response.status, requestId: body?.RequestId })
  }
  if (body === null || typeof body !== 'object') {
    throw new TencentApiError('InvalidResponse', `${host} devolveu uma resposta inesperada`)
  }
  return body
}
