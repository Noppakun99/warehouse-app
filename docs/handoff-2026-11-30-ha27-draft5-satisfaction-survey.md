# Handoff — HA27 เช็ค font ร่าง 5 + แบบประเมินความพึงพอใจ (ต่อใบเบิก เสร็จ รอ commit) + LINE OA (30/11/2569 · อัปเดตบ่าย)

ต่อจากฉบับเช้าของไฟล์นี้ (git: `git show HEAD:docs/handoff-2026-11-30-ha27-draft5-satisfaction-survey.md` ถ้าต้องการรายละเอียดเดิม) · คิวงานถาวร = memory `work-queue.md` · memory ที่เกี่ยว: `satisfaction-survey-ha27` · `line-oa-company-rep-group` · `ha-forum-27-submission`

## 1. โจทย์
- **A. (ทำทันที — user สั่งท้าย session 30/11)**: **เช็ค font ตัวอักษรบทคัดย่อ HA27 ที่ทำ ให้ถูกแบบที่ HA กำหนด ตัวอักษรต้องเหมือนกันทั้งไฟล์**
  - ไฟล์: `C:\Users\PRH0000484\Desktop\ยอดคงคลัง\HA_Forum27\ครั้งที่3_ร่าง5_จากv3หัวหน้า_30.11.69\บทคัดย่อ_HA27_ร่าง5.docx` (+ `.pdf`) · ต้นฉบับพี่ต่าย `ต้นฉบับ_v3_หัวหน้า_29.11.69.docx`
  - **พี่ต่ายกำลังตรวจร่าง 5 อยู่ (ยังไม่ส่งกลับ ณ 30/11 บ่าย) — ห้ามแก้เนื้อหา แก้เฉพาะรูปแบบตัวอักษร** · แก้บนสำเนาก่อน แล้วถาม user ก่อนทับไฟล์ร่าง 5
- B. แบบประเมินความพึงพอใจการเบิกยา (หลักฐาน HA27) — แอปเสร็จ รอ commit
- C. LINE OA "ประชาธิปัตย์จัดซื้อ" — พี่โบว์ให้คลังช่วยคุยผู้แทนเรื่องบิล/COA

## 2. สถานะ
- **A ยังไม่เริ่ม**: ยังไม่รู้ข้อกำหนดฟอนต์/ขนาดของ HA Forum 27 — ต้องหาก่อน (ดู §6)
- **B เสร็จ (verify แล้ว)**:
  - เปลี่ยนเป็น **1 ใบเบิก = 1 ใบประเมิน** (user ตัดสิน 30/11: หน้าประเมินแสดงใบเบิกที่จ่ายแล้วแต่ยังไม่ประเมินให้เลือก ไม่แตะ RequisitionApp)
  - **ตาราง `satisfaction_survey` สร้างแล้วผ่าน MCP `apply_migration` 30/11** (UNIQUE(req_number))
  - ทดสอบเบราว์เซอร์ (dev server 5173 + Playwright Chromium สคริปต์ชั่วคราวใน scratchpad): บัญชี test เห็นใบ G 6 ใบแต่ปุ่มปิด+แถบแจ้ง · Kao_9 แถบกระดาษเห็น 9 ใบ · ส่งไม่ครบเตือน · คีย์ 1 ใบ → เหลือ 8 · สรุปแสดงเลขใบเบิก · SQL insert ซ้ำถูก unique ปฏิเสธ · ลบผ่านปุ่ม → กลับเป็น 9 · ไม่มี JS error → **แถวทดสอบลบแล้ว ตาราง 0 แถว** (audit add/delete 2 แถวคงไว้เป็นประวัติ)
  - lint ไฟล์ที่แก้ผ่าน · `npm run build` ผ่าน · `npm run test:survey` 27 ผ่าน
  - `check-complete.py` ข้อ 16 ใหม่ (ใบห้องยา 1/G ที่จ่ายแล้ว ↔ `_ทะเบียนแบบประเมิน.csv`) ผ่าน `online-req.mjs --dispensed --dept …` — รันแล้ว 9/9 ครบ รอใบคืน 9
  - docs schema (✅ รันแล้ว) / sub-apps / testing แก้แล้ว · `_บันทึกเพิ่ม.csv` 2 แถว (แก้ไขแอป + LINE OA) + `daily-log.py` รันแล้ว
  - **ค้าง: user ยังไม่สั่ง commit/push** (ดู §7 ไฟล์ที่ไม่ commit)
- **C**: เปิด OA ด้วย Chrome CDP 9223 (ล็อกอินบัญชี Kao ค้างอยู่) · แชท 1:1 ผู้แทน 45 ห้อง ยังไม่อ่าน 39 (แนะนำตัว/สติกเกอร์ ไม่มีเรื่องบิล/COA) · ทะเบียน `C:\Users\PRH0000484\Desktop\ยอดคงคลัง\LINE_OA\_รายชื่อผู้แทน_LINE_OA.csv` (41 ห้อง รู้บริษัท 24)
- บย.70/0106 (REQ-20261127-3622 ห้องยา 1): **user แจ้ง 30/11 บ่าย "กำลังจัด"** → ถามอีกครั้งว่าจัด/จ่ายเสร็จหรือยัง → `node scripts/online-req.mjs --mark-picked|--mark-dispensed --req REQ-20261127-3622 --commit` → แล้วทำใบประเมินใบที่ 10 (check-complete ข้อ 16 จะเตือนเอง)

## 3. ไฟล์
| ไฟล์ | ใช้ทำอะไร |
|---|---|
| `C:\Users\PRH0000484\Desktop\ยอดคงคลัง\HA_Forum27\ครั้งที่3_ร่าง5_จากv3หัวหน้า_30.11.69\บทคัดย่อ_HA27_ร่าง5.docx` | ไฟล์ที่ต้องเช็ค font (A) |
| `C:\Users\PRH0000484\Desktop\ยอดคงคลัง\HA_Forum27\ตัวอย่างผลงาน\` | `_สรุปตัวอย่าง_HA26.md` · `ตัวอย่างบทคัดย่อ_บำรุงราษฎร์_ลดยาหมดอายุ.pdf` · HA26 pdf — อาจมีข้อกำหนดรูปแบบ |
| `C:\Users\PRH0000484\Desktop\ยอดคงคลัง\HA_Forum27\ตัวเลขที่ตรวจแล้ว_HA27.md` | ตัวเลขบทคัดย่อที่ตรวจแล้ว (อาจจดข้อกำหนด HA ไว้ — grep "font\|ฟอนต์\|TH Sarabun\|ขนาด") |
| `satisfaction_survey_migration.sql` | ตาราง (รันแล้ว) |
| `src/lib/satisfactionSurvey.js` + `.test.js` | `unsurveyedRequisitions` · `SURVEY_REQ_STATUSES` · `validateSurvey` (ต้องมี req_number) |
| `src/lib/db.js` ท้ายไฟล์ | `fetchSurveyRequisitions` · `insertSurveyResponse(round, req, form, auth, source)` · `deletePaperSurveyResponse` · `fetchSurveyResponses` · `fetchAllPages` |
| `src/SatisfactionSurveyApp.jsx` | `useSurveyReqs` · `useSurveyEntry` · `ReqPicker` · บัญชี excludeReason ส่งไม่ได้ |
| `scripts/online-req.mjs --dispensed --dept "ห้องยา 1,ห้องยา G" [--json]` | ใบที่จ่ายแล้ว (check-complete ข้อ 16) |
| `C:\Users\PRH0000484\Desktop\ยอดคงคลัง\HA_Forum27\แบบประเมินความพึงพอใจ\_สร้างแบบประเมิน.py` · `_ทะเบียนแบบประเมิน.csv` | สร้างใบกระดาษต่อใบเบิก · ทะเบียน 9 แถว |

## 4. ข้อเท็จจริง/การตัดสินใจ (ห้ามเถียงซ้ำ)
- แบบประเมิน: 1 ใบเบิก = 1 ใบประเมิน · ตอบในแอปหรือคีย์กระดาษก็ได้ แต่ได้ครั้งเดียว · ส่งแล้วแก้ไม่ได้ (กระดาษคีย์ผิด = ลบแล้วคีย์ใหม่) · บัญชี test*/admin ส่งไม่ได้ (scrutinize: บัญชี `test` อยู่ห้องยา G จะจองใบจริงแต่ไม่ถูกนับ) · check-complete เตือนตามทะเบียนกระดาษเท่านั้น
- HA27: ร้อยละ 87.5 · เป้า 80 · ไม่ใส่ลดหนี้ · 136 รายการ = กองรอทำลาย ทำลายแล้วทั้งหมด
- LINE OA: ดูพรีวิวรายการแชทเท่านั้น **ห้ามคลิกเข้าห้อง** (สถานะอ่านแล้วใช้ร่วมทุกแอดมิน) · เรื่องบิล/COA Claude ร่าง user ส่งเอง

## 5. ยังไม่ได้ยืนยัน / ความเสี่ยง
- ข้อกำหนดฟอนต์ HA27 ยังไม่รู้ — **ห้ามเดา** ถ้าหาจากเอกสารในเครื่องไม่เจอ ให้ดูเว็บ HA (ประกาศ HA National Forum ครั้งที่ 27 แนวทางส่งบทคัดย่อ) หรือถาม user
- ใบคืนแบบประเมินมาแล้วใครกรอกทะเบียน — คาดว่า user ส่งรูปให้ Claude ลง (ยังไม่ยืนยัน)
- ยังไม่มีสคริปต์สรุปผลส่ง HA (`_สรุปผลประเมิน.py` — ทำเมื่อใบแรกกลับมา)

## 6. ขั้นต่อไป (เรียงลำดับ)
1. **A เช็ค font**: (ก) หาข้อกำหนด HA27 (grep ใน `HA_Forum27\` + อ่าน `_สรุปตัวอย่าง_HA26.md`; ไม่เจอ → เว็บ/ถาม user) (ข) สำเนา docx ไป scratchpad แล้วตรวจทุก run ด้วย python-docx/XML: `w:rFonts` ascii/hAnsi/eastAsia/cs · `w:sz`/`w:szCs` · style ของ paragraph/ตาราง/หัวข้อ · theme font (`minorHAnsi` ฯลฯ) · ตัวเลข/อังกฤษที่ใช้ฟอนต์คนละตัว (ค) รายงานจุดที่ไม่ตรงเป็นตาราง (ง) แก้บนสำเนา → render PDF (Word COM) → pymupdf เทียบหน้าว่าเนื้อหา/จำนวนหน้าไม่เปลี่ยน → ถาม user ก่อนทับ · python-docx ไทยต้องตั้ง `w:cs` + `bCs` (memory `thai-docx-generation`)
2. ถาม user สั่ง commit งานแบบประเมิน (แยกก้อนจากของทวงจัดซื้อ ดู §7) · push = deploy Netlify (โควตา ~20/เดือน · ถามก่อน)
3. บย.70/0106 จ่ายแล้ว → ติ๊กในแอป → ใบประเมินใบที่ 10 (`_สร้างแบบประเมิน.py` + PDF + `_สถานะพิมพ์.csv` + แถวทะเบียน)
4. งานกำหนดวัน: **ปิดยอด พ.ย.69 ≤ 3/12** (`/month-rollover-traps` + `/upgrade-month-v3` · `MASTER_SINCE` · `/close-month-notice`) · รอบแจ้งซื้อ ~3/12 · ทวง PO ส่งบางส่วนพี่โบว์ (user จะทวงรายวัน)
5. ก่อนสรุปงาน: `python -B scripts/check-complete.py` + `/work-closeout` + เช็คโฟลเดอร์พัก

## 7. ข้อควรระวังเชิงเทคนิค
- **ไฟล์ที่ยังไม่ commit**: งานแบบประเมิน = `src/SatisfactionSurveyApp.jsx` `src/lib/satisfactionSurvey*.js` `src/lib/db.js` `src/AppRoot.jsx` `src/navConfig.js` `src/AuditLogApp.jsx` `package.json` `satisfaction_survey_migration.sql` `scripts/online-req.mjs` `scripts/check-complete.py` `scripts/daily-log.py` `scripts/print-queue.py` `docs/schema.md` `docs/architecture/sub-apps.md` `docs/testing.md` `CLAUDE.md` ไฟล์นี้ · **ของ session อื่น (ทวงจัดซื้อ แยก commit)**: `.claude/skills/procurement-followup/*` `.claude/skills/purchase-request-report/scripts/pr.py`
- Bash heredoc ที่มี `'''`/backslash พัง → เขียนสคริปต์ด้วย Write ลง scratchpad แล้วรัน · python ใส่ `-B` + `PYTHONIOENCODING=utf-8`
- ทะเบียน CSV: UTF-8 BOM + CRLF · append ด้วย `csv.writer(lineterminator='\r\n')` แล้วอ่านเทียบ
- Word COM → PDF: `Documents.Open($In,$false,$true)` → `ExportAsFixedFormat($Out,17)` · ตรวจหน้าด้วย pymupdf render PNG
- Chrome CDP: `node scripts/chrome-cdp.cjs "<code>" <shot.png|-> <คำใน URL>` (ไม่มี `require` ใน code) · Playwright Chromium ใช้ได้เฉพาะแอปเรา (localhost) ห้ามใช้กับเว็บที่ต้องล็อกอินภายนอก
- รหัสบัญชีทดสอบอยู่ `tests/fixtures.js` / `tests/helpers/auth.js` (test = requester ห้องยา G · Kao_9 = admin)
