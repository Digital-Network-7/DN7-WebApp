import { expect, it } from 'vitest'
import { basisPoints, bytes, rate } from './values'

it('distinguishes unavailable network rates, exact zero, IEC bytes and decimal bits', () => {
  expect(rate()).toBe('—')
  expect(rate('0')).toBe('0 bit/s')
  expect(rate('1200000')).toBe('1.2 Mbit/s')
  expect(bytes('1024')).toBe('1 KiB')
  expect(bytes('8589934592')).toBe('8 GiB')
  expect(bytes('18446744073709551615')).toBe('16 EiB')
  expect(rate('18446744073709551615')).toBe('18.4 Ebit/s')
  expect(basisPoints(1n, '3')).toBe(3333)
  expect(basisPoints(0n, '18446744073709551615')).toBe(0)
  expect(basisPoints(18446744073709551615n, '18446744073709551615')).toBe(10000)
})

it('matches floored history just below a threshold and near the u64 boundary', () => {
  expect(basisPoints(899999n, '1000000')).toBe(8999)
  expect(basisPoints(900000n, '1000000')).toBe(9000)
  expect(basisPoints(18446744073709551614n, '18446744073709551615')).toBe(9999)
})
