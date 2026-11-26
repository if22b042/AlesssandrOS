import { ImapFlow } from 'imapflow'
import { MAX_BODY_CHARS } from './prompt'
import type { ImapClientLike, ImapConnectionConfig, ImapFactory, ImapMessage, MailAccount, RawMail } from './types'

/** Real imapflow client behind the injectable seam. */
export const createImapflowClient: ImapFactory = (config: ImapConnectionConfig) =>
  new ImapFlow({
    host: config.host,
    port: config.port,
    secure: true,
    auth: { user: config.user, pass: config.password },
    logger: false,
  }) as unknown as ImapClientLike

const MAX_MESSAGES = 200
const BODY_BYTES = 8192

export interface FetchNewOptions {
  password: string
  imap: ImapFactory
  /** Cap for a first run on a large inbox; the newest messages are kept. */
  maxMessages?: number
}

function toText(raw: Buffer | undefined): string {
  if (!raw) return ''
  let text = raw.toString('utf8')
  if (/<\/?(html|body|div|p|br|table)\b/i.test(text)) {
    text = text
      .replace(/<(style|script)[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/g, ' ')
  }
  return text.replace(/\s+/g, ' ').trim().slice(0, MAX_BODY_CHARS)
}

function toRawMail(msg: ImapMessage): RawMail {
  const env = msg.envelope ?? {}
  const from = env.from?.[0]
  const date = env.date instanceof Date ? env.date : new Date(env.date ?? Date.now())
  return {
    uid: msg.uid,
    // A mail without a Message-ID still gets a stable key (UIDs are stable within a mailbox).
    messageId: env.messageId || `uid-${msg.uid}`,
    fromName: from?.name ?? '',
    fromAddress: (from?.address ?? '').toLowerCase(),
    subject: env.subject ?? '',
    date: (Number.isNaN(date.getTime()) ? new Date() : date).toISOString(),
    text: toText(msg.bodyParts?.get('text')),
  }
}

/**
 * Read-only fetch of INBOX mail with UID > sinceUid (FR-EMI-02): the mailbox is opened read-only (EXAMINE) and the
 * body is fetched as a PEEK part of at most 8 kB, so \Seen is never set. Nothing is deleted, flagged or sent.
 */
export async function fetchNew(account: MailAccount, sinceUid: number, options: FetchNewOptions): Promise<RawMail[]> {
  const client = options.imap({ host: account.host, port: account.port, user: account.user, password: options.password })
  await client.connect()
  try {
    const lock = await client.getMailboxLock('INBOX', { readOnly: true })
    try {
      const mails: RawMail[] = []
      const query = { uid: true, envelope: true, bodyParts: [{ key: 'text', maxLength: BODY_BYTES }] } as const
      for await (const msg of client.fetch(`${sinceUid + 1}:*`, { ...query, bodyParts: [...query.bodyParts] }, { uid: true })) {
        // IMAP returns the last message for "n:*" even when its UID is lower than n.
        if (msg.uid <= sinceUid) continue
        mails.push(toRawMail(msg))
      }
      mails.sort((a, b) => b.uid - a.uid)
      return mails.slice(0, options.maxMessages ?? MAX_MESSAGES).sort((a, b) => a.uid - b.uid)
    } finally {
      lock.release()
    }
  } finally {
    await client.logout().catch(() => undefined)
  }
}
