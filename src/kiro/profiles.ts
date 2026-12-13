import { KIRO_BUILDER_ID_PROFILE, KIRO_CONSTANTS, kiroIdentityHeaders } from '../constants.js'
import * as logger from '../plugin/logger.js'

const BUILDER_ID_START_URL = 'https://view.awsapps.com/start'
const PROFILE_REGIONS = ['us-east-1', 'eu-central-1'] as const
const PROFILE_ARN =
  /^arn:aws:(codewhisperer|qdeveloper):[a-z0-9-]+:[0-9]{12}:profile\/[A-Za-z0-9_-]+$/

export interface ProfileLookup {
  accessToken: string
  startUrl?: string
  region?: string
}

/**
 * Resolve the CodeWhisperer profile an account uses.
 *
 * Chat on the runtime plane requires a `profileArn`. Builder ID accounts have
 * no profile of their own, so Kiro's own clients use a fixed service profile
 * for them. IAM Identity Center accounts get their profile from
 * `ListAvailableProfiles`, which still lives on the management plane.
 *
 * Returns `undefined` when the lookup fails; the caller can keep going and let
 * the service answer, rather than blocking a request on metadata.
 */
export async function discoverProfileArn(input: ProfileLookup): Promise<string | undefined> {
  const startUrl = input.startUrl?.trim()
  if (!startUrl || startUrl === BUILDER_ID_START_URL) return KIRO_BUILDER_ID_PROFILE

  const preferred = input.region || 'us-east-1'
  const regions = [
    preferred,
    ...PROFILE_REGIONS.filter((r) => r !== preferred)
  ] as readonly string[]

  for (const region of regions) {
    const url = KIRO_CONSTANTS.PROFILE_URL.replace('{{region}}', region)
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${input.accessToken}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'x-amzn-kiro-agent-mode': 'vibe',
          ...kiroIdentityHeaders()
        },
        body: '{}',
        signal: AbortSignal.timeout(15000)
      })

      const body = await res.text()
      if (!res.ok) {
        // A Builder ID token whose start URL is not the well-known one is
        // still a Builder ID account.
        if (res.status === 403 && /Builder ID/i.test(body)) return KIRO_BUILDER_ID_PROFILE
        logger.warn('Kiro profile lookup failed', {
          region,
          status: res.status,
          body: body.slice(0, 500)
        })
        continue
      }

      let data: { profiles?: Array<{ arn?: string }> } = {}
      try {
        data = JSON.parse(body)
      } catch {
        logger.warn('Kiro profile lookup returned invalid JSON', { region })
        continue
      }

      const arn = data.profiles
        ?.map((p) => p.arn)
        .find((value): value is string => !!value && PROFILE_ARN.test(value))
      if (arn) return arn
    } catch (error) {
      logger.warn('Kiro profile lookup failed', {
        region,
        error: error instanceof Error ? error.message : String(error)
      })
    }
  }

  return undefined
}
