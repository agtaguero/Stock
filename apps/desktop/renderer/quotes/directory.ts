import type { Exchange, StockDirectory, DirectoryEntry } from '@stock/contracts'

export const markets: Record<Exchange, string> = { SH: '沪市', SZ: '深市' }
export type Directories = Partial<Record<Exchange, StockDirectory>>
const fold = (s: string) => s.normalize('NFKC').trim().replace(/\s+/gu, '').toUpperCase()

export function indexNames(directories: Directories) {
  return [directories.SH, directories.SZ].flatMap(
    d =>
      d?.entries.map(entry => ({
        entry,
        name: fold(entry.name),
        code: entry.symbol.slice(0, 6),
        market: entry.symbol.slice(7),
      })) ?? [],
  )
}

export function localMatches(rows: ReturnType<typeof indexNames>, input: string) {
  const query = fold(input)
  if (!query) return rows.map(r => r.entry)
  const parts = /^(?:(SH|SZ))?(\d{1,6})(?:\.(SH|SZ))?$/.exec(query)
  if (parts?.[1] && parts[3]) return []
  const market = parts?.[1] || parts?.[3]
  const exact: DirectoryEntry[] = [],
    prefixes: DirectoryEntry[] = [],
    similar: DirectoryEntry[] = []
  for (const { entry, name, code, market: venue } of rows) {
    if (market && venue !== market) continue
    if (parts?.[2] === code || name === query) exact.push(entry)
    else if ((parts && code.startsWith(parts[2])) || name.startsWith(query)) prefixes.push(entry)
    else if (name.includes(query)) similar.push(entry)
  }
  return [...exact, ...prefixes, ...similar]
}
