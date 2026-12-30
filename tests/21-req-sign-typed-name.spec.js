// ลายเซ็นบนจอ: บัญชีที่ยังไม่มีชื่อในทะเบียนผู้เซ็น พิมพ์ชื่อ-ตำแหน่งเองในใบนั้น (user สั่ง 30/12/2569)
// อ่านใบเบิกจริง แต่จำลองคำตอบของ requisition-sign ทั้งหมด → ไม่มีลายเซ็นเขียนลงระบบจริง
import { test, expect } from '@playwright/test';
import { login } from './helpers/auth.js';
import { signBlockReason } from '../supabase/functions/_shared/reqSign.js';

const user = { id: 'u1', username: 'test', role: 'requester', department: 'ห้องยา G' };

async function openSignModal(page, { head_registered }) {
  const sent = [];
  await page.route('**/functions/v1/requisition-sign', async (route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' } });
    const p = route.request().postDataJSON();
    const req = { id: p.req_id, req_number: 'X', department: 'ห้องยา G', status: 'dispensed', head_registered,
      requisition_items: [{ drug_code: '1', drug_name: 'ยาทดสอบ', drug_unit: 'เม็ด', requested_qty: 10 }] };
    const reply = {
      login: () => ({ ok: true, token: 't', expires_at: Date.now() + 900_000, user, person: null }),
      sign: () => {
        sent.push(p);
        const error = signBlockReason({ step: p.step, person: null, user, req });
        return error ? { ok: false, error } : { ok: true, rows: [{ id: 1, step: p.step, user_id: 'u1', signer_name: p.signer.name, signer_position: p.signer.position,
          auth_method: 'password_typed_name', signed_at: new Date().toISOString(), stale: false, image_png: p.image }] };
      },
    }[p.action] ?? (() => ({ ok: true, req, rows: [] }));
    await route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(reply()) });
  });
  await login(page);
  const hamburger = page.getByRole('button', { name: 'เปิดเมนู' });
  if (await hamburger.isVisible().catch(() => false)) await hamburger.click();
  await page.getByRole('button', { name: 'เบิกยาออนไลน์' }).first().click();
  await page.getByRole('button', { name: /ประวัติการเบิก/ }).first().click();
  await page.getByRole('button', { name: 'ลายเซ็น', exact: true }).first().click({ timeout: 30_000 });
  return { dialog: page.getByRole('dialog', { name: 'ลายเซ็นใบเบิก' }), sent };
}
async function confirmIdentity(dialog) {
  await dialog.getByLabel('รหัสผ่านของตัวเอง').fill('x');
  await dialog.getByRole('button', { name: 'ยืนยันตัวตนเพื่อเซ็น' }).click();
}

for (const width of [1280, 375]) {
  test(`พิมพ์ชื่อเองแล้วเซ็นได้ + ชื่อขึ้นในรายการช่อง (${width}px)`, async ({ page }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width, height: 800 });
    const { dialog, sent } = await openSignModal(page, { head_registered: true });
    await dialog.getByRole('button', { name: /ผู้เขียนคำขอ/ }).click();
    await confirmIdentity(dialog);
    const submit = dialog.getByRole('button', { name: /ยืนยันลายเซ็น/ });
    const box = await dialog.getByLabel('กรอบเซ็นชื่อ').boundingBox();
    await page.mouse.move(box.x + 40, box.y + 60); await page.mouse.down();
    await page.mouse.move(box.x + 160, box.y + 100, { steps: 8 }); await page.mouse.up();
    await expect(submit).toBeDisabled();
    await dialog.getByLabel('ชื่อ-สกุลผู้เขียนคำขอ').fill('ผู้ทดสอบ ระบบ');
    await expect(submit).toBeDisabled();
    await dialog.getByLabel('ตำแหน่ง').fill('เจ้าพนักงาน');
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/sign-${width}.png` });
    await submit.click();
    await expect(dialog.getByRole('button', { name: /ผู้เขียนคำขอ ผู้ทดสอบ ระบบ/ })).toBeVisible();
    expect(sent).toHaveLength(1);
    expect(sent[0].signer).toEqual({ name: 'ผู้ทดสอบ ระบบ', position: 'เจ้าพนักงาน' });
  });
}

test('หน่วยที่มีผู้เบิกในทะเบียนแล้ว: ช่อง 2 พิมพ์ชื่อเองไม่ได้ และบอกเหตุผล', async ({ page }) => {
  test.setTimeout(60_000);
  const { dialog, sent } = await openSignModal(page, { head_registered: true });
  await dialog.getByRole('button', { name: /^2/ }).click();
  await confirmIdentity(dialog);
  await expect(dialog.getByRole('alert')).toContainText('ให้คนนั้นเซ็นช่องนี้');
  await expect(dialog.getByLabel('กรอบเซ็นชื่อ')).toHaveCount(0);
  expect(sent).toHaveLength(0);
});
