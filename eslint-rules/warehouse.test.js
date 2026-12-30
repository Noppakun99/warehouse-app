// npm run test:eslintrules — กฎต้องจับโค้ดที่เคยผิดจริง และต้องไม่เตือนแบบที่แอปใช้อยู่
import { Linter } from 'eslint';
import warehouse from './warehouse.js';

const linter = new Linter();
const config = [{
  files: ['**/*.jsx'],
  plugins: { warehouse },
  languageOptions: { ecmaVersion: 'latest', sourceType: 'module', parserOptions: { ecmaFeatures: { jsx: true } } },
  rules: Object.fromEntries(Object.keys(warehouse.rules).map(r => [`warehouse/${r}`, 'error'])),
}];
let pass = 0, fail = 0;
function check(label, code, expected) {
  const got = linter.verify(code, config, { filename: 'x.jsx' }).map(m => m.ruleId?.replace('warehouse/', '') ?? m.message).join(',');
  if (got === expected) pass++;
  else { fail++; console.log(`✗ ${label}\n   ได้ "${got}" ต้องเป็น "${expected}"`); }
}

// แถว 57 — จุลภาคในชื่อยา
check('คำค้นดิบ (89a562e^)', 'q = q.or(`drug_name.ilike.%${search}%,lot.eq.1`)', 'filter-value-quoted');
check('คำค้นดิบในฟังก์ชันแยก', 'const f = (search) => { const s = `%${search}%`; return `drug_name.ilike.${s}`; }', 'filter-value-quoted');
check('ครอบแล้วเก็บในตัวแปร', 'const f = (x) => { const s = pgOrValue(`%${x}%`); return `drug_name.ilike.${s},lot.ilike.${s}`; }', '');
check('ครอบตรงจุดใช้', 'q.or(`lot.ilike.${pgOrValue(lotLikePattern(d))}`)', '');
check('id ใน .eq. ไม่ต้องครอบ', 'q.or(`details->>notify_user_id.eq.${scope.userId}`)', '');

// แถว 55 — ค่าว่าง "-"
check('truthy อย่างเดียว (85dd198^)', 'if (r.supplier_changed) lots.add(key);', 'supplier-changed-dash');
check('JSX && อย่างเดียว', 'const a = <b>{r.supplier_changed && <i/>}</b>', 'supplier-changed-dash');
check('filter อย่างเดียว', 'rows.filter(r => r.supplier_changed)', 'supplier-changed-dash');
check('เช็คคู่ "-"', "if (r.supplier_changed && r.supplier_changed !== '-') lots.add(key);", '');
check('เช็คคู่ "-" แบบ optional', "const a = d?.supplier_changed && d.supplier_changed !== '-' ? d.supplier_changed : null", '');
check('ส่งค่าต่อเฉยๆ', 'const o = { supplier_changed: row.supplier_changed }', '');

// แถว 59 — ปี ค.ศ.
check('กลับลำดับแล้วแสดง (14e357c^)', "const a = <span>{d ? d.split('-').reverse().join('/') : 'dd/mm/yyyy'}</span>", 'thai-date-display');
check('ช่องวันที่เปล่า', 'const a = <input type="date" className="border px-2" value={v}/>', 'thai-date-display');
check('ช่องวันที่ไม่มี class', 'const a = <input type="date" value={v}/>', 'thai-date-display');
check('ซ่อนเฉพาะโหมดมืด', 'const a = <input type="date" className="border dark:text-transparent"/>', 'thai-date-display');
check('ส่งเข้าตัวอ่านวันที่', "const r = _parseExpDate(iso.split('T')[0].split('-').reverse().join('/'))", '');
check('ซ่อนใต้ข้อความ', 'const a = <input type="date" className="absolute inset-0 opacity-0 w-full"/>', '');
check('ซ่อนด้วยสีใส', 'const a = <input type="date" className={`${cls} text-transparent dark:text-transparent`}/>', '');

// แถว 58 — ทำหลายใบ
const comp = (body) => `function C() { const [selected, setSelected] = useState(new Set()); ${body} }`;
check('วนรายการที่ติ๊กทั้งหมด (56f79b7^)', comp('const go = async () => { for (const id of selected) await del(id); }'), 'bulk-visible-only');
check('กระจายรายการที่ติ๊กทั้งหมด', comp('const go = () => del([...selected]);'), 'bulk-visible-only');
check('ล้างในปุ่ม ไม่ใช่ useEffect', comp('const go = () => { del([...selected]); setSelected(new Set()); };'), 'bulk-visible-only');
check('ทำเฉพาะที่เห็น', comp('const visibleSelected = list.filter(r => selected.has(r.id)); const go = () => { for (const r of visibleSelected) del(r); };'), '');
check('ล้างตอนตัวกรองเปลี่ยน (AuditLogApp)', comp('const go = () => del([...selected]); useEffect(() => { setSelected(new Set()); }, [load]);'), '');

console.log(`${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
