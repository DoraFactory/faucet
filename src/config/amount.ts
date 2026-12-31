// Convert without floating point arithmetic or rounding.
export function atomic(input: string, decimals: number): bigint {
  if (!/^(0|[1-9]\d*)(\.\d+)?$/.test(input) || input.length > 80) throw Error('Invalid amount')
  const [whole, fraction = ''] = input.split('.')
  if (fraction.length > decimals) throw Error('Excess precision')
  const units = BigInt(whole + fraction.padEnd(decimals, '0'))
  if (units < 1n || units >= 2n ** 256n) throw Error('Amount out of range')
  return units
}

export function display(units: bigint, decimals: number): string {
  if (!decimals) return units.toString()
  const raw = units.toString().padStart(decimals + 1, '0')
  const fraction = raw.slice(-decimals).replace(/0+$/, '')
  return raw.slice(0, -decimals) + (fraction ? '.' + fraction : '')
}
