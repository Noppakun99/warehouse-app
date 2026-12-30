// กฎ eslint จากความผิดพลาดจริงของแอป (ทะเบียน _บันทึกผิดพลาด.csv แถว 55 · 57 · 58 · 59)
// ทดสอบ: npm run test:eslintrules (โค้ดเก่าที่ผิดจริงต้องโดนจับ · โค้ดที่ใช้อยู่ต้องผ่าน)

const isCall = (n, name) => n?.type === 'CallExpression' && n.callee.name === name;

function findVariable(scope, name) {
  for (let s = scope; s; s = s.upper) if (s.set.has(name)) return s.set.get(name);
  return null;
}

// แถว 57 — ชื่อยามีจุลภาค ("Acetaminophen 500mg ,Para") ใส่ใน .or() ตรงๆ = error 400 ตารางว่าง
const filterValueQuoted = {
  meta: { type: 'problem', schema: [], messages: { raw: 'ค่าในตัวกรอง .or() ต้องครอบด้วย pgOrValue() (lib/historyPeriods.js) — ค่าที่มี , หรือ ( ) ทำให้ระบบตอบ error 400' } },
  create(context) {
    const quoted = (node) => {
      if (isCall(node, 'pgOrValue')) return true;
      if (node.type !== 'Identifier') return false;
      const init = findVariable(context.sourceCode.getScope(node), node.name)?.defs[0]?.node?.init;
      return isCall(init, 'pgOrValue');
    };
    return {
      TemplateLiteral(node) {
        node.expressions.forEach((ex, i) => {
          // .ilike.${x} · .ilike.%${x}% — เฉพาะค่าคำค้น (id/วันที่ที่ใช้ .eq. ไม่มีจุลภาค)
          if (/\.i?like\.[%*]?$/.test(node.quasis[i].value.raw) && !quoted(ex)) context.report({ node: ex, messageId: 'raw' });
        });
      },
    };
  },
};

// แถว 55 — supplier_changed ว่างใน DB = '-' เช็คแค่ truthy = ขึ้น "เปลี่ยนบริษัท" เกือบทุกแถว
const supplierChangedDash = {
  meta: { type: 'problem', schema: [], messages: { dash: "supplier_changed ว่างใน DB = '-' ต้องเช็คคู่กับ !== '-' ไม่งั้นขึ้นเปลี่ยนบริษัทเกือบทุกแถว" } },
  create(context) {
    return {
      'MemberExpression[property.name="supplier_changed"]'(node) {
        let top = node, p = node.parent;
        while (p && (p.type === 'LogicalExpression' && p.operator === '&&' || p.type === 'UnaryExpression' && p.operator === '!' || p.type === 'ChainExpression')) { top = p; p = p.parent; }
        const truthy = (n) => (n.parent.type === 'LogicalExpression' && n.parent.operator === '&&')
          || (n.parent.type === 'UnaryExpression' && n.parent.operator === '!')
          || ((n.parent.type === 'IfStatement' || n.parent.type === 'ConditionalExpression') && n.parent.test === n)
          || (n.parent.type === 'ArrowFunctionExpression' && n.parent.body === n);
        const self = node.parent.type === 'ChainExpression' ? node.parent : node;
        if (truthy(self) && !/supplier_changed\s*!==?\s*['"]-['"]/.test(context.sourceCode.getText(top))) context.report({ node, messageId: 'dash' });
      },
    };
  },
};

// แถว 59 — ตัวกรองวันที่แสดงปี ค.ศ. (Rule #3/#14) 2 แบบ: กลับลำดับ ISO แล้วแสดงเลยไม่บวก 543 · โชว์ช่อง type="date" ของเบราว์เซอร์
const thaiDateDisplay = {
  meta: { type: 'problem', schema: [], messages: {
    ce: "split('-').reverse().join('/') ได้ปี ค.ศ. — แสดงผลต้องบวก 543 (ส่งเข้าตัวอ่านวันที่ เช่น parseExpDate ได้)",
    plain: 'ช่อง type="date" ต้องซ่อน (opacity-0 หรือ text-transparent) ใต้ข้อความ พ.ศ. — ใช้ ThaiDateInput/IsoDateInput ตาม docs/patterns.md',
  } },
  create(context) {
    const text = (n) => context.sourceCode.getText(n);
    return {
      'CallExpression[callee.property.name="join"]'(node) {
        if (!/\.split\(['"]-['"]\)\s*\.reverse\(\)\s*\.join\(['"]\/['"]\)$/.test(text(node))) return;
        const p = node.parent;
        if (p.type === 'CallExpression' && p.arguments.includes(node) && /parse\w*Date/i.test(text(p.callee))) return;
        context.report({ node, messageId: 'ce' });
      },
      JSXOpeningElement(node) {
        const attr = (n) => node.attributes.find(a => a.type === 'JSXAttribute' && a.name.name === n);
        const type = attr('type')?.value;
        if ((type?.value ?? type?.expression?.value) !== 'date') return;
        const cls = attr('className');
        // เทียบทั้งคำ — dark:text-transparent อย่างเดียวไม่นับ ต้องซ่อนในสถานะปกติ
        if (!cls || !/(^|[\s"'`])(opacity-0|text-transparent)(?=$|[\s"'`])/.test(text(cls.value))) context.report({ node, messageId: 'plain' });
      },
    };
  },
};

// แถว 58 — ติ๊กใบแล้วเปลี่ยนแท็บ กดลบ = ลบใบที่มองไม่เห็น
// ผ่านได้ 2 ทาง: วนจาก visibleSelected · หรือไฟล์ล้างรายการที่ติ๊กใน useEffect ตอนข้อมูล/ตัวกรองเปลี่ยน
const bulkVisibleOnly = {
  meta: { type: 'problem', schema: [], messages: { hidden: '{{name}} อาจมีรายการที่ไม่ได้แสดงบนจอ — ทำเฉพาะที่เห็น (visibleSelected) หรือล้างใน useEffect ตอนตัวกรองเปลี่ยน' } },
  create(context) {
    const uses = [], cleared = new Set();
    let effectDepth = 0;
    const isEffect = (n) => isCall(n, 'useEffect');
    const setterOf = (name) => 'set' + name[0].toUpperCase() + name.slice(1);
    const add = (n) => { if (n?.type === 'Identifier' && /^selected(Ids|Rows|Items|Set)?$/.test(n.name)) uses.push(n); };
    return {
      CallExpression(node) {
        if (isEffect(node)) effectDepth++;
        else if (effectDepth && node.callee.name) cleared.add(node.callee.name);
        if (node.callee.type === 'MemberExpression') {
          if (node.callee.property.name === 'forEach') add(node.callee.object);
          if (node.callee.object.name === 'Array' && node.callee.property.name === 'from') add(node.arguments[0]);
        }
      },
      'CallExpression:exit'(node) { if (isEffect(node)) effectDepth--; },
      ForOfStatement(node) { add(node.right); },
      'ArrayExpression > SpreadElement'(node) { add(node.argument); },
      'Program:exit'() {
        for (const n of uses) {
          const def = findVariable(context.sourceCode.getScope(n), n.name)?.defs[0]?.node;
          const isState = def?.type === 'VariableDeclarator' && isCall(def.init, 'useState');
          if (isState && !cleared.has(setterOf(n.name))) context.report({ node: n, messageId: 'hidden', data: { name: n.name } });
        }
      },
    };
  },
};

export default {
  rules: {
    'filter-value-quoted': filterValueQuoted,
    'supplier-changed-dash': supplierChangedDash,
    'thai-date-display': thaiDateDisplay,
    'bulk-visible-only': bulkVisibleOnly,
  },
};
