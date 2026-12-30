import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..')

function loadClientPlugin() {
  const code = fs.readFileSync(path.join(ROOT, 'client.js'), 'utf8')
  let captured = null
  const sandbox = {
    window: { __ModuleLoader__: { load(registration) { captured = registration } } },
    console, setTimeout, clearTimeout, setInterval, clearInterval, URL, TextDecoder, TextEncoder,
    performance: { now: () => 0 }, navigator: { userAgent: 'node-test' },
  }
  sandbox.globalThis = sandbox
  vm.runInNewContext(code, sandbox, { filename: 'client.js' })
  assert.ok(captured, 'o bundle tem de registar a factory no __ModuleLoader__')
  assert.equal(captured.id, 'dsh-hy3d')
  const reactStub = {
    __esModule: true,
    default: { createElement: () => null, Fragment: 'fragment' },
    createElement: () => null, useState: () => [null, () => {}], useEffect: () => {},
    useMemo: () => null, useRef: () => ({ current: null }), useCallback: (fn) => fn,
  }
  const plugin = captured.factory((name) => {
    if (name === 'react') return reactStub
    throw new Error(`require inesperado no bundle: ${name}`)
  })
  return { plugin, code }
}

test('bundle do cliente: não contém credenciais nem referências a fornecedores terceiros', () => {
  const { plugin, code } = loadClientPlugin()
  assert.equal(plugin.name, 'dsh-hy3d')
  assert.equal(typeof plugin.apply, 'function')
  assert.ok(!/TENCENTCLOUD_SECRET_ID\s*[:=]\s*['"][A-Za-z0-9]{10,}/.test(code))
  assert.ok(!/AKID[A-Za-z0-9]{10,}/.test(code), 'nenhum SecretId dentro do bundle')
  assert.ok(!/\b(tripo|rodin|hi3d|meshy)\b/i.test(code), 'sem fornecedores terceiros no bundle')
  assert.ok(!/authorization|secretKey\s*[:=]/i.test(code), 'a UI não assina nem manipula a chave')
  assert.ok(!code.includes('node:fs') && !code.includes('node:crypto'), 'o bundle é só de browser')
})

test('aplicação do cliente: regista tab, título, botão lateral e tipo de tab do right-sidebar', () => {
  const { plugin } = loadClientPlugin()
  const slots = []
  const tabTypes = []
  const opened = []
  const effectDisposers = []
  const localeRegistrations = []
  const fakeSlots = {
    inject(key, callback) { callback(); return () => {} },
    register(meta, component) { slots.push({ meta, component }); return () => {} },
  }
  const fakeLocale = {
    register(ns, dicts) { localeRegistrations.push({ ns, dicts }); return () => {} },
    getLocale() { return { active: 'pt' } },
    subscribe() { return () => {} },
  }
  const webCtx = {
    get(name) {
      if (name === 'slots') return fakeSlots
      if (name === 'locale') return fakeLocale
      if (name === 'sidebarRight') return { openTab(kind) { opened.push(kind) } }
      return undefined
    },
    effect(fn) { const dispose = fn(); if (typeof dispose === 'function') effectDisposers.push(dispose); return dispose },
  }
  const tabCtx = {
    get(name) { return name === 'sidebarRightTabs' ? { register(definition) { tabTypes.push(definition); return () => {} } } : undefined },
    effect(fn) { const dispose = fn(); if (typeof dispose === 'function') effectDisposers.push(dispose); return dispose },
  }
  const ctx = {
    inject(names, callback) {
      if (names.includes('slots')) callback()
      if (names.includes('sidebarRightTabs')) callback(tabCtx)
    },
    get: webCtx.get,
    effect: webCtx.effect,
  }
  plugin.apply(ctx)

  const registeredKeys = slots.map((slot) => `${slot.meta.name}:${slot.meta.key ?? slot.meta.id ?? ''}`)
  assert.ok(registeredKeys.includes('sidebar.right.pane.tab:dsh-hy3d'), JSON.stringify(registeredKeys))
  assert.ok(registeredKeys.includes('sidebar.right.pane.tab.title:dsh-hy3d'), JSON.stringify(registeredKeys))
  assert.ok(registeredKeys.includes('sidebar.footer.action:dsh-hy3d'), JSON.stringify(registeredKeys))
  assert.equal(tabTypes.length, 1)
  assert.equal(tabTypes[0].id, 'dsh-hy3d')
  assert.equal(tabTypes[0].kind, 'dsh-hy3d')
  assert.equal(tabTypes[0].title(), 'HY 3D')

  const footer = slots.find((slot) => slot.meta.name === 'sidebar.footer.action')
  assert.equal(typeof footer.meta.inject, 'function')
  const injected = footer.meta.inject()
  assert.equal(typeof injected.openPanel, 'function')
  injected.openPanel()
  assert.deepEqual(opened, ['dsh-hy3d'])
  assert.equal(typeof footer.component, 'function')

  // O dicionário do painel é registado no serviço de locale do host.
  assert.equal(localeRegistrations.length, 1)
  assert.equal(localeRegistrations[0].ns, 'hy3d')
  assert.equal(localeRegistrations[0].dicts.pt.tabGenerate, 'Gerar')
  assert.equal(localeRegistrations[0].dicts.en.tabGenerate, 'Generate')
  assert.equal(localeRegistrations[0].dicts.fr.tabGenerate, 'Générer')
  assert.equal(localeRegistrations[0].dicts.es.tabGenerate, 'Generar')
  assert.equal(localeRegistrations[0].dicts.zh.tabGenerate, '生成')
  for (const locale of ['pt', 'en', 'fr', 'es', 'zh']) {
    assert.equal(localeRegistrations[0].dicts[locale].language.length > 0, true, `${locale} sem rótulo de idioma`)
    assert.equal(localeRegistrations[0].dicts[locale].openConfig.length > 0, true, `${locale} sem botão de configuração`)
  }

  // Todas as funções de limpeza são devolvidas/fechadas.
  assert.ok(effectDisposers.length > 0)
  for (const dispose of effectDisposers) assert.equal(typeof dispose, 'function')
})
