# -*- coding: utf-8 -*-
"""Экспортирует лист xlsx ГИС ЖКХ в JSON для scripts/import_gisgkh_mingkh.mjs.

Стандартная библиотека Python (zipfile + ElementTree), без openpyxl.
Запуск: python scripts/convert_gisgkh_xlsx.py "docs/data_gisgkh_157_Омская область.xlsx" .qwen/tmp/gisgkh_omsk.json
"""
import json
import re
import sys
import zipfile
import xml.etree.ElementTree as ET
from pathlib import Path

NS = '{http://schemas.openxmlformats.org/spreadsheetml/2006/main}'


def col_index(ref):
    m = re.match(r'([A-Z]+)', ref)
    n = 0
    for ch in m.group(1):
        n = n * 26 + (ord(ch) - 64)
    return n - 1


def read_xlsx_rows(path):
    with zipfile.ZipFile(path) as z:
        sheet = ET.fromstring(z.read('xl/worksheets/sheet1.xml'))
    rows = []
    for row in sheet.iter(NS + 'row'):
        vals = {}
        for c in row.findall(NS + 'c'):
            idx = col_index(c.get('r'))
            if c.get('t') == 'inlineStr':
                is_el = c.find(NS + 'is')
                text = ''.join(t.text or '' for t in is_el.iter(NS + 't')) if is_el is not None else ''
                vals[idx] = text
            else:
                v = c.find(NS + 'v')
                vals[idx] = v.text if v is not None else ''
        if vals:
            rows.append([vals.get(i, '') for i in range(max(vals) + 1)])
    return rows


def main():
    src = Path(sys.argv[1] if len(sys.argv) > 1 else 'docs/data_gisgkh_157_Омская область.xlsx')
    dst = Path(sys.argv[2] if len(sys.argv) > 2 else '.qwen/tmp/gisgkh_omsk.json')
    rows = read_xlsx_rows(src)
    header = rows[0]
    out = []
    for r in rows[1:]:
        r = r + [''] * (len(header) - len(r))
        out.append({header[i]: r[i] for i in range(len(header))})
    dst.parent.mkdir(parents=True, exist_ok=True)
    dst.write_text(json.dumps(out, ensure_ascii=False), encoding='utf-8')
    print(f'GISGKH rows: {len(out)} -> {dst}')


if __name__ == '__main__':
    main()
