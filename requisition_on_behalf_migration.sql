-- ============================================================
-- requisition_on_behalf_migration.sql  (21/12/2569 — ระบุว่าใบไหนคลังพิมพ์เบิกแทนหน่วยงาน)
-- created_by_name / created_by_department = เจ้าหน้าที่ที่สร้างใบแทน + หน่วยงานของเจ้าหน้าที่ · NULL = หน่วยงานส่งเอง
-- (department / requester_name ยังเป็นของหน่วยงานที่ได้ยาเหมือนเดิม)
--
-- รันบน prod แล้ว 21/12/2569 ผ่าน MCP (user อนุญาต): 2 คอลัมน์ + ฟังก์ชัน + ใส่ย้อนหลัง 2 ใบ
-- รันซ้ำได้ · ฟังก์ชัน = ฉบับ requisition_entry_pack_migration.sql + 2 คอลัมน์ (เทียบกับฉบับบน DB จริงแล้ว 21/12/2569)
-- ============================================================

ALTER TABLE public.requisitions ADD COLUMN IF NOT EXISTS created_by_name TEXT;
ALTER TABLE public.requisitions ADD COLUMN IF NOT EXISTS created_by_department TEXT;

CREATE OR REPLACE FUNCTION public.submit_requisition(p_header jsonb, p_items jsonb)
RETURNS public.requisitions
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_req public.requisitions;
BEGIN
  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'ใบเบิกต้องมีอย่างน้อย 1 รายการ';
  END IF;

  INSERT INTO public.requisitions (req_number, department, requester_name, status, req_type, created_by_name, created_by_department)
  VALUES (p_header->>'req_number', p_header->>'department', p_header->>'requester_name', 'pending',
          NULLIF(p_header->>'req_type', ''),
          NULLIF(p_header->>'created_by_name', ''), NULLIF(p_header->>'created_by_department', ''))
  RETURNING * INTO v_req;

  INSERT INTO public.requisition_items
    (requisition_id, drug_code, drug_name, drug_unit, drug_type, requested_qty, item_note, entry_pack, entry_unit)
  SELECT v_req.id,
         i->>'drug_code', i->>'drug_name', i->>'drug_unit', i->>'drug_type',
         (i->>'requested_qty')::int, i->>'item_note',
         NULLIF(i->>'entry_pack', '')::int, NULLIF(i->>'entry_unit', '')
  FROM jsonb_array_elements(p_items) AS i;

  RETURN v_req;
END;
$$;
GRANT EXECUTE ON FUNCTION public.submit_requisition(jsonb, jsonb) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';

-- ===== ใส่ย้อนหลัง — รันแล้ว 21/12/2569 (user อนุญาต) ได้ 2 ใบ ไม่ต้องรันซ้ำ =====
-- ใบเก่าที่เบิกแทน: ชื่อคนกดอยู่ใน audit (on_behalf_of) — เฉพาะที่คนกดเป็นเจ้าหน้าที่/แอดมิน (21/12/2569 = 2 ใบ)
-- UPDATE public.requisitions r
-- SET created_by_name = a.user_name, created_by_department = u.department
-- FROM public.audit_logs a
-- JOIN public.app_users u ON a.user_name IN (u.full_name, u.username) AND u.role IN ('staff', 'admin')
-- WHERE a.action = 'submit_requisition' AND a.details ? 'on_behalf_of'
--   AND a.details->>'req_number' = r.req_number AND r.created_by_name IS NULL;
