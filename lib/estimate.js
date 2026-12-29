/**
 * Estimativa local de custo a partir de config/models.json.
 *
 * Módulo puro (sem node:*) partilhado pelo host e pela UI empacotada:
 * qualquer alteração às regras faz-se apenas no catálogo JSON.
 *
 * A Tencent não expõe cotação em tempo real por modelo/opção; o resultado é
 * SEMPRE uma estimativa e nunca deve ser apresentado como preço oficial.
 */

function matchesCondition(when, { inputKind, mode, options }) {
  if (!when || typeof when !== 'object') return true
  if (Array.isArray(when.modes) && !when.modes.includes(mode)) return false
  if (when.mode && when.mode !== mode) return false
  if (Array.isArray(when.inputs) && !when.inputs.includes(inputKind)) return false
  if (when.input && when.input !== inputKind) return false
  if (when.option) {
    const value = options?.[when.option]
    if (Object.prototype.hasOwnProperty.call(when, 'equals') && value !== when.equals) return false
    if (Object.prototype.hasOwnProperty.call(when, 'greaterThan')) {
      if (typeof value !== 'number' || !(value > when.greaterThan)) return false
    }
    if (Object.prototype.hasOwnProperty.call(when, 'truthy') && Boolean(value) !== Boolean(when.truthy)) return false
  }
  return true
}

/** Um acréscimo ligado a uma opção só conta se a opção for aplicável ao modo/entrada. */
function optionApplicable(model, when, selection) {
  if (!when || typeof when !== 'object' || !when.option) return true
  const def = model?.parameters?.[when.option]
  if (!def) return false
  if (Array.isArray(def.modes) && !def.modes.includes(selection.mode)) return false
  if (Array.isArray(def.inputs) && !def.inputs.includes(selection.inputKind)) return false
  return true
}

/**
 * @param {object} model entrada do catálogo
 * @param {{ inputKind: string, mode: string, options: Record<string, unknown> }} selection
 */
export function estimateCost(model, selection) {
  const pricing = model?.pricing ?? {}
  const disclaimer = 'Estimativa local baseada em config/models.json; não é uma cotação oficial da Tencent.'
  if (pricing.currency !== 'credits') {
    return {
      estimated: true,
      currency: pricing.currency ?? 'USD',
      unit: pricing.unit ?? null,
      rate: pricing.usdPerMillionTokens ?? null,
      estimate: null,
      min: pricing.min ?? null,
      max: pricing.max ?? null,
      base: null,
      breakdown: [],
      updatedAt: pricing.updatedAt ?? null,
      source: pricing.source ?? null,
      disclaimer: pricing.unit === 'usd_per_million_tokens'
        ? `Tarifa por tokens (estimativa): ${pricing.usdPerMillionTokens ?? '?'} USD por milhão de tokens; o custo final depende dos tokens consumidos.`
        : disclaimer,
    }
  }
  const { inputKind, mode, options } = selection
  const base = pricing.baseByMode?.[mode] ?? pricing.base ?? pricing.min ?? 0
  const breakdown = [{ id: 'base', credits: base, reason: `Base do modo ${mode}` }]
  let total = base
  for (const addon of pricing.addons ?? []) {
    if (!optionApplicable(model, addon.when, { inputKind, mode, options })) continue
    if (!matchesCondition(addon.when, { inputKind, mode, options })) continue
    const credits = Number(addon.credits) || 0
    total += credits
    breakdown.push({ id: addon.id ?? 'addon', credits, reason: addon.label ?? addon.id ?? 'opção' })
  }
  const min = typeof pricing.min === 'number' ? pricing.min : total
  const max = typeof pricing.max === 'number' ? pricing.max : total
  const estimate = Math.min(max, Math.max(min, total))
  if (estimate !== total) {
    breakdown.push({ id: 'clamp', credits: estimate - total, reason: `Limitado ao intervalo [${min}, ${max}]` })
  }
  return {
    estimated: true,
    currency: 'credits',
    unit: 'credits',
    rate: null,
    estimate,
    min,
    max,
    base,
    breakdown,
    updatedAt: pricing.updatedAt ?? null,
    source: pricing.source ?? null,
    disclaimer,
  }
}

export function formatEstimate(estimate) {
  if (!estimate) return '—'
  if (estimate.currency === 'credits') {
    return `${estimate.estimate} créditos (${estimate.min}–${estimate.max})`
  }
  if (estimate.unit === 'usd_per_million_tokens') {
    return `US$ ${estimate.rate} / milhão de tokens`
  }
  return `${estimate.estimate ?? estimate.min} ${estimate.currency}`
}
