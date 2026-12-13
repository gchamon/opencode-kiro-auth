import type { Plugin } from '@opencode/plugin'
import { KIRO_CONSTANTS } from './constants.js'
import { AuthHandler } from './core/auth/auth-handler.js'
import { IdcAuthMethod } from './core/auth/idc-auth-method.js'
import { RequestHandler } from './core/request/request-handler.js'
import { AccountCache } from './infrastructure/database/account-cache.js'
import { AccountRepository } from './infrastructure/database/account-repository.js'
import { buildIntegrationMethodRegistrations } from './plugin-v2/auth.js'
import { buildModelInfos } from './plugin-v2/models.js'
import { AccountManager } from './plugin/accounts.js'
import { loadConfig } from './plugin/config/index.js'
import * as logger from './plugin/logger.js'
import { formatWebSearchResults, kiroWebSearch } from './plugin/web-search.js'

type ToastFunction = (message: string, variant: 'info' | 'warning' | 'success' | 'error') => void

const KIRO_PROVIDER_ID = 'kiro'

/**
 * Register Kiro's server-side web search as a custom tool, when enabled and the
 * current account is Pro (has a profileArn). Returns nothing otherwise so the
 * tool is not advertised to the model on free accounts.
 *
 * The description is adapted from Kiro's own web_search tool spec so the model
 * gets the same guidance on when to search and how to attribute results.
 */
const WEB_SEARCH_DESCRIPTION = `Search the web using Kiro's built-in search engine. Returns titles, URLs, snippets, domains, and publish dates for a query. Billed as Kiro credits.

## When to Use
- The user asks for current or up-to-date information (pricing, versions, release notes, recent events, library APIs).
- Verifying facts that may have changed recently, or details likely newer than the model's training data.
- Looking up specifics of a library, framework, or tool that can't be reliably inferred from the codebase or context.

## When NOT to Use
- Basic concepts, historical facts, or well-established programming syntax the model already knows.
- Anything answerable from the current repository, files, or conversation. Search the codebase first.

## Query Tips
- Keep queries focused; the query MUST be 200 characters or fewer (longer queries are rejected).
- Rephrase the user's request into effective keywords. Run multiple focused searches for complex questions rather than one broad query.
- The snippets often contain enough to answer directly; only fetch a full page (via a separate fetch tool) when you need more detail.

## Using Results & Attribution
- Prioritize the most recently published, authoritative sources (prefer official docs over blogs; use the domain to judge authority).
- ALWAYS cite sources with inline links in the format [description](url).
- Paraphrase and summarize; do not reproduce more than ~30 consecutive words verbatim from any single source. Preserve factual accuracy while condensing.`

const WEB_SEARCH_INPUT = {
  type: 'object',
  properties: {
    query: {
      type: 'string',
      description: 'The search query. Must be 200 characters or fewer.'
    }
  },
  required: ['query'],
  additionalProperties: false
} as const

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/**
 * V2 setup entrypoint.
 *
 * OpenCode calls this once after loading the plugin module and owns the
 * returned cleanup. Registrations made through the context domains are scoped
 * to the plugin, so the port only has to tear down its own background work.
 */
export const createKiroPlugin = (id: string) => async (ctx: Plugin.Context) => {
  const directory = ctx.location.directory
  const config = loadConfig(directory)

  // V2 has no TUI toast API on the plugin context. Keep the same messages and
  // severities in the plugin log so request/account diagnostics are not lost.
  const showToast: ToastFunction = (message, variant) => {
    logger.log(`[${variant}] ${message}`)
  }

  const cache = new AccountCache(60000)
  const repository = new AccountRepository(cache)

  const authHandler = new AuthHandler(config, repository)
  const accountManager = await AccountManager.loadFromDisk(config.account_selection_strategy)
  authHandler.setAccountManager(accountManager)

  const requestHandler = new RequestHandler(accountManager, config, repository)
  const idcMethod = new IdcAuthMethod(config, repository, accountManager)
  const baseURL = KIRO_CONSTANTS.BASE_URL.replace('/generateAssistantResponse', '').replace(
    '{{region}}',
    config.default_region || 'us-east-1'
  )

  // Import accounts from kiro-cli and refresh usage in the background. Nothing
  // in the request path should wait for either.
  void authHandler.initialize(showToast).catch((error) => {
    logger.warn('Kiro auth initialization failed', {
      error: error instanceof Error ? error.message : String(error)
    })
  })

  const models = buildModelInfos(id)

  await ctx.provider.transform((provider) => {
    provider.add({
      info: {
        id,
        name: 'Kiro',
        // Always available: authentication is optional until the first request,
        // and the sqlite account store decides which account serves it.
        activation: 'enabled',
        package: '@opencode/ai/providers/openai-compatible',
        integrationID: id,
        settings: {
          baseURL,
          provider: id,
          apiKey: ''
        }
      } as any,
      models: models as any
    })
  })

  const methods = buildIntegrationMethodRegistrations(id, idcMethod, config)
  await ctx.integration.transform((integration) => {
    integration.update(id, (ref) => {
      ref.name = 'Kiro'
    })
    for (const method of methods) integration.method.update(method as any)
  })

  await ctx.session.hook(
    'http.request',
    async (event) => {
      const request = event.request
      if (
        !/^(https?:\/\/)?(q\.[a-z0-9-]+\.amazonaws\.com|runtime\.[a-z0-9-]+\.kiro\.dev)/.test(
          request.url
        )
      )
        return

      const body = await request.text()
      const response = await requestHandler.handle(
        request.url,
        {
          method: request.method,
          headers: Object.fromEntries(request.headers as any),
          ...(body ? { body } : {})
        },
        showToast
      )
      event.response = response
    },
    { providerID: id }
  )

  // OpenCode refreshes stored OAuth credentials on demand. The plugin's sqlite
  // store rotates tokens itself, but a deliberately expired session still needs
  // the device-code flow, so expose it to the request handler's reauth path.
  requestHandler.setReauthHandler(async (toast) => {
    try {
      const connect = await ctx.integration.oauth.connect({
        integrationID: id,
        methodID: 'idc'
      })
      const attempt = connect.data
      toast(`Kiro sign-in required: ${attempt.url}`, 'warning')

      const deadline = attempt.time?.expires ?? Date.now() + 5 * 60 * 1000
      while (Date.now() < deadline) {
        await sleep(2000)
        const status = await ctx.integration.oauth.status({
          integrationID: id,
          attemptID: attempt.attemptID
        })
        switch (status.data.status) {
          case 'complete':
            return true
          case 'failed':
            logger.warn('Kiro re-authentication failed', { message: status.data.message })
            return false
          case 'expired':
            return false
          case 'pending':
            break
        }
      }

      await ctx.integration.oauth
        .cancel({ integrationID: id, attemptID: attempt.attemptID })
        .catch(() => {})
      return false
    } catch (error) {
      logger.error(
        'Kiro re-authentication failed',
        error instanceof Error ? error : new Error(String(error))
      )
      return false
    }
  })

  if (config.web_search_enabled) {
    const account = accountManager.getCurrentOrNext()
    if (account?.profileArn) {
      await ctx.tool.transform((tool) => {
        tool.add({
          name: 'kiro_web_search',
          description: WEB_SEARCH_DESCRIPTION,
          input: WEB_SEARCH_INPUT as any,
          execute: async (args: { query: string }) => {
            try {
              const results = await kiroWebSearch(accountManager, args.query)
              return { content: formatWebSearchResults(results) }
            } catch (error) {
              return {
                content: `Web search failed: ${error instanceof Error ? error.message : String(error)}`
              }
            }
          }
        } as any)
      })
    }
  }
}

export const kiroPlugin = {
  id: KIRO_PROVIDER_ID,
  setup: createKiroPlugin(KIRO_PROVIDER_ID)
} satisfies Plugin.Plugin
