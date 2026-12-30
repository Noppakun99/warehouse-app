import { useState, useEffect } from 'react';
import { ChevronDown, RefreshCcw } from 'lucide-react';
import { fetchUsageRows, fetchUsageContext } from './lib/db';
import {
  thaiYmd, ymdBE, fiscalYearOf, lastSeenLabel, periodRange, loadRange, classifyRows, testReqKeys,
  summarizeUsage, dailyPeople, monthlyPeople,
} from './lib/usageSummary';
import { Stat } from './HistorySummary';

const PERIODS = [['d1', 'วันนี้'], ['d7', '7 วัน'], ['d30', '30 วัน'], ['y', 'ทั้งปี']];
const ROLE = { admin: 'ผู้ดูแลระบบ', staff: 'เจ้าหน้าที่คลัง', requester: 'ผู้เบิก' };
const MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const DAYS = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'];
const nf = (n) => n.toLocaleString();
const roleText = (p) => (p.role ? `${ROLE[p.role] || p.role}${p.role === 'requester' && p.department ? ` · ${p.department}` : ''}` : 'บัญชีที่ลบแล้ว');

const CARD = 'bg-white dark:bg-slate-900 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-700 p-4 min-w-0';
const MUTE = 'text-slate-500 dark:text-slate-400';

function Card({ title, desc, children }) {
  return (
    <section className={CARD}>
      <h2 className="text-base font-bold text-slate-800 dark:text-slate-100">{title}</h2>
      <p className={`text-xs mb-3 ${MUTE}`}>{desc}</p>
      {children}
    </section>
  );
}

function Bars({ bars, picked, onPick, start, end, detail }) {
  const max = Math.max(1, ...bars.map(b => b.count || 0));
  const showNumber = bars.length <= 12;
  return (
    <>
      <div className="flex items-end gap-1 h-32">
        {bars.map(b => (
          <button key={b.key} type="button" onClick={() => onPick(b.key)} aria-pressed={b.key === picked} aria-label={`${b.name} ${b.text}`}
            className="flex-1 min-w-0 h-full flex flex-col justify-end text-center text-xs font-semibold tabular-nums text-slate-700 dark:text-slate-200 rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-500">
            {showNumber && b.count}
            <span style={{ height: `${((b.count || 0) / max) * (showNumber ? 80 : 100)}%` }}
              className={`block w-full rounded-t ${b.count === null ? '' : 'min-h-0.5'} ${b.key === picked ? 'bg-slate-800 dark:bg-slate-100' : b.dim ? 'bg-sky-200 dark:bg-sky-900' : 'bg-sky-600 dark:bg-sky-400'}`} />
          </button>
        ))}
      </div>
      <div className={`flex justify-between text-xs pt-1 border-t border-slate-200 dark:border-slate-700 ${MUTE}`}><span>{start}</span><span>{end}</span></div>
      <p className="mt-2 text-sm text-slate-700 dark:text-slate-200" aria-live="polite">{detail && <><b>{detail.name}</b> {detail.text}</>}</p>
    </>
  );
}

function PersonRow({ person, today, open, onToggle, actionLabel }) {
  const hasWork = person.work > 0;
  const head = (
    <>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <b className="text-sm text-slate-800 dark:text-slate-100 break-words min-w-0">{person.name}</b>
          <span className="rounded-full px-2 py-0.5 text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">{roleText(person)}</span>
        </span>
        <span className={`block text-xs mt-0.5 ${MUTE}`}>ใช้ล่าสุด {lastSeenLabel(person.last, today)}</span>
      </span>
      <span className="shrink-0 text-sm font-bold tabular-nums text-slate-800 dark:text-slate-100">{hasWork ? `${nf(person.work)} งาน` : 'เปิดดู'}</span>
    </>
  );
  const row = 'w-full flex items-center gap-3 py-3 text-left';
  return (
    <li className="border-t border-slate-100 dark:border-slate-800">
      {hasWork ? (
        <button type="button" onClick={onToggle} aria-expanded={open} className={`${row} hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors`}>
          {head}<ChevronDown size={18} className={`shrink-0 ${MUTE} ${open ? 'rotate-180' : ''}`} />
        </button>
      ) : <div className={row}>{head}<span className="w-[18px] shrink-0" /></div>}
      {open && hasWork && (
        <ul className="mb-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 px-3 py-2 text-sm text-slate-700 dark:text-slate-200">
          {person.actions.map(a => (
            <li key={a.action} className="flex justify-between gap-3 py-1"><span className="min-w-0 break-words">{actionLabel(a.action)}</span><b className="tabular-nums">{nf(a.count)}</b></li>
          ))}
        </ul>
      )}
    </li>
  );
}

// สรุปการใช้งานระบบ (admin-only) — ทุกตัวเลขในหน้าใช้ช่วงเดียวกับปุ่มที่เลือก · การนับอยู่ใน lib/usageSummary.js
export default function UsageSummaryPanel({ actionLabel }) {
  const [period, setPeriod] = useState('d7');
  const [fyPick, setFyPick] = useState(null);
  const [picked, setPicked] = useState(null);
  const [openKey, setOpenKey] = useState(null);
  const [reload, setReload] = useState(0);
  const [ctx, setCtx] = useState(null);
  const [byFy, setByFy] = useState({});
  const [error, setError] = useState('');

  const today = ctx?.today;
  const fyNow = today && fiscalYearOf(today);
  const fy = period === 'y' ? (fyPick || fyNow) : fyNow;
  const rows = fy ? byFy[fy] : null;

  useEffect(() => {
    let alive = true;
    fetchUsageContext()
      .then(c => { if (alive && c) setCtx({ ...c, today: thaiYmd(new Date()), testReqs: testReqKeys(c.testSubmits, c.users) }); })
      .catch(e => { if (alive) setError(e.message); });
    return () => { alive = false; };
  }, [reload]);

  useEffect(() => {
    if (!ctx || rows) return undefined;
    let alive = true;
    fetchUsageRows(loadRange(fy, ctx.today))
      .then(r => { if (alive) setByFy(prev => ({ ...prev, [fy]: classifyRows(r, ctx.users) })); })
      .catch(e => { if (alive) setError(e.message); });
    return () => { alive = false; };
  }, [ctx, fy, rows]);

  const refresh = () => { setError(''); setCtx(null); setByFy({}); setReload(n => n + 1); };
  const choose = (fn) => { fn(); setPicked(null); };

  const range = today ? periodRange(period, today, fy) : null;
  const sum = rows && range ? summarizeUsage(rows, range, ctx.testReqs) : null;

  const firstYmd = ctx?.firstAt && thaiYmd(ctx.firstAt);
  const firstLogin = ctx?.firstLoginAt && thaiYmd(ctx.firstLoginAt);

  let bars = [];
  if (rows && period === 'y') {
    bars = monthlyPeople(rows, fy, today, firstYmd).map(m => ({
      key: m.ym, count: m.count, name: `${MONTHS[m.month - 1]} ${m.yearBE}`,
      text: m.gap === 'future' ? 'ยังไม่ถึงเดือนนี้' : m.gap ? 'ไม่มีข้อมูล' : `ใช้แอป ${m.count} คน`,
    }));
  } else if (rows) {
    bars = dailyPeople(rows, today, period === 'd30' ? 30 : 7).map(d => ({
      key: d.ymd, count: d.count, dim: d.weekend, name: `วัน${DAYS[d.dow]} ${ymdBE(d.ymd)}`, text: `ใช้แอป ${d.count} คน`,
    }));
  }
  const pick = bars.find(b => b.key === picked) || bars.filter(b => b.count !== null).pop();

  const years = firstYmd ? Array.from({ length: fyNow - fiscalYearOf(firstYmd) + 1 }, (_, i) => fyNow - i) : [];
  const note = range && [
    period === 'd1' ? `${ymdBE(today)} ตั้งแต่เที่ยงคืน` : `${ymdBE(range.from)} ถึง ${ymdBE(range.to)}${period === 'y' && fy === fyNow ? ' (ยังไม่จบปีงบ)' : ''}`,
    firstYmd > range.from && `มีข้อมูลตั้งแต่ ${ymdBE(firstYmd)}`,
    firstLogin > range.from && `ก่อน ${ymdBE(firstLogin)} ไม่มีบันทึกการเข้าสู่ระบบ นับได้เฉพาะคนที่ทำงานในแอป`,
  ].filter(Boolean).join(' · ');
  const step = (key) => sum.steps.find(s => s.key === key).count;
  const maxStep = sum ? Math.max(1, ...sum.steps.map(s => s.count)) : 1;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="inline-flex rounded-xl bg-slate-200 dark:bg-slate-700 p-1" role="group" aria-label="ช่วงเวลา">
          {PERIODS.map(([k, label]) => (
            <button key={k} type="button" aria-pressed={period === k} onClick={() => choose(() => setPeriod(k))}
              className={`min-h-10 px-3 sm:px-4 rounded-lg text-sm font-semibold ${period === k ? 'bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 shadow-sm' : 'text-slate-600 dark:text-slate-300'}`}>{label}</button>
          ))}
        </div>
        {period === 'y' && years.length > 0 && (
          <label className="inline-flex items-center gap-2 text-sm font-semibold text-slate-700 dark:text-slate-200">ปีงบ
            <select value={fy} onChange={e => choose(() => setFyPick(+e.target.value))}
              className="border border-slate-300 dark:border-slate-600 rounded-xl px-3 py-2 text-sm bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500">
              {years.map(y => <option key={y} value={y}>{y} (ต.ค. {(y - 1) % 100} – ก.ย. {y % 100})</option>)}
            </select>
          </label>
        )}
        <button type="button" onClick={refresh} aria-label="โหลดสรุปใหม่" title="โหลดสรุปใหม่"
          className={`p-2 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors ${MUTE}`}><RefreshCcw size={16} /></button>
        <p className={`basis-full text-xs ${MUTE}`}>{note || ' '}</p>
      </div>

      {error ? (
        <p className="text-sm text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-xl px-3 py-2">โหลดข้อมูลไม่สำเร็จ: {error} กดปุ่มโหลดใหม่ด้านบนเพื่อลองอีกครั้ง</p>
      ) : !sum ? (
        <p className={`text-center py-16 text-sm ${MUTE}`}>กำลังโหลด…</p>
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-3">
            <Stat tone="emerald" label="คนที่ใช้แอป" value={nf(sum.people.length)} unit="คน" sub={`ผู้เบิก ${sum.requesters} · คลัง ${sum.others}`} />
            <Stat label="งานที่คนทำ" value={nf(sum.work)} unit="งาน" sub={sum.idle ? `${sum.idle} คนเปิดดูอย่างเดียว` : null} />
            <Stat label="ใบเบิกส่งเข้ามา" value={nf(step('submit_requisition'))} unit="ใบ" sub={`จ่ายแล้ว ${nf(step('dispense_requisition'))} · รับแล้ว ${nf(step('received_requisition'))}`} />
            <Stat label="ระบบทำให้เอง" value={nf(sum.autoTotal)} unit="ครั้ง" sub="ไม่นับเป็นงานของคน" />
          </div>

          <div className="grid lg:grid-cols-2 gap-4">
            <Card title="ใบเบิกเดินถึงขั้นไหน" desc="จำนวนใบที่ผ่านแต่ละขั้นในช่วงที่เลือก">
              <ul className="space-y-3">
                {sum.steps.map(s => (
                  <li key={s.key} className="flex items-center gap-3 text-sm text-slate-700 dark:text-slate-200">
                    <span className="w-28 shrink-0">{s.label}</span>
                    <span className="flex-1 h-3.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden"><span className="block h-full rounded-full bg-sky-600 dark:bg-sky-400" style={{ width: `${(s.count / maxStep) * 100}%` }} /></span>
                    <span className="w-14 shrink-0 text-right font-bold tabular-nums">{nf(s.count)} <span className={`text-xs font-normal ${MUTE}`}>ใบ</span></span>
                  </li>
                ))}
              </ul>
            </Card>
            <Card title={period === 'y' ? `คนที่ใช้แอปแต่ละเดือน (ปีงบ ${fy})` : `คนที่ใช้แอปแต่ละวัน (${bars.length} วัน)`}
              desc={period === 'y' ? 'แตะแท่งเพื่อดูเดือน คนเดิมนับครั้งเดียวต่อเดือน' : 'แตะแท่งเพื่อดูวัน สีจางคือวันเสาร์-อาทิตย์'}>
              <Bars bars={bars} picked={pick?.key} onPick={setPicked} detail={pick}
                start={period === 'y' ? bars[0]?.name : ymdBE(bars[0].key)} end={period === 'y' ? bars.at(-1)?.name : 'วันนี้'} />
            </Card>
          </div>

          <Card title="ใครทำอะไรไปบ้าง" desc="เรียงจากคนที่ทำงานมากที่สุด แตะชื่อเพื่อดูแยกงาน ไม่นับบัญชีทดสอบ">
            {sum.people.length === 0 ? <p className={`text-sm ${MUTE}`}>ไม่มีคนใช้แอปในช่วงนี้</p> : (
              <ul>{sum.people.map(p => (
                <PersonRow key={p.key} person={p} today={today} actionLabel={actionLabel} open={openKey === p.key} onToggle={() => setOpenKey(k => (k === p.key ? null : p.key))} />
              ))}</ul>
            )}
          </Card>

          <Card title="ระบบทำให้เอง" desc="นำเข้าข้อมูล บอท และสคริปต์ ไม่นับรวมกับงานของคน">
            {sum.auto.length === 0 ? <p className={`text-sm ${MUTE}`}>ไม่มีในช่วงนี้</p> : (
              <ul className="space-y-1">{sum.auto.map(a => (
                <li key={a.label} className="flex justify-between gap-3 py-1 text-sm text-slate-700 dark:text-slate-200"><span>{a.label}</span><span className="font-bold tabular-nums">{nf(a.count)} <span className={`text-xs font-normal ${MUTE}`}>ครั้ง</span></span></li>
              ))}</ul>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
