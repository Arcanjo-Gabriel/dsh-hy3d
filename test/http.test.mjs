import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
import { fileURLToPath } from 'node:url'
import { apply } from '../index.js'
import { HistoryStore } from '../lib/history.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const PLUGIN_ROOT = path.resolve(HERE, '..')
const FAKE_ID = 'TEST_SECRET_ID_NOT_A_REAL_KEY'
const FAKE_KEY = 'TEST_SECRET_KEY_NOT_A_REAL_KEY'
const tmpRoot = path.join(PLUGIN_ROOT, 'build', 'tmp-http-tests')
fs.mkdirSync(tmpRoot, { recursive: true })
const tempDirs = []

function makeTempDir(label) {
  const dir = fs.mkdtempSync(path.join(tmpRoot, `${label}-`))
  tempDirs.push(dir)
  return dir
}

function createHost({ workspaceDir, dataDir, openConfig }) {
  const routes = []
  const disposers = []
  const webServer = {
    register(route) {
      routes.push(route)
      return () => {
        const index = routes.indexOf(route)
        if (index >= 0) routes.splice(index, 1)
      }
    },
  }
  const webCtx = {
    get(name) { return name === 'webServer' ? webServer : undefined },
    effect(fn, label) { const dispose = fn(); if (typeof dispose === 'function') disposers.push(dispose); return dispose },
  }
  const ctx = {
    effect(fn) { const dispose = fn(); if (typeof dispose === 'function') disposers.push(dispose); return dispose },
    get(name) { return name === 'workingDirectory' ? { defaultDirectory: workspaceDir } : undefined },
    inject(names, callback) { if (names.includes('webServer')) callback(webCtx) },
  }
  apply(ctx, {
    dataDir,
    pollIntervalMs: 20,
    pollTimeoutMs: 2000,
    requestTimeoutMs: 1000,
    ...(typeof openConfig === 'function' ? { openConfig } : {}),
  })
  return {
    routes,
    dispose() { for (const dispose of disposers.splice(0)) { try { dispose() } catch { /* ignorar */ } } },
  }
}

function startHttp(routes) {
  return new Promise((resolve) => {
    const server = http.createServer(async (req, res) => {
      try {
        const pathname = new URL(req.url ?? '/', 'http://localhost').pathname
        let route = routes.find((item) => item.kind === 'exact' && item.path === pathname)
        if (!route) {
          route = routes
            .filter((item) => item.kind === 'prefix' && (pathname === item.path || pathname.startsWith(`${item.path}/`)))
            .sort((a, b) => b.path.length - a.path.length)[0]
        }
        if (!route) { res.writeHead(404); res.end('not found'); return }
        await route.handler(req, res)
      } catch (error) {
        if (!res.headersSent) { res.writeHead(500, { 'content-type': 'text/plain' }); res.end(String(error)) }
      }
    })
    server.listen(0, '127.0.0.1', () => resolve({ server, base: `http://127.0.0.1:${server.address().port}` }))
  })
}

async function jsonRequest(base, pathname, options = {}) {
  const response = await fetch(base + pathname, {
    ...options,
    headers: { ...(options.body !== undefined ? { 'content-type': 'application/json' } : {}), ...(options.headers ?? {}) },
  })
  const text = await response.text()
  let json = null
  try { json = JSON.parse(text) } catch { /* não-JSON */ }
  return { status: response.status, text, json, headers: response.headers }
}

test.after(() => {
  for (const dir of tempDirs) { try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* ignorar */ } }
})

test('HTTP do plugin: rotas, catálogo sem fuga de credenciais, dry-run, confirmação e ficheiros', async () => {
  const previousId = process.env.TENCENTCLOUD_SECRET_ID
  const previousKey = process.env.TENCENTCLOUD_SECRET_KEY
  const previousTokenhub = process.env.TENCENT_TOKENHUB_API_KEY
  process.env.TENCENTCLOUD_SECRET_ID = FAKE_ID
  process.env.TENCENTCLOUD_SECRET_KEY = FAKE_KEY
  delete process.env.TENCENT_TOKENHUB_API_KEY
  const workspaceDir = makeTempDir('workspace')
  const dataDir = path.join(workspaceDir, 'data', 'hy3d')
  const host = createHost({ workspaceDir, dataDir })
  const { server, base } = await startHttp(host.routes)
  try {
    assert.ok(host.routes.length >= 7)

    const catalog = await jsonRequest(base, '/api/hy3d/catalog')
    assert.equal(catalog.status, 200)
    assert.equal(catalog.json.catalog.models.length, 9)
    assert.equal(catalog.json.server.credentials.configured, true)
    assert.equal(catalog.json.server.credentials.source, 'env:TENCENTCLOUD_SECRET_ID')
    assert.equal(catalog.json.server.credentials.tokenhubConfigured, false)
    assert.equal(catalog.json.server.credentials.tokenhubKeyEnv, 'TENCENT_TOKENHUB_API_KEY')
    assert.equal(catalog.json.server.dataDir, dataDir)
    assert.ok(!catalog.text.includes(FAKE_ID), 'a resposta não pode conter o SecretId')
    assert.ok(!catalog.text.includes(FAKE_KEY), 'a resposta não pode conter o SecretKey')

    const dry = await jsonRequest(base, '/api/hy3d/dry-run', {
      method: 'POST',
      body: JSON.stringify({ modelId: 'hy3d-3.1', mode: 'Normal', input: { kind: 'text', prompt: 'um gato' }, options: {} }),
    })
    assert.equal(dry.status, 200)
    assert.equal(dry.json.ok, true)
    assert.equal(dry.json.sent, false)
    assert.equal(dry.json.request.action, 'SubmitHunyuanTo3DProJob')
    assert.equal(dry.json.request.body.Prompt, 'um gato')
    assert.equal(dry.json.contract.confirmed, true)
    assert.ok(!dry.text.includes(FAKE_ID) && !dry.text.includes(FAKE_KEY))

    const tokenhubDryRun = await jsonRequest(base, '/api/hy3d/dry-run', {
      method: 'POST',
      body: JSON.stringify({ modelId: 'hy3d-3.6', mode: 'Normal', input: { kind: 'text', prompt: 'gato' }, options: {} }),
    })
    assert.equal(tokenhubDryRun.status, 200)
    assert.equal(tokenhubDryRun.json.ok, true)
    assert.equal(tokenhubDryRun.json.contract.confirmed, true)
    assert.equal(tokenhubDryRun.json.contract.transport, 'tokenhub-bearer')
    assert.equal(tokenhubDryRun.json.contract.credential, 'tokenhub-api-key')
    assert.equal(tokenhubDryRun.json.request.transport, 'tokenhub-bearer')
    assert.equal(tokenhubDryRun.json.request.pending, false)
    assert.equal(tokenhubDryRun.json.request.url, 'https://tokenhub.tencentmaas.com/v1/api/3d/submit')
    assert.match(tokenhubDryRun.json.request.headers.Authorization, /^Bearer <omitida/)
    assert.equal(tokenhubDryRun.json.request.body.model, 'hy-3d-3.6')
    assert.equal(tokenhubDryRun.json.request.body.generate_type, 'Normal')

    // Sem confirmação explícita: 400 e nada criado no histórico.
    const noConfirm = await jsonRequest(base, '/api/hy3d/generate', {
      method: 'POST',
      body: JSON.stringify({ modelId: 'hy3d-3.1', mode: 'Normal', input: { kind: 'text', prompt: 'gato' } }),
    })
    assert.equal(noConfirm.status, 400)
    assert.equal(noConfirm.json.code, 'ConfirmationRequired')
    assert.equal(new HistoryStore(path.join(dataDir, 'history')).list().length, 0)

    // 3.6 exige a API Key do TokenHub no host: sem ela, 400 e sem rede.
    const pending = await jsonRequest(base, '/api/hy3d/generate', {
      method: 'POST',
      body: JSON.stringify({ confirm: true, modelId: 'hy3d-3.6', mode: 'Normal', input: { kind: 'text', prompt: 'gato' } }),
    })
    assert.equal(pending.status, 400)
    assert.equal(pending.json.code, 'TokenHubKeyMissing')
    assert.match(pending.json.error, /Nenhum pedido foi enviado/)

    // Validação: prompt vazio → 400 com detalhes.
    const invalid = await jsonRequest(base, '/api/hy3d/generate', {
      method: 'POST',
      body: JSON.stringify({ confirm: true, modelId: 'hy3d-3.1', mode: 'Normal', input: { kind: 'text', prompt: '   ' } }),
    })
    assert.equal(invalid.status, 400)
    assert.equal(invalid.json.code, 'ValidationFailed')

    // Ficheiro servido por HTTP a partir do histórico (sem file://), com download.
    const store = new HistoryStore(path.join(dataDir, 'history'))
    const model = catalog.json.catalog.models.find((item) => item.id === 'hy3d-3.1')
    const created = store.createGeneration({ model, normalized: { mode: 'Normal', inputKind: 'text', input: { prompt: 'gato', front: null, views: [] }, options: {}, activeParameters: [], warnings: [] }, estimate: { currency: 'credits', estimate: 30 } })
    const genDir = store.genDir(created.genId)
    fs.writeFileSync(path.join(genDir, 'model.glb'), Buffer.from('glTF-fake-bytes'))
    store.writeMetadata(created.genId, { ...created.metadata, status: 'completed', mainFile: 'model.glb', files: [{ name: 'model.glb', role: 'model', type: 'GLB' }] })
    fs.writeFileSync(path.join(genDir, 'metadata.json'), JSON.stringify({ ...store.readMetadata(created.genId), status: 'completed', mainFile: 'model.glb' }, null, 2))
    const file = await fetch(`${base}/api/hy3d/files/${created.genId}/model.glb`)
    assert.equal(file.status, 200)
    assert.equal(file.headers.get('content-type'), 'model/gltf-binary')
    assert.equal(Buffer.from(await file.arrayBuffer()).toString(), 'glTF-fake-bytes')
    const download = await fetch(`${base}/api/hy3d/files/${created.genId}/model.glb?download=1`)
    assert.match(download.headers.get('content-disposition') ?? '', /^attachment; filename="model\.glb"$/)
    const missing = await jsonRequest(base, `/api/hy3d/files/${created.genId}/nao-existe.glb`)
    assert.equal(missing.status, 404)
    const traversal = await jsonRequest(base, `/api/hy3d/files/${created.genId}/..%2F..%2Fmetadata.json`)
    assert.ok(traversal.status === 400 || traversal.status === 404)
    assert.notEqual(traversal.status, 200)

    const history = await jsonRequest(base, '/api/hy3d/history')
    assert.equal(history.status, 200)
    assert.equal(history.json.entries.length, 1)
    assert.equal(history.json.entries[0].id, created.genId)
    assert.ok(!history.text.includes(FAKE_KEY))

    const jobsNotFound = await jsonRequest(base, '/api/hy3d/jobs/nao-existe')
    assert.equal(jobsNotFound.status, 404)
    assert.equal(jobsNotFound.json.code, 'JobNotFound')

    // Método errado numa rota exata → 405.
    const wrongMethod = await jsonRequest(base, '/api/hy3d/generate', { method: 'GET' })
    assert.equal(wrongMethod.status, 405)

    // Descarregar o plugin remove as rotas.
    host.dispose()
    const afterDispose = await fetch(`${base}/api/hy3d/catalog`)
    assert.equal(afterDispose.status, 404)
  } finally {
    await new Promise((resolve) => server.close(resolve))
    if (previousId === undefined) delete process.env.TENCENTCLOUD_SECRET_ID
    else process.env.TENCENTCLOUD_SECRET_ID = previousId
    if (previousKey === undefined) delete process.env.TENCENTCLOUD_SECRET_KEY
    else process.env.TENCENTCLOUD_SECRET_KEY = previousKey
    if (previousTokenhub === undefined) delete process.env.TENCENT_TOKENHUB_API_KEY
    else process.env.TENCENT_TOKENHUB_API_KEY = previousTokenhub
  }
})

test('HTTP do plugin: sem credenciais configuradas o estado indica o que falta e não aceita geração', async () => {
  const previousId = process.env.TENCENTCLOUD_SECRET_ID
  const previousKey = process.env.TENCENTCLOUD_SECRET_KEY
  const previousAltId = process.env.TENCENT_SECRET_ID
  const previousAltKey = process.env.TENCENT_SECRET_KEY
  const previousTokenhub = process.env.TENCENT_TOKENHUB_API_KEY
  delete process.env.TENCENTCLOUD_SECRET_ID
  delete process.env.TENCENTCLOUD_SECRET_KEY
  delete process.env.TENCENT_SECRET_ID
  delete process.env.TENCENT_SECRET_KEY
  delete process.env.TENCENT_TOKENHUB_API_KEY
  const workspaceDir = makeTempDir('workspace-nocreds')
  const dataDir = path.join(workspaceDir, 'data', 'hy3d')
  const host = createHost({ workspaceDir, dataDir })
  const { server, base } = await startHttp(host.routes)
  try {
    const catalog = await jsonRequest(base, '/api/hy3d/catalog')
    assert.equal(catalog.status, 200)
    assert.equal(catalog.json.server.credentials.configured, false)
    assert.equal(catalog.json.server.credentials.tokenhubConfigured, false)
    assert.deepEqual(catalog.json.server.credentials.missing, ['TENCENTCLOUD_SECRET_ID', 'TENCENTCLOUD_SECRET_KEY'])

    const dry = await jsonRequest(base, '/api/hy3d/dry-run', {
      method: 'POST',
      body: JSON.stringify({ modelId: 'hy3d-3.1', mode: 'Normal', input: { kind: 'text', prompt: 'gato' }, options: {} }),
    })
    assert.equal(dry.status, 200, 'o dry-run continua disponível sem credenciais')

    const generate = await jsonRequest(base, '/api/hy3d/generate', {
      method: 'POST',
      body: JSON.stringify({ confirm: true, modelId: 'hy3d-3.1', mode: 'Normal', input: { kind: 'text', prompt: 'gato' } }),
    })
    assert.equal(generate.status, 400)
    assert.equal(generate.json.code, 'CredentialsMissing')

    const generate36 = await jsonRequest(base, '/api/hy3d/generate', {
      method: 'POST',
      body: JSON.stringify({ confirm: true, modelId: 'hy3d-3.6', mode: 'Normal', input: { kind: 'text', prompt: 'gato' } }),
    })
    assert.equal(generate36.status, 400)
    assert.equal(generate36.json.code, 'TokenHubKeyMissing')

    const balance = await jsonRequest(base, '/api/hy3d/balance', { method: 'POST', body: '{}' })
    assert.equal(balance.status, 400)
    assert.equal(balance.json.code, 'CredentialsMissing')
  } finally {
    await new Promise((resolve) => server.close(resolve))
    host.dispose()
    if (previousId !== undefined) process.env.TENCENTCLOUD_SECRET_ID = previousId
    if (previousKey !== undefined) process.env.TENCENTCLOUD_SECRET_KEY = previousKey
    if (previousAltId !== undefined) process.env.TENCENT_SECRET_ID = previousAltId
    if (previousAltKey !== undefined) process.env.TENCENT_SECRET_KEY = previousAltKey
    if (previousTokenhub === undefined) delete process.env.TENCENT_TOKENHUB_API_KEY
    else process.env.TENCENT_TOKENHUB_API_KEY = previousTokenhub
  }
})

test('HTTP do plugin: /open-config abre o cordis.patch.yml do perfil e falha com clareza', async () => {
  const previousProfileDir = process.env.DSH_PROFILE_DIR
  const profileDir = makeTempDir('profile')
  const configFile = path.join(profileDir, 'cordis.patch.yml')
  fs.writeFileSync(configFile, '[]\n', 'utf8')
  process.env.DSH_PROFILE_DIR = profileDir
  const opened = []
  const host = createHost({
    workspaceDir: profileDir,
    dataDir: path.join(profileDir, 'data', 'hy3d'),
    openConfig: async (target) => { opened.push(target) },
  })
  const { server, base } = await startHttp(host.routes)
  try {
    const catalog = await jsonRequest(base, '/api/hy3d/catalog')
    assert.equal(catalog.json.server.configFile, configFile)

    const response = await jsonRequest(base, '/api/hy3d/open-config', { method: 'POST', body: '{}' })
    assert.equal(response.status, 200)
    assert.equal(response.json.ok, true)
    assert.deepEqual(opened, [configFile])
    assert.equal(response.json.path, configFile)
    assert.match(response.json.message, /Aberto em|Ficheiro aberto/)

    // Um editor concreto devolve o nome, para o painel poder confirmar qual abriu.
    const openedWithEditor = createHost({
      workspaceDir: profileDir,
      dataDir: path.join(profileDir, 'data', 'hy3d'),
      openConfig: async () => ({ ok: true, editor: 'Notepad++', source: 'installed' }),
    })
    fs.writeFileSync(configFile, '[]\n', 'utf8')
    const second = await startHttp(openedWithEditor.routes)
    try {
      const withEditor = await jsonRequest(second.base, '/api/hy3d/open-config', { method: 'POST', body: '{}' })
      assert.equal(withEditor.status, 200)
      assert.equal(withEditor.json.editor, 'Notepad++')
      assert.match(withEditor.json.message, /Aberto em Notepad\+\+/)
    } finally {
      await new Promise((resolve) => second.server.close(resolve))
      openedWithEditor.dispose()
    }

    fs.rmSync(configFile)
    const missing = await jsonRequest(base, '/api/hy3d/open-config', { method: 'POST', body: '{}' })
    assert.equal(missing.status, 404)
    assert.equal(missing.json.code, 'ConfigFileMissing')
    assert.equal(missing.json.details.path, configFile)

    const wrongMethod = await jsonRequest(base, '/api/hy3d/open-config', { method: 'GET' })
    assert.equal(wrongMethod.status, 405)
  } finally {
    await new Promise((resolve) => server.close(resolve))
    host.dispose()
    if (previousProfileDir === undefined) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previousProfileDir
  }
})
