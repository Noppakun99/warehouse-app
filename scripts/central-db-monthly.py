"""ดึงยอดปิดงวดรายเดือน (snapshot Master_<เดือน>) + ทะเบียนรูปยา → CSV สำหรับฐานข้อมูลส่วนกลางคลังยา.xlsx

  python -B scripts/central-db-monthly.py <สำเนา ยอดคลังยา_69.xlsm> <โฟลเดอร์ผลลัพธ์>

ได้ 2 ไฟล์: รายเดือน.csv (1 แถว = เดือน × รหัสยา × หน่วย) · รูปยา.csv (1 แถว = 1 รูป)
แล้วเขียนลงชีท "รายเดือน" / "รูปยา" ผ่าน Excel COM ตาม /excel-com (สคริปต์นี้ไม่เขียน .xlsx เอง)

วิธีคิดเดียวกับรายงานคงคลังแบบ สสจ. (memory ssj-stock-report-form):
มูลค่าหลัก = AC ยกมา · AA ซื้อ · Z เบิก · AB คงคลัง (ยอดส่งบัญชี) · จำนวน = มูลค่า ÷ ราคา/หน่วย (J)
ไม่ใช้ N/P/T/U เพราะช่องจำนวนไม่ตรงมูลค่า ~100 แถว · บริจาค/สนับสนุน AG AF AE AD · ยาโครงการ AK AH AI AJ (มูลค่าอย่างเดียว)
"""
import csv
import os
import re
import sys
from collections import defaultdict

import openpyxl

THAI_MONTH = {'ม.ค.': 1, 'ก.พ.': 2, 'มี.ค.': 3, 'เม.ย.': 4, 'พ.ค.': 5, 'มิ.ย.': 6,
              'ก.ค.': 7, 'ส.ค.': 8, 'ก.ย.': 9, 'ต.ค.': 10, 'พ.ย.': 11, 'ธ.ค.': 12}
COL = {k: openpyxl.utils.column_index_from_string(k) - 1 for k in
       'F H I J M Z AA AB AC AD AE AF AG AH AI AJ AK'.split()}
MAIN = [('ยกมา', 'AC'), ('ซื้อ', 'AA'), ('เบิก', 'Z'), ('คงคลัง', 'AB')]
DON = [('บริจาคสนับสนุน_ยกมา', 'AG'), ('บริจาคสนับสนุน_รับ', 'AF'), ('บริจาคสนับสนุน_เบิก', 'AE'), ('บริจาคสนับสนุน_คงคลัง', 'AD')]
PRJ = [('ยาโครงการ_ยกมา', 'AK'), ('ยาโครงการ_รับ', 'AH'), ('ยาโครงการ_เบิก', 'AI'), ('ยาโครงการ_คงคลัง', 'AJ')]
PHOTO_DIR = os.path.join(os.path.expanduser('~'), 'Desktop', 'ยอดคงคลัง', 'ยาเข้า-ยาออก-บัญชีรพ', 'รูปยา_จากบริษัท_LINE_OA')


def num(v):
    return v if isinstance(v, (int, float)) else 0


def code_str(v):
    s = str(v).strip()
    return s[:-2] if re.fullmatch(r'\d+\.0', s) else s


def month_key(sheet):
    m = re.fullmatch(r'Master_(\S+?\.)(\d{2})', sheet)
    if not m or m.group(1) not in THAI_MONTH:
        return None
    return f'25{m.group(2)}-{THAI_MONTH[m.group(1)]:02d}', sheet[len('Master_'):]


def monthly(wb):
    out, checks = [], []
    sheets = sorted((month_key(s), s) for s in wb.sheetnames if month_key(s))
    for (key, label), sheet in sheets:
        agg = defaultdict(lambda: defaultdict(float))
        names, nrows = {}, defaultdict(int)
        for r in wb[sheet].iter_rows(min_row=2, values_only=True):
            if r[COL['F']] in (None, ''):
                continue  # แถวรวมยอดท้ายชีท
            k = (code_str(r[COL['F']]), str(r[COL['I']] or '').strip())
            names[k] = str(r[COL['H']] or '').strip()
            nrows[k] += 1
            price = num(r[COL['J']])
            a = agg[k]
            for name, c in MAIN:
                v = num(r[COL[c]])
                a[name + '_มูลค่า'] += v
                if v and not price:
                    sys.exit(f'✗ {sheet} {k[0]} มีมูลค่า {c} แต่ราคา/หน่วย = 0 — คิดจำนวนไม่ได้')
                a[name + '_จำนวน'] += v / price if price else 0
            for name, c in DON + PRJ:
                a[name] += num(r[COL[c]])
        tot = defaultdict(float)
        for k, a in sorted(agg.items()):
            if not any(abs(v) > 0.004 for v in a.values()):
                continue
            row = {'เดือน': key, 'ชื่อเดือน': label, 'รหัสยา': k[0], 'ชื่อยา': names[k], 'หน่วย': k[1]}
            for f in FIELDS[5:-2]:
                row[f] = round(a[f], 4 if f.endswith('_จำนวน') else 2)
                tot[f] += a[f]
            row['แถวใน Master'] = nrows[k]
            row['แหล่ง'] = f'ยอดคลังยา_69.xlsm ชีท {sheet}'
            out.append(row)
        g = lambda f: tot[f]
        checks.append((label,
                       g('ยกมา_มูลค่า') + g('ซื้อ_มูลค่า') - g('เบิก_มูลค่า') - g('คงคลัง_มูลค่า'),
                       g('บริจาคสนับสนุน_ยกมา') + g('บริจาคสนับสนุน_รับ') - g('บริจาคสนับสนุน_เบิก') - g('บริจาคสนับสนุน_คงคลัง'),
                       g('ยาโครงการ_ยกมา') + g('ยาโครงการ_รับ') - g('ยาโครงการ_เบิก') - g('ยาโครงการ_คงคลัง'),
                       g('ยกมา_มูลค่า'), g('คงคลัง_มูลค่า'), g('บริจาคสนับสนุน_ยกมา'), g('บริจาคสนับสนุน_คงคลัง'),
                       g('ยาโครงการ_ยกมา'), g('ยาโครงการ_คงคลัง')))
    return out, checks


FIELDS = (['เดือน', 'ชื่อเดือน', 'รหัสยา', 'ชื่อยา', 'หน่วย']
          + [f'{n}_{t}' for n, _ in MAIN for t in ('จำนวน', 'มูลค่า')]
          + [n for n, _ in DON + PRJ] + ['แถวใน Master', 'แหล่ง'])
PHOTO_FIELDS = ['รหัสยา', 'ชื่อยา', 'ยี่ห้อในรูป', 'บริษัท', 'ที่มา', 'สถานะ', 'ไฟล์รูป']


def photos():
    with open(os.path.join(PHOTO_DIR, '_ทะเบียนรูปยา.csv'), encoding='utf-8-sig', newline='') as f:
        reg = list(csv.DictReader(f))
    return [{'รหัสยา': r['รหัสยา'].strip(), 'ชื่อยา': r['ชื่อยา'], 'ยี่ห้อในรูป': r['ยี่ห้อในรูป'], 'บริษัท': r['บริษัท'],
             'ที่มา': r['วันที่บริษัทส่งใน LINE OA'], 'สถานะ': r['สถานะ'],
             'ไฟล์รูป': os.path.join(PHOTO_DIR, r['ไฟล์รูป'])} for r in reg]


def write(path, fields, rows):
    with open(path + '.tmp', 'w', encoding='utf-8-sig', newline='') as f:
        w = csv.DictWriter(f, fieldnames=fields, lineterminator='\r\n')
        w.writeheader()
        w.writerows(rows)
    os.replace(path + '.tmp', path)


def main():
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    src, outdir = sys.argv[1:]
    wb = openpyxl.load_workbook(src, read_only=True, data_only=True)
    rows, checks = monthly(wb)
    bad = False
    print('เดือน    สมการหลัก  บริจาค  โครงการ  ยกมา→คงคลัง (หลัก | บริจาค | โครงการ)')
    for i, (label, eq_m, eq_d, eq_p, *v) in enumerate(checks):
        ok = all(abs(x) < 0.01 for x in (eq_m, eq_d, eq_p))
        bad |= not ok
        print(f'{label:8} {eq_m:9.2f} {eq_d:7.2f} {eq_p:8.2f}  {v[0]:,.2f}→{v[1]:,.2f} | {v[2]:,.2f}→{v[3]:,.2f} | {v[4]:,.2f}→{v[5]:,.2f}')
        if i:
            prev = checks[i - 1]
            # checks[i] = (label, eq×3, ยกมา, คงคลัง, ยกมา, คงคลัง, ยกมา, คงคลัง) → คงคลังเดือนก่อน [j] = ยกมาเดือนนี้ [j-1]
            for j, what in ((5, 'หลัก'), (7, 'บริจาค'), (9, 'โครงการ')):
                if abs(prev[j] - checks[i][j - 1]) > 0.01:
                    print(f'  ✗ คงคลัง{what} {prev[0]} ≠ ยกมา {label}')
                    bad = True
    os.makedirs(outdir, exist_ok=True)
    write(os.path.join(outdir, 'รายเดือน.csv'), FIELDS, rows)
    ph = photos()
    write(os.path.join(outdir, 'รูปยา.csv'), PHOTO_FIELDS, ph)
    print(f'รายเดือน {len(rows)} แถว · รูปยา {len(ph)} แถว → {outdir}')
    if bad:
        sys.exit('✗ สมการไม่ลงตัว — ห้ามนำไปลงฐานข้อมูลกลางจนกว่าจะหาสาเหตุ')


if __name__ == '__main__':
    main()
