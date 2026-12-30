// popup หลังกดเพิ่มยาเข้าตะกร้า: ต้องอยู่กลางส่วนที่มองเห็น แม้แป้นพิมพ์ iPhone ดันหน้าขึ้น · แตะทะลุไปกดยาตัวถัดไปได้
// ดักคำสั่งเขียนทุกตัว → ไม่มีอะไรลงระบบจริง
import { test, expect } from '@playwright/test';
import { login } from './helpers/auth.js';

test('เพิ่มยาแล้ว popup ขึ้นกลางส่วนที่มองเห็น', async ({ page }) => {
  test.setTimeout(75_000);
  await page.setViewportSize({ width: 375, height: 800 });
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
  await page.route('**/rest/v1/**', (route) => (['GET', 'HEAD', 'OPTIONS'].includes(route.request().method())
    ? route.continue()
    : route.fulfill({ status: 200, contentType: 'application/json', headers: cors, body: '[]' })));
  await login(page);
  await page.getByRole('button', { name: 'เปิดเมนู' }).click();
  await page.getByRole('button', { name: 'เบิกยาออนไลน์' }).first().click();
  await page.getByRole('button', { name: /ใบเบิกยา/ }).click();
  const search = page.getByPlaceholder('ชื่อยาหรือรหัสยา...');
  const enter = page.getByRole('button', { name: /เข้าสู่ระบบเบิกยา/ });
  await search.or(enter).first().waitFor({ timeout: 20_000 });
  if (await enter.isVisible().catch(() => false)) await enter.click();

  const addPara = async () => {
    await search.fill('para', { timeout: 20_000 });
    await page.getByText(/Acetaminophen|Paracetamol/i).first().click({ timeout: 20_000 });
    await page.getByRole('button', { name: /เพิ่มเข้าตะกร้า/ }).first().click();
  };
  const popup = page.getByRole('status').filter({ hasText: 'เพิ่มเข้าตะกร้าแล้ว' });
  const expectInside = async (top, bottom) => {
    await expect(popup).toBeVisible();
    await expect(popup).toContainText(/ในตะกร้า \d+ รายการ/);
    await page.waitForTimeout(300);
    const b = await popup.boundingBox();
    expect(b.y).toBeGreaterThanOrEqual(top);
    expect(b.y + b.height).toBeLessThanOrEqual(bottom);
    expect(Math.abs(b.y + b.height / 2 - (top + bottom) / 2)).toBeLessThan(4);
    return b;
  };

  await addPara();
  const b = await expectInside(0, 800);
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/popup-375.png` });
  // แตะตรงตัว popup ต้องไปถึงของข้างหลัง
  expect(await popup.evaluate((el, p) => el.contains(document.elementFromPoint(p.x, p.y)), { x: b.x + 60, y: b.y + b.height / 2 })).toBe(false);
  await expect(popup).toHaveCount(0, { timeout: 5_000 });

  // จำลองแป้นพิมพ์ iPhone: ส่วนที่มองเห็นเลื่อนลง 260px สูงเหลือ 360px
  await page.evaluate(() => {
    const v = window.visualViewport;
    Object.defineProperty(v, 'offsetTop', { configurable: true, get: () => 260 });
    Object.defineProperty(v, 'height', { configurable: true, get: () => 360 });
    v.dispatchEvent(new Event('resize'));
  });
  await addPara();
  await expectInside(260, 620);
});
