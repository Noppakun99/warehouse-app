# Database Schema

## Files — รันใน Supabase Dashboard > SQL Editor

| ไฟล์ | ครอบคลุม | สถานะ |
|------|----------|------|
| `supabase_schema.sql` | inventory, drug_details, upload_meta | ใช้งาน |
| `requisition_schema.sql` | requisitions, dispense_logs, receive_logs | ใช้งาน |
| `audit_schema.sql` | audit_logs | ใช้งาน |
| `auth_schema.sql` | app_users | ใช้งาน |
| `scan_invoice_migration.sql` | +10 columns ใน receive_logs + bucket invoice-images | ใช้งาน |
| `picking_workflow_migration.sql` | +columns สำหรับ picking workflow | ใช้งาน |
| `return_source_migration.sql` | +return_source ใน return_logs | ใช้งาน |
| `suspend_user_migration.sql` | +suspend_until ใน app_users | ใช้งาน (apply prod 2026-06-30 ผ่าน MCP `add_suspend_until_to_app_users` — ก่อนหน้านี้ไฟล์มีแต่ยังไม่ apply ทำให้ updateAppUser/ระงับบัญชี throw) |
| `ap_workflow_migration.sql` | +8 columns ใน receive_logs สำหรับ AP tracking (ap_stage, inspected_at/by, ap_batch_id, ap_sent/posted_at/by) | ใช้งาน |
| `ap_acknowledge_migration.sql` | +2 columns (acknowledged_at, acknowledged_by) สำหรับจัดซื้อกด "รับบิลแล้ว" | ใช้งาน |
| `audit_retention_policy.sql` | pg_cron job ลบ audit log เก่า | ใช้งาน |
| `line_daily_summary_cron.sql` | cron `expiry-alert-line-daily` (สรุปคลังยา LINE 08:00) + trigger `trg_notify_new_requisition_line` AFTER INSERT ON `requisitions` → `notify_new_requisition_line()` (SECURITY DEFINER · error = WARNING ไม่ล้มการส่งใบ) ยิง expiry-alert `{"channel":"requisition","id"}` · part 2 = unschedule `expiry-alert-line-weekly` · [docs/expiry-alert-edge-function.md](expiry-alert-edge-function.md) §สรุปรายวัน | ✅ **part 1 + part 2 รันแล้ว 11/12/2569** (MCP — unschedule LINE รายสัปดาห์แล้ว) |
| `stock_ledger_migration.sql` | ตาราง `stock_ledger` — ทะเบียนคงคลังรายเดือน (ADR-0007) | รอ deploy + seed |
| `stock_count_migration.sql` | ตาราง `stock_count_session` + `stock_count_item` — ตรวจนับคงคลัง (ADR-0008). ทั้งคู่มี `created_at TIMESTAMPTZ DEFAULT NOW()` (ใช้แสดง "นับเมื่อไหร่" — เวลาจริง). `stock_count_item.note` = หมายเหตุรายบรรทัด (per-lot) แยกจาก `stock_count_session.note` (หมายเหตุรอบ) | ใช้งาน |
| `drug_reorder_config_space_migration.sql` | +3 คอลัมน์ `drug_reorder_config` (`space_unit` · `case_qty` · `space_cases`) เพดานพื้นที่เก็บจากชีท `ขนาดลัง` — การ์ด 7 เสนอแจ้งซื้อ ([docs/features/reorder.md](features/reorder.md)) | ใช้งาน (apply prod 2026-12-24 ผ่าน MCP) |
| `reorder_orders_migration.sql` | ตาราง `reorder_orders` — สถานะ "สั่งแล้ว" ของ ReorderApp (ย้ายจาก localStorage → DB, sync ข้ามเครื่อง). 1 แถว = 1 รหัสยา; untick = ลบแถว | ใช้งาน (apply prod 2026-07-04 ผ่าน MCP + verify round-trip) |
| `temperature_log_migration.sql` | ตาราง `temperature_log` — อุณหภูมิตู้เย็นคลังยา (ADR-0018). **`source` = ที่มาของค่า** (`manual`/`form_import`/`generated`/`device`) — `generated` คือค่าที่ Apps Script สุ่มขึ้น **ต้องกรองออกจากทุกสถิติ/กราฟ**. `min_c`/`max_c` = เกณฑ์ snapshot ต่อแถว (ไม่ hardcode 2–8). unique ที่ `(reading_date, COALESCE(reading_time,'00:00'), location)` | ใช้งาน (apply prod 2026-08-16 + import 455 แถว: form_import 115 / generated 340) |

| `drug_loan_migration.sql` | ตาราง `drug_loan` — ยืม-คืนยาระหว่าง รพ. unique index `drug_loan_dedupe_key` = `direction\|counterparty\|drug_code\|lot\|loan_date\|qty` (key ของ `importDrugLoans` ต้องตรงเป๊ะ) | ใช้งาน |
| `line_message_migration.sql` | ตาราง `line_message` — ข้อความจากกลุ่ม LINE (ADR-0022). **⚠️ RLS เปิดโดย*ไม่มี* policy ตั้งใจ** (ADR-0016 กฎ 1) → client อ่านไม่ได้เลย **ห้ามเขียน `supabase.from('line_message')`** (ได้ผลว่างเสมอ ไม่ error) ต้องผ่าน edge function `line-tasks`/`line-webhook` ที่ถือ service_role. `source` = `webhook` (สด) / `import` (ไฟล์ export). unique 2 ชั้น: `line_message_id` กัน webhook retry ซ้ำ · `(chat_name,sender,sent_at,body,msg_type)` กัน import ไฟล์เดิมซ้ำ (COALESCE body เพราะ NULL≠NULL). `task_status`: `candidate→task→done` หรือ `dismissed` | ใช้งาน (apply prod 2026-09-04 ผ่าน MCP + verify anon อ่านได้ `[]` / เขียนโดน 42501) |
| `location_move_migration.sql` | ตาราง `location_move` — ใบแจ้งย้ายที่เก็บจากแผนผัง ([docs/features/location-move.md](features/location-move.md)). หน่วย = `code+lot+from_location` · `status` `pending→applied` (Excel ตรงแล้ว — `reconcileLocationMoves` ท้าย `saveInventory`) / `superseded` (ใบใหม่ของกองเดียวกัน) / `conflict` (Excel เป็นค่าอื่น — `note` บอกค่า) · unique partial `(code,lot,from_location) WHERE status='pending'` · แผนผัง overlay `to_location` ระหว่าง pending (`fetchInventory`) | ใช้งาน (apply prod 27/10/2569 ผ่าน MCP) |
| `requisition_signature_migration.sql` | `signature_person` (ผู้มีสิทธิ์เซ็น: ชื่อ-สกุล · ตำแหน่ง · ช่อง 1–5 · หน่วยงาน) + `requisition_signature` (1 แถว = 1 ลายเซ็น · unique ใบ+ช่องที่ยังไม่ยกเลิก · ภาพ PNG · รายการที่เซ็นรับรอง + hash). **⚠️ RLS เปิดโดยไม่มี policy** → ผ่าน edge function `requisition-sign` เท่านั้น ([ADR-0032](adr/0032-on-screen-signature-requisition.md)) | ใช้งาน (apply prod 29/12/2569 ผ่าน MCP `requisition_signature` · deploy `requisition-sign` v1) |
| `formulary_change_migration.sql` | ตาราง `formulary_change` — ทะเบียนมติ PTC เข้า/ตัดออกบัญชียา (`change_type` in/out · `drug_code` null ได้ = ยาเข้าที่ยังไม่มีรหัส · `drug_name` · `ptc_date` · `ptc_ref` · `note` · created_/updated_by/at) · unique `(change_type, ptc_date, COALESCE(drug_code,''), drug_name)` → ชนแล้วแอปขึ้น "มีมตินี้ในทะเบียนแล้ว" · ธงตัดออกตัวจริงยังอยู่ Master คอลัมน์ A · seed มติ 9/10/2569 17 แถว (เข้า 7 · ออก 10) · audit `add/update/delete_formulary_change` | ใช้งาน (apply prod 06/11/2569 ผ่าน MCP) |
| `drug_image_migration.sql` | ตาราง `drug_image` + bucket `drug-images` (JPG ≤ 2 MB) — รูปยาในบัตรยา 1 แถว = 1 รูป (`drug_code` · `brand` · `company` · `path` unique · `sort` · `source`) · เพิ่มรูป: ลง `_ทะเบียนรูปยา.csv` แล้ว `npm run import:images -- --commit` (รันซ้ำได้ เพิ่มเฉพาะรูปใหม่) · ลบรูป = ลบแถวในตาราง | รันแล้ว 21/12/2569 |
| `drug_image_angle_migration.sql` | `drug_image.angle` (`front`/`strip`/`side` · CHECK · NULL = รูปก่อนมีช่องนี้) — อัลบั้มหลายมุมต่อยี่ห้อ จัดชุดด้วย `src/lib/drugAlbum.js` · apply prod 29/12/2569 |
| `app_setting_migration.sql` | ตาราง `app_setting` (`key` PK · `value` jsonb · `updated_by` · `updated_at`) — ค่าตั้งใช้ร่วมทุกเครื่อง · key ที่ใช้: `ledger_report_sign_info` (ผู้ลงนามแบบรายงานส่งบัญชี) · anon อ่านได้ (ADR-0016) ห้ามเก็บรหัสผ่าน/ข้อมูลผู้ป่วย | รันแล้ว 21/12/2569 |
| `requisition_submit_rpc_migration.sql` | **RPC ตัวแรกของ repo** (ADR-0028): `submit_requisition(p_header jsonb, p_items jsonb)` insert หัวใบ+รายการในธุรกรรมเดียว คืนแถวหัวใบ (เลขใบสุ่มจากแอป ชน 23505 แอปลองใหม่) · `withdraw_requisition(p_id bigint)` ลบหัวใบ+รายการเฉพาะใบ `pending` (ล็อกแถวก่อนลบ) คืน boolean · `security invoker` · เรียกผ่าน `submitRequisition`/`withdrawRequisition` ใน db.js | ใช้งาน (apply prod 11/10/2569 ผ่าน MCP — ตรวจแล้ว anon เรียกได้ทั้ง 2 ตัว) |
| `requisition_sheet_entry_migration.sql` | `requisitions.receipt_no` (เลขรับใบเบิก บย.70/xxxx · unique partial) + `sheet_entered_at` (เวลาลงชีทเบิก) — ฐานกฎเลิกหักยอดจอง: ใบหักยอดจนกว่า `sheet_entered_at` มีค่า + มี audit `import_inventory` หลังเวลานั้น (`src/lib/reservation.js` · `fetchReservationHolds` ใน RequisitionApp กรองฝั่ง DB) · backfill ใบ dispensed/received = เวลาจ่าย (คงพฤติกรรมเดิม) · สคริปต์ลงชีทจากใบออนไลน์ (เฟส 1) เป็นคนเขียน 2 ช่องนี้ | ✅ **รันแล้ว 13/11/2569** (MCP `apply_migration`) — ต้องมีก่อน deploy: โค้ด select `sheet_entered_at` ถ้ายังไม่มีคอลัมน์ query error → ยอดจองเป็น 0 เงียบ |
| `requisition_pickup_migration.sql` | `requisitions.pickup_name` · `pickup_department` · `pickup_recorded_by` · `pickup_at` — ผู้มารับยา (คนหิ้วของ ≠ `received_by` คนกดรับ) · nullable · รัน 18/12/2569 ผ่าน MCP · CONTEXT.md §ผู้มารับยา |
| `requisition_pickup_user_migration.sql` | `requisitions.pickup_user_id uuid` (คนรับที่ผู้เบิกเลือก = `app_users.id`) · `pickup_confirmed_at timestamptz` (เวลาคนรับกด "รับของแล้ว") + index — ส่งต่อการรับยา คิวข้อ 88 · nullable · รัน 21/12/2569 ผ่าน MCP (user อนุญาต) · CONTEXT.md §ผู้มารับยา |
| `requisition_sent_back_migration.sql` | `requisitions.sent_back_at` · `sent_back_by` · `sent_back_reason` — หัวหน้าหน่วยส่งใบกลับให้แก้ (ช่องเซ็น 2 · ADR-0032 ข้อ 5.3) · NULL = ไม่ได้ส่งกลับ · nullable · รันบนระบบจริงแล้ว 30/12/2569 |
| `requisition_on_behalf_migration.sql` | `requisitions.created_by_name` · `created_by_department` — เจ้าหน้าที่ที่พิมพ์ใบเบิกแทนหน่วยงาน (NULL = หน่วยงานส่งเอง) + `submit_requisition` บันทึกจาก `p_header` · nullable · รัน 21/12/2569 ผ่าน MCP (user อนุญาต) · ใส่ย้อนหลังใบเก่า 2 ใบแล้ว · CONTEXT.md §เบิกแทน |
| `requisition_req_type_migration.sql` | `requisitions.req_type` (`saline`/`supply`/`drug` · CHECK · NULL = ใบก่อนมีประเภท) + `submit_requisition` รับ `p_header->>'req_type'` — 1 ใบเบิกออนไลน์มีประเภทเดียว (CONTEXT §ใบเบิกออนไลน์) · ประเภทของยามาจาก `inventory.main_log` (`src/lib/reqType.js`) | ✅ **รันแล้ว 13/11/2569** (MCP) — ต้องมีก่อน deploy เฟส 1 |
| `case_size_migration.sql` | `inventory.case_size numeric` — ขนาดลัง (จำนวนหน่วยซื้อต่อลัง) จากชีท `ขนาดลัง` ใน ยอดคลังยา_69.xlsm · จับคู่ราย lot ด้วย รหัส + บริษัท (Master คอลัมน์ `บริษัท` — inventory ไม่เก็บ) + หน่วยซื้อ (`parseCaseSizeGrid` ใน `src/lib/masterSheet.js`) · NULL = ไม่รู้ขนาดลัง (CONTEXT §ลัง) · นำเข้าผ่าน `import:master` / ปุ่มนำเข้าจาก Excel (ชีทไม่มี = NULL ทุกแถว ไม่ error) | ✅ **รันแล้ว 13/11/2569** (MCP `apply_migration`) + นำเข้าแล้ว 195 lot / 32 รหัส — ต้องมีก่อน deploy: `saveInventory` ส่ง `case_size` ทุกแถว + `fetchExcelSyncBaseline` select คอลัมน์นี้ ไม่มี = insert/select ล้ม |
| `case_word_migration.sql` | `inventory.case_word text` + `case_unit text` — ชีท `ขนาดลัง` คอลัมน์ H `เรียกว่า` / I `หน่วยในลัง` · คีย์จับคู่เดียวกับ `case_size` · NULL = ชีทเว้นว่าง (จอ: คำเรียก = ลัง · หน่วยในลัง = หน่วย Master — `caseOfLots` ใน `src/lib/reqType.js`) | ✅ **รันแล้ว 24/11/2569** (MCP `apply_migration`) + นำเข้าแล้ว 416 lot (ใส่ H/I 178 · ว่าง 238) — ต้องมีก่อน deploy เหตุผลเดียวกับ `case_size` |
| *(ไม่มีไฟล์ — `ALTER TABLE public.inventory ADD COLUMN price numeric`)* | `inventory.price numeric` — ราคา/หน่วยของแถว Master (คอลัมน์ "ราคา/หน่วย" · `parseMasterGrid`) ใช้คิดมูลค่าหน้ายาไม่เคลื่อนไหว ([docs/features/dead-stock.md](features/dead-stock.md)) · NULL = ไม่รู้ราคา · นำเข้าผ่าน `import:master` / ปุ่มนำเข้าจาก Excel | ✅ **รันแล้ว 18/11/2569** (MCP `apply_migration`) + `import:master --commit` 1,446 แถวมีราคาครบ — ต้องมีก่อน deploy: `saveInventory` ส่ง `price` ทุกแถว + `fetchExcelSyncBaseline` select คอลัมน์นี้ |
| `purchase_request_migration.sql` | ตาราง `purchase_request` — รายการแจ้งซื้อจาก `รายงานการซื้อยา_69.xlsx` (ADR-0030) · `status` CHECK `รอ`/`มาส่งแล้ว`/`ยกเลิก` = ช่องติ๊กใน Excel (สถานะสดคำนวณจาก receive_logs ไม่เก็บ) · `source_sheet`+`source_row` ไล่กลับ Excel · ไม่มี unique (แจ้งซ้ำได้) · นำเข้า `npm run import:purchase` แทนทั้งชุด · audit `import_purchase_request` | ✅ ใช้งาน (apply prod 14/11/2569 ผ่าน MCP + นำเข้า 709 แถว) |
| `purchase_request_qty_rate_migration.sql` | `purchase_request` + `qty_requested` (จำนวนที่แจ้ง · V) + `rate_per_month` (เรทเบิก/เดือน · N) numeric nullable — snapshot ณ วันแจ้งตามรายงาน (ADR-0030 amendment) | ✅ apply prod 25/11/2569 ผ่าน MCP + นำเข้า 742 แถว |
| `work_schedule_migration.sql` | ตาราง `work_schedule` — ตารางการทำงานเจ้าหน้าที่คลัง 1 แถว = 1 คน (`person` `role_note` `mon`–`fri` `note` `sort_order` `updated_by/at`) · หน้า ManualApp แถบตารางการทำงาน · ทุก role อ่าน admin แก้ (คุมที่ UI) · db.js `fetchWorkSchedule`/`upsertWorkScheduleRow`/`deleteWorkScheduleRow` | ✅ รันแล้ว 19/11/2569 (MCP) — ตารางยังว่าง รอ user ให้รายชื่อ |
| `satisfaction_survey_migration.sql` | ตาราง `satisfaction_survey` — แบบประเมินความพึงพอใจการเบิกยา **1 ใบเบิก = 1 ใบประเมิน** (`round` `req_number` `source` app/paper `username` `role` `department` (ของใบเบิก) `uses` text[] `use_other` `q1`–`q5` 1–5 `comment` `eval_date` `entered_by`) · `UNIQUE(req_number)` ธรรมดา (ห้ามเปลี่ยนเป็น partial index — upsert/PostgREST ใช้ไม่ได้) · หน้า SatisfactionSurveyApp · db.js `fetchSurveyRequisitions`/`insertSurveyResponse`/`deletePaperSurveyResponse`/`fetchSurveyResponses` | ⏳ ✅ **รันแล้ว 30/11/2569** (MCP `apply_migration`) — ต้องมีก่อน deploy หน้าประเมิน |
| `requisition_requester_edit_rpc_migration.sql` | ผู้เบิกแก้ใบ 1 รอบเป็นธุรกรรมเดียว (เพิ่มยาเข้าใบที่ส่งแล้ว — CONTEXT §เลขรับใบเบิก): `req_line_key(code,name)` (ตัวตนยา 1 บรรทัด = `lineKey` ใน `reqEditRound.js`) + `requester_edit_requisition(p_id, p_note, p_updates, p_inserts, p_delete_ids)` ล็อกหัวใบ `FOR UPDATE` เฉพาะ pending + ยังไม่ลงชีท (ไม่ใช่ = `REQUESTER_LOCKED`) · ใบไม่มีประเภทเพิ่มยาไม่ได้ (`NO_REQ_TYPE`) · ยาซ้ำ = `DUPLICATE_DRUG:<ชื่อ>` · ตั้ง `updated_at=now()` · คืน `{updated_at, inserted_ids}` · ไม่มีตรรกะยอดจอง (ตรวจใน JS — ADR-0028 แล้วเรียกซ้ำพร้อม `p_delete_ids` เพื่อถอยรอบ) · `security invoker` · db.js `editRequesterRequisition` (แทน `updateRequesterRequisition`) | ✅ **รันแล้ว 25/11/2569** (MCP — ทดสอบใน DO-block rollback: เพิ่มยา/updated_at/DUPLICATE_DRUG/REQUESTER_LOCKED ผ่าน) — ต้องมีก่อน deploy |
| `req_cart_draft_migration.sql` | ตาราง `requisition_cart_draft` — ตะกร้าเบิกที่ผู้เบิกยังไม่ส่ง เห็นข้ามเครื่อง + การ์ด `CartReminderCard` บน Dashboard · PK `user_id` → `app_users(id)` ON DELETE CASCADE (1 คน 1 ตะกร้า) · `items jsonb` ตัด `fefoLots`/`availableBase` ออก (โหลดกลับแล้ว `refreshCartStock` คำนวณใหม่) · บันทึกเฉพาะผู้เบิกที่ login เอง คลังเบิกแทนไม่บันทึก · ส่งใบ/ล้าง/ตะกร้าว่าง = ลบแถว · db.js `fetchCartDraft`/`saveCartDraft`/`deleteCartDraft` (audit `clear_req_cart` เฉพาะกดล้าง) | ✅ ใช้งาน (apply prod 13/11/2569 ผ่าน Supabase connector ของ claude.ai) |
| `swap_policy_note_migration.sql` | `receive_logs.swap_policy_note text` — หมายเหตุนโยบายคืน = ชีท `เงื่อนไข_แจกแจง` F ผ่าน `รับยา` AD (`policyNoteFromMatch` ใน receiveSheet.js ตัดชื่อรายการ C + ท่อน `Source:`) · แสดงในบัตรยา/หน้านโยบายคืนบริษัท · **แยกจาก `drug_swap_policy` โดยเจตนา** (บอท expiry-alert พิมพ์/parse ข้อความนั้น) · ต้องมีคอลัมน์ก่อน `import:receive --commit` | ✅ ใช้งาน (apply prod 25/11/2569 ผ่าน MCP + นำเข้า 3,239 แถว มีหมายเหตุ 1,443) |

> ⚠️ **"ใช้งาน" = ไฟล์ migration มีอยู่ ไม่ได้แปลว่า apply บน prod แล้วเสมอ** — ก่อนพึ่งคอลัมน์ใดให้ verify schema จริง (`information_schema.columns` ผ่าน MCP) โดยเฉพาะถ้าเจอ error `column "x" does not exist` ทั้งที่ doc บอก "ใช้งาน" (เคสจริง: `suspend_until` ข้างบน)

RLS enabled with public read/write policies (internal app)

## Audit Log Retention

- ใช้ **pg_cron** extension รันทุกคืน 02:00 UTC (09:00 น. ไทย)
- Retention: **ทุก action → 2 ปี** (30/12/2569 · เดิม `login` 90 วัน `export_excel` 180 วัน) — แท็บสรุปการใช้งานดูทั้งปีงบได้เพราะข้อนี้ ลดลงเมื่อไรยอดปีงบจะขาดแบบเงียบ
- ถ้ามียาควบคุมพิเศษ → เปลี่ยนเป็น 3 ปี ตามระเบียบกระทรวงสาธารณสุข
- ตรวจสอบ job: `SELECT * FROM cron.job WHERE jobname = 'audit-log-retention';`

## receive_logs — Upload สองที่

มี 2 path ที่ upload เข้า `receive_logs` — **ทั้งสอง path ผ่าน db.js แล้ว ไม่มีการเรียก supabase ตรง**:

| ที่ | ไฟล์ | Flow |
|----|------|------|
| 1 | `App.jsx` | `handleReceiveFileUpload` → `importReceiveLogs(csvText, auth)` ใน db.js — csvText → parse + insert (ไม่มี preview) |
| 2 | `ReceiveLogApp.jsx` | `handleImport()` parse CSV เป็น preview rows + warnRows + ให้ user แก้ mapping → `insertReceiveRows(rows, auth)` |

**ความต่าง**: ReceiveLogApp มี preview + warnRows + mapping editor; App.jsx flow ตรงไป insert เลย — ทั้งคู่ใช้ `insertReceiveRows` ใน db.js เป็น insert layer ร่วมกัน

**โครงสร้าง COL_MAP**: ฟิลด์เหมือนกัน alias ต่างกันเล็กน้อย:
- `total_price_vat`: db.js ใช้ "มูลค่ารวมภาษี" / ReceiveLogApp ใช้ "ราคารวมภาษี (บาท)"
- `total_price_formula`: db.js ใช้ "มูลค่า/สูตร" / ReceiveLogApp ใช้ "ราคารวมภาษี (บาท)/สูตร"

**Optional refactor (ยังไม่ทำ)**: extract `csvRowsToReceiveDbRows(rawRows, mapping)` ใน db.js เพื่อใช้ร่วม 2 paths — benefit ต่ำ เพราะ flow ต่างกันชัด

### `drug_swap_policy` เป็น merged column (สำคัญ)

`drug_swap_policy` ใน DB **ไม่ใช่** column ที่ map 1:1 จาก CSV — เป็นค่าที่ build ตอน import โดย:
```js
// db.js:286 และ ReceiveLogApp.jsx:800
const swapFromCsv = [getVal(row,'swap_condition'), getVal(row,'swap_items')].filter(Boolean).join(' | ') || null
```

**ผลที่ตามมา**:
- DB ไม่มี column `swap_condition` หรือ `swap_items` แยก — query ได้แค่ `drug_swap_policy`
- ค่าใน DB อยู่ format `"<swap_condition> | <swap_items>"` (อันไหนว่างจะถูก filter ออก)
- ถ้า user กรอก CSV col เดียว → DB ก็มีค่าเดียว (ไม่มี ` | `)
- การ debug: ถ้าค่าใน DB ขาด → กรอก CSV ต้นทางให้ครบ + re-import (ไม่ใช่ bug code)

### `_matchHeader()` fuzzy match — ระวัง false positive

[db.js:184-193](../src/lib/db.js#L184) ใช้ 2-pass: (1) exact match (2) `includes()` ถ้า alias ยาว ≥ 7 ตัวอักษร

ผลข้างเคียง: header ที่มีคำว่า "เปลี่ยน" อาจถูก map เป็น `supplier_changed` ทั้งที่ตั้งใจให้ไปคอลัมน์อื่น (เพราะ alias `'เปลี่ยน'` ยาว 7 ตัวพอดี + iteration order ของ COL_MAP เจอ supplier_changed ก่อน swap_condition/swap_items)

**กฎ**: เพิ่ม alias ใหม่ → ตรวจ overlap กับ alias อื่นที่อาจ contain คำเดียวกัน

## Excel Export — Column Order

**หลักการ**: export ให้ครอบ**ทุก field ที่ DB เก็บจริง** (ลำดับคอลัมน์อิงไฟล์ CSV ต้นทางใน `csvfile/` เพื่อ round-trip / re-import ได้) — **ไม่ recompute** คอลัมน์ derived/aggregate ที่ Excel ต้นทางคำนวณสด (เช่น มูลค่ารายเดือนใน master, ตัวคูณ SS ที่เป็น business input) เพราะจะได้เลขไม่ตรงต้นฉบับ + ไม่รวมคอลัมน์ helper (packsize/qty_base/_key). ไม่ export internal-only: id/created_at/updated_at + AP workflow metadata (`ap_*`, `inspect_meta`, `acknowledged_*`)

### DispenseLogApp (`DISPENSE_EXCEL_COLS`)
วันที่เบิก | MainLog | DetailedLog | รหัส | ชนิด | รายการยา | หน่วย | ราคา/หน่วย | Lot Number | Exp | **วันที่ใกล้exp** | ชนิดรายการ | คงเหลือก่อนเบิก | ปริมาณ (ออก) | คงเหลือหลังจ่าย | หน่วยงานที่เบิก | หมายเหตุ

### RequisitionApp (`REQUISITION_EXCEL_COLS`)
ใช้คอลัมน์เดียวกับ DispenseLogApp เพื่อ paste-compatible — `exportReqExcel()` ทำ async lookup `receive_logs` เพื่อ auto-fill MainLog, DetailedLog, ชนิดรายการ ก่อน export

### ReceiveLogApp (`RECEIVE_EXCEL_COLS`)
วันที่แจ้งสั่ง | รหัสยา | รูปแบบ | ชื่อยา | ประเภทการซื้อ | Lot | Exp | หมายเหตุหมดอายุ | เลขที่บิล | เลขที่ PO | จำนวนรับ | หน่วย | หน่วย/บิล | ราคา/หน่วย | ราคารวมภาษี (บาท) | วันที่รับ | ผลการพิจารณา | วันที่ตรวจรับ | ระยะตรวจรับ | บริษัท | บริษัทก่อนหน้า | เปลี่ยนบริษัท | leadtime | MainLog | DetailedLog | ชนิดรายการ | Safety Stock | หมายเหตุ | เงื่อนไขแลกเปลี่ยนยา

### App (แผนผังคลังยา — `INVENTORY_EXCEL_COLS`)
MainLog | ตำแหน่งจัดเก็บ | รหัสยา | ชนิด | รายการยา | หน่วย | Lot Number | Exp | ชนิดรายการ | คงเหลือ | เลขที่บิลซื้อ | สถานะรับยา | Safety Stock
— ตรงกับ `ยอดคลังยา_master_69.csv` เฉพาะ field ที่ `inventory` เก็บ (ไม่รวม 30+ คอลมูลค่ารายเดือนที่ master คำนวณสดใน Excel)

### ReorderApp (วิเคราะห์สั่งซื้อ — inline ใน `exportCsv`)
รหัส | ชนิด | ชื่อยา | VEN | หน่วยซื้อ | บริษัทล่าสุด | วันรับล่าสุด | **เบิก \<เดือน\>… (dynamic ตาม `months`)** | รวมทุกเดือน | Max | Avg/mo | Avg/d | คงเหลือ | คงอยู่ได้อีก | SS | ROP | คงเหลือ−ROP | Lead Time | ต้องซื้อ(หน่วยซื้อ) | ต้องซื้อ(เม็ด) | ราคา/หน่วยซื้อ | มูลค่า | สถานะ | หมดอายุ (วัน)
— คอลัมน์ `เบิก <เดือน>` สร้าง dynamic จาก prop `months` (= `monthsInRange` ตัด `excludedMonth`) index ตรงกับ `r.monthlyUsage`

## requisition_items — คอลัมน์ขนาดกล่องที่ผู้เบิกเลือก (18/11/2569)

migration: [requisition_entry_pack_migration.sql](../requisition_entry_pack_migration.sql) (เพิ่มคอลัมน์ + `submit_requisition` บันทึกค่า · รันก่อน/หลัง deploy ก็ได้)

| คอลัมน์ | ชนิด | ความหมาย |
|---|---|---|
| `entry_pack` | INTEGER | หน่วยย่อยต่อกล่องที่ผู้เบิกเลือก (เช่น 400) · NULL = ไม่ได้เลือก (ยาขนาดเดียว/คีย์หน่วยย่อย) |
| `entry_unit` | TEXT | หน่วย Master ของกล่องนั้น (`400เม็ด`) |

`requested_qty` ยังเป็นหน่วยย่อยสุด (ADR-0004) · แสดงผลด้วย `entryQtyText` ([reqType.js](../src/lib/reqType.js)) → "2 กล่อง (400เม็ด)" · CONTEXT §หน่วยคีย์

## drug_tpu_map · vendor_tax_id — ข้อมูลประกอบรายงาน 5 แฟ้ม DMSIC (09/12/2569)

สร้างใน [dmsic_migration.sql](../dmsic_migration.sql) · เขียนด้วย `npm run import:tpu` เท่านั้น (ไม่มีหน้าแก้ในแอป) · อ่านโดย `src/lib/dmsicReport.js` (แฟ้ม 5 INVENTORY)
- `drug_tpu_map` (รหัส+บริษัท → TPU · `base_unit` = DispUnit ของ TMT ใช้เป็น BASE_UNIT) — db.js `fetchDrugTpuMap` · `upsertDrugTpuMap` · `deleteDrugTpuMap` (audit `import_drug_tpu_map` · `delete_drug_tpu_map` — import-tpu ถอนคู่ที่ไฟล์ตรวจรุ่นล่าสุดไม่ผ่าน)
- `vendor_tax_id` (บริษัท → เลขภาษี 13 หลัก · รับจากหน่วยบริการ รพ./สสจ. = รหัสหน่วยบริการ 9 หลัก `EA0010764` ไม่มี checksum — 11/12/2569) — `fetchVendorTaxIds` · `upsertVendorTaxIds` · `deleteVendorTaxIds` (audit `import_vendor_tax_id` · `delete_vendor_tax_id`) · ต้องมีเอกสาร CONTEXT §เลขผู้เสียภาษีผู้จัดจำหน่าย
- TPU ที่ "ผ่าน": เอกสารใน `ฐานข้อมูลส่วนกลางคลังยา.xlsx` (ชื่อเดิม TPU_GPUID.xlsx) คอลัมน์ N และ `_ทะเบียนหลักฐานTPU_รายบิล.csv` คอลัมน์ "TPU ที่ยืนยันจากรูป" (ตาดูรูปบิล · 11/12/2569) ชนะทุกแหล่ง — เอกสารให้คนละเลข = ธง "เอกสารขัดกัน" ไม่นำเข้า · TPU จากบิล (หมายเหตุ `_ดัชนีบิล.csv`) ที่เทียบ TMT ผ่านและบิลทุกใบให้เลขเดียวกัน ชนะ TOR/ไฟล์ที่เคยส่ง (09/12/2569)

## purchase_order — snapshot ระบบติดตามการสั่งซื้อ (02/12/2569)

1 แถว/PO · แทนทั้งตารางด้วย `npm run import:po` (po_match.py เรียกท้ายรอบ) · คอลัมน์ + เหตุผลอยู่ใน [purchase_order_migration.sql](../purchase_order_migration.sql) · `po_key` = `normalizePo` (รูปแบบชีทรับยา `86.05/2570`) ใช้จับคู่ `receive_logs.po_number` · ห้ามแก้ในแอป · ใช้ในหน้า "จัดตาม PO" ([docs/features/po-view.md](features/po-view.md))
