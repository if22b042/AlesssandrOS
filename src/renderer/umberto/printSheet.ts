/** Marks the page for the print CSS, prints, and clears the mark when the dialog closes. */
export function printSheet(): void {
  document.body.classList.add('printing-sheet')
  window.addEventListener('afterprint', () => document.body.classList.remove('printing-sheet'), { once: true })
  window.print()
}
