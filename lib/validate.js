/** Validação e normalização de pedidos de geração (texto/imagem/multi-vista + opções). */
import { getModel, parameterApplicability } from './catalog.js'
import { estimateCost } from './estimate.js'
import { normalizeImageInput, ImageValidationError } from './images.js'

export function defaultOptions(model) {
  const options = {}
  for (const [key, def] of Object.entries(model.parameters ?? {})) options[key] = def.default
  return options
}

export function normalizeOptions(model, rawOptions) {
  const errors = []
  const options = {}
  for (const [key, def] of Object.entries(model.parameters ?? {})) {
    const label = def.label ?? key
    let value = rawOptions?.[key]
    if (value === undefined || value === null || value === '') {
      if (value === '' && def.type === 'enum' && def.values.includes('')) {
        // string vazia é uma opção válida (ex.: style "")
      } else {
        options[key] = def.default
        continue
      }
    }
    switch (def.type) {
      case 'boolean': {
        if (typeof value !== 'boolean') value = value === 'true' || value === 1
        options[key] = Boolean(value)
        break
      }
      case 'integer':
      case 'number': {
        const number = Number(value)
        if (!Number.isFinite(number) || (def.type === 'integer' && !Number.isInteger(number))) {
          errors.push({ field: `options.${key}`, message: `${label}: valor numérico inválido (${value})` })
          options[key] = def.default
          break
        }
        if (number < def.min || number > def.max) {
          errors.push({ field: `options.${key}`, message: `${label}: ${number} fora do intervalo permitido (${def.min}–${def.max})` })
        }
        options[key] = number
        break
      }
      case 'enum': {
        if (!def.values.includes(value)) {
          errors.push({ field: `options.${key}`, message: `${label}: valor '${value}' inválido (permitidos: ${def.values.join(', ') || '(vazio)'})` })
          options[key] = def.default
          break
        }
        options[key] = value
        break
      }
      case 'string': {
        options[key] = String(value)
        break
      }
      default:
        errors.push({ field: `options.${key}`, message: `${label}: tipo de parâmetro desconhecido` })
    }
  }
  return { options, errors }
}

function exclusionMessageFor(model, inputKinds, mode) {
  for (const rule of model.exclusions ?? []) {
    if (!Array.isArray(rule.inputs) || rule.inputs.length !== inputKinds.length) continue
    if (!inputKinds.every((kind) => rule.inputs.includes(kind))) continue
    if (Array.isArray(rule.exceptModes) && rule.exceptModes.includes(mode)) continue
    return rule.message
  }
  return null
}

/**
 * Valida um pedido cru da UI/host e devolve uma forma normalizada pronta a
 * entregar ao adaptador Tencent. Nunca contacta a rede e nunca gasta créditos.
 */
export function validateRequest(catalog, modelId, raw = {}) {
  const errors = []
  const warnings = []
  const pushError = (field, message) => errors.push({ field, message })
  const model = getModel(catalog, modelId)
  if (!model) {
    return {
      ok: false, errors: [{ field: 'modelId', message: `Modelo desconhecido: ${String(modelId)}` }],
      warnings, model: null, mode: null, inputKind: null, input: null, options: {}, activeParameters: [],
      inactiveParameters: [], estimate: null, usedOptions: {},
    }
  }
  if (model.state !== 'active') {
    pushError('modelId', `${model.name} está preparado para a Fase 2 e ainda não pode ser gerado.`)
  }

  const rawInput = (raw.input && typeof raw.input === 'object') ? raw.input : {}
  const rawOptions = (raw.options && typeof raw.options === 'object') ? raw.options : {}
  const inputKind = rawInput.kind ?? model.defaultInput ?? model.inputs[0]
  const mode = raw.mode ?? rawOptions.generate_type ?? model.defaultMode ?? model.modes[0]
  if (!model.inputs.includes(inputKind)) {
    pushError('input.kind', `Tipo de entrada '${inputKind}' não suportado por ${model.name} (suportados: ${model.inputs.join(', ')})`)
  }
  if (!model.modes.includes(mode)) {
    pushError('mode', `Modo '${mode}' não suportado por ${model.name} (suportados: ${model.modes.join(', ')})`)
  }
  if (inputKind === 'multi_view' && mode === 'Sketch') {
    pushError('mode', 'O modo Sketch não suporta multi-vista neste painel; use uma única imagem.')
  }
  if (mode === 'Sketch' && inputKind !== 'single_image') {
    pushError('input.kind', 'O modo Sketch requer uma imagem única (pode juntar um prompt opcional).')
  }

  const normalizedOptions = normalizeOptions(model, rawOptions)
  const options = normalizedOptions.options
  errors.push(...normalizedOptions.errors)

  const limits = {
    ...(catalog.imageLimits ?? {}),
    ...(model.inputLimits ?? {}),
  }
  const imageFormats = limits.imageFormats ?? limits.formats ?? ['image/png', 'image/jpeg', 'image/webp']
  const multiViewFormats = limits.multiViewFormats ?? ['image/png', 'image/jpeg']
  const maxPrompt = limits.promptMaxLength ?? 1024
  const prompt = typeof rawInput.prompt === 'string' ? rawInput.prompt.trim() : ''
  if (typeof rawInput.prompt === 'string' && rawInput.prompt.length > maxPrompt) {
    pushError('input.prompt', `O prompt tem ${rawInput.prompt.length} caracteres; o máximo deste modelo são ${maxPrompt}.`)
  }

  let front = null
  let views = []
  if (inputKind === 'text') {
    if (!prompt) pushError('input.prompt', 'Escreva um prompt para o modo texto.')
    if (rawInput.front || rawInput.image || (Array.isArray(rawInput.views) && rawInput.views.length > 0)) {
      warnings.push('As imagens enviadas foram ignoradas porque o tipo de entrada é texto.')
    }
  } else if (inputKind === 'single_image') {
    const rawFront = rawInput.front ?? rawInput.image
    if (!rawFront) {
      pushError('input.front', 'Carregue uma imagem (ou indique uma URL) para este modelo.')
    } else {
      try {
        front = normalizeImageInput(rawFront, { ...limits, formats: imageFormats }, 'Imagem principal')
      } catch (error) {
        if (error instanceof ImageValidationError) pushError('input.front', error.message)
        else throw error
      }
    }
    if (prompt.length > 0) {
      const allowedBySketch = mode === 'Sketch' && model.modes.includes('Sketch')
      if (!allowedBySketch) {
        const message = exclusionMessageFor(model, ['text', 'single_image'], mode)
          ?? 'Texto e imagem não podem ser combinados neste modelo.'
        pushError('input.prompt', message)
      }
    }
    if (limits.urlOnly === true && front && !front.url) {
      pushError('input.front', 'Este modelo exige uma imagem por URL pública (não aceita upload/Base64).')
    }
    if (Array.isArray(rawInput.views) && rawInput.views.length > 0) {
      warnings.push('As vistas adicionais foram ignoradas no modo de imagem única.')
    }
  } else if (inputKind === 'multi_view') {
    const rawFront = rawInput.front ?? rawInput.image
    if (!rawFront) {
      pushError('input.front', 'A vista principal (frontal) é obrigatória no modo multi-vista.')
    } else {
      try {
        front = normalizeImageInput(rawFront, { ...limits, formats: imageFormats }, 'Vista principal')
      } catch (error) {
        if (error instanceof ImageValidationError) pushError('input.front', error.message)
        else throw error
      }
    }
    if (prompt.length > 0) {
      const message = exclusionMessageFor(model, ['text', 'multi_view'], mode)
        ?? 'Texto e multi-vista não podem ser combinados neste modelo.'
      pushError('input.prompt', message)
    }
    const rawViews = Array.isArray(rawInput.views) ? rawInput.views : []
    const allowedViews = limits.allowedViewTypes ?? []
    const maxViews = limits.maxViews ?? 0
    if (allowedViews.length === 0) {
      pushError('input.views', `${model.name} não suporta multi-vista.`)
    } else {
      if (rawViews.length < 1) {
        pushError('input.views', 'No modo multi-vista indique a vista frontal e pelo menos mais uma vista.')
      }
      if (1 + rawViews.length > maxViews) {
        pushError('input.views', `Demasiadas vistas: máximo ${maxViews} imagens (frontal + ${Math.max(0, maxViews - 1)} adicionais).`)
      }
      const seen = new Set()
      for (const rawView of rawViews) {
        const viewType = rawView?.viewType
        if (typeof viewType !== 'string' || !allowedViews.includes(viewType)) {
          pushError('input.views', `Vista '${String(viewType)}' não suportada. Vistas permitidas: ${allowedViews.join(', ')}.`)
          continue
        }
        if (viewType === 'front') {
          pushError('input.views', 'A vista frontal é a imagem principal; não a repita nas vistas adicionais.')
          continue
        }
        if (seen.has(viewType)) {
          pushError('input.views', `Vista '${viewType}' repetida: cada vista só pode ter uma imagem.`)
          continue
        }
        seen.add(viewType)
        try {
          const viewLimits = { ...limits, formats: multiViewFormats }
          const view = normalizeImageInput(rawView, viewLimits, `Vista '${viewType}'`)
          views.push({ viewType, ...view })
        } catch (error) {
          if (error instanceof ImageValidationError) pushError('input.views', error.message)
          else throw error
        }
      }
      const totalBase64Chars = (front?.base64?.length ?? 0) + views.reduce((sum, view) => sum + (view.base64?.length ?? 0), 0)
      const maxMultiBase64Chars = limits.maxMultiBase64Chars ?? catalog.imageLimits?.maxBase64Chars ?? 8388608
      if (totalBase64Chars > maxMultiBase64Chars) {
        pushError('input.views', `O total das imagens em Base64 excede o máximo permitido (${maxMultiBase64Chars} caracteres; enviado ${totalBase64Chars}). Reduza o tamanho das imagens.`)
      }
      if (model.api?.requiresUrlsForMultiView === true) {
        if (front && !front.url) {
          pushError('input.front', 'Neste modelo a multi-vista exige URLs públicas para todas as imagens (a vista frontal não pode ser upload/Base64).')
        }
        for (const view of views) {
          if (!view.url) {
            pushError('input.views', `A vista '${view.viewType}' tem de ser uma URL pública neste modelo (upload/Base64 não é aceite).`)
          }
        }
      }
    }
  }

  // Restrições por modo: parâmetros não aplicáveis são omitidos do payload;
  // valores explicitamente proibidos nesse modo (allowByMode) são erro.
  const activeParameters = []
  const inactiveParameters = []
  for (const key of Object.keys(model.parameters ?? {})) {
    const applicability = parameterApplicability(model, key, { mode, inputKind })
    const def = model.parameters[key]
    if (applicability.applicable) {
      activeParameters.push(key)
      if (applicability.allowedValues && !applicability.allowedValues.includes(options[key])) {
        pushError(`options.${key}`, `${def.label ?? key}: '${options[key]}' não é suportado no modo ${mode} (permitidos: ${applicability.allowedValues.join(', ')}).`)
      }
    } else {
      inactiveParameters.push({ key, reason: applicability.reason })
    }
  }
  for (const rule of model.exclusions ?? []) {
    if (!Array.isArray(rule.modes) || !rule.modes.includes(mode) || !rule.optionSets) continue
    const names = Object.keys(rule.optionSets).filter((key) => key in options)
    if (names.length > 0) {
      warnings.push(`${rule.message} (omitidas do pedido: ${names.join(', ')})`)
    }
  }

  const ok = errors.length === 0
  const normalizedInput = {
    kind: inputKind,
    prompt: inputKind === 'text' || mode === 'Sketch' ? prompt : '',
    front,
    views,
  }
  const estimate = ok ? estimateCost(model, { inputKind, mode, options }) : null
  return {
    ok,
    errors,
    warnings: [...new Set(warnings)],
    model,
    mode,
    inputKind,
    input: normalizedInput,
    options,
    activeParameters,
    inactiveParameters,
    estimate,
    usedOptions: Object.fromEntries(activeParameters.map((key) => [key, options[key]])),
  }
}
