import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { EventEmitter } from 'node:events'
import { fileURLToPath } from 'node:url'
import { loadCatalog, getModel } from '../lib/catalog.js'
import { validateRequest } from '../lib/validate.js'
import { estimateCost } from '../lib/estimate.js'
import { signTc3Request } from '../lib/tc3.js'
import {
  buildQueryRequest, buildSubmitRequest, describeContract, interpretQueryResponse, interpretSubmitResponse, TencentContractError,
  TencentHy3dAdapter,
} from '../adapters/tencent_hy3d.js'
import { HistoryStore, extractZip } from '../lib/history.js'
import { Hy3dService } from '../lib/service.js'
import { openWithSystem, resolveEditor } from '../index.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const PLUGIN_ROOT = path.resolve(HERE, '..')
const CATALOG = loadCatalog(path.join(PLUGIN_ROOT, 'config', 'models.json'))
const tmpRoot = path.join(PLUGIN_ROOT, 'build', 'tmp-tests')
fs.mkdirSync(tmpRoot, { recursive: true })

function makeTempDir(label) {
  const dir = fs.mkdtempSync(path.join(tmpRoot, `${label}-`))
  return dir
}

function fakePng(width, height) {
  const buffer = Buffer.alloc(33)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buffer, 0)
  buffer.writeUInt32BE(13, 8)
  buffer.write('IHDR', 12, 'latin1')
  buffer.writeUInt32BE(width, 16)
  buffer.writeUInt32BE(height, 20)
  return buffer
}

function base64Png(width = 512, height = 512) {
  return fakePng(width, height).toString('base64')
}

function makeStoredZip(entries) {
  const chunks = []
  const central = []
  let offset = 0
  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, 'utf8')
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(nameBuf.length, 26)
    chunks.push(local, nameBuf, data)
    const cd = Buffer.alloc(46)
    cd.writeUInt32LE(0x02014b50, 0)
    cd.writeUInt16LE(20, 4)
    cd.writeUInt16LE(20, 6)
    cd.writeUInt32LE(data.length, 20)
    cd.writeUInt32LE(data.length, 24)
    cd.writeUInt16LE(nameBuf.length, 28)
    cd.writeUInt32LE(offset, 42)
    central.push(cd, nameBuf)
    offset += local.length + nameBuf.length + data.length
  }
  const centralBuf = Buffer.concat(central)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(centralBuf.length, 12)
  eocd.writeUInt32LE(offset, 16)
  return Buffer.concat([...chunks, centralBuf, eocd])
}

async function waitFor(predicate, timeoutMs = 3000) {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    const value = await predicate()
    if (value) return value
    await new Promise((resolve) => setTimeout(resolve, 15))
  }
  throw new Error('timeout a aguardar condição')
}

const cleanupDirs = []
test.after(() => {
  for (const dir of cleanupDirs) { try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* ignorar */ } }
})

/* ---------------------------------- catálogo ---------------------------------- */

test('catálogo: apenas os 9 modelos Tencent pedidos, estados e preços', () => {
  assert.equal(CATALOG.models.length, 9)
  const ids = CATALOG.models.map((model) => model.id).sort()
  assert.deepEqual(ids, [
    'hy-nomas-v1.0', 'hy-world-2.1-panorama', 'hy-world-2.1-scene',
    'hy3d-3.1', 'hy3d-3.6', 'hy3d-3.6-flash', 'hy3d-express',
    'hy3d-polygen-image-3.0', 'hy3d-polygen-image-3.0-flash',
  ])
  assert.deepEqual(CATALOG.models.filter((m) => m.state === 'active').map((m) => m.id).sort(), [
    'hy3d-3.1', 'hy3d-3.6', 'hy3d-3.6-flash', 'hy3d-express',
    'hy3d-polygen-image-3.0', 'hy3d-polygen-image-3.0-flash',
  ])
  assert.deepEqual(CATALOG.models.filter((m) => m.state === 'prepared').map((m) => m.id).sort(), [
    'hy-nomas-v1.0', 'hy-world-2.1-panorama', 'hy-world-2.1-scene',
  ])
  for (const model of CATALOG.models) {
    assert.ok(model.pricing.updatedAt.length > 0, `${model.id} sem data de preços`)
    assert.ok(!/tripo|rodin|hi3d|meshy|tripo3d/i.test(JSON.stringify(model)), `${model.id} menciona um fornecedor terceiro`)
  }
  const ranges = {
    'hy3d-3.6': [30, 100], 'hy3d-3.6-flash': [25, 65], 'hy3d-3.1': [15, 60],
    'hy3d-express': [15, 25], 'hy3d-polygen-image-3.0': [10, 10], 'hy3d-polygen-image-3.0-flash': [10, 10],
  }
  for (const [id, [min, max]] of Object.entries(ranges)) {
    const pricing = getModel(CATALOG, id).pricing
    assert.equal(pricing.currency, 'credits')
    assert.equal(pricing.min, min)
    assert.equal(pricing.max, max)
  }
  for (const id of ['hy-world-2.1-scene', 'hy-world-2.1-panorama', 'hy-nomas-v1.0']) {
    assert.equal(getModel(CATALOG, id).pricing.usdPerMillionTokens, 1.6)
  }
  assert.equal(describeContract(getModel(CATALOG, 'hy3d-3.1')).confirmed, true)
  assert.equal(describeContract(getModel(CATALOG, 'hy3d-express')).confirmed, true)
  for (const id of ['hy3d-3.6', 'hy3d-3.6-flash', 'hy3d-polygen-image-3.0', 'hy3d-polygen-image-3.0-flash']) {
    const contract = describeContract(getModel(CATALOG, id))
    assert.equal(contract.transport, 'tokenhub-bearer', `${id} usa o transporte oficial TokenHub`)
    assert.equal(contract.confirmed, true, `${id} tem contrato confirmado na documentação oficial`)
    assert.equal(contract.credential, 'tokenhub-api-key')
  }
  assert.equal(describeContract(getModel(CATALOG, 'hy-world-2.1-scene')).confirmed, false)
})

/* ------------------------------------ TC3 ------------------------------------ */

test('TC3: assinatura reproduz os hashes intermédios do exemplo oficial', () => {
  const payload = '{"Limit": 1, "Filters": [{"Values": ["\\u672a\\u547d\\u540d"], "Name": "instance-name"}]}'
  const signed = signTc3Request({
    secretId: 'AKIDEXAMPLE', secretKey: 'SECRETEXAMPLE', service: 'cvm', host: 'cvm.tencentcloudapi.com',
    action: 'DescribeInstances', version: '2017-03-12', region: 'ap-guangzhou', payload,
    timestamp: 1551113065, contentType: 'application/json; charset=utf-8',
  })
  assert.equal(signed.debug.hashedRequestPayload, '35e9c5b0e3ae67532d3c9f17ead6c90222632e5b1ff7f6e89887f1398934f064')
  assert.equal(signed.debug.hashedCanonicalRequest, '7019a55be8395899b900fb5564e4200d984910f34794a27cb3fb7d10ff6a1e84')
  assert.match(signed.headers.authorization, /^TC3-HMAC-SHA256 Credential=AKIDEXAMPLE\/2019-02-25\/cvm\/tc3_request, SignedHeaders=content-type;host;x-tc-action, Signature=[0-9a-f]{64}$/)
  assert.equal(signed.headers['x-tc-action'], 'DescribeInstances')
  assert.equal(signed.headers['x-tc-timestamp'], '1551113065')
  assert.equal(signed.headers.host, 'cvm.tencentcloudapi.com')
  assert.equal(signed.debug.stringToSign.split('\n')[2], '2019-02-25/cvm/tc3_request')
})

/* ------------------------------- validação/pedido ------------------------------- */

test('validação 3.1: texto Normal e opções ativas', () => {
  const result = validateRequest(CATALOG, 'hy3d-3.1', { mode: 'Normal', input: { kind: 'text', prompt: 'um gato' } })
  assert.equal(result.ok, true)
  assert.equal(result.estimate.estimate, 30)
  const spec = buildSubmitRequest(getModel(CATALOG, 'hy3d-3.1'), result)
  assert.equal(spec.action, 'SubmitHunyuanTo3DProJob')
  assert.equal(spec.payload.Model, '3.1')
  assert.equal(spec.payload.GenerateType, 'Normal')
  assert.equal(spec.payload.Prompt, 'um gato')
  assert.equal(spec.payload.ImageBase64, undefined)
  assert.equal(spec.payload.ResultFormat, undefined)
  assert.equal(spec.payload.FaceCount, 500000)
})

test('modo Geometry: PBR/textura ignorados no payload e estimativa sem acréscimo PBR', () => {
  const geometry = validateRequest(CATALOG, 'hy3d-3.1', {
    mode: 'Geometry', input: { kind: 'text', prompt: 'um gato' }, options: { enable_pbr: true, result_format: 'glb' },
  })
  assert.equal(geometry.ok, true)
  assert.equal(geometry.estimate.estimate, 18)
  assert.ok(geometry.warnings.some((warning) => warning.includes('Geometry')))
  const payload = buildSubmitRequest(getModel(CATALOG, 'hy3d-3.1'), geometry).payload
  assert.equal(payload.EnablePBR, undefined)
  assert.equal(payload.GenerateType, 'Geometry')
  // 3.6 (pendente) também não conta PBR no modo Geometry
  const est36 = estimateCost(getModel(CATALOG, 'hy3d-3.6'), { inputKind: 'text', mode: 'Geometry', options: { enable_pbr: true, tex_res: '8k' } })
  assert.equal(est36.estimate, 35)
})

test('mutual exclusion: texto e imagem bloqueados fora de Sketch; Sketch aceita prompt + imagem', () => {
  const blocked = validateRequest(CATALOG, 'hy3d-3.1', {
    mode: 'Normal', input: { kind: 'single_image', prompt: 'gato', front: { base64: base64Png() } },
  })
  assert.equal(blocked.ok, false)
  assert.ok(blocked.errors.some((error) => /Sketch/.test(error.message)))

  const sketch = validateRequest(CATALOG, 'hy3d-3.1', {
    mode: 'Sketch', input: { kind: 'single_image', prompt: 'esboço de gato', front: { base64: base64Png() } },
  })
  assert.equal(sketch.ok, true)
  assert.equal(sketch.estimate.estimate, 22)
  const payload = buildSubmitRequest(getModel(CATALOG, 'hy3d-3.1'), sketch).payload
  assert.equal(payload.Prompt, 'esboço de gato')
  assert.equal(payload.GenerateType, 'Sketch')
  assert.ok(payload.ImageBase64.length > 0)

  const sketchTextOnly = validateRequest(CATALOG, 'hy3d-3.1', { mode: 'Sketch', input: { kind: 'text', prompt: 'gato' } })
  assert.equal(sketchTextOnly.ok, false)
})

test('multi-view: exige frontal + vista adicional, rejeita repetidas e monta MultiViewImages', () => {
  const ok = validateRequest(CATALOG, 'hy3d-3.1', {
    mode: 'Normal',
    input: {
      kind: 'multi_view',
      front: { base64: base64Png() },
      views: [{ viewType: 'left', base64: base64Png() }, { viewType: 'back', base64: base64Png(300, 400) }],
    },
  })
  assert.equal(ok.ok, true)
  assert.equal(ok.estimate.estimate, 40)
  const payload = buildSubmitRequest(getModel(CATALOG, 'hy3d-3.1'), ok).payload
  assert.ok(payload.ImageBase64)
  assert.equal(payload.MultiViewImages.length, 2)
  assert.deepEqual(payload.MultiViewImages.map((view) => view.ViewType), ['left', 'back'])
  assert.ok(payload.MultiViewImages[0].ViewImageBase64.length > 0)

  const noViews = validateRequest(CATALOG, 'hy3d-3.1', {
    mode: 'Normal', input: { kind: 'multi_view', front: { base64: base64Png() }, views: [] },
  })
  assert.equal(noViews.ok, false)
  const duplicate = validateRequest(CATALOG, 'hy3d-3.1', {
    mode: 'Normal',
    input: { kind: 'multi_view', front: { base64: base64Png() }, views: [{ viewType: 'left', base64: base64Png() }, { viewType: 'left', base64: base64Png() }] },
  })
  assert.equal(duplicate.ok, false)
  const allViews = validateRequest(CATALOG, 'hy3d-3.1', {
    mode: 'Normal',
    input: {
      kind: 'multi_view', front: { base64: base64Png() },
      views: ['left', 'right', 'back', 'top', 'bottom', 'left_front', 'right_front'].map((viewType) => ({ viewType, base64: base64Png() })),
    },
  })
  assert.equal(allViews.ok, true, '1 frontal + 7 vistas = 8 imagens é o máximo permitido')
})

test('motivos de rejeição de imagem: formato, dimensões, tamanho e URL privada', () => {
  const badMime = validateRequest(CATALOG, 'hy3d-3.1', { input: { kind: 'single_image', front: { dataUrl: 'data:image/png;base64,' + Buffer.from('GIF89a').toString('base64') } } })
  assert.equal(badMime.ok, false)
  const tooSmall = validateRequest(CATALOG, 'hy3d-3.1', { input: { kind: 'single_image', front: { base64: base64Png(64, 512) } } })
  assert.equal(tooSmall.ok, false)
  assert.ok(tooSmall.errors[0].message.includes('largura 64px'))
  const tooBigSide = validateRequest(CATALOG, 'hy3d-3.1', { input: { kind: 'single_image', front: { base64: base64Png(6000, 512) } } })
  assert.equal(tooBigSide.ok, false)
  const privateUrl = validateRequest(CATALOG, 'hy3d-3.1', { input: { kind: 'single_image', front: { url: 'http://127.0.0.1/img.png' } } })
  assert.equal(privateUrl.ok, false)
  assert.ok(/pública/i.test(privateUrl.errors[0].message))
  const publicUrl = validateRequest(CATALOG, 'hy3d-3.1', { input: { kind: 'single_image', front: { url: 'https://example.com/img.png' } } })
  assert.equal(publicUrl.ok, true)
  const payload = buildSubmitRequest(getModel(CATALOG, 'hy3d-3.1'), publicUrl).payload
  assert.equal(payload.ImageUrl, 'https://example.com/img.png')
  assert.equal(payload.ImageBase64, undefined)
})

test('limites por modelo: Express prompt 200, sem multi-vista e Geometry sem OBJ', () => {
  assert.equal(validateRequest(CATALOG, 'hy3d-express', { mode: 'Normal', input: { kind: 'text', prompt: 'x'.repeat(201) } }).ok, false)
  assert.equal(validateRequest(CATALOG, 'hy3d-express', { mode: 'Normal', input: { kind: 'text', prompt: 'x'.repeat(200) } }).ok, true)
  const unsupported = validateRequest(CATALOG, 'hy3d-express', { input: { kind: 'multi_view', front: { base64: base64Png() }, views: [{ viewType: 'left', base64: base64Png() }] } })
  assert.equal(unsupported.ok, false)
  const geometryObj = validateRequest(CATALOG, 'hy3d-express', { mode: 'Geometry', input: { kind: 'text', prompt: 'gato' }, options: { result_format: 'obj' } })
  assert.equal(geometryObj.ok, false)
  const rapid = validateRequest(CATALOG, 'hy3d-express', { mode: 'Geometry', input: { kind: 'text', prompt: 'gato' }, options: { result_format: 'glb' } })
  assert.equal(rapid.ok, true)
  const payload = buildSubmitRequest(getModel(CATALOG, 'hy3d-express'), rapid).payload
  assert.equal(payload.EnableGeometry, true)
  assert.equal(payload.ResultFormat, 'GLB')
  assert.equal(payload.Model, undefined, 'a API rápida não aceita Model')
  assert.equal(payload.EnablePBR, undefined)
  assert.equal(rapid.estimate.estimate, 15)
})

test('LowPoly 3.1: PolygonType e sem FaceCount no payload; resultado Pro STL/FBX mapeado', () => {
  const low = validateRequest(CATALOG, 'hy3d-3.1', {
    mode: 'LowPoly', input: { kind: 'text', prompt: 'gato' }, options: { polygon_type: 'quadrilateral', result_format: 'fbx' },
  })
  assert.equal(low.ok, true)
  const payload = buildSubmitRequest(getModel(CATALOG, 'hy3d-3.1'), low).payload
  assert.equal(payload.GenerateType, 'LowPoly')
  assert.equal(payload.PolygonType, 'quadrilateral')
  assert.equal(payload.FaceCount, undefined)
  assert.equal(payload.ResultFormat, 'FBX')
  assert.equal(low.estimate.estimate, 20)
  // face_count inativo no LowPoly não pode somar o acréscimo de high_face_count
  const lowWithFaces = estimateCost(getModel(CATALOG, 'hy3d-3.1'), {
    inputKind: 'text', mode: 'LowPoly', options: { enable_pbr: false, face_count: 1500000 },
  })
  assert.equal(lowWithFaces.estimate, 20)
})

test('estimativas: 3.6 no máximo fica limitado a 100; Polygen fixo em 10; modelos Fase 2 em USD/tokens', () => {
  const max36 = estimateCost(getModel(CATALOG, 'hy3d-3.6'), {
    inputKind: 'multi_view', mode: 'Normal', options: { enable_pbr: true, face_count: 2000000, tex_res: '8k', bake_lighting: true },
  })
  assert.equal(max36.estimate, 100)
  assert.equal(max36.min, 30)
  assert.equal(max36.max, 100)
  const fixed = estimateCost(getModel(CATALOG, 'hy3d-polygen-image-3.0'), { inputKind: 'single_image', mode: 'Normal', options: {} })
  assert.equal(fixed.estimate, 10)
  const usd = estimateCost(getModel(CATALOG, 'hy-world-2.1-scene'), { inputKind: 'text', mode: 'Normal', options: {} })
  assert.equal(usd.currency, 'USD')
  assert.equal(usd.rate, 1.6)
  assert.equal(usd.estimate, null)
  // 15–60 no 3.1; máximos dentro do intervalo
  const max31 = estimateCost(getModel(CATALOG, 'hy3d-3.1'), { inputKind: 'multi_view', mode: 'Normal', options: { enable_pbr: true, face_count: 1000000 } })
  assert.ok(max31.estimate <= 60 && max31.estimate >= 15)
})

test('modelos preparados (Fase 2) não podem ser submetidos', () => {
  const prepared = validateRequest(CATALOG, 'hy-world-2.1-scene', { input: { kind: 'text', prompt: 'uma floresta' } })
  assert.equal(prepared.ok, false)
  assert.ok(prepared.errors.some((error) => /Fase 2/.test(error.message)))
})

test('contratos por confirmar: dry-run valida e propõe payload documentado; envio pago lança ContractNotConfirmed sem rede', async () => {
  const base = getModel(CATALOG, 'hy3d-3.6')
  const model = { ...base, api: { ...base.api, confirmed: false } }
  const catalogWithPending = { ...CATALOG, models: CATALOG.models.map((item) => (item.id === model.id ? model : item)) }
  const normalized = validateRequest(CATALOG, 'hy3d-3.6', { input: { kind: 'text', prompt: 'gato' } })
  const spec = buildSubmitRequest(model, normalized, { dryRun: true })
  assert.equal(spec.confirmed, false)
  assert.equal(spec.action, null)
  assert.equal(spec.proposed, true)
  assert.equal(spec.payload.model, 'hy-3d-3.6')
  assert.equal(spec.payload.prompt, 'gato')
  assert.equal(spec.payload.generate_type, 'Normal')
  assert.throws(() => buildSubmitRequest(model, normalized), TencentContractError)

  let called = false
  const adapter = new TencentHy3dAdapter({
    credentials: { configured: true, secretId: 'x', secretKey: 'y', tokenhubConfigured: true, tokenhubApiKey: 'th-fake' },
    fetchImpl: async () => { called = true; throw new Error('não devia ser chamado') },
  })
  const dir = makeTempDir('contract')
  cleanupDirs.push(dir)
  const service = new Hy3dService({
    config: { pollIntervalMs: 10, pollTimeoutMs: 1000 },
    catalog: catalogWithPending,
    history: new HistoryStore(path.join(dir, 'history')),
    adapter,
    fetchImpl: async () => { called = true; throw new Error('não devia ser chamado') },
    logger: { error() {} },
  })
  try {
    await assert.rejects(
      service.submit({ confirm: true, modelId: 'hy3d-3.6', input: { kind: 'text', prompt: 'gato' } }),
      (error) => error.code === 'ContractNotConfirmed' && error.status === 400,
    )
    assert.equal(called, false)
  } finally { service.dispose() }
})

test('Hy3D 3.6/3.6 flash/Polygen: pedidos TokenHub reais mapeiam os campos documentados', () => {
  const model = getModel(CATALOG, 'hy3d-3.6')
  const text = validateRequest(CATALOG, 'hy3d-3.6', {
    mode: 'Normal', input: { kind: 'text', prompt: 'dragão' },
    options: {
      face_count: 1500000, enable_pbr: true, tex_res: '8k', tex_fmt: 'png',
      seam_less: true, bake_lighting: true, ao_strength: 0.7, style: 'cyberpunk', result_format: 'fbx',
    },
  })
  assert.equal(text.ok, true)
  const spec = buildSubmitRequest(model, text)
  assert.equal(spec.confirmed, true)
  assert.equal(spec.transport, 'tokenhub-bearer')
  assert.equal(spec.path, '/v1/api/3d/submit')
  assert.equal(spec.action, null)
  for (const field of ['face_count', 'enable_pbr', 'tex_res', 'tex_fmt', 'seam_less', 'bake_lighting', 'style', 'result_format']) {
    assert.ok(Object.prototype.hasOwnProperty.call(spec.payload, field), `campo em falta no payload: ${field}`)
  }
  assert.equal(spec.payload.face_strict_mode, undefined, '3.6 não documenta face_strict_mode')
  assert.equal(spec.payload.tex_res, '8k')
  assert.equal(spec.payload.tex_fmt, 'png')
  assert.equal(spec.payload.style, 'cyberpunk')
  assert.equal(spec.payload.result_format, 'FBX')
  assert.equal(spec.payload.ao_strength, undefined, 'ao_strength só se aplica a multi-vista')
  assert.equal(spec.payload.model, 'hy-3d-3.6')

  const querySpec = buildQueryRequest(model, '14721320')
  assert.equal(querySpec.transport, 'tokenhub-bearer')
  assert.equal(querySpec.path, '/v1/api/3d/query')
  assert.deepEqual(querySpec.payload, { model: 'hy-3d-3.6', id: '14721320' })

  const multiview = validateRequest(CATALOG, 'hy3d-3.6', {
    mode: 'Normal',
    input: {
      kind: 'multi_view',
      front: { url: 'https://example.com/front.png' },
      views: [{ viewType: 'left', url: 'https://example.com/left.png' }],
    },
    options: { ao_strength: 0.7, enable_pbr: true },
  })
  assert.equal(multiview.ok, true)
  const mvSpec = buildSubmitRequest(model, multiview)
  assert.equal(mvSpec.payload.image_url, 'https://example.com/front.png')
  assert.equal(mvSpec.payload.image_base64, undefined)
  assert.equal(mvSpec.payload.multi_view_images.length, 1)
  assert.equal(mvSpec.payload.multi_view_images[0].view_type, 'left')
  assert.equal(mvSpec.payload.multi_view_images[0].view_image_url, 'https://example.com/left.png')
  assert.equal(mvSpec.payload.ao_strength, 0.7)
  assert.equal(mvSpec.payload.style, undefined, 'style não se aplica a imagem')

  // 3.6/flash: multi-vista com upload/Base64 é recusada (a API exige URLs)
  const badMultiview = validateRequest(CATALOG, 'hy3d-3.6', {
    mode: 'Normal',
    input: { kind: 'multi_view', front: { base64: base64Png() }, views: [{ viewType: 'left', base64: base64Png() }] },
  })
  assert.equal(badMultiview.ok, false)
  assert.ok(badMultiview.errors.some((error) => /URL/.test(error.message)))

  // 3.6 flash: multi_view_images inclui a vista frontal e não leva image_url
  const flash = getModel(CATALOG, 'hy3d-3.6-flash')
  const flashMulti = validateRequest(CATALOG, 'hy3d-3.6-flash', {
    mode: 'Normal',
    input: {
      kind: 'multi_view',
      front: { url: 'https://example.com/front.png' },
      views: [{ viewType: 'left', url: 'https://example.com/left.png' }],
    },
    options: { ao_strength: 0.4, face_strict_mode: true, tex_res: '4k' },
  })
  assert.equal(flashMulti.ok, true)
  const fSpec = buildSubmitRequest(flash, flashMulti)
  assert.equal(fSpec.payload.model, 'hy-3d-3.6-flash')
  assert.equal(fSpec.payload.image_url, undefined)
  assert.deepEqual(fSpec.payload.multi_view_images.map((view) => view.view_type), ['front', 'left'])
  assert.equal(fSpec.payload.multi_view_images[0].view_image_url, 'https://example.com/front.png')
  assert.equal(fSpec.payload.face_strict_mode, true)
  assert.equal(fSpec.payload.ao_strength, 0.4)
  assert.equal(fSpec.payload.tex_res, '4k')

  const geometry = validateRequest(CATALOG, 'hy3d-3.6', {
    mode: 'Geometry', input: { kind: 'text', prompt: 'dragão' },
    options: { enable_pbr: true, tex_res: '8k', tex_fmt: 'png', seam_less: true, bake_lighting: true, style: 'cartoon' },
  })
  assert.equal(geometry.ok, true)
  const gSpec = buildSubmitRequest(model, geometry)
  assert.equal(gSpec.payload.generate_type, 'Geometry')
  assert.equal(gSpec.payload.style, 'cartoon')
  for (const field of ['enable_pbr', 'tex_res', 'tex_fmt', 'seam_less', 'bake_lighting', 'ao_strength']) {
    assert.equal(gSpec.payload[field], undefined, `Geometry não pode levar ${field}`)
  }

  // 3.6 flash: documentação indica tex_res 2k/4k (sem 8k)
  const flash8k = validateRequest(CATALOG, 'hy3d-3.6-flash', {
    mode: 'Normal', input: { kind: 'text', prompt: 'dragão' }, options: { tex_res: '8k' },
  })
  assert.equal(flash8k.ok, false)
  assert.equal(flash8k.errors.some((error) => error.field === 'options.tex_res'), true)

  // Polygen: exige URL pública, mapeia num_of_faces/polygon_type e aceita os campos documentados
  const polygen = getModel(CATALOG, 'hy3d-polygen-image-3.0')
  const uploadRejected = validateRequest(CATALOG, 'hy3d-polygen-image-3.0', {
    mode: 'Normal', input: { kind: 'single_image', front: { base64: base64Png() } }, options: {},
  })
  assert.equal(uploadRejected.ok, false)
  assert.ok(uploadRejected.errors.some((error) => /URL/.test(error.message)))
  const polygenReq = validateRequest(CATALOG, 'hy3d-polygen-image-3.0', {
    mode: 'Normal', input: { kind: 'single_image', front: { url: 'https://example.com/model.jpg' } },
    options: { num_of_faces: 5000, polygon_type: 'quadrilateral' },
  })
  assert.equal(polygenReq.ok, true)
  const pSpec = buildSubmitRequest(polygen, polygenReq)
  assert.equal(pSpec.transport, 'tokenhub-bearer')
  assert.equal(pSpec.payload.model, 'hy-3d-polygen-image-3.0')
  assert.equal(pSpec.payload.image_url, 'https://example.com/model.jpg')
  assert.equal(pSpec.payload.num_of_faces, 5000)
  assert.equal(pSpec.payload.polygon_type, 'quadrilateral')
  const pQuery = buildQueryRequest(polygen, '1357237233311637504')
  assert.deepEqual(pQuery.payload, { model: 'hy-3d-polygen-image-3.0', id: '1357237233311637504' })
  assert.equal(getModel(CATALOG, 'hy3d-polygen-image-3.0-flash').api.apiModel, 'hy-3d-polygen-flash-image-3.0')
})

/* --------------------------------- histórico --------------------------------- */

test('histórico: pasta por geração, metadados, imagens de entrada e listagem', () => {
  const dir = makeTempDir('history')
  cleanupDirs.push(dir)
  const store = new HistoryStore(path.join(dir, 'history'))
  const model = getModel(CATALOG, 'hy3d-3.1')
  const normalized = validateRequest(CATALOG, 'hy3d-3.1', {
    input: { kind: 'multi_view', front: { base64: base64Png() }, views: [{ viewType: 'left', base64: base64Png() }] },
  })
  const { genId, metadata } = store.createGeneration({ now: new Date('2026-12-29T12:00:00Z'), model, normalized, estimate: normalized.estimate })
  assert.match(genId, /^20261229-120000-[0-9a-f]{6}$/)
  assert.equal(metadata.modelId, 'hy3d-3.1')
  assert.equal(metadata.estimatedCredits, 40)
  const inputMeta = store.saveInputs(genId, normalized.input)
  assert.equal(inputMeta.front.fileName, 'input.png')
  assert.equal(inputMeta.views[0].fileName, 'input-left.png')
  assert.ok(fs.existsSync(path.join(store.genDir(genId), 'input.png')))
  assert.ok(fs.existsSync(path.join(store.genDir(genId), 'input-left.png')))
  store.writeMetadata(genId, { ...metadata, input: inputMeta, status: 'completed', mainFile: 'downloads/result-1.glb', files: [{ name: 'downloads/result-1.glb', role: 'model' }] })
  const entries = store.list()
  assert.equal(entries.length, 1)
  assert.equal(entries[0].id, genId)
  assert.match(entries[0].modelUrl, /^\/api\/hy3d\/files\/[^/]+\/downloads\/result-1\.glb$/)
  assert.match(entries[0].inputImageUrl, /input\.png$/)
  assert.equal(store.resolveFile(genId, 'input.png'), path.join(store.genDir(genId), 'input.png'))
  assert.throws(() => store.resolveFile(genId, '..%2F..%2Fmetadata.json'))
  assert.throws(() => store.resolveFile('..', 'metadata.json'))
})

test('ZIP: extração simples e proteção contra path traversal', () => {
  const dir = makeTempDir('zip')
  cleanupDirs.push(dir)
  const zip = makeStoredZip([
    { name: 'model/parte.obj', data: Buffer.from('o cube\n') },
    { name: 'model/textures/tex.png', data: fakePng(256, 256) },
  ])
  const written = extractZip(zip, dir)
  assert.deepEqual(written, ['model/parte.obj', 'model/textures/tex.png'])
  assert.equal(fs.readFileSync(path.join(dir, 'model', 'parte.obj'), 'utf8'), 'o cube\n')

  const evil = makeStoredZip([{ name: '../escape.txt', data: Buffer.from('x') }])
  assert.throws(() => extractZip(evil, dir))
  assert.equal(fs.existsSync(path.join(dir, '..', 'escape.txt')), false)
})

/* ------------------------------- serviço + mock ------------------------------- */

function makeFakeAdapter({ outcome = 'done', failAfter = 2, credits = 40, rawGlb = Buffer.from('glTF-fake-model') } = {}) {
  return {
    credentials: { configured: true, secretId: 'fake-id', secretKey: 'fake-key' },
    calls: [],
    queryCount: 0,
    async submit(model, spec) { this.calls.push(spec); return { jobId: '1234567890', requestId: 'req-submit' } },
    async query(model, spec) {
      this.queryCount += 1
      if (this.queryCount < failAfter) {
        return { status: 'running', rawStatus: 'RUN', files: [], errorCode: null, errorMessage: null, creditsConsumed: null, creditsDetails: null, requestId: `req-run-${this.queryCount}` }
      }
      if (outcome === 'fail') {
        return { status: 'failed', rawStatus: 'FAIL', files: [], errorCode: 'FailedOperation.ThirdParty', errorMessage: 'conteúdo rejeitado', creditsConsumed: null, creditsDetails: null, requestId: 'req-fail' }
      }
      return {
        status: 'done', rawStatus: 'DONE',
        files: [{ type: 'GLB', url: 'https://cos.example.test/obj.glb', previewImageUrl: 'https://cos.example.test/preview.png' }],
        errorCode: null, errorMessage: null, creditsConsumed: credits, creditsDetails: '{"GenerateType-Normal":40}', requestId: 'req-done',
      }
    },
    async balance() { return { ok: true, currency: 'USD', amount: 12.5, cents: 1250 } },
  }
}

function makeFakeFetch(rawGlb, calls = []) {
  return async (url, options) => {
    calls.push(String(url))
    if (String(url).endsWith('.glb')) return new Response(new Uint8Array(rawGlb), { status: 200, headers: { 'content-type': 'model/gltf-binary', 'content-length': String(rawGlb.length) } })
    if (String(url).endsWith('.png')) return new Response(new Uint8Array(fakePng(256, 256)), { status: 200, headers: { 'content-type': 'image/png' } })
    return new Response('not found', { status: 404 })
  }
}

test('serviço: dry-run mostra payload redigido para 3.1 e não chama a rede nem o adaptador', () => {
  const dir = makeTempDir('service-dry')
  cleanupDirs.push(dir)
  const adapter = makeFakeAdapter()
  const fetchCalls = []
  const service = new Hy3dService({
    config: { pollIntervalMs: 10, pollTimeoutMs: 2000 },
    catalog: CATALOG,
    history: new HistoryStore(path.join(dir, 'history')),
    adapter,
    fetchImpl: makeFakeFetch(Buffer.from('x'), fetchCalls),
    logger: { error() {} },
  })
  try {
    const started = Date.now()
    const result = service.dryRun({
      modelId: 'hy3d-3.1', mode: 'Normal',
      input: { kind: 'single_image', front: { base64: base64Png() } }, options: { enable_pbr: true },
    })
    assert.ok(Date.now() - started < 1000)
    assert.equal(result.ok, true)
    assert.equal(result.sent, false)
    assert.equal(result.request.action, 'SubmitHunyuanTo3DProJob')
    assert.equal(result.request.body.EnablePBR, true)
    assert.match(result.request.body.ImageBase64, /^<base64 omitido: \d+ caracteres>$/)
    assert.equal(result.contract.confirmed, true)
    assert.equal(adapter.calls.length, 0)
    assert.equal(fetchCalls.length, 0)
    assert.equal(service.listHistory().length, 0, 'dry-run não cria histórico')

    const tokenhubDryRun = service.dryRun({
      modelId: 'hy3d-3.6', mode: 'Normal', input: { kind: 'text', prompt: 'gato' },
      options: { tex_res: '8k', style: 'cyberpunk', result_format: 'stl', face_count: 1500000 },
    })
    assert.equal(tokenhubDryRun.ok, true)
    assert.equal(tokenhubDryRun.contract.confirmed, true)
    assert.equal(tokenhubDryRun.contract.transport, 'tokenhub-bearer')
    assert.equal(tokenhubDryRun.contract.credential, 'tokenhub-api-key')
    assert.equal(tokenhubDryRun.request.transport, 'tokenhub-bearer')
    assert.equal(tokenhubDryRun.request.pending, false)
    assert.equal(tokenhubDryRun.request.url, 'https://tokenhub.tencentmaas.com/v1/api/3d/submit')
    assert.match(tokenhubDryRun.request.headers.Authorization, /^Bearer <omitida/)
    assert.equal(tokenhubDryRun.request.body.model, 'hy-3d-3.6')
    assert.equal(tokenhubDryRun.request.body.tex_res, '8k')
    assert.equal(tokenhubDryRun.request.body.style, 'cyberpunk')
    assert.equal(tokenhubDryRun.request.body.result_format, 'STL')
    assert.ok(!JSON.stringify(tokenhubDryRun).includes('th-fake'))
    assert.equal(adapter.calls.length, 0)
  } finally { service.dispose() }
})

test('serviço: submit exige confirm===true antes de qualquer efeito', async () => {
  const dir = makeTempDir('service-confirm')
  cleanupDirs.push(dir)
  const adapter = makeFakeAdapter()
  const service = new Hy3dService({
    config: { pollIntervalMs: 10, pollTimeoutMs: 2000 }, catalog: CATALOG,
    history: new HistoryStore(path.join(dir, 'history')), adapter, fetchImpl: makeFakeFetch(Buffer.from('x')), logger: { error() {} },
  })
  try {
    await assert.rejects(
      service.submit({ modelId: 'hy3d-3.1', mode: 'Normal', input: { kind: 'text', prompt: 'gato' } }),
      (error) => error.code === 'ConfirmationRequired' && error.status === 400,
    )
    assert.equal(adapter.calls.length, 0)
    assert.equal(service.listHistory().length, 0)
  } finally { service.dispose() }
})

test('serviço: submit → polling RUN→DONE → descarga GLB → histórico completo', async () => {
  const dir = makeTempDir('service-done')
  cleanupDirs.push(dir)
  const rawGlb = Buffer.from('glTF-fake-model-bytes')
  const adapter = makeFakeAdapter({ rawGlb })
  const fetchCalls = []
  const service = new Hy3dService({
    config: { pollIntervalMs: 15, pollTimeoutMs: 3000, downloadTimeoutMs: 3000, maxDownloadBytes: 1024 * 1024 },
    catalog: CATALOG, history: new HistoryStore(path.join(dir, 'history')), adapter,
    fetchImpl: makeFakeFetch(rawGlb, fetchCalls), logger: { error() {} },
  })
  try {
    const job = await service.submit({
      confirm: true, modelId: 'hy3d-3.1', mode: 'Normal',
      input: { kind: 'text', prompt: 'um gato de porcelana' }, options: { enable_pbr: true },
    })
    assert.equal(job.status, 'queued')
    assert.equal(job.jobId, '1234567890')
    assert.equal(job.estimatedCredits, 40)
    assert.equal(adapter.calls[0].action, 'SubmitHunyuanTo3DProJob')
    assert.equal(adapter.calls[0].payload.EnablePBR, true)

    const finished = await waitFor(() => {
      const current = service.getJob(job.id)
      return current && ['completed', 'failed'].includes(current.status) ? current : null
    })
    assert.equal(finished.status, 'completed', JSON.stringify(finished.error))
    assert.equal(finished.actualCredits, 40)
    assert.match(finished.result.modelUrl, /^\/api\/hy3d\/files\/.+\/downloads\/result-1\.glb$/)
    assert.equal(finished.result.previewFile, 'preview.png')

    const meta = await import('../lib/history.js').then(({ HistoryStore }) => new HistoryStore(path.join(dir, 'history')).readMetadata(job.id))
    assert.equal(meta.status, 'completed')
    assert.equal(meta.jobId, '1234567890')
    assert.equal(meta.prompt, 'um gato de porcelana')
    assert.equal(meta.options.enable_pbr, true)
    assert.equal(meta.actualCredits, 40)
    assert.equal(meta.mainFile, 'downloads/result-1.glb')
    assert.ok(meta.files.some((file) => file.name === 'downloads/result-1.glb'))
    assert.ok(meta.files.some((file) => file.name === 'preview.png'))
    const glbPath = historyResolve(dir, job.id, 'downloads/result-1.glb')
    assert.deepEqual(fs.readFileSync(glbPath), rawGlb)
    const list = service.listHistory()
    assert.equal(list.length, 1)
    assert.equal(list[0].status, 'completed')
    assert.ok(fetchCalls.includes('https://cos.example.test/obj.glb'))
  } finally { service.dispose() }
})

function historyResolve(dir, genId, rel) {
  return path.join(dir, 'history', genId, ...rel.split('/'))
}

test('serviço: falha da Tencent (FAIL) marca job e histórico como failed', async () => {
  const dir = makeTempDir('service-fail')
  cleanupDirs.push(dir)
  const adapter = makeFakeAdapter({ outcome: 'fail', failAfter: 1 })
  const service = new Hy3dService({
    config: { pollIntervalMs: 10, pollTimeoutMs: 2000 }, catalog: CATALOG,
    history: new HistoryStore(path.join(dir, 'history')), adapter, fetchImpl: makeFakeFetch(Buffer.from('x')), logger: { error() {} },
  })
  try {
    const job = await service.submit({ confirm: true, modelId: 'hy3d-3.1', mode: 'Normal', input: { kind: 'text', prompt: 'gato' } })
    const failed = await waitFor(() => { const current = service.getJob(job.id); return current && current.status === 'failed' ? current : null })
    assert.equal(failed.error.code, 'FailedOperation.ThirdParty')
    assert.match(failed.message, /conteúdo rejeitado/)
    const meta = new HistoryStore(path.join(dir, 'history')).readMetadata(job.id)
    assert.equal(meta.status, 'failed')
    assert.equal(meta.error.code, 'FailedOperation.ThirdParty')
  } finally { service.dispose() }
})

test('serviço: timeout de polling configurável termina com estado timeout sem apagar o JobId', async () => {
  const dir = makeTempDir('service-timeout')
  cleanupDirs.push(dir)
  const adapter = makeFakeAdapter({ failAfter: 9999 })
  const service = new Hy3dService({
    config: { pollIntervalMs: 10, pollTimeoutMs: 120 }, catalog: CATALOG,
    history: new HistoryStore(path.join(dir, 'history')), adapter, fetchImpl: makeFakeFetch(Buffer.from('x')), logger: { error() {} },
  })
  try {
    const job = await service.submit({ confirm: true, modelId: 'hy3d-3.1', mode: 'Normal', input: { kind: 'text', prompt: 'gato' } })
    const timedOut = await waitFor(() => { const current = service.getJob(job.id); return current && current.status === 'timeout' ? current : null }, 2000)
    assert.equal(timedOut.error.code, 'PollingTimeout')
    assert.equal(timedOut.jobId, '1234567890')
    const meta = new HistoryStore(path.join(dir, 'history')).readMetadata(job.id)
    assert.equal(meta.status, 'timeout')
    assert.equal(meta.jobId, '1234567890')
  } finally { service.dispose() }
})

test('serviço: cancelar acompanhamento marca canceled e impede novas consultas', async () => {
  const dir = makeTempDir('service-cancel')
  cleanupDirs.push(dir)
  const adapter = makeFakeAdapter({ failAfter: 9999 })
  const service = new Hy3dService({
    config: { pollIntervalMs: 15, pollTimeoutMs: 5000 }, catalog: CATALOG,
    history: new HistoryStore(path.join(dir, 'history')), adapter, fetchImpl: makeFakeFetch(Buffer.from('x')), logger: { error() {} },
  })
  try {
    const job = await service.submit({ confirm: true, modelId: 'hy3d-3.1', mode: 'Normal', input: { kind: 'text', prompt: 'gato' } })
    const canceled = service.cancelJob(job.id)
    assert.equal(canceled.status, 'canceled')
    assert.match(canceled.message, /continuar na Tencent/)
    const countAfterCancel = adapter.queryCount
    await new Promise((resolve) => setTimeout(resolve, 80))
    assert.ok(adapter.queryCount <= countAfterCancel + 1, 'não deve continuar a fazer polling depois de cancelar')
    assert.equal(service.getJob(job.id).status, 'canceled')
  } finally { service.dispose() }
})

test('utilitários: interpretQueryResponse normaliza estados e créditos', () => {
  const done = interpretQueryResponse({ Status: 'DONE', ResultFile3Ds: [{ Type: 'GLB', Url: 'https://x/a.glb', PreviewImageUrl: 'https://x/p.png' }], ResultCreditConsumed: 20, ResultCreditDetails: '{"GenerateType-Normal":20}', RequestId: 'r1' })
  assert.equal(done.status, 'done')
  assert.equal(done.files[0].type, 'GLB')
  assert.equal(done.creditsConsumed, 20)
  assert.equal(interpretQueryResponse({ Status: 'WAIT' }).status, 'queued')
  assert.equal(interpretQueryResponse({ Status: 'RUN' }).status, 'running')
  assert.equal(interpretQueryResponse({ Status: 'FAIL', ErrorCode: 'X', ErrorMessage: 'y' }).status, 'failed')
  assert.equal(interpretQueryResponse({ Status: '???', status: 'failed' }).status, 'failed')
  assert.equal(interpretQueryResponse({}).status, 'unknown')
})

test('TokenHub: interpretação de submit/query e dos ficheiros de 3.6 e Polygen', () => {
  assert.deepEqual(interpretSubmitResponse({ id: '14721320', request_id: 'r1', status: 'queued', object: '3d_job' }), { jobId: '14721320', requestId: 'r1' })
  assert.throws(() => interpretSubmitResponse({ status: 'failed', error: { code: 'FailedOperation.ImageDownloadError', message: 'imagem inacessível' } }), (error) => error.code === 'FailedOperation.ImageDownloadError')
  const h36 = interpretQueryResponse({
    status: 'completed', request_id: 'r2', result_credit_consumed: 45,
    result_credit_details: '{"generate_type_normal":45}',
    data: [
      { type: 'obj', url: 'https://x/a.zip', preview_image_url: 'https://x/p.png' },
      { type: 'glb', url: 'https://x/a.glb' },
      { type: 'image', url: 'https://x/i.png' },
    ],
  })
  assert.equal(h36.status, 'done')
  assert.equal(h36.creditsConsumed, 45)
  assert.deepEqual(h36.files.map((file) => file.type), ['OBJ', 'GLB', 'IMAGE'])
  assert.equal(h36.files[0].previewImageUrl, 'https://x/p.png')
  assert.equal(h36.requestId, 'r2')
  assert.equal(interpretQueryResponse({ status: 'in_progress', request_id: 'r3' }).status, 'running')
  assert.equal(interpretQueryResponse({ status: 'queued' }).status, 'queued')
  assert.equal(interpretQueryResponse({ status: 'failed', error: { code: 'X', message: 'y' } }).status, 'failed')
  const poly = interpretQueryResponse({
    status: 'completed', result_credit_consumed: 10,
    data: [{ glb_url: 'https://x/m.glb', obj_url: 'https://x/m.obj', fbx_url: 'https://x/m.fbx', image_url: 'https://x/m.png' }],
  })
  assert.deepEqual(poly.files.map((file) => file.type), ['GLB', 'OBJ', 'FBX'])
  assert.equal(poly.files[0].previewImageUrl, 'https://x/m.png')
  assert.equal(poly.creditsConsumed, 10)
})

test('serviço: geração Hy3D 3.6 via TokenHub Bearer (chave só no host), polling e histórico', async () => {
  const dir = makeTempDir('service-tokenhub')
  cleanupDirs.push(dir)
  const rawGlb = Buffer.from('glTF-tokenhub-model')
  const requests = []
  let queryCount = 0
  const fetchImpl = async (url, options = {}) => {
    const target = String(url)
    requests.push({ url: target, headers: options.headers ?? {}, body: options.body ? JSON.parse(options.body) : null })
    if (target.endsWith('/v1/api/3d/submit')) {
      return new Response(JSON.stringify({ id: 'th-job-1', request_id: 'req-th-1', object: '3d_job', created_at: 1, status: 'queued' }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    if (target.endsWith('/v1/api/3d/query')) {
      queryCount += 1
      const payload = queryCount < 2
        ? { id: 'th-job-1', status: 'in_progress', request_id: `req-th-q${queryCount}` }
        : {
          id: 'th-job-1', status: 'completed', request_id: 'req-th-done', result_credit_consumed: 55,
          result_credit_details: '{"generate_type_normal":55}',
          data: [{ type: 'glb', url: 'https://cos.example.test/th.glb', preview_image_url: 'https://cos.example.test/th.png' }],
        }
      return new Response(JSON.stringify(payload), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    if (target.endsWith('th.glb')) return new Response(new Uint8Array(rawGlb), { status: 200, headers: { 'content-type': 'model/gltf-binary' } })
    if (target.endsWith('th.png')) return new Response(new Uint8Array(fakePng(256, 256)), { status: 200, headers: { 'content-type': 'image/png' } })
    return new Response('not found', { status: 404 })
  }
  const secretKey = 'test-tokenhub-key-not-real'
  const adapter = new TencentHy3dAdapter({
    credentials: { configured: false, secretId: null, secretKey: null, tokenhubConfigured: true, tokenhubApiKey: secretKey },
    fetchImpl,
  })
  const service = new Hy3dService({
    config: {
      pollIntervalMs: 15, pollTimeoutMs: 3000, downloadTimeoutMs: 3000, maxDownloadBytes: 1024 * 1024,
      tokenhubHost: 'tokenhub-intl.tencentmaas.com',
    },
    catalog: CATALOG,
    history: new HistoryStore(path.join(dir, 'history')),
    adapter,
    fetchImpl,
    logger: { error() {} },
  })
  try {
    const job = await service.submit({
      confirm: true, modelId: 'hy3d-3.6', mode: 'Normal',
      input: { kind: 'text', prompt: 'dragão de porcelana' },
      options: { tex_res: '8k', enable_pbr: true, style: 'china_style', face_count: 500000 },
    })
    assert.equal(job.status, 'queued')
    assert.equal(job.jobId, 'th-job-1')
    assert.equal(job.estimatedCredits, 75)
    const submitReq = requests.find((request) => request.url.endsWith('/submit'))
    assert.equal(submitReq.url, 'https://tokenhub-intl.tencentmaas.com/v1/api/3d/submit')
    assert.equal(submitReq.headers.authorization, `Bearer ${secretKey}`)
    assert.equal(submitReq.body.model, 'hy-3d-3.6')
    assert.equal(submitReq.body.prompt, 'dragão de porcelana')
    assert.equal(submitReq.body.style, 'china_style')
    assert.equal(submitReq.body.enable_pbr, true)
    assert.equal(submitReq.body.tex_res, '8k')
    assert.equal(submitReq.body.generate_type, 'Normal')
    assert.equal(submitReq.body.face_count, 500000)

    const finished = await waitFor(() => {
      const current = service.getJob(job.id)
      return current && ['completed', 'failed'].includes(current.status) ? current : null
    })
    assert.equal(finished.status, 'completed', JSON.stringify(finished.error))
    assert.equal(finished.actualCredits, 55)
    assert.match(finished.result.modelUrl, /\.glb$/)
    const queries = requests.filter((request) => request.url.endsWith('/query'))
    assert.ok(queries.length >= 2)
    assert.equal(queries[0].url, 'https://tokenhub-intl.tencentmaas.com/v1/api/3d/query')
    assert.deepEqual(queries[0].body, { model: 'hy-3d-3.6', id: 'th-job-1' })
    assert.equal(queries[0].headers.authorization, `Bearer ${secretKey}`)
    const metaRaw = fs.readFileSync(path.join(dir, 'history', job.id, 'metadata.json'), 'utf8')
    assert.equal(metaRaw.includes(secretKey), false, 'a API Key nunca pode aparecer no histórico')
    const meta = JSON.parse(metaRaw)
    assert.equal(meta.transport, 'tokenhub-bearer')
    assert.equal(meta.actualCredits, 55)
    assert.equal(meta.status, 'completed')
  } finally { service.dispose() }
})

test('serviço: TokenHub sem API Key no host é recusado sem chamadas de rede', async () => {
  const dir = makeTempDir('service-nokey')
  cleanupDirs.push(dir)
  let called = false
  const adapter = new TencentHy3dAdapter({
    credentials: { configured: true, secretId: 'x', secretKey: 'y', tokenhubConfigured: false, tokenhubApiKey: null },
    fetchImpl: async () => { called = true; throw new Error('não devia ser chamado') },
  })
  const service = new Hy3dService({
    config: { pollIntervalMs: 10, pollTimeoutMs: 1000 }, catalog: CATALOG,
    history: new HistoryStore(path.join(dir, 'history')), adapter,
    fetchImpl: async () => { called = true; throw new Error('não devia ser chamado') }, logger: { error() {} },
  })
  try {
    await assert.rejects(
      service.submit({ confirm: true, modelId: 'hy3d-3.6', mode: 'Normal', input: { kind: 'text', prompt: 'gato' } }),
      (error) => error.code === 'TokenHubKeyMissing' && error.status === 400,
    )
    await assert.rejects(
      service.submit({ confirm: true, modelId: 'hy3d-polygen-image-3.0', mode: 'Normal', input: { kind: 'single_image', front: { url: 'https://example.com/a.png' } } }),
      (error) => error.code === 'TokenHubKeyMissing',
    )
    assert.equal(called, false)
    assert.equal(service.listHistory().length, 0)
  } finally { service.dispose() }
})

test('abrir configuração: escolhe um editor instalado e reporta falhas em vez de as engolir', async () => {
  // Windows sem associação .yml: prefere um editor conhecido a explorer.exe
  const windowsEditor = resolveEditor({
    platform: 'win32',
    env: { SystemRoot: 'C:\\Windows' },
    exists: (candidate) => candidate === 'C:\\Program Files\\Notepad++\\notepad++.exe' || candidate.endsWith('notepad.exe'),
  })
  assert.equal(windowsEditor.name, 'Notepad++')
  assert.equal(windowsEditor.source, 'installed')

  const windowsFallback = resolveEditor({
    platform: 'win32',
    env: { SystemRoot: 'C:\\Windows' },
    exists: (candidate) => candidate.endsWith('notepad.exe'),
  })
  assert.equal(windowsFallback.name, 'Notepad')

  const configured = resolveEditor({ platform: 'linux', env: { HY3D_EDITOR: '/usr/bin/gedit' }, exists: () => false })
  assert.equal(configured.command, '/usr/bin/gedit')
  assert.equal(configured.source, 'HY3D_EDITOR')

  const linuxDefault = resolveEditor({ platform: 'linux', env: {}, exists: () => false })
  assert.equal(linuxDefault.command, 'xdg-open')

  // spawn que falha (ENOENT) tem de rejeitar com a causa, não resolver em silêncio
  const fakeSpawnFail = () => {
    const child = new EventEmitter()
    child.unref = () => {}
    setImmediate(() => child.emit('error', Object.assign(new Error('not found'), { code: 'ENOENT' })))
    return child
  }
  await assert.rejects(
    openWithSystem('C:\\tmp\\cordis.patch.yml', {
      platform: 'linux', env: {}, spawnImpl: fakeSpawnFail, exists: () => false, settleMs: 200,
    }),
    /não arrancou \(ENOENT\)/,
  )

  // spawn que arranca devolve o nome do editor usado
  const fakeSpawnOk = (command, args) => {
    const child = new EventEmitter()
    child.unref = () => {}
    fakeSpawnOk.calls.push({ command, args })
    setImmediate(() => child.emit('spawn'))
    return child
  }
  fakeSpawnOk.calls = []
  const result = await openWithSystem('/tmp/cordis.patch.yml', {
    platform: 'linux', env: { HY3D_EDITOR: '/usr/bin/gedit' }, spawnImpl: fakeSpawnOk, exists: () => false, settleMs: 200,
  })
  assert.equal(result.editor, 'gedit')
  assert.equal(fakeSpawnOk.calls.length, 1)
  assert.deepEqual(fakeSpawnOk.calls[0].args, ['/tmp/cordis.patch.yml'])
})
