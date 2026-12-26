// Never round a u64 via Number before selecting the unit or computing a ratio.
function quantity(value: bigint, base: bigint, units: string[]) {
  let divisor = 1n,
    index = 0
  while (value >= divisor * base && index < units.length - 1) {
    divisor *= base
    index++
  }
  const tenths = (value * 10n + divisor / 2n) / divisor
  return String(Number(tenths) / 10) + ' ' + units[index]
}
export function bytes(value: string | bigint) {
  return quantity(BigInt(value), 1024n, ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB', 'EiB'])
}
export function rate(value?: string) {
  return value === undefined
    ? '—'
    : quantity(BigInt(value), 1000n, [
        'bit/s',
        'kbit/s',
        'Mbit/s',
        'Gbit/s',
        'Tbit/s',
        'Pbit/s',
        'Ebit/s',
      ])
}
export function basisPoints(used: bigint, total: string) {
  const size = BigInt(total)
  // Match the Agent history and alert threshold, including values just below it.
  return Number((used * 10_000n) / size)
}
