/** Emilio (FR-EMI-*): shared types. Mail bodies exist only in memory, never in these stored shapes (FR-EMI-10). */

export type MailAccountId = 'gmail' | 'sogo'

export interface MailAccount {
  id: MailAccountId
  host: string
  port: number
  user: string
  /** The account's own address (mail-to-self, FR-AL-44). Defaults to `user` when that looks like an address. */
  address?: string
}

export const DEFAULT_MAIL_ACCOUNTS: Record<MailAccountId, MailAccount> = {
  gmail: { id: 'gmail', host: 'imap.gmail.com', port: 993, user: '' },
  // IR-03: confirm the SOGo IMAP host at first login.
  sogo: { id: 'sogo', host: 'mail.technikum-wien.at', port: 993, user: '' },
}

export const mailPasswordKey = (id: MailAccountId): string => `mail.${id}.password`

/** A fetched mail. `text` is at most the first 8 kB of the body and is never persisted. */
export interface RawMail {
  uid: number
  messageId: string
  fromName: string
  fromAddress: string
  subject: string
  /** ISO 8601 (UTC). */
  date: string
  text: string
}

/** The small slice of imapflow this module uses; tests inject a fake. */
export interface ImapEnvelopeAddress {
  name?: string
  address?: string
}
export interface ImapMessage {
  uid: number
  envelope?: { messageId?: string; subject?: string; date?: Date | string; from?: ImapEnvelopeAddress[] }
  bodyParts?: Map<string, Buffer>
}
export interface ImapClientLike {
  connect(): Promise<void>
  getMailboxLock(path: string, options: { readOnly: boolean }): Promise<{ release(): void }>
  fetch(
    range: string,
    query: { uid: true; envelope: true; bodyParts: { key: string; maxLength: number }[] },
    options: { uid: true },
  ): AsyncIterable<ImapMessage>
  logout(): Promise<void>
}
export interface ImapConnectionConfig {
  host: string
  port: number
  user: string
  password: string
}
export type ImapFactory = (config: ImapConnectionConfig) => ImapClientLike

export type Importance = 'important' | 'normal' | 'low'
export type MailKind = 'plain' | 'reservation' | 'timetable-change' | 'deadline' | 'command'

export interface Reservation {
  title: string
  start: string
  end?: string
  location?: string
  provider?: string
  cancels?: boolean
}
export interface TimetableChange {
  title?: string
  description?: string
  start?: string
  end?: string
  location?: string
  cancels?: boolean
}
export interface MailDeadline {
  title: string
  date: string
  time?: string
}

export interface MailAnalysis {
  summary: string
  importance: Importance
  why?: string
  kind: MailKind
  reservation?: Reservation
  timetableChange?: TimetableChange
  deadline?: MailDeadline
}

export interface MailRules {
  alwaysImportant: string[]
  neverImportant: string[]
}
