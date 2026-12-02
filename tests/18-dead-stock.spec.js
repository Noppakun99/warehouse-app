import { test, expect } from '@playwright/test'
import { login } from './helpers/auth.js'
import { STAFF_CREDS } from './fixtures.js'

// หน้ายาไม่เคลื่อนไหว (docs/features/dead-stock.md) — อ่านอย่างเดียว ไม่มีปุ่มเขียนข้อมูล
// ไม่ fix จำนวนรายการ (เปลี่ยนทุกเดือน) — ตรวจว่าตัวเลขบนชิปแถบสรุป = จำนวนแถวที่แสดง (Rule #6)
// หน้าตาใหม่ 01/12/2569 (mockups/dead-stock.html): แถบสรุป 4 ชิปกดกรอง · กดแถว = หน้ารายละเอียดยา
test.describe.configure({ timeout: 90_000 })

async function openFromMenu(page) {
  await login(page, ...STAFF_CREDS)
  const menuBtn = page.getByRole('button', { name: 'เปิดเมนู' })
  if (await menuBtn.isVisible().catch(() => false)) await menuBtn.click()
  await page.getByRole('button', { name: 'ยาไม่เคลื่อนไหว', exact: true }).locator('visible=true').first().click()
  await expect(page.getByRole('group', { name: 'ช่วงเวลาที่ไม่มีเบิก' })).toBeVisible({ timeout: 60_000 })
}

const chip = (page, key) => page.getByTestId(`dead-chip-${key}`)
const chipCount = async (page, key) => Number(await chip(page, key).getByTestId('chip-count').innerText())
const rows = (page) => page.getByTestId('dead-row')

test('staff เปิดจากเมนู: ชิปแถบสรุป = จำนวนแถว · กดแถวเข้าหน้ารายละเอียดแล้วกลับได้', async ({ page }) => {
  await openFromMenu(page)
  const nReport = await chipCount(page, 'report')
  const nWatch = await chipCount(page, 'watch')
  const nPtc = await chipCount(page, 'ptc')
  expect(await chipCount(page, 'all')).toBe(nReport + nWatch)
  expect(nPtc).toBeLessThanOrEqual(nReport)

  await expect(chip(page, 'report')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByText(`แสดง ${nReport} รายการ`, { exact: false })).toBeVisible()
  await expect(rows(page)).toHaveCount(nReport)

  await chip(page, 'ptc').click()
  await expect(rows(page)).toHaveCount(nPtc)

  await chip(page, 'watch').click()
  await expect(rows(page)).toHaveCount(nWatch)

  if (nWatch > 0) {
    await rows(page).first().click()
    await expect(page.getByText('หน่วยงานที่เคยเบิกใช้')).toBeVisible()
    await expect(page.getByText(/^\d+ lot$/).first()).toBeVisible()
    await expect(page.getByRole('button', { name: 'เปิดบัตรยา' })).toBeVisible()
    await page.getByRole('button', { name: 'รายการยาไม่เคลื่อนไหว' }).click()
    await expect(rows(page)).toHaveCount(nWatch)
    await expect(chip(page, 'watch')).toHaveAttribute('aria-pressed', 'true')
  }
})

// แบบ ข (26/11/2569): ชิปมูลค่าแยกตามชนิดยา — ผลรวมชิป = จำนวนในชิปแถบที่เลือก · กดชิป = แถวเท่าตัวเลขบนชิป (Rule #6)
test('ชิปชนิดยา: รวมเท่าชิปแถบ · กดแล้วกรองเหลือเท่าตัวเลขบนชิป', async ({ page }) => {
  await openFromMenu(page)
  await chip(page, 'all').click()
  const nAll = await chipCount(page, 'all')
  const chips = page.getByRole('group', { name: 'กรองตามชนิดยา' }).getByRole('button')
  test.skip(await chips.count() === 0, 'มีชนิดยาเดียว — ไม่แสดงชิป')
  const chipN = async (i) => Number((await chips.nth(i).innerText()).match(/(\d+) รายการ/)[1])
  expect(await chipN(0)).toBe(nAll)
  let sum = 0
  for (let i = 1; i < await chips.count(); i++) sum += await chipN(i)
  expect(sum).toBe(nAll)

  const n1 = await chipN(1)
  await chips.nth(1).click()
  await expect(chips.nth(1)).toHaveAttribute('aria-pressed', 'true')
  await expect(rows(page)).toHaveCount(n1)
})

test('ค้นไม่เจอ → ข้อความว่าง ไม่ใช่จอเปล่า', async ({ page }) => {
  await openFromMenu(page)
  await page.getByPlaceholder('ค้นชื่อยาหรือรหัส').fill('ไม่มียานี้แน่นอน-zzz')
  await expect(page.getByText('ไม่มีรายการที่ตรงกับคำค้น')).toBeVisible()
})
