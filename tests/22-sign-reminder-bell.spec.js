// กระดิ่ง "รอคุณเซ็น": ใบเบิกที่บัญชีนี้ยังค้างเซ็น (user สั่ง 30/12/2569)
// จำลองคำตอบของ requisition-sign ทั้งหมด → ไม่มีลายเซ็นเขียนลงระบบจริง
import { test, expect } from '@playwright/test';
import { login } from './helpers/auth.js';

const A = { id: 9001, req_number: 'REQ-20261230-0001', department: 'ห้องยา G', steps: [1, 4], stale: [1] };
const B = { id: 9002, req_number: 'REQ-20261230-0002', department: 'ห้องยา G', steps: [4], stale: [] };

async function openBell(page, state) {
  await page.route('**/functions/v1/requisition-sign', async (route) => {
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 200, headers });
    const p = route.request().postDataJSON();
    const req = { id: p.req_id, req_number: 'X', department: 'ห้องยา G', status: 'dispensed', head_registered: true,
      requisition_items: [{ drug_code: '1', drug_name: 'ยาทดสอบ', drug_unit: 'เม็ด', requested_qty: 10 }] };
    const body = p.action === 'pending' ? { ok: true, rows: state.rows } : { ok: true, req, rows: [] };
    if (p.action === 'pending') state.asked = p.user_id;
    await route.fulfill({ status: 200, contentType: 'application/json', headers, body: JSON.stringify(body) });
  });
  await login(page);
  await expect.poll(() => state.asked).toBeTruthy();
  await page.getByTitle('การแจ้งเตือน').click();
  return page.getByRole('list', { name: 'ใบเบิกที่รอคุณเซ็น' });
}

for (const width of [1280, 375]) {
  test(`รายการรอเซ็นขึ้นบนสุด กดแล้วเปิดหน้าเซ็น เซ็นครบแล้วหาย (${width}px)`, async ({ page }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width, height: 800 });
    const state = { rows: [A, B] };
    const list = await openBell(page, state);
    await expect(page.getByText('รอคุณเซ็น 2 ใบ')).toBeVisible();
    await expect(list.getByRole('button', { name: /ผู้เขียนคำขอ · ผู้รับยา.*0001.*ต้องเซ็นใหม่/ })).toBeVisible();
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/bell-${width}.png` });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    // ค้างช่องเดียว = เปิดที่ช่องนั้นเลย
    await list.getByRole('button', { name: /0002/ }).click();
    const dialog = page.getByRole('dialog', { name: 'ลายเซ็นใบเบิก' });
    await expect(dialog.getByText('ช่อง 4 ผู้รับยา')).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'ยืนยันตัวตนเพื่อเซ็น' })).toBeVisible();
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/bell-sign-${width}.png` });

    // เปิดกระดิ่งแล้วเลขแดงต้องยังเหลือ = จำนวนใบที่ค้างเซ็น
    await dialog.getByRole('button', { name: 'ปิด', exact: true }).click();
    await expect(page.getByTitle('การแจ้งเตือน')).toHaveText('2');
    state.rows = [];
    await page.getByTitle('การแจ้งเตือน').click();
    await expect(page.getByText(/รอคุณเซ็น/)).toHaveCount(0);
  });
}
