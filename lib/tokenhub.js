/**
 * Cliente HTTP mínimo do TokenHub da Tencent (autenticação Bearer API Key).
 *
 * Alguns modelos HY 3D (3.6, 3.6 flash, Polygen Image 3.0/flash) só estão
 * disponíveis neste transporte na documentação oficial. A API Key é lida
 * apenas no host e nunca é devolvida à UI nem incluída em mensagens de erro.
 */
import { TencentApiError } from './tc3.js'

export async function tokenhubPostJson({
  apiKey,
  host,
  path,
  payload = {},
  timeoutMs = 60000,
  signal,
  fetchImpl = fetch,
}) {
  if (!apiKey) {
    throw new TencentApiError('MissingCredentials', 'API Key do TokenHub em falta no host')
  }
  const timeoutSignal = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
    ? AbortSignal.timeout(timeoutMs)
    : undefined
  const mergedSignal = signal && timeoutSignal && typeof AbortSignal.any === 'function'
    ? AbortSignal.any([signal, timeoutSignal])
    : (signal ?? timeoutSignal)
  const url = `https://${host}${path}`
  let response
  try {
    response = await fetchImpl(url, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${apiKey}`,
        'content-type': 'application/json; charset=utf-8',
        accept: 'application/json',
      },
      body: JSON.stringify(payload),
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
  if (!response.ok) {
    const apiError = data?.error ?? data?.Error ?? null
    const code = apiError?.code ?? `Http${response.status}`
    const message = apiError?.message ?? `TokenHub respondeu HTTP ${response.status}`
    throw new TencentApiError(code, message, {
      status: response.status,
      requestId: data?.request_id ?? data?.RequestId ?? null,
    })
  }
  if (data === null || typeof data !== 'object') {
    throw new TencentApiError('InvalidResponse', `${host} devolveu uma resposta inesperada`)
  }
  return data
}
