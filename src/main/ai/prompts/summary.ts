/** Fixed prompts for the neutral summary the local model writes before private text may go to Claude (BR-02). */

const BASE = [
  'You write a neutral summary of private text so that it can be shared with an outside assistant.',
  'Rules: summarise general patterns and themes only. No names of people, places, companies or courses.',
  'No quotes and no copied phrases. No e-mail addresses, phone numbers, links or other personal details.',
  'Write at most 80 words, in plain sentences, in your own words. Output only the summary.',
]

const STRICT = [
  'Your previous summary repeated wording from the text. Try again, more abstract.',
  'Do not reuse any phrase of three or more consecutive words from the text. Use no numbers and no dates.',
  'Describe only the broad kind of content and the overall tone, in at most 50 words.',
]

export function neutralSummaryPrompt(privateText: string, strict: boolean): string {
  const rules = strict ? [...BASE, ...STRICT] : BASE
  return `${rules.join('\n')}\n\n<text>\n${privateText}\n</text>\n\nNeutral summary:`
}
