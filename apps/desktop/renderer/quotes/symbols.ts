import { aShareSymbol } from '@stock/contracts'

// Offline shortcuts only, not a directory or an upstream name/market-status field.
export const examples: Record<string, string> = {
  '600000.SH': '浦发银行',
  '000001.SZ': '平安银行',
  '600519.SH': '贵州茅台',
  '300750.SZ': '宁德时代',
}

export const lookup = (input: string) =>
  aShareSymbol(input) ?? Object.keys(examples).find(key => examples[key] === input.trim())

const pinsKey = 'guanchao.online.pins.v1'
export const maxPins = 12

export function loadPins(): string[] {
  try {
    const pins: unknown = JSON.parse(localStorage.getItem(pinsKey) ?? '[]')
    if (Array.isArray(pins)) {
      return [...new Set(pins.filter(s => typeof s === 'string' && aShareSymbol(s) === s))].slice(
        0,
        maxPins,
      )
    }
  } catch {
    /* Optional, local-only shortcuts. */
  }
  return []
}

export function savePins(pins: string[]) {
  try {
    if (pins.length) localStorage.setItem(pinsKey, JSON.stringify(pins))
    else localStorage.removeItem(pinsKey)
    return true
  } catch {
    return false
  }
}
