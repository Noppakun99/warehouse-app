// ค้นหาระบบรอง (แท็บ/โมดอลในหน้า) จากช่องค้นหารวม + ชื่อยาใน PO กดเปิดบัตรยา (คิวข้อ 89) — อ่านอย่างเดียว ไม่เขียน DB
import { test, expect } from './fixtures.js';
import { dismissStartupPopup } from './helpers/auth.js';

test.setTimeout(90_000); // รวม login + โหลดหน้าจริง (ทะเบียนคงคลังโหลดช้า)

const openPalette = async (page, q) => {
  await page.keyboard.press('Control+k');
  await page.getByLabel('ค้นหายาหรือเมนู').fill(q);
};

test('เจ้าหน้าที่พิมพ์ "5แฟ้ม" → เปิดโมดอลออกไฟล์ 5 แฟ้ม · ปิดแล้วโหลดหน้าใหม่ไม่เด้งซ้ำ', async ({ staffPage: page }) => {
  await page.goto('/');
  await dismissStartupPopup(page);
  await openPalette(page, '5แฟ้ม');
  await page.getByRole('button', { name: /^ออกไฟล์ 5 แฟ้ม \(DMSIC\)/ }).click();
  const dialog = page.getByRole('dialog').filter({ hasText: '5 แฟ้ม' });
  await expect(dialog).toBeVisible({ timeout: 20_000 });
  await dialog.getByRole('button', { name: 'ปิด' }).first().click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole('button', { name: 'โหลดหน้านี้ใหม่' }).first().click();
  await expect(page.getByRole('button', { name: /5 แฟ้ม/ }).first()).toBeVisible({ timeout: 20_000 });
  await expect(dialog).toHaveCount(0);
});

test('ค้น "จัดตาม PO" → มุมมอง PO · กดชื่อยาแล้วเปิดบัตรยา', async ({ staffPage: page }) => {
  await page.goto('/');
  await dismissStartupPopup(page);
  await openPalette(page, 'จัดตาม PO');
  await page.getByRole('button', { name: /^จัดตาม PO อยู่ใน/ }).click();
  await expect(page.getByText(/ข้อมูล PO จากระบบติดตามการสั่งซื้อ/)).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: /รายละเอียด PO/ }).first().click();
  await expect(page.getByText('ยาที่สั่งใน PO').first()).toBeVisible();
  await page.getByTitle('เปิดบัตรยา').first().click();
  await expect(page.getByRole('dialog').first()).toBeVisible({ timeout: 15_000 });
});

test('ผู้เบิกค้น "5แฟ้ม" ไม่เจอ (หน้าของเจ้าหน้าที่)', async ({ authenticatedPage: page }) => {
  await page.goto('/');
  await dismissStartupPopup(page);
  await openPalette(page, '5แฟ้ม');
  await expect(page.getByText(/ไม่พบยาที่ตรงกับ|กำลังโหลดรายการยา/)).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('button', { name: /5 แฟ้ม/ })).toHaveCount(0);
});
