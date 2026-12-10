import type { Provider } from './AiLayer'

/** Provider cannot be reached right now: the task is queued and retried (FR-AI-08). Message is calm and content-free. */
export class ProviderUnavailableError extends Error {
  constructor(
    message: string,
    readonly provider: Provider,
    /** 'limit': the provider's usage limit is reached (the layer may then use the fallback). */
    readonly reason?: 'limit',
  ) {
    super(message)
    this.name = 'ProviderUnavailableError'
  }
}

/** Terminal provider failure. `code` is logged; `message` is shown. Neither may contain prompt or output text. */
export class ProviderError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message)
    this.name = 'ProviderError'
  }
}

/** The privacy gate refused to release a request to Claude (BR-02). Never retried, never falls back to raw text. */
export class PrivacyError extends Error {
  constructor(message = 'privacy: summary rejected') {
    super(message)
    this.name = 'PrivacyError'
  }
}
