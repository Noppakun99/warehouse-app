// ลายเซ็นใบเบิก 4 ข้อ (user อนุมัติ 30/12/2569): เซ็นหลายใบ · ส่งกลับแก้ไข · ผู้ตรวจ = คนล็อกอิน · จ่ายออกแล้วเด้งให้เซ็นต่อ
// ใบเบิกและ requisition-sign จำลองทั้งหมด + ดักคำสั่งเขียน REST ทุกตัว → ไม่มีอะไรลงระบบจริง
import { test, expect } from '@playwright/test';
import { createHash } from 'node:crypto';
import { login } from './helpers/auth.js';

const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
const PNG = 'data:image/png;base64,iVBORw0KGgo=';
const items = (n) => [{ id: n * 10, requisition_id: n, drug_code: `T${n}`, drug_name: `ยาทดสอบ ${n}`, drug_unit: 'เม็ด', drug_type: 'Tablet', requested_qty: n, approved_qty: n, picked_qty: n, picked_allocation: [] }];
const mkReq = (id, status, extra = {}) => ({ id, req_number: `REQ-TEST-000${id}`, department: `หน่วยทดสอบ ${id}`, status, requester_name: 'ผู้เบิก', created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
  sheet_entered_at: status === 'pending' ? null : '2026-12-30T03:00:00Z', picker_name: 'คนจัด', requisition_items: items(id), ...extra });

const ACCOUNT = { id: '00000000-0000-4000-8000-000000000001', username: 'e2e-staff', full_name: 'เจ้าหน้าที่ทดสอบ', department: 'คลังยา', role: 'staff', permissions: null, is_active: true, suspend_until: null,
  password_hash: createHash('sha256').update('e2e').digest('hex') };

// failPatch = ฐานปฏิเสธการบันทึกใบเบิก
async function setup(page, { rows, person, role = 'staff', failIds = [], failPatch = false }) {
  await page.routeWebSocket(/supabase/, () => {}); // ไม่ต่อ realtime ของจริง
  const log = { signed: [], sentBack: null, patches: [] };
  await page.route('**/rest/v1/**', async (route) => {
    const r = route.request(); const url = new URL(r.url());
    const table = url.pathname.split('/').pop();
    const one = (r.headers().accept || '').includes('vnd.pgrst.object');
    const pick = () => { const m = (url.searchParams.get('id') || '').match(/^(?:eq\.|in\.\()([\d,]+)/); return m ? rows.filter(x => m[1].split(',').includes(String(x.id))) : rows; };
    const reply = (list) => route.fulfill({ status: 200, contentType: 'application/json', headers: cors, body: JSON.stringify(one ? list[0] : list) });
    if (r.method() === 'OPTIONS') return route.fulfill({ status: 200, headers: cors });
    if (table === 'requisitions' && r.method() === 'GET') return reply(url.searchParams.has('pickup_user_id') ? [] : pick());
    if (table === 'requisitions' && r.method() === 'PATCH' && failPatch) return route.fulfill({ status: 500, contentType: 'application/json', headers: cors, body: '{"message":"ฐานไม่ตอบ"}' });
    if (table === 'requisitions' && r.method() === 'PATCH') { const b = r.postDataJSON(); log.patches.push(b); const hit = pick(); hit.forEach(x => Object.assign(x, b)); return reply(hit); }
    // บัญชีผู้ใช้จำลอง (ไม่แตะฐานจริงเลย) · ตารางอื่นว่าง → ไม่มีป๊อปอัปยาหมดอายุมาบัง
    if (table === 'app_users' && r.method() === 'GET') return reply([ACCOUNT]);
    if (table === 'app_users' && r.method() === 'HEAD') return route.fulfill({ status: 200, headers: { ...cors, 'access-control-expose-headers': 'content-range', 'content-range': '0-0/1' } }); // มีผู้ใช้แล้ว → ไม่ขึ้นหน้าตั้งค่าครั้งแรก
    if (['GET', 'HEAD'].includes(r.method())) return one ? route.fulfill({ status: 406, contentType: 'application/json', headers: cors, body: '{"code":"PGRST116","message":"0 rows"}' }) : route.fulfill({ status: 200, contentType: 'application/json', headers: { ...cors, 'content-range': '*/0', 'access-control-expose-headers': 'content-range' }, body: '[]' });
    return route.fulfill({ status: 200, contentType: 'application/json', headers: cors, body: '[]' });
  });
  await page.route('**/functions/v1/requisition-sign', async (route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 200, headers: cors });
    const p = route.request().postDataJSON();
    const req = rows.find(x => x.id === p.req_id);
    let body = { ok: true, req, rows: [] };
    if (p.action === 'pending') body = { ok: true, rows: [] };
    if (p.action === 'login') body = { ok: true, token: 't', expires_at: Date.now() + 900_000, user: { id: 'u', username: 'signer', role, department: 'คลังยา' }, person };
    if (p.action === 'to_sign') body = { ok: true, rows: rows.filter(x => !log.signed.some(s => s.req_id === x.id && s.step === p.step) && (!p.req_ids || p.req_ids.includes(x.id)) && ['dispensed', 'received'].includes(x.status)) };
    if (p.action === 'sign') { if (failIds.includes(p.req_id)) body = { ok: false, error: 'รายการในใบเปลี่ยน' }; else log.signed.push(p); }
    if (p.action === 'send_back') { log.sentBack = p; Object.assign(req, { sent_back_at: new Date().toISOString(), sent_back_by: person.full_name, sent_back_reason: p.reason }); }
    return route.fulfill({ status: 200, contentType: 'application/json', headers: cors, body: JSON.stringify(body) });
  });
  await login(page, ACCOUNT.username, 'e2e');
  const burger = page.getByRole('button', { name: 'เปิดเมนู' });
  if (await burger.isVisible().catch(() => false)) await burger.click();
  await page.getByRole('button', { name: 'เบิกยาออนไลน์' }).first().click();
  await expect(page.getByRole('button', { name: 'อนุมัติเบิกจ่าย' })).toBeVisible({ timeout: 20_000 });
  return log;
}
const signIn = async (box) => { await box.getByLabel('รหัสผ่านของตัวเอง').fill('x'); await box.getByRole('button', { name: 'ยืนยันตัวตนเพื่อเซ็น' }).click(); };
async function draw(page, box) {
  const pad = box.getByLabel('กรอบเซ็นชื่อ');
  await pad.scrollIntoViewIfNeeded();
  const b = await pad.boundingBox();
  await page.mouse.move(b.x + 40, b.y + 60); await page.mouse.down();
  for (let i = 1; i <= 12; i++) await page.mouse.move(b.x + 40 + i * 14, b.y + 60 + (i % 2 ? 40 : -10));
  await page.mouse.up();
}
const shot = (page, name) => process.env.SHOT_DIR ? page.waitForTimeout(400).then(() => page.screenshot({ path: `${process.env.SHOT_DIR}/${name}.png` })) : null; // รอ popup เลื่อนเข้าจบ
const popup = (page, title) => page.getByRole('status').filter({ hasText: title });
const noOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

test('อนุมัติเบิกจ่ายหลายใบด้วยลายเซ็นเดียว ใบที่ล้มบอกชื่อและยังติ๊กค้าง (375px)', async ({ page }) => {
  test.setTimeout(40_000);
  await page.setViewportSize({ width: 375, height: 800 });
  const log = await setup(page, { rows: [mkReq(1, 'dispensed'), mkReq(2, 'received'), mkReq(3, 'received')], failIds: [3],
    person: { full_name: 'ผู้อนุมัติ', position: 'หัวหน้า', steps: [5], departments: [], is_active: true } });
  await page.getByRole('button', { name: 'อนุมัติเบิกจ่าย' }).click();
  const box = page.getByRole('dialog', { name: /ผู้อนุมัติเบิกจ่ายหลายใบ/ });
  await expect(box.getByText('เลือก 0 จาก 3 ใบ')).toBeVisible();
  await box.getByLabel(/เลือกทั้งหมด/).check();
  await signIn(box);
  await draw(page, box);
  await shot(page, 'batch-375');
  expect(await noOverflow(page)).toBe(true);
  await box.getByRole('button', { name: 'ยืนยันลายเซ็น 3 ใบ' }).click();
  await expect(box.getByText('เซ็นแล้ว 2 ใบ')).toBeVisible();
  await expect(box.getByText('หน่วยทดสอบ 3 REQ-TEST-0003: รายการในใบเปลี่ยน')).toBeVisible();
  await expect(box.getByText('เลือก 1 จาก 1 ใบ')).toBeVisible();
  expect(log.signed.map(s => [s.req_id, s.step])).toEqual([[1, 5], [2, 5]]);
  expect(log.signed[0].items_hash).not.toBe(log.signed[1].items_hash);
  expect(log.signed[0].image.startsWith(PNG.slice(0, 30))).toBe(true);
});

test('ผู้ตรวจ = คนล็อกอินแก้ไม่ได้ จ่ายออกแล้วเด้งช่องผู้จ่ายยา', async ({ page }) => {
  test.setTimeout(40_000);
  const log = await setup(page, { rows: [mkReq(1, 'picking')], person: null });
  await page.locator('button[aria-pressed]').filter({ hasText: 'รอตรวจ' }).click();
  await page.getByTestId('req-row').first().click();
  await expect(page.getByLabel('ชื่อผู้ตรวจ')).toHaveCount(0);
  await shot(page, 'verifier');
  await page.getByRole('button', { name: /ตรวจแล้ว จ่ายออก/ }).last().click();
  await page.getByRole('button', { name: 'จ่ายออก', exact: true }).click();
  const box = page.getByRole('dialog', { name: 'ลายเซ็นใบเบิก' });
  await expect(box.getByText('ช่อง 3 ผู้จ่ายยาและลงทะเบียน')).toBeVisible();
  await expect(box.getByText('จ่ายออกแล้ว เซ็นชื่อผู้จ่ายยาต่อได้เลย')).toBeVisible();
  expect(log.patches[0].verifier_name).toBeTruthy();
  await expect(popup(page, 'จ่ายออกแล้ว')).toHaveCount(0); // ห้ามบังหัวหน้าต่างเซ็น
  await box.getByRole('button', { name: 'ปิด', exact: true }).click();
  await expect(box).toHaveCount(0);
  await expect(popup(page, 'จ่ายออกแล้ว')).toContainText('ขั้นต่อไป: รอผู้เบิกกดรับของ');
  await shot(page, 'popup-dispensed');
});

test('จ่ายออกหลายใบแล้วเด้งเซ็นช่อง 3 ติ๊กไว้ครบ', async ({ page }) => {
  test.setTimeout(40_000);
  await setup(page, { rows: [mkReq(1, 'picking'), mkReq(2, 'picking')], person: null });
  await page.locator('button[aria-pressed]').filter({ hasText: 'รอตรวจ' }).click();
  for (const n of [1, 2]) await page.getByLabel(`เลือกใบ REQ-TEST-000${n}`).click();
  await page.getByRole('button', { name: /ตรวจแล้ว จ่ายออกที่เลือก \(2\)/ }).click();
  await page.getByRole('button', { name: 'จ่ายออก', exact: true }).click();
  const box = page.getByRole('dialog', { name: /ผู้จ่ายยาและลงทะเบียนหลายใบ/ });
  await expect(box.getByText('เลือก 2 จาก 2 ใบ')).toBeVisible();
  await signIn(box);
  await expect(box.getByLabel('ชื่อ-สกุลผู้จ่ายยาและลงทะเบียน')).toBeVisible();
  await shot(page, 'batch-step3');
  await box.getByRole('button', { name: 'ปิด', exact: true }).first().click();
  await expect(popup(page, 'เลื่อนขั้นเรียบร้อย')).toContainText('2 ใบ');
});

test('หัวหน้าส่งกลับแก้ไข คิวคลังขึ้นป้ายแดงพร้อมเหตุผล (375px)', async ({ page }) => {
  test.setTimeout(40_000);
  await page.setViewportSize({ width: 375, height: 800 });
  const log = await setup(page, { rows: [mkReq(1, 'pending')],
    person: { full_name: 'หัวหน้า ก', position: 'เภสัชกร', steps: [2], departments: ['หน่วยทดสอบ 1'], is_active: true } });
  await page.getByTestId('req-row').first().click();
  await page.getByRole('button', { name: 'ลายเซ็น' }).click();
  const box = page.getByRole('dialog', { name: 'ลายเซ็นใบเบิก' });
  await box.getByRole('button', { name: /^2/ }).click();
  await signIn(box);
  await box.getByRole('button', { name: 'ส่งกลับแก้ไข' }).click();
  await expect(box.getByRole('button', { name: 'ยืนยันส่งกลับ' })).toBeDisabled();
  await box.getByLabel('ให้แก้อะไร').fill('ลดจำนวนเหลือ 5');
  await shot(page, 'sendback');
  await box.getByRole('button', { name: 'ยืนยันส่งกลับ' }).click();
  await expect(box.getByText('หัวหน้า ก ส่งกลับแก้ไข: ลดจำนวนเหลือ 5')).toBeVisible();
  expect(log.sentBack.reason).toBe('ลดจำนวนเหลือ 5');
  await box.getByRole('button', { name: 'ปิด', exact: true }).click();
  await page.reload();
  const burger = page.getByRole('button', { name: 'เปิดเมนู' });
  await burger.waitFor();
  await page.getByTestId('req-row').first().waitFor({ timeout: 6000 }).catch(() => {});
  if (!(await page.getByTestId('req-row').first().isVisible().catch(() => false))) { await burger.click(); await page.getByRole('button', { name: 'เบิกยาออนไลน์' }).first().click(); }
  await expect(page.getByTestId('req-row').first().getByText('หัวหน้า ก ส่งกลับแก้ไข: ลดจำนวนเหลือ 5')).toBeVisible({ timeout: 20_000 });
  await shot(page, 'queue-sentback');
  expect(await noOverflow(page)).toBe(true);
});

// popup แจ้งผลทุกขั้น + ขั้นต่อไป (user สั่ง 30/12/2569)
test('อนุมัติ → จัดเสร็จ ขึ้น popup ทุกขั้น บอกขั้นต่อไป (375px)', async ({ page }) => {
  test.setTimeout(40_000);
  await page.setViewportSize({ width: 375, height: 800 });
  await setup(page, { rows: [mkReq(1, 'pending')], person: null });
  await page.getByTestId('req-row').first().click();
  await page.getByRole('button', { name: /ยืนยันอนุมัติ/ }).click();
  await expect(popup(page, 'อนุมัติแล้ว')).toContainText('ขั้นต่อไป: จัดยาในแถบ "รอจัด"');
  await expect(popup(page, 'อนุมัติแล้ว')).toContainText('REQ-TEST-0001 · หน่วยทดสอบ 1');
  await shot(page, 'popup-approved-375');
  expect(await noOverflow(page)).toBe(true);
  await page.locator('button[aria-pressed]').filter({ hasText: 'รอจัด' }).click();
  await page.getByTestId('req-row').first().click();
  await page.getByRole('button', { name: 'จัดเสร็จ', exact: true }).click();
  await expect(popup(page, 'จัดเสร็จแล้ว')).toContainText('ขั้นต่อไป: ตรวจของ แล้วกด "ตรวจแล้ว จ่ายออก"');
  await shot(page, 'popup-picked-375');
});

test('อนุมัติไม่ลงฐาน ต้องไม่ขึ้น popup ว่าสำเร็จ', async ({ page }) => {
  test.setTimeout(40_000);
  await setup(page, { rows: [mkReq(1, 'pending')], person: null, failPatch: true });
  await page.getByTestId('req-row').first().click();
  await page.getByRole('button', { name: /ยืนยันอนุมัติ/ }).click();
  await expect(page.getByText('ฐานไม่ตอบ')).toBeVisible();
  await expect(popup(page, 'อนุมัติแล้ว')).toHaveCount(0);
});
