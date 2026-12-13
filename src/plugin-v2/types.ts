/**
 * Structural contract between the Kiro plugin and the OpenCode V2 plugin host.
 *
 * The host provides `@opencode/plugin` at runtime, but importing it would make
 * the built plugin depend on the host's module graph. Everything below is a
 * plain-data mirror of the public V2 shapes, so `dist/` has no runtime import
 * of the host package: only `import type` is used, which TypeScript erases.
 */

export type FormAnswer = Readonly<Record<string, string | number | boolean | ReadonlyArray<string>>>

export interface FormOption {
  value: string
  label: string
  description?: string
}

export interface StringFormField {
  type: 'string'
  key: string
  title?: string
  description?: string
  required?: boolean
  hidden?: boolean
  format?: 'email' | 'uri' | 'date' | 'date-time'
  minLength?: number
  maxLength?: number
  pattern?: string
  placeholder?: string
  default?: string
  options?: ReadonlyArray<FormOption>
  custom?: boolean
}

export type FormField = StringFormField

/** A credential as the V2 integration store persists it. */
export interface OAuthCredential {
  type: 'oauth'
  methodID: string
  refresh: string
  access: string
  expires: number
  metadata?: Record<string, unknown>
}

/** What a V2 OAuth method returns when the user starts a login. */
export interface OAuthAuthorization {
  url: string
  instructions: string
  expiresAt?: number
  mode: 'auto'
  callback: Promise<OAuthCredential>
}

/** One interactive login method contributed to the `kiro` integration. */
export interface KiroAuthMethod {
  id: string
  label: string
  form: ReadonlyArray<FormField>
  authorize(answer: FormAnswer): Promise<OAuthAuthorization>
}
