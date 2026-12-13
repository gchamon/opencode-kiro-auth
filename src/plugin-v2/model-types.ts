/**
 * Plain-data mirrors of the V2 provider and model shapes.
 *
 * Kept separate from `@opencode/plugin` so the compiled plugin has no runtime
 * dependency on the host package. The arrays are passed to
 * `ctx.provider.transform(...)` and are structurally compatible with the host.
 */

export interface KiroProviderInfo {
  id: string
  name: string
  activation: 'auto' | 'enabled' | 'disabled'
  package: string
  integrationID?: string
  settings?: Record<string, unknown>
  headers?: Record<string, string>
  body?: Record<string, unknown>
}

export interface KiroModelVariant {
  id: string
  settings?: Record<string, unknown>
  headers?: Record<string, string>
  body?: Record<string, unknown>
}

export interface KiroModelInfo {
  id: string
  modelID: string
  providerID: string
  name: string
  capabilities: {
    tools: boolean
    input: string[]
    output: string[]
  }
  compatibility?: {
    reasoningField?: string
    requireReasoning?: boolean
  }
  variants: KiroModelVariant[]
  time: { released: number }
  cost: unknown[]
  status: 'alpha' | 'beta' | 'deprecated' | 'active'
  enabled: boolean
  limit: {
    context: number
    input?: number
    output: number
  }
}
