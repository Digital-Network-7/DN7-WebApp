import { expect } from '@playwright/test'
import { fileOrigin } from './workspace-fixture.mjs'

export async function useBrowserDownloads(page) {
  // Exercise the actual browser download manager without a headless OS
  // picker. File-system writer behavior is covered separately in both engines.
  await page.addInitScript(() => {
    Object.defineProperty(globalThis, 'showSaveFilePicker', {
      configurable: true,
      value: undefined,
    })
  })
}

export const button = (page, name) =>
  page.getByRole('button', { name, exact: typeof name === 'string' }).first()
export const click = (page, name) => button(page, name).click()
export async function deliver(page, name, expected) {
  await click(page, '下载 ' + name)
  await expect(page.getByText('等待保存', { exact: true })).toBeVisible({ timeout: 15000 })
  const pending = page.waitForEvent('download')
  await click(page, '保存到本机')
  const local = await pending
  const parts = []
  for await (const part of await local.createReadStream()) parts.push(part)
  if (!Buffer.concat(parts).equals(expected))
    throw Error('Downloaded bytes do not match the test data')
  await click(page, '移除任务 ' + name)
  await click(page, /SFTP OpenSSH PTY/)
}

export async function send(page, name, buffer) {
  await page
    .locator('input[type=file]')
    .setInputFiles({ name, mimeType: 'application/octet-stream', buffer })
  await expect(page.getByLabel('远端文件名')).toHaveValue(name)
  await click(page, '确认上传')
  return page.getByRole('article', { name }).first()
}
export async function refresh(page) {
  const response = page.waitForResponse(
    (r) => r.url().startsWith(fileOrigin + '/transfer/v1/list/') && r.request().method() === 'GET',
  )
  await click(page, '刷新目录')
  expect((await response).status()).toBe(200)
}
export async function roundTrip(page, name, buffer) {
  const job = await send(page, name, buffer)
  await expect(job.getByRole('status')).toHaveText('已完成', { timeout: 25000 })
  await click(page, /SFTP OpenSSH PTY/)
  await refresh(page)
  await deliver(page, name, buffer)
}
