import openpyxl, sys
from openpyxl.utils import get_column_letter as L
S=sys.argv[1]
bills=['IV70/00559','3001275257','3001299140','IV261137458','IU6911258','112611006090','6911827','2501S1827','251S1827']
def scan(path, sn, billcol, hdrrow_hint=None, cols=None):
    wb=openpyxl.load_workbook(path, read_only=True, data_only=True)
    ws=wb[sn]
    for i,row in enumerate(ws.iter_rows(values_only=True),1):
        if i<=3 and hdrrow_hint: print(sn,'ROW',i,[f'{L(j+1)}:{c}' for j,c in enumerate(row) if c][:55])
        v=row[billcol-1] if len(row)>=billcol else None
        if v is not None and any(b in str(v) for b in bills):
            print(sn,i,[f'{L(j+1)}={c}' for j,c in enumerate(row[:52]) if c not in (None,'') and (cols is None or L(j+1) in cols)])
scan(S+'/insp/orig/รับจากการซื้อ_ยืม_ตุลา2567-2569.xlsm','รับยา',8)
scan(S+'/insp/orig/ยอดคลังยา_69.xlsm','รับเข้า',8,True)
scan(S+'/insp/orig/ยอดคลังยา_69.xlsm','Master',18,True,cols={'B','C','F','H','J','K','L','M','R','AX'})
