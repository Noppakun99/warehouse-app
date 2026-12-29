/**
 * แถบปุ่มล่างจอ + การ์ดแนะนำของผู้เบิก (Dashboard Phase 3 — ข้อตกลง 20/23/27)
 *
 * อ่านอย่างเดียวทั้งไฟล์ — ไม่กดบันทึก/ส่งอะไร (ไม่มี DB ทดสอบแยก)
 * บัญชี `test` = ผู้เบิก หน่วยงาน "ห้องยา G" — เคสหน่วยงานอื่นใช้วิธีแก้ department ใน sessionStorage แล้ว reload
 * (แอปอ่าน auth จาก sessionStorage — ไม่แตะ DB)
 * ⚠️ ช่องกรองหน่วยงานโชว์ "ทุกหน่วยงาน" ชั่วครู่ก่อนตั้งค่าเสร็จ → ตรวจค่าหลังตารางโหลดเสร็จ (`openDispense`) เท่านั้น
 *    ไม่งั้นเทส "ไม่กรอง" ผ่านหลอกจากจังหวะนั้น (เคยเกิด 11/10/2569)
 */
import { test, expect } from '@playwright/test';
import { login, dismissStartupPopup } from './helpers/auth.js';

test.use({ viewport: { width: 375, height: 812 } });

const bottomNav = (page) => page.getByRole('navigation', { name: 'เมนูลัด' });
// มือถือ: ตัวกรองรองอยู่ใน bottom sheet (FilterSheet) — หน้าเห็นแค่บรรทัด "กรอง: …" + ปุ่ม "ตัวกรอง (N)"
const filterSummary = (page) => page.getByText(/^กรอง: /);
const filterBtn = (page) => page.getByRole('button', { name: /^ตัวกรอง/ });

async function setDepartment(page, department) {
  await page.evaluate((d) => {
    const a = JSON.parse(sessionStorage.getItem('wh_auth'));
    sessionStorage.setItem('wh_auth', JSON.stringify({ ...a, department: d }));
  }, department);
  await page.reload();
  await expect(bottomNav(page).getByRole('button', { name: 'หน้าหลัก' })).toHaveAttribute('aria-current', 'page', { timeout: 15_000 });
}

// เปิดหน้าประวัติเบิกแล้วรอตารางหลักโหลดเสร็จ (request ที่ตัวกรองถูกตั้งแล้ว) ก่อนให้ตรวจค่า
const isMainLoad = (r) => { const u = decodeURIComponent(r.url()); return u.includes('/rest/v1/dispense_logs?select=*') && u.includes('order=dispense_date.desc'); };
async function openDispense(page, click) {
  const done = page.waitForResponse(isMainLoad, { timeout: 30_000 });
  await click();
  await done;
  await expect(page.getByRole('heading', { name: 'ประวัติเบิกจ่าย' })).toBeVisible();
}

test.describe('แถบปุ่มล่างจอ — ผู้เบิก 375px', () => {
  test.beforeEach(async ({ page }) => {
    await login(page);
  });

  test('มี 4 ปุ่ม และซ่อนบนจอคอม', async ({ page }) => {
    const nav = bottomNav(page);
    await expect(nav).toBeVisible();
    await expect(nav.getByRole('button')).toHaveText(['หน้าหลัก', 'คืนยา', 'ประวัติเบิก', 'เมนู']);
    await nav.getByRole('button', { name: 'เมนู' }).click();
    await expect(page.getByRole('button', { name: 'ออกจากระบบ' }).first()).toBeVisible();
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(nav).toBeHidden();
  });

  test('ประวัติเบิก: ตั้งตัวกรองหน่วยงานตัวเอง (ชื่อ app_users → dispense_logs) และไม่มีการโหลดแบบไม่กรอง', async ({ page }) => {
    await setDepartment(page, 'ER (ฉุกเฉิน)');
    const loads = [];
    page.on('request', (r) => {
      const u = decodeURIComponent(r.url());
      if (r.method() === 'GET' && u.includes('/rest/v1/dispense_logs?select=*') && u.includes('order=dispense_date.desc')) loads.push(u);
    });
    await bottomNav(page).getByRole('button', { name: 'ประวัติเบิก' }).click();
    await expect(page.getByRole('heading', { name: 'ประวัติเบิกจ่าย' })).toBeVisible();
    await expect(filterSummary(page)).toHaveText('กรอง: ER', { timeout: 30_000 });
    await expect(filterBtn(page)).toHaveAccessibleName('ตัวกรอง (1)');
    await expect.poll(() => loads.length, { timeout: 15_000 }).toBeGreaterThan(0);
    expect(loads.filter(u => !u.includes('department=eq.ER')), 'มีการโหลดตารางแบบไม่กรองหน่วยงาน').toEqual([]);
  });

  test('ประวัติเบิก: หน่วยงานที่ไม่มีประวัติเบิก → เปิดแบบไม่กรอง · เมนู sidebar ไม่ตั้งตัวกรอง', async ({ page }) => {
    test.setTimeout(90_000);   // เปิดหน้าประวัติเบิก 3 รอบ (2 รอบไม่กรอง = โหลดทั้งตาราง) เกิน 30 วิได้
    // บัญชี test (ห้องยา G) ปุ่มแถบล่าง → ห้องยาG
    await openDispense(page, () => bottomNav(page).getByRole('button', { name: 'ประวัติเบิก' }).click());
    await expect(filterSummary(page)).toHaveText('กรอง: ห้องยาG');
    // จากหน้าที่กรองอยู่ ไปเมนู sidebar → ต้องไม่พาตัวกรองติดไปด้วย
    await openDispense(page, async () => {
      await page.getByRole('button', { name: 'เปิดเมนู' }).click();
      await page.getByRole('button', { name: 'ประวัติเบิกจ่าย', exact: true }).click();
    });
    await expect(filterSummary(page)).toHaveCount(0);
    await expect(filterBtn(page)).toHaveAccessibleName('ตัวกรอง');
    // หน่วยงานที่ไม่มีประวัติเบิก → ไม่กรอง
    await setDepartment(page, 'ทดลองระบบ');
    await openDispense(page, () => bottomNav(page).getByRole('button', { name: 'ประวัติเบิก' }).click());
    await expect(filterSummary(page)).toHaveCount(0);
  });

  test('ตัวกรองบนมือถือ (bottom sheet): เลือกหน่วยงาน → ตารางกรองตาม · ล้างได้ · จอคอมยังเป็นแถวเดิม', async ({ page }) => {
    await openDispense(page, async () => {
      await page.getByRole('button', { name: 'เปิดเมนู' }).click();
      await page.getByRole('button', { name: 'ประวัติเบิกจ่าย', exact: true }).click();
    });
    await expect(page.getByPlaceholder('ทุกหน่วยงาน')).toHaveCount(0);   // ช่องหน่วยงานไม่ค้างบนจอ
    await filterBtn(page).click();
    const sheet = page.getByRole('dialog', { name: 'ตัวกรอง' });
    await expect(sheet).toBeVisible();
    await sheet.getByPlaceholder('ทุกหน่วยงาน').click();
    const filtered = page.waitForResponse(r => decodeURIComponent(r.url()).includes('dispense_logs?select=*') && decodeURIComponent(r.url()).includes('department=eq.ER'), { timeout: 30_000 });
    await sheet.getByText('ER', { exact: true }).click();
    await filtered;
    await sheet.getByRole('button', { name: 'ดูผลลัพธ์' }).click();
    await expect(sheet).toBeHidden();
    await expect(filterSummary(page)).toHaveText('กรอง: ER');
    await expect(filterBtn(page)).toHaveAccessibleName('ตัวกรอง (1)');
    // แผงอยู่เหนือแถบล่าง (z) — ปุ่มล้างกดได้จริง
    await filterBtn(page).click();
    await sheet.getByRole('button', { name: 'ล้างตัวกรอง' }).click();
    await sheet.getByRole('button', { name: 'ดูผลลัพธ์' }).click();
    await expect(filterSummary(page)).toHaveCount(0);
    // จอคอม: ไม่มีปุ่มตัวกรอง ช่องหน่วยงานอยู่ในแถวเดิม
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(filterBtn(page)).toHaveCount(0);
    await expect(page.getByPlaceholder('ทุกหน่วยงาน')).toBeVisible();
  });

  test('ประวัติรับยาบนมือถือ: ตัวกรองบริษัท/ชนิดยา/วันที่อยู่ใน bottom sheet', async ({ page }) => {
    await page.getByRole('button', { name: 'เปิดเมนู' }).click();
    // "ประวัติรับยา" เป็นเมนูชั้นบนทุก role (เลิกเมนูย่อย "รับยา" 23/12/2569)
    await page.getByRole('button', { name: 'ประวัติรับยา', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'ประวัติรับยา' })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByPlaceholder('ค้นหาบริษัท...')).toHaveCount(0);
    await filterBtn(page).click();
    const sheet = page.getByRole('dialog', { name: 'ตัวกรอง' });
    await expect(sheet.getByPlaceholder('ค้นหาบริษัท...')).toBeVisible();
    await expect(sheet.getByPlaceholder('ทุกชนิดยา')).toBeVisible();
    const box = await sheet.boundingBox();
    expect(box.width).toBeLessThanOrEqual(375);
  });

  // อ่านอย่างเดียว — ค้นยา 1 ตัว → แผงยาที่เลือกต้องเป็นการ์ด ไม่ใช่ตารางที่ต้องเลื่อนแนวนอน (รูปจาก user 04/11/2569)
  async function expectDrugCards(page) {
    await page.getByPlaceholder(/ค้นหา/).first().fill('Baclofen 10mg');
    await page.getByRole('button', { name: /^Baclofen 10mg(?!.*\d{6})/ }).first().click();   // แถวใน dropdown — การ์ดรายการหลักของหน้ารับยาเป็น button เหมือนกันแต่มีรหัสยาในชื่อ
    await expect(page.getByText(/^รหัส \S+ · หน่วย /)).toBeVisible({ timeout: 30_000 });      // เข้าแผงยาที่เลือกแล้ว
    const card = page.getByRole('button', { name: /Lot .*Exp /i }).first();
    await expect(card).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('table')).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth), 'หน้าเลื่อนแนวนอน').toBeLessThanOrEqual(375);
    await card.click();
    await expect(page.getByText('หน่วยงาน', { exact: true }).or(page.getByText('บริษัท', { exact: true })).first()).toBeVisible();
  }

  test('ค้นยาในประวัติเบิก/ประวัติรับบนมือถือ: เป็นการ์ด ไม่ต้องเลื่อนแนวนอน · แตะเปิดรายละเอียด · จอคอมยังเป็นตาราง', async ({ page }) => {
    test.setTimeout(90_000);   // 2 หน้าประวัติ + ค้นยา 2 รอบ
    await openDispense(page, async () => {
      await page.getByRole('button', { name: 'เปิดเมนู' }).click();
      await page.getByRole('button', { name: 'ประวัติเบิกจ่าย', exact: true }).click();
    });
    await expectDrugCards(page);
    await page.locator('.fixed.inset-0.z-50').first().click({ position: { x: 10, y: 10 } });
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(page.locator('table').first()).toBeVisible();
    await page.setViewportSize({ width: 375, height: 812 });

    await page.getByRole('button', { name: 'เปิดเมนู' }).click();
    await page.getByRole('button', { name: 'ประวัติรับยา', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'ประวัติรับยา' })).toBeVisible({ timeout: 15_000 });
    await expectDrugCards(page);
  });

  test('หน้าเบิกยาออนไลน์ไม่มีแถบล่าง (มีแถบปุ่มของตัวเอง)', async ({ page }) => {
    await page.getByRole('button', { name: 'เปิดเมนู' }).click();
    await page.getByRole('button', { name: 'เบิกยาออนไลน์', exact: true }).click();
    await expect(page.getByText(/ค้นหายาในคลัง|ใบเบิก/).first()).toBeVisible({ timeout: 10_000 });
    await expect(bottomNav(page)).toBeHidden();
  });

  // รูปจาก user 14/12/2569 (ห้องยา 1 iPhone): เปิดตะกร้าจากการ์ด "ตะกร้าค้าง → เบิกต่อ" = page 'requisition-cart'
  // ซึ่งไม่อยู่ใน NO_BOTTOM_NAV → แถบล่างทับแถบ "ส่งใบเบิก" เหลือขอบน้ำเงินโผล่นิดเดียว
  // ตะกร้าค้างจำลองด้วย route (ไม่แตะ DB) · ปิดการเขียนทุกตัว
  test('ตะกร้าที่เปิดจากการ์ดตะกร้าค้าง: ไม่มีแถบล่าง ปุ่มส่งใบเบิกไม่ถูกบัง', async ({ page }) => {
    const draft = {
      user_id: 0, department: 'ห้องยา G', requester_name: 'test', req_type: null, updated_at: new Date().toISOString(),
      items: [{ code: '1000227', name: 'Acetaminophen 500mg ,Para', unit: 'เม็ด', lot: null, drugType: 'Tablet', requestedQty: 1000,
        entryPack: 1000, entryLabel: 'กล่อง (1,000 เม็ด)', entryUnit: null, entryInner: null, entryHint: null, note: '', addedAt: new Date().toISOString() }],
    };
    await page.route('**/rest/v1/**', (route) => {
      const r = route.request();
      if (r.method() !== 'GET' && r.method() !== 'HEAD') return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
      if (r.url().includes('/requisition_cart_draft')) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(draft) });
      return route.continue();
    });
    await page.setViewportSize({ width: 375, height: 560 });
    await page.reload();
    await page.getByRole('button', { name: 'เบิกต่อ' }).click({ timeout: 15_000 });
    const send = page.getByRole('button', { name: /^ส่งใบเบิก/ });
    await expect(send).toBeVisible({ timeout: 15_000 });
    await expect(bottomNav(page)).toBeHidden();
    // คงเหลือในตะกร้ามีบรรทัดกล่องเหมือนหน้าค้นหา (user 14/12/2569 — เดิมโชว์แค่ 74,000 เม็ด)
    await expect(page.getByText(/^= \d[\d,]* กล่อง/)).toBeVisible();
    // 28/12/2569 (iPhone เปิดจากไอคอนหน้าโฮม): แถบปุ่ม fixed ลอยกลางจอทับรายการยา → จอเล็กอยู่ท้ายรายการ ไม่ตรึงขอบจอ
    const bar = page.getByTestId('cart-submit-bar');
    expect(await bar.evaluate(e => getComputedStyle(e).position)).toBe('static');
    await send.scrollIntoViewIfNeeded();
    const s = await send.boundingBox();
    expect(s.y + s.height, 'ปุ่มส่งใบเบิกล้นขอบล่างจอ').toBeLessThanOrEqual(560);
    const note = await page.getByRole('button', { name: 'เพิ่มหมายเหตุ' }).last().boundingBox();
    expect(s.y, 'ปุ่มส่งใบเบิกทับรายการยา').toBeGreaterThanOrEqual(note.y + note.height);
    await page.setViewportSize({ width: 1280, height: 560 });
    expect(await bar.evaluate(e => getComputedStyle(e).position)).toBe('fixed');
  });

  // user แจ้ง 28/12/2569: ห้องยา G กดส่งใบแล้วไม่เคยถาม "ลืมเบิกไหม" (เดิมปิดไว้ให้หน่วยงานเบิกถี่) + ขอนโยบายเปลี่ยนคืนในหน้าเบิก
  // ปิดการเขียนทุกตัว — นับคำขอส่งใบที่ถูกกันไว้แทน
  test('กดส่งใบเบิก: ถามยาที่ถึงรอบแต่ลืมเบิก · เบิกเพิ่มแล้วไม่ถามซ้ำ · ตะกร้าบอกนโยบายเปลี่ยนคืน', async ({ page }) => {
    test.setTimeout(60_000); // โหลดประวัติเบิกทั้งปีของห้องยา G
    const draft = {
      user_id: 0, department: 'ห้องยา G', requester_name: 'test', req_type: 'drug', updated_at: new Date().toISOString(),
      items: [{ code: '1000270', name: 'SalbutamolSulfate 2mg', unit: 'เม็ด', lot: null, drugType: 'Tablet', requestedQty: 1000,
        entryPack: 1000, entryLabel: 'กล่อง (1,000 เม็ด)', entryUnit: null, entryInner: null, entryHint: null, note: '', addedAt: new Date().toISOString() }],
    };
    const submits = [];
    await page.route('**/rest/v1/**', (route) => {
      const r = route.request();
      if (r.method() !== 'GET' && r.method() !== 'HEAD') {
        if (r.url().includes('/rpc/') && r.url().includes('requisition')) submits.push(r.url());
        return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
      }
      if (r.url().includes('/requisition_cart_draft')) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(draft) });
      return route.continue();
    });
    await page.reload();
    await page.getByRole('button', { name: 'เบิกต่อ' }).click({ timeout: 15_000 });
    // บรรทัด "เบิกล่าสุด" ขึ้น = ประวัติเบิกโหลดเสร็จ ป๊อปอัปมีข้อมูลแล้ว
    await expect(page.getByText(/เบิกล่าสุด/).first()).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('lot-policy').first()).toContainText(/เปลี่ยนคืน/, { timeout: 15_000 });
    const send = page.getByRole('button', { name: /^ส่งใบเบิก/ });
    await send.click();
    await expect(page.getByText('ลืมเบิกยารายการอื่นไหม')).toBeVisible();
    expect(await page.getByTestId('due-list').getByRole('listitem').count()).toBeGreaterThan(0);
    expect(submits, 'ต้องถามก่อนส่ง').toHaveLength(0);
    const no = await page.getByRole('button', { name: 'ไม่เบิกเพิ่ม ส่งใบเลย' }).boundingBox();
    expect(no.y + no.height, 'ปุ่มป๊อปอัปล้นจอ').toBeLessThanOrEqual(812);
    await page.getByRole('button', { name: 'เบิกเพิ่ม', exact: true }).click();
    await expect(page.getByTestId('regular-row').first()).toBeVisible({ timeout: 20_000 });
    await page.getByRole('button', { name: /ตะกร้า/ }).last().click();
    await send.click();
    await expect(page.getByText('ลืมเบิกยารายการอื่นไหม')).toBeHidden();
    // ยามีกำหนดเปลี่ยนคืน → ต้องยืนยันว่าใช้ทันก่อนส่ง (user สั่ง 28/12/2569)
    await expect(page.getByTestId('use-list')).toContainText('SalbutamolSulfate 2mg');
    await expect(page.getByTestId('use-list')).toContainText(/ตามเรทเบิกเดิม|ไม่มีเรทเบิก/);
    expect(submits, 'ต้องยืนยันก่อนส่ง').toHaveLength(0);
    await page.getByRole('button', { name: 'กลับไปแก้จำนวน' }).click();
    expect(submits, 'กลับไปแก้ = ไม่ส่ง').toHaveLength(0);
    await send.click();
    await page.getByRole('button', { name: 'ยืนยัน ใช้ทัน' }).click();
    await expect.poll(() => submits.length, { timeout: 15_000 }).toBeGreaterThan(0);
  });

  test('หน้าคืนยา: ปุ่มบันทึกไม่ถูกแถบล่างบัง', async ({ page }) => {
    // จอเตี้ยให้ฟอร์มยาวกว่าจอ → แถบบันทึก (sticky) ต้องติดขอบล่างจริง ไม่งั้นเทสผ่านแม้แถบจมใต้แถบล่าง
    await page.setViewportSize({ width: 375, height: 560 });
    await bottomNav(page).getByRole('button', { name: 'คืนยา' }).click();
    const save = page.getByRole('button', { name: 'บันทึกการคืนยา' });
    await expect(save).toBeVisible({ timeout: 10_000 });
    const s = await save.boundingBox();
    const n = await bottomNav(page).boundingBox();
    expect(s.y + s.height, 'ปุ่มบันทึกจมใต้แถบล่าง').toBeLessThanOrEqual(n.y + 1);
  });

  test('ปุ่มย้อนของมือถือ/เบราว์เซอร์ = กลับหน้าก่อนในแอป (ไม่ออกจากแอป)', async ({ page }) => {
    const active = () => bottomNav(page).locator('[aria-current="page"]');
    await bottomNav(page).getByRole('button', { name: 'คืนยา' }).click();
    await expect(active()).toHaveText('คืนยา');
    await bottomNav(page).getByRole('button', { name: 'ประวัติเบิก' }).click();
    await expect(active()).toHaveText('ประวัติเบิก');
    await page.goBack();
    await expect(active()).toHaveText('คืนยา');
    await page.goBack();
    await expect(active()).toHaveText('หน้าหลัก');
    // ปุ่มย้อนบน header ของแอป (BackButton) ใช้ history ชุดเดียวกัน
    await bottomNav(page).getByRole('button', { name: 'คืนยา' }).click();
    await page.getByRole('button', { name: 'ย้อนกลับ' }).first().click();
    await expect(active()).toHaveText('หน้าหลัก');
  });

  test('บัตรยาเต็มจอ: กดย้อน = ปิดบัตร อยู่หน้าเดิม · ปิดด้วย X แล้วกดย้อนไม่เด้งบัตรกลับ', async ({ page }) => {
    const open = async () => {
      await page.getByRole('button', { name: /ค้นหายา — ชื่อ, รหัส/ }).click();
      await page.getByLabel('ค้นหายาหรือเมนู').fill('baclofen');
      await page.getByText('Baclofen 10mg').first().waitFor({ timeout: 30_000 });
      await page.getByLabel('ค้นหายาหรือเมนู').press('Enter');
      await expect(page.getByRole('dialog', { name: /บัตรยา/ })).toBeVisible({ timeout: 15_000 });
    };
    await bottomNav(page).getByRole('button', { name: 'คืนยา' }).click();
    await bottomNav(page).getByRole('button', { name: 'หน้าหลัก' }).click();
    await open();
    await page.goBack();
    await expect(page.getByRole('dialog', { name: /บัตรยา/ })).toBeHidden();
    await expect(bottomNav(page).locator('[aria-current="page"]')).toHaveText('หน้าหลัก');

    await open();
    await page.getByRole('dialog', { name: /บัตรยา/ }).getByRole('button', { name: 'ปิด', exact: true }).first().click();
    await expect(page.getByRole('dialog', { name: /บัตรยา/ })).toBeHidden();
    await page.goBack();   // entry ของบัตรถูกถอยไปแล้ว → ย้อนครั้งนี้ = กลับหน้าคืนยา
    await expect(page.getByRole('dialog', { name: /บัตรยา/ })).toBeHidden();
    await expect(bottomNav(page).locator('[aria-current="page"]')).toHaveText('คืนยา');
  });

  test('การ์ดแนะนำ: ปุ่มพาไปหน้าถูก · ปิดไม่ได้ (ทางเข้าเบิกยาออนไลน์)', async ({ page }) => {
    const card = page.locator('section', { hasText: 'เริ่มต้นใช้งาน' });
    await expect(card).toBeVisible({ timeout: 10_000 });
    await expect(card.getByRole('button', { name: 'ไม่ต้องแสดงอีก' })).toHaveCount(0);
    await card.getByRole('button', { name: 'ค้นหายา' }).click();
    await expect(page.getByPlaceholder(/ค้นหายา/).last()).toBeFocused();
    await page.keyboard.press('Escape');

    await card.getByRole('button', { name: /^เบิกยาออนไลน์/ }).click();
    // หน้าเบิกยาออนไลน์ไม่มีแถบล่าง (มีแถบปุ่มของตัวเอง) → ตรวจที่หน้าเบิกแทน aria-current
    await expect(page.getByText(/ค้นหายาในคลัง|ใบเบิก/).first()).toBeVisible({ timeout: 10_000 });
    await expect(bottomNav(page)).toBeHidden();
  });
});

test.describe('ติดตั้งเป็นแอป (PWA) + บัตรยา → การ์ดคลัง lot (staff)', () => {
  test('ลบแถวจากการ์ดยาที่ค้น: การ์ดหายทันที ลบซ้ำไม่ได้ · วันที่เบิกเป็น พ.ศ. Exp เป็น ค.ศ. (ปิดการเขียนทุกตัว ไม่แตะ DB)', async ({ page }) => {
    const writes = [];
    await page.route('**/rest/v1/**', (route) => {
      const m = route.request().method();
      if (m === 'GET' || m === 'HEAD') return route.continue();
      writes.push(`${m} ${new URL(route.request().url()).pathname}`);
      return route.fulfill({ status: 200, contentType: 'application/json', body: '[{"id":1}]' });
    });
    await login(page, process.env.TEST_STAFF_USER || 'Kao_9', process.env.TEST_STAFF_PASS || '96409999');
    await dismissStartupPopup(page, 15_000);
    await page.getByRole('button', { name: 'เปิดเมนู' }).click();
    await page.getByRole('button', { name: 'ประวัติเบิกจ่าย', exact: true }).click();
    await page.getByPlaceholder(/ค้นหา/).first().fill('Baclofen 10mg');
    await page.getByRole('button', { name: /^Baclofen 10mg(?!.*\d{6})/ }).first().click();
    const cards = page.getByRole('button', { name: /Lot .*Exp /i });
    await expect(cards.first()).toBeVisible({ timeout: 30_000 });
    await expect(cards.first()).toContainText(/\/25\d\d/);                  // วันที่เบิก พ.ศ.
    await expect(cards.first()).toContainText(/Exp \d+\/\d+\/20\d\d/);      // Exp ค.ศ.
    const before = await cards.count();
    await cards.first().click();
    const del = page.getByRole('button', { name: 'ลบ', exact: true });
    test.skip(!(await del.isVisible().catch(() => false)), 'บัญชีนี้ไม่ใช่ admin');
    await del.click();
    await page.getByRole('button', { name: 'ลบรายการ', exact: true }).click();   // ConfirmModal แทน window.confirm
    await expect(cards).toHaveCount(before - 1);
    expect(writes.filter(w => w.includes('/dispense_logs')), 'ลบครั้งเดียว').toHaveLength(1);
  });

  test('Chrome ยอมรับว่าติดตั้งได้ (ไม่มี installability error) + manifest/ไอคอนโหลดได้', async ({ page }) => {
    await page.goto('/');
    const res = await page.request.get('/manifest.webmanifest');
    expect(res.ok()).toBeTruthy();
    const m = await res.json();
    expect(m.short_name).toBe('คลังยา');
    for (const ic of m.icons) expect((await page.request.get(ic.src)).ok(), ic.src).toBeTruthy();
    expect((await page.request.get('/apple-touch-icon.png')).ok()).toBeTruthy();
    const cdp = await page.context().newCDPSession(page);
    await expect.poll(async () => (await cdp.send('Page.getInstallabilityErrors')).installabilityErrors.map(e => e.errorId), { timeout: 15_000 })
      .toEqual([]);
  });

  test('ย้อนจากการ์ดคลัง lot ที่เปิดจากบัตรยา → กลับหน้าเดิม บัตรไม่เด้งค้าง', async ({ page }) => {
    await login(page, process.env.TEST_STAFF_USER || 'Kao_9', process.env.TEST_STAFF_PASS || '96409999');
    await dismissStartupPopup(page, 15_000);   // popup คืนบริษัทของ staff โผล่ช้ากว่าที่ login() รอ (4 วิ) แล้วบังปุ่ม
    const nav = bottomNav(page);
    await nav.getByRole('button', { name: 'ตรวจนับ' }).click();
    await page.getByRole('button', { name: 'ค้นหายา / เมนู' }).first().click();
    await page.getByLabel('ค้นหายาหรือเมนู').fill('baclofen');
    await page.getByText('Baclofen 10mg').first().waitFor({ timeout: 30_000 });
    await page.getByLabel('ค้นหายาหรือเมนู').press('Enter');
    await page.getByRole('button', { name: 'เปิดการ์ดคลัง lot' }).click({ timeout: 15_000 });
    await expect(page.getByRole('dialog', { name: /บัตรยา/ })).toBeHidden();
    await expect(page.getByText('ประวัติทุก lot ทุกเดือน')).toBeVisible({ timeout: 15_000 });   // ถึงหน้าการ์ดคลัง lot จริง
    await page.goBack();
    await expect(page.getByText('ประวัติทุก lot ทุกเดือน')).toBeHidden();
    await expect(nav.locator('[aria-current="page"]')).toHaveText('ตรวจนับ');
    await expect(page.getByRole('dialog', { name: /บัตรยา/ })).toBeHidden();
  });
});
