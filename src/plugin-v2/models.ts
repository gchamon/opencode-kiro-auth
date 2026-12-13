import { buildModelRegistry } from '../plugin/model-registry.js'
import type { KiroModelInfo } from './model-types.js'

interface LegacyModelEntry {
  name: string
  limit: { context: number; output: number }
  modalities: { input: string[]; output: string[] }
  reasoning?: boolean
  interleaved?: { field: string }
  variants?: Record<string, Record<string, unknown>>
}

/**
 * Convert the V1 model registry (a plain `Record<id, modelConfig>` for the
 * OpenCode V1 config format) into the V2 model records the provider editor
 * expects.
 *
 * V1 spelled reasoning with `reasoning: true` plus
 * `interleaved.field: "reasoning_content"`; V2 spells the same thing as
 * `compatibility.reasoningField`. V1 variants were an object keyed by variant
 * name with an overlay; V2 variants are an array with an `id` and the same
 * overlay. OpenCode merges `variant.body` into the outgoing request body, which
 * is where this plugin reads `thinkingConfig.thinkingBudget` from.
 */
export function buildModelInfos(providerID: string): KiroModelInfo[] {
  const registry = buildModelRegistry() as Record<string, LegacyModelEntry>

  return Object.entries(registry).map(([modelID, entry]) => {
    const variants = Object.entries(entry.variants ?? {}).map(([id, body]) => ({ id, body }))

    const info: KiroModelInfo = {
      id: modelID,
      modelID,
      providerID,
      name: entry.name,
      capabilities: {
        tools: true,
        input: [...entry.modalities.input],
        output: [...entry.modalities.output]
      },
      variants,
      time: { released: 0 },
      cost: [],
      status: 'active',
      enabled: true,
      limit: {
        context: entry.limit.context,
        output: entry.limit.output
      }
    }

    if (entry.reasoning) {
      info.compatibility = {
        reasoningField: entry.interleaved?.field ?? 'reasoning_content'
      }
    }

    return info
  })
}
