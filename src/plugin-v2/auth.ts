import type { IdcAuthMethod } from '../core/auth/idc-auth-method.js'
import type { ManagedAccount } from '../plugin/types.js'
import type {
  FormAnswer,
  FormField,
  KiroAuthMethod,
  OAuthAuthorization,
  OAuthCredential
} from './types.js'

/** AWS region names, including GovCloud and China partitions. */
const REGION_PATTERN = '^[a-z]{2}(-gov)?-[a-z]+-[0-9]+$'
const PROFILE_ARN_PATTERN = '^arn:aws:(codewhisperer|qdeveloper):[a-z0-9-]+:[0-9]{12}:profile/.+$'

const text = (value: FormAnswer[string] | undefined): string | undefined => {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

function credentialFor(methodID: string, account: ManagedAccount): OAuthCredential {
  return {
    type: 'oauth',
    methodID,
    // The sqlite store owns the live tokens and their rotation. OpenCode's
    // credential is the login/availability surface for the provider, so it is
    // mirrored here but marked as having no lifetime (`expires: 0`); otherwise
    // OpenCode would try to refresh a token that this plugin rotates itself.
    refresh: account.refreshToken,
    access: account.accessToken,
    expires: 0,
    metadata: {
      accountID: account.id,
      email: account.email,
      authMethod: account.authMethod,
      region: account.region,
      oidcRegion: account.oidcRegion,
      profileArn: account.profileArn
    }
  }
}

function buildMethods(idc: IdcAuthMethod, config: any): KiroAuthMethod[] {
  const defaultStartUrl = config.idc_start_url as string | undefined
  const defaultRegion = config.idc_region as string | undefined
  const defaultProfileArn = config.idc_profile_arn as string | undefined

  const startUrlField: FormField = {
    type: 'string',
    key: 'start_url',
    title: 'IAM Identity Center Start URL',
    description: defaultStartUrl
      ? `Leave blank to keep the configured URL (${defaultStartUrl}).`
      : 'Leave blank for AWS Builder ID.',
    format: 'uri',
    placeholder: 'https://your-company.awsapps.com/start'
  }

  const regionField: FormField = {
    type: 'string',
    key: 'idc_region',
    title: 'IAM Identity Center region (sso_region)',
    description: defaultRegion
      ? `Leave blank to keep the configured region (${defaultRegion}).`
      : 'Leave blank for us-east-1.',
    pattern: REGION_PATTERN,
    placeholder: 'us-east-1'
  }

  const profileArnField: FormField = {
    type: 'string',
    key: 'profile_arn',
    title: 'Profile ARN',
    description: defaultProfileArn
      ? `Leave blank to keep the configured ARN (${defaultProfileArn}).`
      : 'Required for IAM Identity Center accounts. Leave blank to use the profile selected in kiro-cli, if any.',
    pattern: PROFILE_ARN_PATTERN,
    placeholder: 'arn:aws:codewhisperer:us-east-1:123456789012:profile/XXXXXXXXXX'
  }

  const authorize = async (answer: FormAnswer): Promise<OAuthAuthorization> => {
    const inputs: Record<string, string> = {}
    const startUrl = text(answer.start_url)
    const region = text(answer.idc_region)
    const profileArn = text(answer.profile_arn)
    if (startUrl) inputs.start_url = startUrl
    if (region) inputs.idc_region = region
    if (profileArn) inputs.profile_arn = profileArn

    const result = await idc.authorizeAccount(inputs)

    return {
      url: result.url,
      instructions: result.instructions,
      mode: 'auto',
      callback: result.account.then((account) => credentialFor(methodID, account))
    }
  }

  const methodID = 'idc'

  return [
    {
      id: methodID,
      label: 'AWS Builder ID / IAM Identity Center',
      form: [startUrlField, regionField],
      authorize
    },
    {
      id: 'idc-profile',
      label: 'IAM Identity Center with Profile ARN',
      form: [startUrlField, regionField, profileArnField],
      authorize
    }
  ]
}

export function buildIntegrationMethodRegistrations(
  integrationID: string,
  idc: IdcAuthMethod,
  config: any
): Array<Record<string, unknown>> {
  return buildMethods(idc, config).map((method) => ({
    integrationID,
    method: {
      id: method.id,
      type: 'oauth',
      label: method.label,
      form: method.form
    },
    authorize: method.authorize
  }))
}
