// ส่งใบเบิกแล้วหน้าเซ็นช่อง "ผู้เขียนคำขอ" ต้องเด้งเอง (user สั่ง 30/12/2569)
// ดักคำสั่งเขียนทุกตัว (ไม่ใช่ GET) → ไม่มีใบเบิก/ตะกร้า/audit ลงระบบจริง
import { test, expect } from '@playwright/test';
import { login } from './helpers/auth.js';

test('ส่งใบแล้วเด้งให้เซ็นผู้เขียนคำขอ ปิดแล้วเห็นหน้าส่งสำเร็จ', async ({ page }) => {
  test.setTimeout(75_000);
  await page.setViewportSize({ width: 375, height: 800 });
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
  let submitted = null;
  await page.route('**/rest/v1/**', async (route) => {
    const r = route.request();
    if (['GET', 'HEAD', 'OPTIONS'].includes(r.method())) return route.continue();
    let body = [];
    if (r.url().includes('/rpc/submit_requisition')) {
      submitted = r.postDataJSON();
      body = { id: 999999, req_number: 'REQ-TEST-0001' };
    }
    await route.fulfill({ status: 200, contentType: 'application/json', headers: cors, body: JSON.stringify(body) });
  });
  await page.route('**/functions/v1/**', async (route) => {
    const r = route.request();
    if (r.method() === 'OPTIONS') return route.fulfill({ status: 200, headers: cors });
    const req = { id: 999999, req_number: 'REQ-TEST-0001', department: 'ห้องยา G', status: 'pending', head_registered: true,
      requisition_items: [{ drug_code: '1', drug_name: 'ยาทดสอบ', drug_unit: 'เม็ด', requested_qty: 1 }] };
    await route.fulfill({ status: 200, contentType: 'application/json', headers: cors, body: JSON.stringify({ ok: true, req, rows: [] }) });
  });

  await login(page);
  const hamburger = page.getByRole('button', { name: 'เปิดเมนู' });
  if (await hamburger.isVisible().catch(() => false)) await hamburger.click();
  await page.getByRole('button', { name: 'เบิกยาออนไลน์' }).first().click();
  await page.getByRole('button', { name: /ใบเบิกยา/ }).click();
  const search = page.getByPlaceholder('ชื่อยาหรือรหัสยา...');
  const enter = page.getByRole('button', { name: /เข้าสู่ระบบเบิกยา/ });
  await search.or(enter).first().waitFor({ timeout: 20_000 });
  if (await enter.isVisible().catch(() => false)) await enter.click();
  await search.fill('para', { timeout: 20_000 });
  await page.getByText(/Acetaminophen|Paracetamol/i).first().click({ timeout: 20_000 });
  await page.getByRole('button', { name: /เพิ่มเข้าตะกร้า/ }).first().click();
  await page.getByRole('button', { name: 'ตะกร้ายา' }).click();
  await page.getByRole('button', { name: /ส่งใบเบิก/ }).last().click();

  const dialog = page.getByRole('dialog', { name: 'ลายเซ็นใบเบิก' });
  // มีกล่องถามก่อนส่ง (ลืมยาประจำ) ได้ → กดส่งต่อ
  const goOn = page.getByRole('button', { name: /ส่งใบเลย/ });
  await dialog.or(goOn).first().waitFor({ timeout: 30_000 });
  if (await goOn.first().isVisible().catch(() => false)) await goOn.first().click();

  await expect(dialog.getByText('ช่อง 1 ผู้เขียนคำขอ')).toBeVisible({ timeout: 20_000 });
  await expect(dialog.getByText('ส่งใบเบิกแล้ว เซ็นชื่อผู้เขียนคำขอต่อได้เลย')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'ยืนยันตัวตนเพื่อเซ็น' })).toBeVisible();
  expect(submitted).toBeTruthy();
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/after-submit.png` });
  await dialog.getByRole('button', { name: 'ปิด', exact: true }).click();
  await expect(page.getByText('ส่งใบเบิกสำเร็จ')).toBeVisible();
  await expect(page.getByRole('button', { name: 'ตกลง' })).toBeVisible();
});
