export function size(value: bigint) {
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB', 'EiB']
  let base = 1n
  let index = 0
  while (value >= base * 1024n && index < units.length - 1) {
    base *= 1024n
    index++
  }
  const part = ((value * 10n) / base) % 10n
  return String(value / base) + (part ? '.' + part : '') + ' ' + units[index]
}
