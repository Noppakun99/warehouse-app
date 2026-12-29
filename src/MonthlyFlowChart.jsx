// กราฟมูลค่าเบิก vs รับ รายเดือนของหน้าหลัก — แยกไฟล์เพื่อให้ recharts ไม่อยู่ในก้อนแรกของแอป (AppRoot โหลดแบบ lazy)
import { useState, useEffect, useMemo } from 'react';
import {
  ComposedChart, Bar, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid,
} from 'recharts';
import { Activity, TrendingUp, TrendingDown, ArrowRight } from 'lucide-react';

// ── กราฟมูลค่าเบิกจ่าย vs รับเข้า รายเดือน (กราฟเดียว แกน y เดียว — หน่วยบาททั้งคู่) ──
// สีผ่าน dataviz validator แล้ว (10/10/2569): light #4f46e5/#0d9488 บน #ffffff · dark #6366f1/#0d9488 บน #0f172a
const FLOW_COLORS = {
  light: { dispense: '#4f46e5', receive: '#0d9488', grid: '#f1f5f9', tick: '#94a3b8' },
  dark:  { dispense: '#6366f1', receive: '#0d9488', grid: '#1e293b', tick: '#64748b' },
};

// AppShell สลับธีมด้วย class 'dark' ที่ <html> — สี recharts เป็น prop JS จึงต้องตามเอง
const readHtmlDark = () => typeof document !== 'undefined' && document.documentElement.classList.contains('dark');
function useHtmlDark() {
  const [dark, setDark] = useState(readHtmlDark);
  useEffect(() => {
    const obs = new MutationObserver(() => setDark(readHtmlDark()));
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => obs.disconnect();
  }, []);
  return dark;
}

// ย่อมูลค่าบาท: 1,250,000 → "1.25M", 12,500 → "12.5K" (แกน Y)
const fmtBahtShort = (v) => {
  const n = Number(v) || 0;
  if (n >= 1e6) return `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(n >= 1e4 ? 0 : 1)}K`;
  return String(n);
};
const fmtBaht = (v) => `฿${(Number(v) || 0).toLocaleString(undefined, { maximumFractionDigits: 0 })}`;

const CHART_RANGES = [
  { key: 3, label: '3 เดือน' },
  { key: 6, label: '6 เดือน' },
  { key: 12, label: '12 เดือน' },
  { key: 'all', label: 'ทั้งหมด' },
];

function TrendBadge({ pct }) {
  if (pct == null) return null;
  const up = pct >= 0;
  const Icon = up ? TrendingUp : TrendingDown;
  return (
    <span className={`inline-flex items-center gap-0.5 text-xs font-semibold px-1.5 py-0.5 rounded-full ${up ? 'text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40' : 'text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40'}`}>
      <Icon size={12} /> {Math.abs(pct)}%
    </span>
  );
}

// ตัวเลือกช่วงเปรียบเทียบ — months = จำนวนเดือน/ทั้งหมด · endYm = เดือนสิ้นสุด (ปิดเมื่อเลือกทั้งหมด)
function RangeSelector({ months, onChange, endYm, onChangeEndYm, monthRange = [], loading }) {
  const isAll = months === 'all';
  return (
    <div className="flex items-center gap-2 flex-wrap justify-end">
      {monthRange.length > 0 && (
        <select value={isAll ? '' : (endYm || '')} onChange={e => onChangeEndYm(e.target.value || null)}
          disabled={loading || isAll} title="เลือกเดือนสิ้นสุดของช่วงเปรียบเทียบ"
          className="text-xs font-semibold text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1 focus:outline-none focus:ring-2 focus:ring-indigo-300 disabled:opacity-40 disabled:cursor-not-allowed">
          <option value="">ถึงเดือนล่าสุด</option>
          {monthRange.map(m => <option key={m.ym} value={m.ym}>ถึง {m.label}</option>)}
        </select>
      )}
      <div className="inline-flex items-center gap-0.5 bg-slate-100 dark:bg-slate-800 rounded-lg p-0.5">
        {CHART_RANGES.map(r => (
          <button key={r.key} type="button" onClick={() => onChange(r.key)} disabled={loading}
            className={`text-xs font-semibold px-2.5 py-1 rounded-md transition-colors disabled:opacity-50 ${months === r.key ? 'bg-white dark:bg-slate-900 text-indigo-700 dark:text-indigo-300 shadow-sm' : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'}`}>
            {r.label}
          </button>
        ))}
      </div>
    </div>
  );
}

// รวม 2 ชุดตามเดือน (ym) — fetchDashboardCharts คืนเดือนชุดเดียวกันทั้งคู่ แต่ไม่พึ่งลำดับ
function mergeFlow(charts) {
  const byYm = new Map();
  for (const d of charts?.dispense || []) byYm.set(d.ym, { ym: d.ym, label: d.label, dispense: d.value || 0, receive: 0 });
  for (const r of charts?.receive || []) {
    const cur = byYm.get(r.ym) || { ym: r.ym, label: r.label, dispense: 0, receive: 0 };
    cur.receive = r.value || 0;
    byYm.set(r.ym, cur);
  }
  return [...byYm.values()].sort((a, b) => String(a.ym).localeCompare(String(b.ym)));
}

function FlowTooltip({ active, payload, label, colors }) {
  if (!active || !payload?.length) return null;
  const get = (k) => payload.find(p => p.dataKey === k)?.value;
  return (
    <div className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg shadow-md px-3 py-2 text-xs">
      <p className="font-semibold text-slate-700 dark:text-slate-200 mb-1">{label}</p>
      <p className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300"><span className="w-2.5 h-2.5 rounded-sm" style={{ background: colors.dispense }} /> เบิกจ่าย <b className="tabular-nums ml-auto pl-3">{fmtBaht(get('dispense'))}</b></p>
      <p className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300"><span className="w-2.5 h-2.5 rounded-sm" style={{ background: colors.receive }} /> รับเข้า <b className="tabular-nums ml-auto pl-3">{fmtBaht(get('receive'))}</b></p>
    </div>
  );
}

export default function MonthlyFlowChart({ charts, months = 6, onChangeMonths, endYm, onChangeEndYm, monthRange = [], onOpenDispense, onOpenReceive }) {
  const dark = useHtmlDark();
  const colors = dark ? FLOW_COLORS.dark : FLOW_COLORS.light;
  const loading = charts == null;
  const failed = charts?.error === true;
  const { trend = {}, maxValueMonth = null, maxReceiveValueMonth = null } = charts || {};

  const data = useMemo(() => mergeFlow(charts), [charts]);

  const dispenseTotal = data.reduce((s, d) => s + d.dispense, 0);
  const receiveTotal = data.reduce((s, d) => s + d.receive, 0);
  const hasData = dispenseTotal > 0 || receiveTotal > 0;

  return (
    <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl p-4 sm:p-5 shadow-sm">
      <div className="flex items-start justify-between gap-3 flex-wrap mb-3">
        <div className="flex items-center gap-2">
          <div className="p-1.5 rounded-lg bg-indigo-100 dark:bg-indigo-950/60 text-indigo-600"><Activity size={15} /></div>
          <h3 className="text-sm font-bold text-slate-700 dark:text-slate-200">มูลค่าเบิกจ่าย vs รับเข้า รายเดือน</h3>
        </div>
        <RangeSelector months={months} onChange={onChangeMonths} endYm={endYm} onChangeEndYm={onChangeEndYm} monthRange={monthRange} loading={loading} />
      </div>

      {/* legend + ยอดรวม + แนวโน้ม — ระบุชุดข้อมูลด้วยชื่อ ไม่พึ่งสีอย่างเดียว */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-3">
        {[
          { key: 'dispense', label: 'เบิกจ่าย', total: dispenseTotal, pct: trend.dispensePct, labels: trend.dispenseLabels, shape: 'line' },
          { key: 'receive', label: 'รับเข้า', total: receiveTotal, pct: trend.receivePct, labels: trend.receiveLabels, shape: 'bar' },
        ].map(s => (
          <div key={s.key} className="bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-100 dark:border-slate-800 px-3 py-2.5">
            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              {s.shape === 'line'
                ? <span className="inline-block w-4 h-0.5 rounded-full" style={{ background: colors[s.key] }} />
                : <span className="inline-block w-2.5 h-2.5 rounded-sm" style={{ background: colors[s.key] }} />}
              มูลค่า{s.label}รวม
            </div>
            <div className="flex items-center gap-2 mt-1 flex-wrap">
              {/* ระหว่างโหลด/โหลดไม่สำเร็จ ห้ามโชว์ ฿0 — อ่านได้ว่า "เดือนนี้ไม่มีเบิก" */}
              <span className="text-xl font-black text-slate-800 dark:text-slate-100 tabular-nums">{loading || failed ? '–' : fmtBaht(s.total)}</span>
              <TrendBadge pct={s.pct} />
              {s.labels?.cur && <span className="text-xs text-slate-400 dark:text-slate-500">{s.labels.cur} เทียบ {s.labels.prev}</span>}
            </div>
          </div>
        ))}
      </div>

      {hasData ? (
        <ResponsiveContainer width="100%" height={220}>
          <ComposedChart data={data} margin={{ top: 8, right: 8, left: -8, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke={colors.grid} vertical={false} />
            <XAxis dataKey="label" tick={{ fontSize: 11, fill: colors.tick }} axisLine={false} tickLine={false} />
            <YAxis tick={{ fontSize: 11, fill: colors.tick }} axisLine={false} tickLine={false} width={44} tickFormatter={fmtBahtShort} />
            <Tooltip content={<FlowTooltip colors={colors} />} cursor={{ fill: dark ? '#1e293b' : '#f8fafc' }} />
            <Bar dataKey="receive" name="รับเข้า" fill={colors.receive} radius={[4, 4, 0, 0]} maxBarSize={32} />
            <Line type="monotone" dataKey="dispense" name="เบิกจ่าย" stroke={colors.dispense} strokeWidth={2}
              dot={{ r: 4, fill: colors.dispense, stroke: dark ? '#0f172a' : '#ffffff', strokeWidth: 2 }} activeDot={{ r: 5 }} />
          </ComposedChart>
        </ResponsiveContainer>
      ) : (
        <p className="text-center text-sm text-slate-400 dark:text-slate-500 py-8">
          {loading ? 'กำลังโหลด…' : failed ? 'โหลดข้อมูลกราฟไม่สำเร็จ — กด "โหลดหน้านี้ใหม่" ที่เมนูซ้าย' : 'ยังไม่มีข้อมูลสำหรับแสดงกราฟ'}
        </p>
      )}

      {(maxValueMonth?.value > 0 || maxReceiveValueMonth?.value > 0) && (
        <div className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
          {maxValueMonth?.value > 0 && (
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500 dark:text-slate-400">เบิกสูงสุด <b className="text-slate-700 dark:text-slate-200">{maxValueMonth.label}</b> {fmtBaht(maxValueMonth.value)}</span>
              <button type="button" onClick={onOpenDispense} className="text-sky-600 dark:text-sky-300 hover:underline font-semibold inline-flex items-center gap-0.5 shrink-0">ประวัติเบิกจ่าย <ArrowRight size={13} /></button>
            </div>
          )}
          {maxReceiveValueMonth?.value > 0 && (
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500 dark:text-slate-400">รับสูงสุด <b className="text-slate-700 dark:text-slate-200">{maxReceiveValueMonth.label}</b> {fmtBaht(maxReceiveValueMonth.value)}</span>
              <button type="button" onClick={onOpenReceive} className="text-sky-600 dark:text-sky-300 hover:underline font-semibold inline-flex items-center gap-0.5 shrink-0">ประวัติรับเข้า <ArrowRight size={13} /></button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
