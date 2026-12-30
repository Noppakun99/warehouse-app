// กล่อง "สิทธิ์ระบบ" ในหน้าจัดการผู้ใช้งานต้องไม่ล้นจอ: หัวกล่องกับปุ่มบันทึกเห็นตลอด รายการเลื่อนได้ถึงแถวสุดท้าย
// (user แจ้ง 30/12/2569) · เปิดดูแล้วกดยกเลิก ไม่บันทึก
import { test, expect } from '@playwright/test';
import { login, STAFF_CREDS } from './helpers/auth.js';

test('กล่องสิทธิ์ระบบอยู่ในจอ เลื่อนได้ (คอม + 375px)', async ({ page }) => {
  test.skip(!STAFF_CREDS[1], 'ไม่มี TEST_STAFF_PASS ใน .env.local');
  test.setTimeout(80_000);
  await page.setViewportSize({ width: 1280, height: 720 });
  await login(page, ...STAFF_CREDS);
  await page.getByRole('button', { name: 'ตั้งค่าและดูแลระบบ' }).first().click(); // กลุ่มเมนูที่พับไว้
  await page.getByRole('button', { name: 'จัดการผู้ใช้งาน', exact: true }).first().click();
  const more = page.getByTitle('ตัวเลือกเพิ่มเติม').locator('visible=true').first();
  await more.waitFor({ timeout: 50_000 }); // ฐานข้อมูลช้าเป็นช่วงๆ

  for (const [width, height] of [[1280, 720], [375, 667]]) {
    await page.setViewportSize({ width, height });
    await more.click();
    await page.getByRole('button', { name: 'กำหนดสิทธิ์ระบบ' }).click();
    const dialog = page.getByRole('dialog');
    const save = dialog.getByRole('button', { name: 'บันทึกสิทธิ์' });
    const title = dialog.getByText(/สิทธิ์ระบบ: /);
    const box = await dialog.boundingBox();
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(height);
    await expect(title).toBeInViewport({ ratio: 1 });
    await expect(save).toBeInViewport({ ratio: 1 });
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/perm-${width}.png` });

    // แถวสุดท้ายต้องเลื่อนขึ้นมาพ้นแถบปุ่มได้
    await dialog.evaluate(el => { el.scrollTop = el.scrollHeight; });
    const last = await dialog.locator('label').last().boundingBox();
    expect(last.y + last.height).toBeLessThanOrEqual((await save.boundingBox()).y);
    await expect(title).toBeInViewport({ ratio: 1 });
    await dialog.getByRole('button', { name: 'ยกเลิก' }).click();
    await expect(dialog).toHaveCount(0);
  }
});
