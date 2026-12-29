/** Leitura e validação do catálogo dinâmico config/models.json. */
import fs from 'node:fs'

export const CATEGORIES = ['mesh', 'scene', 'panorama', 'video']
export const STATES = ['active', 'prepared']
export const INPUT_KINDS = ['text', 'single_image', 'multi_view']
export const PARAM_TYPES = ['boolean', 'integer', 'number', 'enum', 'string']
const PARAM_KEYS = [
  'face_count', 'face_strict_mode', 'enable_pbr', 'tex_res', 'tex_fmt', 'seam_less',
  'bake_lighting', 'ao_strength', 'style', 'result_format', 'polygon_type',
  'num_of_faces', 'render_preview',
]

function assert(condition, message) {
  if (!condition) throw new Error(`models.json inválido: ${message}`)
}

/** Valida a forma mínima do catálogo; usado no arranque do host e nos testes. */
export function validateCatalog(catalog) {
  assert(catalog && typeof catalog === 'object' && !Array.isArray(catalog), 'raiz deve ser um objeto')
  assert(Array.isArray(catalog.models) && catalog.models.length > 0, 'models deve ser um array não vazio')
  assert(catalog.imageLimits && typeof catalog.imageLimits === 'object', 'imageLimits em falta')
  const ids = new Set()
  for (const model of catalog.models) {
    assert(model && typeof model.id === 'string' && /^[a-z0-9][a-z0-9._-]*$/.test(model.id), `id inválido: ${model?.id}`)
    assert(!ids.has(model.id), `id duplicado: ${model.id}`)
    ids.add(model.id)
    assert(typeof model.name === 'string' && model.name.length > 0, `${model.id}: name em falta`)
    assert(CATEGORIES.includes(model.category), `${model.id}: categoria inválida (${model.category})`)
    assert(STATES.includes(model.state), `${model.id}: estado inválido (${model.state})`)
    assert(Array.isArray(model.inputs) && model.inputs.length > 0 && model.inputs.every((i) => INPUT_KINDS.includes(i)), `${model.id}: inputs inválidos`)
    assert(Array.isArray(model.modes) && model.modes.length > 0, `${model.id}: modes vazio`)
    assert(model.parameters && typeof model.parameters === 'object' && !Array.isArray(model.parameters), `${model.id}: parameters deve ser um objeto`)
    for (const [key, def] of Object.entries(model.parameters)) {
      assert(PARAM_KEYS.includes(key), `${model.id}: parâmetro desconhecido '${key}'`)
      assert(def && PARAM_TYPES.includes(def.type), `${model.id}.${key}: tipo inválido`)
      if (def.type === 'enum') {
        assert(Array.isArray(def.values) && def.values.length > 0, `${model.id}.${key}: enum sem values`)
        assert(def.values.includes(def.default), `${model.id}.${key}: default fora de values`)
      }
      if (def.type === 'integer' || def.type === 'number') {
        assert(typeof def.default === 'number' && def.default >= def.min && def.default <= def.max, `${model.id}.${key}: default fora do intervalo`)
      }
      if (def.type === 'boolean') assert(typeof def.default === 'boolean', `${model.id}.${key}: default booleano em falta`)
    }
    assert(model.pricing && typeof model.pricing === 'object', `${model.id}: pricing em falta`)
    assert(typeof model.pricing.updatedAt === 'string' && model.pricing.updatedAt.length > 0, `${model.id}: pricing.updatedAt em falta`)
    if (model.pricing.currency === 'credits') {
      assert(typeof model.pricing.min === 'number' && typeof model.pricing.max === 'number', `${model.id}: pricing.min/max em falta`)
      assert(model.pricing.min <= model.pricing.max, `${model.id}: pricing.min > max`)
      assert(model.pricing.baseByMode && typeof model.pricing.baseByMode === 'object', `${model.id}: pricing.baseByMode em falta`)
    }
    assert(model.api && typeof model.api === 'object', `${model.id}: api em falta`)
  }
  return catalog
}

export function loadCatalog(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8')
  let catalog
  try {
    catalog = JSON.parse(raw)
  } catch (error) {
    throw new Error(`models.json não é JSON válido: ${error.message}`)
  }
  return validateCatalog(catalog)
}

export function getModel(catalog, id) {
  return catalog.models.find((model) => model.id === id)
}

/** Parâmetros aplicáveis a um modo/entrada (os restantes são ocultados/desativados). */
export function parameterApplicability(model, key, { mode, inputKind }) {
  const def = model.parameters?.[key]
  if (!def) return { applicable: false, reason: 'não suportado pelo modelo' }
  const modes = def.modes
  if (Array.isArray(modes) && !modes.includes(mode)) {
    return { applicable: false, reason: `não aplicável no modo ${mode}` }
  }
  if (Array.isArray(def.inputs) && !def.inputs.includes(inputKind)) {
    return { applicable: false, reason: 'não aplicável a este tipo de entrada' }
  }
  if (def.allowByMode?.[mode] && Array.isArray(def.allowByMode[mode])) {
    return { applicable: true, allowedValues: def.allowByMode[mode] }
  }
  return { applicable: true }
}

export function optionLabel(key, def, value) {
  if (def?.valueLabels && Object.prototype.hasOwnProperty.call(def.valueLabels, value)) return def.valueLabels[value]
  return String(value)
}
