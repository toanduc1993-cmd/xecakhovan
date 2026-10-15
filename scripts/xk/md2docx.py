#!/usr/bin/env python3
"""Chuyển HDSD_XECA_KhoVan_20Buoc.md thành .docx (cần python-docx)."""
import re, os
from docx import Document
from docx.shared import Pt, Inches, Cm, RGBColor
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.enum.table import WD_TABLE_ALIGNMENT

DOCS_DIR = os.path.join(os.path.dirname(__file__), '..', '..', 'docs', 'xeca')
FILES = [
    'HDSD_XECA_KhoVan_20Buoc',
    'HDSD_Admin_XECA_KhoVan',
    'HDSD_Lilog_BTCOM_Module_XECA',
]

def parse_table(lines):
    rows = []
    for line in lines:
        cells = [c.strip() for c in line.strip().strip('|').split('|')]
        rows.append(cells)
    # skip separator row (row index 1)
    if len(rows) > 1:
        return [rows[0]] + rows[2:]
    return rows

def convert(SRC, DST):
    with open(SRC, encoding='utf-8') as f:
        raw = f.read()

    doc = Document()
    style = doc.styles['Normal']
    style.font.name = 'Times New Roman'
    style.font.size = Pt(12)
    style.paragraph_format.space_after = Pt(4)

    for s in doc.styles:
        if s.name and s.name.startswith('Heading'):
            s.font.name = 'Times New Roman'
            s.font.color.rgb = RGBColor(0, 0, 0)

    sections = doc.sections
    for section in sections:
        section.top_margin = Cm(2)
        section.bottom_margin = Cm(2)
        section.left_margin = Cm(2.5)
        section.right_margin = Cm(2)

    lines = raw.split('\n')
    i = 0
    in_code = False
    code_buf = []

    while i < len(lines):
        line = lines[i]

        # code blocks
        if line.strip().startswith('```'):
            if in_code:
                p = doc.add_paragraph()
                p.paragraph_format.left_indent = Cm(1)
                run = p.add_run('\n'.join(code_buf))
                run.font.name = 'Courier New'
                run.font.size = Pt(9)
                code_buf = []
                in_code = False
            else:
                in_code = True
            i += 1
            continue
        if in_code:
            code_buf.append(line)
            i += 1
            continue

        # skip blank
        if not line.strip():
            i += 1
            continue

        # skip horizontal rules
        if re.match(r'^---+\s*$', line):
            i += 1
            continue

        # headings
        m = re.match(r'^(#{1,4})\s+(.+?)(?:\s*\{.*\})?\s*$', line)
        if m:
            level = len(m.group(1))
            text = m.group(2)
            h = doc.add_heading(text, level=level)
            i += 1
            continue

        # tables
        if '|' in line and i + 1 < len(lines) and re.match(r'^\|[\s\-:|]+\|', lines[i + 1]):
            tbl_lines = []
            while i < len(lines) and '|' in lines[i] and lines[i].strip().startswith('|'):
                tbl_lines.append(lines[i])
                i += 1
            rows = parse_table(tbl_lines)
            if rows:
                ncols = len(rows[0])
                table = doc.add_table(rows=len(rows), cols=ncols, style='Light Grid Accent 1')
                table.alignment = WD_TABLE_ALIGNMENT.CENTER
                for ri, row in enumerate(rows):
                    for ci, cell in enumerate(row):
                        if ci < ncols:
                            table.rows[ri].cells[ci].text = cell
                            for p in table.rows[ri].cells[ci].paragraphs:
                                p.style = doc.styles['Normal']
                                for run in p.runs:
                                    run.font.size = Pt(10)
                                    if ri == 0:
                                        run.bold = True
            continue

        # bullet lists
        bm = re.match(r'^(\s*)[-*]\s+(.+)$', line)
        if bm:
            indent = len(bm.group(1))
            text = bm.group(2)
            level_n = indent // 2
            p = doc.add_paragraph(style='List Bullet')
            p.paragraph_format.left_indent = Cm(1.5 + level_n * 0.8)
            add_formatted_text(p, text)
            i += 1
            continue

        # numbered lists
        nm = re.match(r'^(\s*)\d+\.\s+(.+)$', line)
        if nm:
            text = nm.group(2)
            p = doc.add_paragraph(style='List Number')
            add_formatted_text(p, text)
            i += 1
            continue

        # normal paragraph
        p = doc.add_paragraph()
        add_formatted_text(p, line)
        i += 1

    doc.save(DST)
    print(f'Saved: {DST}')

def add_formatted_text(paragraph, text):
    """Parse bold (**text**) and code (`text`) in inline text."""
    parts = re.split(r'(\*\*.*?\*\*|`[^`]+`)', text)
    for part in parts:
        if part.startswith('**') and part.endswith('**'):
            run = paragraph.add_run(part[2:-2])
            run.bold = True
        elif part.startswith('`') and part.endswith('`'):
            run = paragraph.add_run(part[1:-1])
            run.font.name = 'Courier New'
            run.font.size = Pt(10)
        else:
            paragraph.add_run(part)

def main():
    for name in FILES:
        src = os.path.join(DOCS_DIR, name + '.md')
        dst = os.path.join(DOCS_DIR, name + '.docx')
        if os.path.exists(src):
            convert(src, dst)
        else:
            print(f'Skip (not found): {src}')

if __name__ == '__main__':
    main()
