/** Naming helpers shared by Studio pages. */

/** A free three-letter record-ID prefix for a label: Shop visit → SHO. */
export function prefixFor(label: string, taken: string[]): string {
  const letters = label.toUpperCase().replace(/[^A-Z]/g, '')
  const tries = [letters.slice(0, 3), (letters[0] ?? 'X') + letters.replace(/[AEIOU]/g, '').slice(1, 3), letters.slice(0, 2) + (letters.at(-1) ?? 'X')]
  for (const t of tries) if (t.length === 3 && !taken.includes(t)) return t
  for (let i = 0; i < 26; i++) {
    const t = `${(letters.slice(0, 2) + 'XX').slice(0, 2)}${String.fromCharCode(65 + i)}`
    if (!taken.includes(t)) return t
  }
  return 'OBJ'
}

/** Replace a word everywhere it stands alone, keeping a leading capital: borrower → customer, Borrower → Customer. */
export function renameWord(text: string, find: string, repl: string): string {
  if (!find.trim()) return text
  const esc = find.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return text.replace(new RegExp(`\\b${esc}\\b`, 'gi'), (m) => (m[0] === m[0].toUpperCase() && m[0] !== m[0].toLowerCase() ? repl.charAt(0).toUpperCase() + repl.slice(1) : repl.charAt(0).toLowerCase() + repl.slice(1)))
}
