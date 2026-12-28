# Expiry Alert Edge Function (แทน Apps Script)

Supabase Edge Function ที่ทำหน้าที่แจ้งเตือนยาใกล้หมดอายุผ่าน email (แทน Google Apps Script เดิม)

- **Function**: [supabase/functions/expiry-alert/index.ts](../supabase/functions/expiry-alert/index.ts)
- **Cron migration**: [expiry_alert_cron.sql](../expiry_alert_cron.sql)
- **Email**: Gmail SMTP (nodemailer) — ใช้ App Password ของ Gmail account

## เนื้อหา email (3 section)

1. **ยาหมดอายุแล้ว** + **2. ยาใกล้หมดอายุ** (ภายใน `WARNING_DAYS`) — ตาราง 11 คอลัมน์:
   `โซน · ตำแหน่ง · ชนิดยา · ชื่อยา · Lot · Exp · คงเหลือ · หน่วย · บริษัท · นโยบายเปลี่ยนยา · คงเหลือ(วัน)`
   - **โซน** = ตัวอักษรนำหน้าของ `location` (E-1-4 → E) — logic เดียวกับ `zoneOf` ใน [App.jsx](../src/App.jsx) (pill กรองโซนในโมดอลใกล้หมดอายุ)
3. **ถึงกำหนดแจ้งเปลี่ยน/คืนบริษัทก่อนพ้นกำหนด** (status `due`+`overdue`) — สิทธิ์เปลี่ยน/คืนยากับบริษัทหมด*ก่อน* exp
   - ตาราง 7 คอลัมน์: `สถานะ · ชื่อยา · Lot · บริษัท · Exp · ต้องคืนภายใน · นโยบาย(เต็ม)`
   - logic port ตรงจาก [src/lib/swapPolicy.js](../src/lib/swapPolicy.js) (`parseReturnPolicy` + `computeReturnStatus`, buffer 60 วัน) → ต้องตรงกับ popup "แจ้งหัวหน้า" ในแอป (`fetchSwapReturnDue`). **แก้ logic ที่ swapPolicy.js ต้อง sync มา index.ts ด้วย** (copy ไม่ใช่ import — Deno รัน node module ตรงไม่ได้)
   - **coverage check (เรท)**: ถ้ายายังเบิกใช้และของจะหมดเองก่อน deadline (คงเหลือรวมต่อรหัส÷เรท 6 เดือน < วันถึง deadline) → แถวจาง + ป้าย "คาดว่าจะหมดเองก่อน" + ดันลงล่าง (*ไม่ตัดออก*). ยาไม่มีเรท (นิ่ง) = ต้องคืน. ดู CONTEXT.md §"ความจำเป็นต้องคืน" — port `fetchUsageRates` + packSize เข้า index.ts ด้วย
   - **นโยบายเต็ม (raw)** ราย*รหัสยา* จากบิลรับล่าสุด (`receive_logs.drug_swap_policy`) — ยืนยันว่าเป็น policy ของยานั้นจริง
   - email ส่งแม้ไม่มียาใกล้หมดอายุ ถ้ามีรายการถึงกำหนดคืน (subject รวมทั้งสองยอด)
   - **section นี้มีเฉพาะ email** — LINE ไม่มี (โดยเจตนา)

## ฟรี 100%

| Component | Cost |
|---|---|
| Supabase Edge Function | ฟรี (500K invocations/เดือน, ใช้ ~30) |
| pg_cron + pg_net | ฟรี (included) |
| Gmail SMTP | ฟรี (500 email/วัน, ใช้ 1) |

## Setup (ทำครั้งเดียว)

### 1. สร้าง Gmail App Password
1. ไปที่ https://myaccount.google.com/security
2. เปิด **2-Step Verification** ก่อน (จำเป็น)
3. ไปที่ https://myaccount.google.com/apppasswords
4. สร้าง App Password ใหม่ ตั้งชื่อ "Supabase Expiry Alert"
5. copy รหัส 16 หลัก (เช่น `abcd efgh ijkl mnop`)

### 2. ตั้ง Supabase Secrets

```bash
supabase secrets set GMAIL_USER=noppakun.kao1234@gmail.com
supabase secrets set GMAIL_APP_PASSWORD=abcdefghijklmnop
supabase secrets set ALERT_EMAILS=noppakun.kao1234@gmail.com,nasamax2000gtr@gmail.com,lovelovetai1@gmail.com,angelmatsu888888@gmail.com
supabase secrets set WARNING_DAYS=400
supabase secrets set REQ_ALERT_EMAILS=kaokkk3@gmail.com,noppakun.kao1234@gmail.com   # อีเมลใบเบิกออนไลน์ใหม่ (11/12/2569) · ว่าง = ส่งแค่ LINE
```

> `SUPABASE_URL` และ `SUPABASE_SERVICE_ROLE_KEY` มีอยู่แล้วใน secrets (default)

### 3. Deploy Edge Function

```bash
supabase functions deploy expiry-alert
```

### 4. ทดสอบ manual ก่อน enable cron

```bash
curl -X POST "https://<PROJECT_REF>.supabase.co/functions/v1/expiry-alert" \
  -H "Authorization: Bearer <ANON_KEY>" \
  -H "Content-Type: application/json"
```

ตรวจสอบ:
- response JSON ควรได้ `{ ok: true, total: N, expired: X, nearExpiry: Y }`
- เช็ค email ว่ามาถึงไหม

### 5. เปิด cron รายวัน

1. เปิด `expiry_alert_cron.sql`
2. แทนค่า:
   - `<PROJECT_REF>` → ref ของ project (เช่น `kgjocnfafhqqioneqapk`)
   - `<ANON_KEY_OR_SERVICE_ROLE>` → anon key
3. รันใน **Supabase Dashboard → SQL Editor** ทั้งไฟล์
4. ตรวจสอบว่า job ตั้งสำเร็จ:
   ```sql
   SELECT * FROM cron.job;
   ```

## Trigger จากแอป (optional)

ถ้าต้องการปุ่ม "ส่งแจ้งเตือนเดี๋ยวนี้" ในแอป:

```js
// ใน component (admin only)
const { data, error } = await supabase.functions.invoke('expiry-alert');
if (error) alert('ส่งล้มเหลว: ' + error.message);
else alert(`ส่งสำเร็จ ${data.total} รายการ`);
```

## ช่องทาง LINE กลุ่ม (เพิ่มควบคู่ email)

Edge Function เดียวกันส่งได้ทั้ง email + LINE — เลือกด้วย `channel` ใน request body:

| body | ช่องทาง | ใช้โดย |
|---|---|---|
| `{}` หรือ `{"channel":"email"}` | email | cron `expiry-alert-weekdays` (แอปไม่ได้เรียกฟังก์ชันนี้ — ไม่มีปุ่ม ตรวจ 17 ส.ค. 2026: `src/` invoke แค่ `line-quota`/`scan-invoice`) |
| `{"channel":"line"}` | LINE รายสัปดาห์ (รายการหมดอายุเต็ม) | ~~cron `expiry-alert-line-weekly`~~ **ยกเลิกแล้ว 11/12/2569** (แทนด้วยสรุปรายวัน) — เรียกมือยังได้ |
| `{"channel":"summary"}` | LINE สรุปคลังยาประจำวัน | cron `expiry-alert-line-daily` (11/12/2569) |
| `{"channel":"requisition","id":<id>}` | LINE + อีเมล ใบเบิกออนไลน์ใหม่ | trigger `trg_notify_new_requisition_line` (11/12/2569) |
| `{"channel":"requisition_edit","id":<audit id>}` | LINE ผู้เบิกแก้ใบเบิก (ไม่มีอีเมล) | trigger `trg_notify_requisition_edit_line` บน `audit_logs` (23/12/2569) |
| `{"channel":"both"}` | ทั้งคู่ | ทดสอบ manual |

### สรุปรายวัน + ใบเบิกใหม่ (บอท "คลังยา" — user ตั้ง 09/12/2569 · deploy + เปิดใช้ 11/12/2569)

แทนข้อความหมดอายุ LINE วันจันทร์ — **อีเมลรายสัปดาห์ + อีเมลด่วนคงเดิม** · logic ล้วน [`_shared/dailySummary.js`](../supabase/functions/_shared/dailySummary.js) (golden test `npm run test:dailysummary`) · SQL [`line_daily_summary_cron.sql`](../line_daily_summary_cron.sql)

- **`summary`** — cron 08:00 ทุกวัน · ฟังก์ชันข้ามวันปิด (`closedReason`) ไม่ใช้รอบรายสัปดาห์ · กันส่งซ้ำวันเดียวกัน = อ่าน audit `line_daily_summary` `details->>sent=eq.true` (มี `date` วันนี้ = ข้าม · อ่านไม่ได้ = ไม่ส่ง fail-closed) · `force:true` ส่งซ้ำได้
  - ลำดับหัวข้อ (user สั่ง 14/12/2569): หมดอายุ/ใกล้หมดอายุ → **ใบเบิกออนไลน์รอลงชีท** → คืนบริษัท → ยาไม่มีของให้จ่าย (เดิมชื่อ "ยาจ่ายได้หมด · เพิ่งหมด" เปลี่ยน 28/12/2569 ให้อ่านง่าย) → ของรอตรวจรับ (golden test ตรวจลำดับ)
  - เนื้อหา: ยอดรวม + **เฉพาะที่แย่ลงตั้งแต่สรุปครั้งก่อน** — lot เข้าขั้น ≤365/180/90/30/หมดอายุ (key `code|lot|exp` รวม qty แถวซ้ำ) · ถึงกำหนดคืนบริษัทใหม่/เพิ่งเลยกำหนด · ยา**เพิ่งหมด** (ครั้งก่อนมีของจ่ายได้ วันนี้ 0 — ไม่นับยาตัดออก + ยา `สั่งเมื่อขอ` จาก `drug_reorder_config` เหมือน Rule #13 · user เลือก 11/12 เพราะ 58/61 รหัสเป็นสั่งเมื่อขอ) · ของรอตรวจรับ ยอดรวม + 5 บิลค้างนานสุด (ไม่มีบรรทัด "…และอีก" · ชื่อบริษัทตัด "บริษัท/จำกัด (มหาชน)" ด้วย `shortCompany` — user สั่ง 24/12/2569 ให้ข้อความไม่ยาวจนต้องกดอ่านเพิ่ม) · lot ที่เข้าช่วงใหม่อยู่ใต้ 🔶 · lot เพิ่งหมดอายุอยู่ใต้ ❌ (แยกบรรทัด 24/12/2569) · ใบเบิกออนไลน์รอลงชีท (เงื่อนไข `online-req.mjs --pending`)
  - ยอดครั้งก่อน (snapshot `{stages, instock, returnDue}` ~6 KB) เก็บใน `audit_logs.details.snapshot` ของแถวที่**ส่งสำเร็จ**เท่านั้น — ไม่มีตารางใหม่ (ADR-0016) · ครั้งแรก = `mode: baseline` ยอดรวมอย่างเดียว
- **`requisition`** — trigger AFTER INSERT ON `requisitions` → `net.http_post` (ยิงหลัง commit ไม่ปนธุรกรรม) · **ทุกเวลารวมวันหยุด** · ข้ามใบ rejected/cancelled/ไม่พบ · กันซ้ำด้วย audit `line_new_requisition` `details->>req_id`
  - ⚠️ trigger = `SECURITY DEFINER` + `search_path ''` + จับทุก error เป็น WARNING — `submit_requisition` เป็น INVOKER (anon อ่าน vault ไม่ได้) และ trigger ล้ม = หน่วยงานส่งใบไม่ได้ · ทดสอบ 11/12 ด้วย DO-block `SET LOCAL ROLE anon` + rollback: ส่งใบผ่าน คิว pg_net +1
  - ⚠️ **ทุก INSERT ลง `requisitions` ยิงบอท** รวม E2E test ที่เขียนลงระบบจริง
  - **อีเมลด้วย (user สั่ง 11/12/2569)** — ผู้รับจาก secret `REQ_ALERT_EMAILS` (แยกจาก `ALERT_EMAILS` ของอีเมลหมดอายุ) · ส่งอีเมลก่อน LINE เนื้อหาเดียวกับข้อความ LINE (`buildRequisitionText`) · subject `[ใบเบิกออนไลน์ใหม่] <หน่วยงาน> <เลขใบ> · N รายการ` · ผลลง audit แถวเดียวกับ LINE (`email_sent` / `email_error` / `email_recipients`) · **อีเมลล้มไม่ throw** (LINE ยังออก) · secret ว่าง = ข้ามอีเมล · กันซ้ำยังดูแค่ LINE `sent=true` → `force` ส่งซ้ำทั้งอีเมลและ LINE · dryRun คืน `emailRecipients`
- **`requisition_edit`** (user สั่ง 23/12/2569 — ห้องยา G แก้ใบ REQ-20261222-4042 เพิ่มยา คลังรู้แค่จากกระดิ่ง) — trigger AFTER INSERT ON `audit_logs` `WHEN action = 'requester_edit_requisition'` ส่ง `id` = **audit id** (ไม่ใช่ id ใบเบิก)
  - ผูกกับแถว audit ไม่ใช่ UPDATE ON `requisitions` เพราะแอปเขียนแถวนี้หลังผ่านด่านยอดจองซ้ำแล้วเท่านั้น (รอบที่ถอยเพราะชนไม่มีแถวนี้) และ `requisitions` ถูก UPDATE จากขั้นคลังอีกหลายจุด
  - ข้อความ `buildRequisitionEditText` (golden test Test 7): เลขใบ · ประเภท · จำนวนรายการตอนนี้ · `+ เพิ่ม …` / `− ตัด …` จาก `added_items`/`removed_items` (แสดงสูงสุด 10) · ไม่มีทั้งคู่ = "แก้จำนวน/หมายเหตุ" (audit ไม่เก็บรายละเอียดจำนวน) · ผู้แก้ + เวลา
  - ทุกหน่วยงาน (ไม่ใช่แค่ห้องยา G) ทุกเวลา · LINE อย่างเดียว · กันซ้ำด้วย audit `line_edit_requisition` `details->>audit_id` · ข้ามใบที่ลบแล้ว/rejected/cancelled
  - ความถี่: ~3 ครั้ง/30 วัน (ตรวจ 23/12/2569) — โควตาไม่กระทบ
  - deploy + เปิด trigger 23/12/2569 · ทดสอบ: dryRun audit 6475 ได้ข้อความถูก · DO-block `SET LOCAL ROLE anon` insert audit แล้ว rollback → trigger ผ่าน คิว pg_net +1 body `{"id","channel":"requisition_edit"}` ไม่มีแถวทดสอบค้าง
- โควตา: กลุ่ม 3 คน × (~22 สรุป + ~30 ใบเบิก) ≈ 160/300 ต่อเดือน · helper `pushWithQuota` กติกาเดียวกับบล็อก LINE รายสัปดาห์ (โควตาไม่พอ = ไม่ยิง + `line_quota_low`)
- ทดสอบ: `{"channel":"summary","dryRun":true}` คืน `summaryText` (+ `summarySkip` ถ้าวันนี้จะไม่ส่ง) · `{"channel":"requisition","id":<id>,"dryRun":true}` · `{"channel":"requisition_edit","id":<audit id>,"dryRun":true}`

### รอบการส่ง — ฟังก์ชันตัดสินเอง ไม่ใช่ cron (สำคัญ)

cron ยิงมาทุกวัน แล้ว **ฟังก์ชันตัดสินเองว่าวันนี้ส่งไหม** เพราะวันที่ส่งเลื่อนตามวันหยุดราชการ
ซึ่ง cron expression ล็อกไม่ได้ (โครงสร้างเดียวกับ `requisition-announce`)

| อีเมล/ช่องทาง | รอบ | ตัดสินโดย |
|---|---|---|
| `[แจ้งเตือน] ใกล้หมดอายุ N · ถึงกำหนดคืน N` (ฉบับหลัก) | **สัปดาห์ละครั้ง** — จันทร์ ถ้าจันทร์หยุดเลื่อนเป็นวันทำการแรกของสัปดาห์ | `closedReason()` + `isWeeklySlot()` |
| `[ด่วน] ยาหมดอายุค้างคลัง N รายการ` | **ทุกวันทำการ** (ข้ามเฉพาะวันที่คลังปิด) | `closedReason()` |
| LINE เข้ากลุ่ม | สัปดาห์ละครั้ง (เหมือนฉบับหลัก) | `closedReason()` + `isWeeklySlot()` |

**ทำไมฉบับ "[ด่วน]" ไม่เป็นรายสัปดาห์ด้วย** — มันส่งเฉพาะตอนมีของหมดอายุค้างคลังจริง ซึ่งเป็นปัญหาที่
ต้องรีบเก็บออก และในตัวอีเมลเขียนไว้เองว่า "จะแจ้งเตือนซ้ำทุกวันจนกว่าจะอัพเดต" — ทำให้เป็นรายสัปดาห์
= ของค้างคลังนานสุด 7 วันโดยไม่มีใครเตือน และข้อความในอีเมลจะโกหก

`isWeeklySlot()` **ใช้ร่วมกันทั้งอีเมลฉบับหลักและ LINE** (เดิมชื่อ `isWeeklyLineSlot` ตอนที่ LINE ใช้อยู่
ตัวเดียว — เปลี่ยนชื่อ 17 ส.ค. 2026 ตอนอีเมลมาใช้ด้วย) แก้กติกาที่นี่ที่เดียวมีผลทั้ง 2 ช่องทาง

> ทั้งหมดข้ามได้ด้วย body `{"force":true}` (ส่งทันทีไม่สนรอบ) และจำลองวันอื่นด้วย `{"date":"YYYY-MM-DD"}`

### ตาข่ายกันเงียบทั้งสัปดาห์ (catch-up)

รายสัปดาห์มีจุดอ่อนที่รายวันไม่มี: **พลาดวันจันทร์วันเดียว = เงียบยาว 7 วัน** (Gmail ล่ม / ฟังก์ชัน error /
ดึงข้อมูลไม่ทัน) ทุกวันทำการฟังก์ชันจึงเช็คเพิ่มว่า *สัปดาห์นี้มีอีเมลฉบับหลักออกไปแล้วหรือยัง* —
ถ้ายัง ให้ส่งตามหลังทันที (`mainEmailSentThisWeek()` อ่าน `audit_logs` ตั้งแต่จันทร์ 00:00 เวลาไทย)

| สถานการณ์ | ผล |
|---|---|
| วันจันทร์ (รอบปกติ) | ส่ง — `slot: "วันจันทร์ (วันทำการ)"` |
| อังคาร-ศุกร์ · สัปดาห์นี้ส่งไปแล้ว | ไม่ส่ง |
| อังคาร-ศุกร์ · สัปดาห์นี้**ยังไม่ได้ส่ง** | **ส่งตามหลัง** — `emailCatchUp: true` + `slot: "ส่งตามหลัง — สัปดาห์ของ …"` |
| เสาร์/อาทิตย์/วันหยุด | ไม่ส่ง (ไม่แตะ catch-up เลย) |
| ตรวจ `audit_logs` ไม่ได้ (query ล้ม) | **ไม่ส่งตามหลัง** — fail-closed |

**ทำไม fail-closed ตรงนี้ แต่ `closedReason()` fail-open** — คนละความเสี่ยง: ตรงนั้นพลาดแล้วส่งเกิน 1 ฉบับ
แต่ตรงนี้ถ้า fail-open แล้ว query ล้มทุกวัน จะกลายเป็นส่งทุกวันทำการ = ย้อนกลับไปปัญหาเดิมที่เพิ่งแก้

**นับเฉพาะ `sent: true`** — แถว `sent:false` (ส่งไม่ออก) ต้องไม่นับ ไม่งั้นวันที่ Gmail ล่มจะกลายเป็น
"ส่งแล้ว" แล้วไม่มีใครตามส่งให้อีกเลยทั้งสัปดาห์ ซึ่งตรงข้ามกับเจตนาของตาข่ายนี้

**ไม่รวม LINE โดยเจตนา** — push นับรายหัว โควตา free 200/เดือน ถ้าตามส่งผิดพลาดจะกินโควตาทั้งกลุ่ม
(ดู §ทำไม LINE สัปดาห์ละครั้ง) LINE จึงยังเป็น "จันทร์เท่านั้น" ตามเดิม

### Audit log ของการส่ง

ทุกครั้งที่ "พยายามส่งอีเมล" จะลง `audit_logs` ด้วย action **`email_expiry_alert`** ทั้งกรณีสำเร็จและล้มเหลว
ดูได้ในแอปที่หน้า **Audit Log** (ป้าย "แจ้งเตือนยาใกล้หมดอายุ (Email)")

| field ใน details | ความหมาย |
|---|---|
| `kind` | `main` (ใกล้หมดอายุ+ถึงกำหนดคืน) หรือ `expired` (ยาหมดอายุค้างคลัง) |
| `sent` | `true` ส่งออกแล้ว · `false` ส่งไม่ออก (ดู `error`) |
| `slot` | รอบที่ทำให้ส่งวันนั้น เช่น "วันจันทร์ (วันทำการ)" |
| `simulated_date` | มีค่า = แถวนี้เกิดจากการยิงทดสอบด้วย `{"date":...}` ไม่ใช่รอบจริง |

**ไม่ลง audit ตอน skip โดยเจตนา** — cron ยิง จ–ศ ถ้าลงทุกครั้งจะได้แถว "ไม่ส่ง" สัปดาห์ละ 4 แถวกลบแถวที่มี
ความหมายจริง เหตุผลที่ข้ามอ่านได้จาก response (`emailSkip`) อยู่แล้ว

**ไม่เข้ากระดิ่งแจ้งเตือน** — ทำตามแบบเดียวกับ `line_expiry_alert` ที่ไม่ได้อยู่ใน `NOTIFY_ACTIONS`
(การส่งปกติของบอทไม่ควรเด้งกระดิ่งทุกสัปดาห์; กระดิ่งเก็บไว้ให้เรื่องผิดปกติอย่าง `line_quota_low`)
⚠️ ผลข้างเคียงคือ **อีเมลส่งไม่ออกก็ไม่เด้งกระดิ่ง** เหมือนกัน — ต้องเข้าไปดูหน้า Audit Log เอง

**ป้าย "บริษัทไม่รับคืน" (17/11/2569 — โค้ดเสร็จ ⏳ รอ deploy):** การ์ดอีเมลใกล้หมดอายุ/หมดอายุค้างคลัง + LINE `[บริษัทไม่รับคืน]` ต่อ lot ที่ `noReturnNote()` ตัดสิน — ตรรกะ copy จาก `buildLotReturnPolicies` ([src/lib/drugProfile.js](../src/lib/drugProfile.js)) จึงตรงบัตรยา/หน้านโยบายคืนบริษัท (ดึงตาราง `swap_return_policy` เพิ่มสำหรับ V1 `can_return=false`) · คืนได้/ต้องเช็กเอกสาร/lot ชนหลายบริษัท = ไม่ติดป้าย · **body `{"dryRun":true}`** = คืน JSON (`allNoReturn` ทุก lot คงเหลือ · `noReturnInAlerts` · `lineText`) ไม่ส่งอีเมล/LINE ไม่ลง audit — เทียบกับ `node scripts/return-policy-check.mjs --json` (สกิล `/return-policy-check`) · ตรวจชนิดด้วย `npx deno check` **ห้ามใส่ `--node-modules-dir=auto`** (deno เขียนทับแพ็กเกจใน `node_modules` ของ repo เป็น symlink คนละเวอร์ชัน — เกิดจริง 17/11/2569 ซ่อมด้วย `npm install`)

**deploy 28/12/2569 (version 50 ผ่าน CLI):** เพิ่มนโยบาย `receive_window` (พาตาร์แลบ นับจากวันรับ) · dryRun main + summary ก่อน/หลังเหมือนกันทุก field · `allNoReturn` ตรง `return-policy-check.mjs` ทุก `code|lot` · โค้ดที่ deploy ยังไม่ commit · CLI ต้องใส่ `--use-api --yes` (`--yes` ใช้หลัง user สั่ง deploy เท่านั้น)

**สถานะ deploy ก่อนหน้า (21 ต.ค. 2569):** ผ่าน CLI — เลิกกรองยา "ตัดออก" ออกจากรายการหมดอายุ/ใกล้หมดอายุ + ป้าย "ตัดออกจากบัญชี" ในอีเมล/LINE (ตรงกับ `fetchDashboardAlerts`) · ยิงทดสอบ `{"date":"2026-10-10"}` ได้ 200 คลังปิด (บูตผ่าน — ลูปที่แก้ยืนยันจากรอบส่งจริงครั้งถัดไป) · returnDue ยังกรองตัดออก

**สถานะ deploy ก่อนหน้านั้น:** version 35 (11 ต.ค. 2569 ผ่าน CLI จาก commit `539f520` — อัปโหลด `index.ts` + `_shared/usageRow.js`, verify_jwt คงเดิม) · ยิงทดสอบ `{"date":"2026-10-10"}` ได้ 200 `คลังปิด (วันเสาร์)` = บูต + import `_shared` ผ่าน ไม่มีอีเมล/LINE ออก

> coverage (เรท 6 เดือน) ตัดแถวที่ไม่ใช่การใช้ด้วย `isUsageRow` จาก `_shared/usageRow.js` ไฟล์เดียวกับแอป (แก้ 10/10/2569 · deploy แล้ว 11/10/2569 — อีเมล/LINE นับเรทตรงกับแอป)

> ⚠️ **เลข version กระโดดเร็วกว่าจำนวนครั้งที่ deploy** — `supabase secrets set` ก็ bump version ของทุก
> function ด้วย (แก้ `ALERT_EMAILS` 4 ครั้งระหว่างทดสอบ = +4 version) อย่าใช้เลข version เดาว่าโค้ดเปลี่ยนกี่รอบ
> ให้เทียบเนื้อไฟล์แทน

verify การลง audit (19 ส.ค. 2026): ตั้ง `ALERT_EMAILS` เป็นอีเมลคนเดียวชั่วคราว → ยิง `{"force":true,"channel":"email"}`
→ ได้แถว `email_expiry_alert` ใน `audit_logs` (`kind: main · sent: true · near_expiry: 95 · return_due: 16 ·
recipients: 1 · slot: "force (ข้ามการเช็ครอบ)"` · record_count 111) → เห็นป้าย "แจ้งเตือนยาใกล้หมดอายุ (Email)"
ในหน้า Audit Log จริง → **คืนค่า `ALERT_EMAILS` แล้ว** ยืนยันด้วย digest ที่กลับมาตรงค่าเดิม `823bf6a2…`

> 💡 **deploy ด้วย CLI ดีกว่าให้ agent พิมพ์เนื้อไฟล์ผ่าน MCP** — `supabase functions deploy` อัปโหลดไฟล์จริง
> ไม่มีโอกาสพิมพ์ตก (ไฟล์นี้ ~59KB เกินลิมิต output ของ agent ด้วย). โทเค็นอยู่ใน env ของ MCP server:
> `SUPABASE_ACCESS_TOKEN` ใน `.mcp.json` ของ repo (เครื่อง Admin) หรือ `~/.claude.json` (เครื่องเดิม) → `mcpServers.supabase.env` · `npx supabase functions deploy expiry-alert --project-ref kgjocnfafhqqioneqapk` (เตือน Docker ไม่รันได้ ไม่เป็นไร)
>
> ⚠️ **อ่านค่า secret เดิมกลับไม่ได้** (`secrets list` ให้แค่ digest) — ถ้าจะแก้ชั่วคราวต้องรู้ค่าเดิมก่อน
> แล้วยืนยันตอนคืนด้วยการเทียบ digest. ผู้รับปัจจุบัน = 4 คนตามที่จดไว้ข้างบน (ยืนยันด้วย digest แล้ว)

verify ยิงจริงกับ DB จริง 5 เคส (ใช้ `{"date":...}` ซึ่งเลือกเฉพาะวันที่ไม่ส่ง จึงไม่มีอีเมลออกระหว่างทดสอบ):

| วันที่ยิง | ผลที่ได้ |
|---|---|
| 22 ส.ค. (เสาร์) | `คลังปิด (วันเสาร์)` — ข้ามทั้ง 2 ฉบับ |
| 18 ส.ค. (อังคาร) | `ไม่ใช่รอบ — รอบสัปดาห์นี้คือ 2026-08-17` · ฉบับหลัก skip / ฉบับด่วนเดินต่อตามปกติ |
| 19 ส.ค. (พุธ) | เหมือนกัน — ชี้กลับไปจันทร์ 17 |
| **7 ธ.ค. (จันทร์ที่เป็นวันหยุดชดเชย)** | `คลังปิด (วันหยุดชดเชยวันพ่อแห่งชาติ)` |
| **9 + 11 ธ.ค. (พุธ/ศุกร์ สัปดาห์เดียวกัน)** | `รอบสัปดาห์นี้คือ 2026-12-08` = **เลื่อนมาอังคารถูกต้อง** |

เคสสุดท้ายคือหัวใจของกติกา — จันทร์หยุดแล้วรอบเลื่อนเป็นอังคาร ไม่ใช่ข้ามทั้งสัปดาห์

### ทำไม LINE สัปดาห์ละครั้ง ไม่ใช่รายวัน (สำคัญ)

**LINE Notify ปิดบริการแล้ว** (31 มี.ค. 2025) — ใช้ **Messaging API** (push เข้ากลุ่ม) แทน. Push เข้ากลุ่ม **นับเป็นรายหัว**: กลุ่ม N คน = N ข้อความ/ครั้ง. Free tier = **200 ข้อความ/เดือน**.

- กลุ่ม ~19 คน × สัปดาห์ละครั้ง × 4 = **76 ข้อความ/เดือน** < 200 ✅ (มี headroom)
- ถ้าส่งรายวัน: 19 × 30 = 570 → ทะลุ free tier → ต้องจ่าย Standard Plan
- ⚠️ **ถ้ากลุ่มโต >40 คน ต้องทบทวนความถี่** — ดู log `LINE push:` ใน Edge Function logs เพื่อดูแนวโน้ม

LINE ใช้ `LINE_WARNING_DAYS=365` (ต่างจาก email `WARNING_DAYS=400`) — 365 ครอบนโยบายบริษัทที่ต้อง "แจ้งก่อนหมดอายุ 1 ปี" (สยามฟาร์มา/พอนด์เคมีคอล). ดู `csvfile/นโยบาย.csv` + CONTEXT.md §"Expiry / Return Alert".

### Setup LINE (ทำครั้งเดียว)

**1. สร้าง LINE Official Account + Messaging API channel**
1. ไปที่ https://developers.line.biz/console/ → สร้าง Provider → สร้าง Messaging API channel
2. ในแท็บ **Messaging API** → เปิด **"Allow bot to join group chats"** (ปิดเป็น default)
3. copy **Channel access token** (long-lived) จากแท็บ Messaging API

**2. ตั้ง token เป็น secret**
```bash
supabase secrets set LINE_CHANNEL_ACCESS_TOKEN=<channel access token>
supabase secrets set LINE_WARNING_DAYS=365
```

**3. หา `groupId` ของกลุ่ม** (ต้องมี webhook ชั่วคราวครั้งเดียว)

> ⚠️ **อย่าเติม webhook handler ลงใน `expiry-alert` production** — production function ยิงจาก cron ด้วย `Authorization: Bearer` และเปิด JWT verify; LINE webhook ยิงมาแบบไม่มี header นั้น (ใช้ `X-Line-Signature`) จะโดน reject 401 ก่อนถึงโค้ด. ใช้ **function ชั่วคราวแยกตัว** แทน แล้วลบทิ้ง.

1. สร้าง function ชั่วคราว `supabase/functions/line-webhook/index.ts`:
   ```ts
   Deno.serve(async (req) => {
     const body = await req.json().catch(() => ({}));
     console.log("LINE webhook:", JSON.stringify(body));  // groupId อยู่ใน events[].source.groupId
     return new Response("ok");
   });
   ```
2. deploy แบบปิด JWT: `supabase functions deploy line-webhook --no-verify-jwt`
3. เอา URL (`https://<REF>.supabase.co/functions/v1/line-webhook`) ไปตั้งใน LINE Console → Messaging API → **Webhook URL** + เปิด **Use webhook**
4. **เชิญบอทเข้ากลุ่ม** (เพิ่มเป็นเพื่อนด้วย QR/ID แล้วเชิญเข้ากลุ่ม) — หมายเหตุ: 1 กลุ่มมี OA ได้แค่ 1 บัญชี
5. **พิมพ์อะไรก็ได้ในกลุ่ม 1 ข้อความ** → เปิด function logs (`supabase functions logs line-webhook`) → จะเห็น `source.groupId` = `Cxxxxxxxx...`
6. ตั้ง secret: `supabase secrets set LINE_GROUP_ID=Cxxxxxxxx...`
7. **ลบ function + webhook ทิ้ง**: `supabase functions delete line-webhook` + ปิด Use webhook ใน Console

**4. ทดสอบ + เปิด cron**
```bash
# ทดสอบ LINE อย่างเดียว
curl -X POST "https://<REF>.supabase.co/functions/v1/expiry-alert" \
  -H "Authorization: Bearer <ANON_KEY>" -H "Content-Type: application/json" \
  -d '{"channel":"line"}'
```
response ควรได้ `{ ok:true, line:{ sent:true, ... } }`. ถ้า `line:"skip:..."` = ไม่มียาเข้าเกณฑ์ (ปกติ). ถ้า token/group ไม่ตั้ง → `line:{ sent:false, error:"...ไม่ได้ตั้ง..." }`.

จากนั้นรัน `expiry_alert_cron.sql` (มี job LINE `expiry-alert-line-weekly` แล้ว).

## เปลี่ยนแปลงการตั้งค่า

| ต้องการ | ทำยังไง |
|---|---|
| เปลี่ยน warningDays (email) | `supabase secrets set WARNING_DAYS=300` |
| เปลี่ยน warningDays (LINE) | `supabase secrets set LINE_WARNING_DAYS=365` |
| เพิ่ม/ลด email | `supabase secrets set ALERT_EMAILS=a@x.com,b@y.com` |
| เพิ่ม/ลด email ใบเบิกใหม่ | `supabase secrets set REQ_ALERT_EMAILS=a@x.com,b@y.com` (ว่าง = ไม่ส่งอีเมล) |
| เปลี่ยนกลุ่ม LINE | `supabase secrets set LINE_GROUP_ID=<groupId ใหม่>` |
| ปิด LINE ชั่วคราว | `SELECT cron.unschedule('expiry-alert-line-weekly');` (email ยังทำงาน) |
| เปลี่ยนเวลา/ความถี่ cron | แก้ใน Dashboard SQL: `unschedule` แล้ว `schedule` ใหม่ |
| แก้ logic / template | แก้ `supabase/functions/expiry-alert/index.ts` → `supabase functions deploy expiry-alert` |

## Critical Rules (บทเรียนจาก migration จริง)

1. **ห้ามใช้ `denomailer` ส่ง UTF-8 ภาษาไทย** — มี bug ทำให้ subject แสดงเป็น `=?utf-8?Q?...?=` ดิบ และ body เป็น quoted-printable raw → ใช้ `npm:nodemailer@6.9.16` แทน (เสถียรกว่า, รองรับ UTF-8 ครบ)
2. **`drug_swap_policy` ใน DB เป็น merged column** — สร้างตอน CSV import โดย join `swap_condition + swap_items` ด้วย `' | '` ([db.js:286](../src/lib/db.js#L286)). ฉะนั้น **ไม่ต้องดึง `swap_condition`/`swap_items` แยก** — query แค่ `drug_swap_policy` พอ
3. **เช็คข้อมูลใน DB ก่อนสรุปว่า code bug** — เมื่ออีเมลโชว์ข้อมูลไม่ครบ มีโอกาสสูงที่ CSV ต้นทางกรอกไม่ครบ ไม่ใช่ code ดึงพลาด (ตัวอย่าง: Phenobarbital มี `drug_swap_policy` แค่ "เงื่อนไขเดียวกันทุกรายการ" ใน DB เพราะ col 2+3 ใน CSV ว่าง)
4. **`_matchHeader()` fuzzy match อาจ route header ผิด** — เพราะใช้ `includes()` หลัง exact match fail (ดู [db.js:184-193](../src/lib/db.js#L184)). header CSV ที่มีคำว่า "เปลี่ยน" อาจถูก map เป็น `supplier_changed` ทั้งที่ตั้งใจให้เป็น `swap_condition`
5. **ใช้ `service_role` key ใน Edge Function** ไม่ใช่ anon key — เพราะต้อง bypass RLS เพื่อดึง inventory ทั้งหมด
6. **LINE Notify ตายแล้ว** (สิ้นสุด 31 มี.ค. 2025, docs ลบ 12 พ.ค. 2025) — ต้องใช้ Messaging API (push เข้ากลุ่ม) เท่านั้น
7. **groupId capture ห้ามปนใน production function** — webhook LINE ยิงมาแบบไม่มี `Authorization: Bearer` → JWT verify reject 401. ใช้ function ชั่วคราว `--no-verify-jwt` แยกตัวแล้วลบ (ดู Setup LINE ข้อ 3)
8. **LINE push นับรายหัว** — คุม volume ด้วย **ความถี่ cron (สัปดาห์ละครั้ง)** ไม่ใช่แค่ guard `total===0` (ยาตัวเดิมเข้าเกณฑ์ทุกวันติดกันหลายเดือน → push ซ้ำทุกวันถ้าตั้งรายวัน)

## Troubleshooting

| อาการ | สาเหตุ / วิธีแก้ |
|---|---|
| `535 Authentication failed` | App Password ผิด หรือยังไม่เปิด 2FA |
| `535-5.7.8 Username and Password not accepted` (เคส 11–18/12/2569) | App Password ถูกเพิกถอน (หน้า apppasswords ขึ้น "You don't have any app passwords") — อีเมลหมดอายุ + อีเมลใบเบิกออนไลน์ส่งไม่ออกทั้งคู่ · LINE ยังส่งปกติ · แก้: `open-chrome.ps1` เปิด apppasswords → user ล็อกอิน → สร้างใหม่ (Claude ไม่ถ่ายภาพหน้ารหัส) → user วางรหัสเองที่ Dashboard › Edge Functions › Secrets `GMAIL_APP_PASSWORD` → ยืนยันด้วย digest เปลี่ยน + audit `email_expiry_alert` `sent:true` รอบถัดไป · ฉบับหลักที่ล้มจะส่งซ้ำทุกวัน 08:00 จนสำเร็จ (นับเฉพาะ `sent:true`) · ตรวจเร็ว: `select created_at, details->>'sent', details->>'error' from audit_logs where action='email_expiry_alert' order by created_at desc limit 5` |
| email ไม่ถึง spam | ปกติของ Gmail SMTP — ขอให้ผู้รับ mark "not spam" รอบเดียว |
| cron ไม่รัน | เช็ค `SELECT * FROM cron.job_run_details ORDER BY start_time DESC LIMIT 10;` |
| response 500 + log timeout | inventory เยอะมาก → เพิ่ม timeout ใน function config |
| `Could not find table` | ใช้ service_role key ถูกหรือยัง (anon key มี RLS ขวาง) |

## เปรียบเทียบกับ Apps Script เดิม

| | Apps Script | Edge Function |
|---|---|---|
| Logic อยู่ที่ไหน | external | ใน repo (`supabase/functions/`) |
| Schedule | Apps Script trigger | pg_cron |
| แก้โค้ดต้องทำที่ไหน | Apps Script editor | local + `supabase functions deploy` |
| Email provider | GmailApp | Gmail SMTP (denomailer) |
| trigger จากแอปได้ | ต้อง deploy เป็น Web App | `supabase.functions.invoke()` ได้เลย |

> Apps Script เดิม ([docs/apps-script-expiry-alert.gs](apps-script-expiry-alert.gs)) เก็บไว้เป็น backup — สามารถปิด trigger ใน Apps Script ได้หลัง Edge Function ทำงานเสถียร
