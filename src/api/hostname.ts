import tr46 from 'tr46'

// A browser URL parser alone can accept invalid A-labels. Keep V1 name
// validation independent of the runtime's ICU version.
export function dnsName(name: string, profile: 'inventory' | 'transfer' = 'transfer') {
  if (name.length > 253 || !/^[a-z0-9.-]+$/.test(name) || name.endsWith('.')) return false
  if (/^(?:[0-9]+|0x[0-9a-f]*)$/.test(name.split('.').at(-1)!)) return false
  // Server's inventory permits a third/fourth character double hyphen.
  // The independent Transfer V1 origin profile applies strict IDNA hyphens.
  if (name.split('.').some((label) => label.startsWith('-') || label.endsWith('-'))) return false
  return (
    tr46.toASCII(name, {
      useSTD3ASCIIRules: true,
      checkHyphens: profile === 'transfer',
      checkBidi: true,
      checkJoiners: true,
      verifyDNSLength: true,
    }) === name
  )
}
