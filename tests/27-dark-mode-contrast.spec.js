// ธีมมืด: ตัวหนังสือต้องอ่านออก — ช่องกรอกหน้าเปลี่ยนรหัสผ่าน + ตัวเลขบนปุ่มตะกร้ายา (รูปแก้ไขแอพ 30/12/2569)
// ดักคำสั่งเขียนทุกตัว → ไม่มีอะไรลงระบบจริง
import { test, expect } from '@playwright/test';
import { login } from './helpers/auth.js';

// อัตราส่วนความต่างสี (WCAG) ของตัวหนังสือกับพื้นของ element เดียวกัน
const contrast = (loc) => loc.evaluate((el) => {
  const lum = (c) => {
    const [r, g, b] = c.match(/[\d.]+/g).slice(0, 3).map(v => v / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const s = getComputedStyle(el);
  const [a, b] = [lum(s.color), lum(s.backgroundColor)].sort((x, y) => y - x);
  return (a + 0.05) / (b + 0.05);
});

for (const theme of ['dark', 'light']) {
  test(`อ่านออกในธีม ${theme}`, async ({ page }) => {
    test.setTimeout(75_000);
    await page.setViewportSize({ width: 375, height: 800 });
    await page.addInitScript((t) => localStorage.setItem('theme', t), theme);
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    await page.route('**/rest/v1/**', (route) => (['GET', 'HEAD', 'OPTIONS'].includes(route.request().method())
      ? route.continue()
      : route.fulfill({ status: 200, contentType: 'application/json', headers: cors, body: '[]' })));
    const shot = (name) => process.env.SHOT_DIR && page.screenshot({ path: `${process.env.SHOT_DIR}/${name}-${theme}.png` });
    await login(page);

    await page.getByRole('button', { name: 'บัญชีของฉัน' }).click();
    await page.getByRole('button', { name: 'เปลี่ยนรหัสผ่าน' }).click();
    const inputs = page.locator('form input');
    await expect(inputs).toHaveCount(3);
    await inputs.nth(0).fill('abcdef');
    await page.getByRole('button', { name: 'แสดงรหัสผ่าน' }).click();
    for (let i = 0; i < 3; i++) expect(await contrast(inputs.nth(i))).toBeGreaterThan(4.5);
    await shot('password');
    await page.getByRole('button', { name: 'ยกเลิก' }).click();

    await page.getByRole('button', { name: 'เปิดเมนู' }).click();
    await page.getByRole('button', { name: 'เบิกยาออนไลน์' }).first().click();
    await page.getByRole('button', { name: /ใบเบิกยา/ }).click();
    const search = page.getByPlaceholder('ชื่อยาหรือรหัสยา...');
    const enter = page.getByRole('button', { name: /เข้าสู่ระบบเบิกยา/ });
    await search.or(enter).first().waitFor({ timeout: 20_000 });
    if (await enter.isVisible().catch(() => false)) await enter.click();
    await search.fill('para', { timeout: 20_000 });
    await page.getByText(/Acetaminophen|Paracetamol/i).first().click({ timeout: 20_000 });
    await page.getByRole('button', { name: /เพิ่มเข้าตะกร้า/ }).first().click();
    const badge = page.getByRole('button', { name: 'ตะกร้ายา' }).locator('span').last();
    await expect(badge).toHaveText(/^\d+$/);
    expect(await contrast(badge)).toBeGreaterThan(4.5);
    await shot('cart');
  });
}
