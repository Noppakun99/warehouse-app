-- ลายเซ็นบนจอในใบเบิก (user สั่ง 29/12/2569) — แบบ: docs/plan-2569-12-29-รูปแก้ไขแอพ.md
-- ⚠️ ทั้งสองตารางเปิด RLS โดยไม่มี policy (ADR-0016 กฎ 1): client อ่าน/เขียนตรงไม่ได้ ต้องผ่าน edge function requisition-sign
-- ห้ามใส่ชื่อคนในไฟล์นี้ (repo public) — เพิ่มผู้เซ็นด้วย SQL แยกนอก repo

-- ผู้มีสิทธิ์เซ็น แยกจาก app_users เพราะเติม full_name ที่นั่นจะเปลี่ยนชื่อผู้เบิกในใบใหม่ และ anon key แก้ app_users ได้
CREATE TABLE IF NOT EXISTS signature_person (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id     uuid NOT NULL UNIQUE REFERENCES app_users(id) ON DELETE CASCADE,
  full_name   text NOT NULL,
  position    text NOT NULL,
  steps       int[] NOT NULL CHECK (steps <@ ARRAY[1,2,3,4,5]),
  departments text[] NOT NULL DEFAULT '{}',  -- ใช้กับช่อง 1 2 4 · 1 คนเซ็นได้หลายหน่วย
  is_active   boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS requisition_signature (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  requisition_id  bigint NOT NULL REFERENCES requisitions(id) ON DELETE CASCADE,
  step            int NOT NULL CHECK (step BETWEEN 1 AND 5),
  user_id         uuid,           -- ว่าง = ผู้รับไม่มีบัญชี (ดู witness_*) · ไม่ผูก FK เพื่อให้หลักฐานอยู่ต่อเมื่อลบบัญชี
  signer_name     text NOT NULL,
  signer_position text NOT NULL DEFAULT '',
  witness_user_id uuid,
  witness_name    text,
  purpose         text NOT NULL,
  auth_method     text NOT NULL DEFAULT 'password',
  auth_at         timestamptz NOT NULL,
  signed_at       timestamptz NOT NULL DEFAULT now(),
  image_png       text NOT NULL,  -- data URI
  items_snapshot  jsonb NOT NULL, -- ช่อง 1 2 = จำนวนที่ขอ · 3 4 5 = จำนวนที่จัดจริง
  items_hash      text NOT NULL,
  voided_at       timestamptz,
  voided_by       text,
  void_reason     text
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_requisition_signature_active ON requisition_signature (requisition_id, step) WHERE voided_at IS NULL;

ALTER TABLE signature_person ENABLE ROW LEVEL SECURITY;
ALTER TABLE requisition_signature ENABLE ROW LEVEL SECURITY;
