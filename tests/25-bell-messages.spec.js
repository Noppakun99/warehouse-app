// ข้อความในกระดิ่ง: แก้รายการยืม-คืนต้องขึ้น · แก้ตารางงานต้องไม่ขึ้นเป็นข้อความ DMSIC
// จำลองคำตอบของ audit_logs → ไม่มีอะไรเขียนลงระบบจริง
import { test, expect } from '@playwright/test';
import { login } from './helpers/auth.js';

const row = (id, action, details) => ({
  id, action, table_name: 'x', user_name: 'ผู้ทดสอบ', department: 'คลังยา',
  record_count: 1, details, created_at: new Date().toISOString(),
});
const ROWS = [
  row(1, 'update_drug_loan', { drug_name: 'ยาทดสอบ', counterparty: 'รพ.ทดสอบ' }),
  row(2, 'add_work_schedule', { person: 'คนที่หนึ่ง' }),
  row(3, 'edit_work_schedule', { person: 'คนที่สอง' }),
  row(4, 'delete_work_schedule', { person: 'คนที่สาม' }),
  row(5, 'send_dmsic', { dmsic_file: 'INVENTORY', period: '256912', result: 'ok', rows: 7 }),
];

test('กระดิ่งแสดงแก้ไขยืม-คืนและตารางงานถูกข้อความ', async ({ page }) => {
  test.setTimeout(60_000);
  let asked = '';
  await page.route('**/rest/v1/audit_logs?*', async (route) => {
    const url = decodeURIComponent(route.request().url());
    if (route.request().method() !== 'GET' || !url.includes('submit_requisition')) return route.fallback();
    asked = url;
    await route.fulfill({
      status: 200, contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      // คืนเฉพาะ action ที่แอปขอ เหมือนฐานข้อมูลจริง
      body: JSON.stringify(ROWS.filter(r => new RegExp(`[(,"]${r.action}[),"]`).test(url))),
    });
  });
  await login(page);
  await expect.poll(() => asked).toBeTruthy();
  await page.getByTitle('การแจ้งเตือน').click();
  await expect(page.getByText('ผู้ทดสอบ แก้ไขรายการยืม-คืน "ยาทดสอบ" · รพ.ทดสอบ')).toBeVisible();
  await expect(page.getByText('ผู้ทดสอบ เพิ่มตารางการทำงาน ของ คนที่หนึ่ง')).toBeVisible();
  await expect(page.getByText('ผู้ทดสอบ แก้ตารางการทำงาน ของ คนที่สอง')).toBeVisible();
  await expect(page.getByText('ผู้ทดสอบ ลบตารางการทำงาน ของ คนที่สาม')).toBeVisible();
  await expect(page.getByText('ผู้ทดสอบ ส่งแฟ้ม 5 คงคลัง งวด 256912 เข้า DMSIC 7 แถว')).toBeVisible();
});
