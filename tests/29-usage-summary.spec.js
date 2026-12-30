// แท็บสรุปการใช้งาน (Audit Log): ตัวเลขทั้งหน้าใช้ช่วงเดียวกัน · ไม่นับบัญชีทดสอบ · ไม่ล้นจอ 375px
// จำลอง audit_logs + ดักคำสั่งเขียน → ไม่มีอะไรลงระบบจริง
import { test, expect } from '@playwright/test';
import { login, STAFF_CREDS } from './helpers/auth.js';

const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*' };
const ago = (days) => new Date(Date.now() - days * 86400_000).toISOString();
let id = 0;
const row = (user_name, action, days, req_id = null) => ({ id: ++id, user_name, action, created_at: ago(days), uid: null, req_id, req_no: null });
const ROWS = [
  row('คนสมมติชื่อยาวมากสำหรับทดสอบการตัดบรรทัด', 'submit_requisition', 0, '1'), row('คนสมมติหนึ่ง', 'picking_requisition', 0, '1'),
  row('คนสมมติหนึ่ง', 'dispense_requisition', 0, '1'), row('คนสมมติสอง', 'login', 3),
  row('คนสมมติหนึ่ง', 'export_excel', 3), row('test', 'submit_requisition', 0, '9'), row('test', 'login', 0),
  row('คนสมมติหนึ่ง', 'picking_requisition', 0, '9'), row('PRH0000001 (CLI)', 'import_inventory', 0),
].sort((a, b) => a.created_at.localeCompare(b.created_at));

test('สรุปการใช้งาน: เปลี่ยนช่วงแล้วตัวเลขเปลี่ยนทั้งหน้า', async ({ page }) => {
  test.skip(!STAFF_CREDS[1], 'ต้องมี TEST_STAFF_PASS (บัญชี admin)');
  test.setTimeout(75_000);
  await page.setViewportSize({ width: 375, height: 800 });
  if (process.env.SHOT_THEME) await page.addInitScript((t) => localStorage.setItem('theme', t), process.env.SHOT_THEME);
  await page.route('**/rest/v1/**', (route) => {
    const req = route.request(), url = decodeURIComponent(req.url());
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method())) return route.fulfill({ status: 200, contentType: 'application/json', headers: cors, body: '[]' });
    if (process.env.REAL_DATA || req.method() !== 'GET' || !url.includes('/audit_logs?')) return route.continue();
    let body = null;
    if (url.includes('uid:details')) body = url.includes('user_name.ilike') ? ROWS.filter(r => r.user_name === 'test' && r.action === 'submit_requisition') : ROWS;
    else if (/select=created_at&/.test(url)) body = [{ created_at: ago(200) }];
    return body ? route.fulfill({ status: 200, contentType: 'application/json', headers: cors, body: JSON.stringify(body) }) : route.continue();
  });
  const shot = async (name) => process.env.SHOT_DIR && page.screenshot({ path: `${process.env.SHOT_DIR}/${name}.png`, fullPage: true });
  await login(page, ...STAFF_CREDS);
  await page.getByRole('button', { name: 'เปิดเมนู' }).click();
  const menu = page.getByRole('button', { name: 'Audit Log' });
  if (!(await menu.first().isVisible().catch(() => false))) await page.getByRole('button', { name: /ตั้งค่าและดูแลระบบ/ }).first().click();
  await menu.first().click();
  await page.getByRole('button', { name: 'สรุปการใช้งาน' }).click();
  await expect(page.getByText('ใครทำอะไรไปบ้าง')).toBeVisible({ timeout: 20_000 });

  const stat = (label) => page.getByText(label, { exact: true }).first().locator('..');
  const period = (name) => page.getByRole('group', { name: 'ช่วงเวลา' }).getByRole('button', { name, exact: true }).click();
  const noOverflow = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  if (process.env.REAL_DATA) {
    for (const p of ['วันนี้', '7 วัน', '30 วัน', 'ทั้งปี']) {
      await period(p);
      await noOverflow();
      console.log(p, (await Promise.all(['คนที่ใช้แอป', 'งานที่คนทำ', 'ใบเบิกส่งเข้ามา', 'ระบบทำให้เอง'].map(l => stat(l).innerText()))).join(' | ').replace(/\n/g, ' '));
      await shot(`real-${p}`);
    }
    await page.getByLabel('ปีงบ').selectOption('2569');
    await expect(page.getByText('คนที่ใช้แอปแต่ละเดือน (ปีงบ 2569)')).toBeVisible({ timeout: 20_000 });
    await noOverflow();
    await shot('real-2569');
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.waitForTimeout(800); // แถบเมนูเลื่อนเข้าที่
    await shot('real-wide');
    return;
  }
  await expect(stat('คนที่ใช้แอป')).toContainText('3คน');
  await expect(stat('งานที่คนทำ')).toContainText('4งาน');
  await expect(stat('ระบบทำให้เอง')).toContainText('1ครั้ง');
  await noOverflow();

  await period('วันนี้');
  await expect(stat('คนที่ใช้แอป')).toContainText('2คน');
  await expect(stat('งานที่คนทำ')).toContainText('3งาน');
  await expect(stat('ใบเบิกส่งเข้ามา')).toContainText('1ใบ');
  await expect(page.getByText('จ่ายแล้ว 1 · รับแล้ว 0')).toBeVisible();
  await page.getByRole('button', { name: /^คนสมมติหนึ่ง/ }).click();
  await expect(page.getByRole('listitem').filter({ hasText: /^จัดยา \(Picking\)1$/ })).toBeVisible();

  await period('ทั้งปี');
  await expect(page.getByLabel('ปีงบ')).toBeVisible();
  await expect(page.getByText(/คนที่ใช้แอปแต่ละเดือน/)).toBeVisible();
  await noOverflow();
});
