/** `#umberto/quiz` */
export const QUIZ_HASH = 'umberto/quiz'

export function isQuizHash(hash: string): boolean {
  return /^#?\/?umberto\/quiz(?:[/?]|$)/.test(hash)
}
