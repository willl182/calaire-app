# Convierte el informe en Markdown a Word reutilizando encabezado, pie y formato del original
import re, sys, copy
from docx import Document
from docx.shared import Pt, RGBColor, Cm
from docx.oxml.ns import qn
from docx.oxml import OxmlElement
src, base, out = sys.argv[1:4]
doc = Document(base)
body = doc.element.body
for el in list(body):
    if el.tag != qn('w:sectPr'): body.remove(el)
INK, NAVY, TEAL = RGBColor(0x24,0x3B,0x4A), RGBColor(0x16,0x32,0x4A), RGBColor(0x00,0x6E,0x69)
def fmt(run, size, color, bold=None):
    run.font.name = 'Noto Sans'; run._element.rPr.rFonts.set(qn('w:eastAsia'), 'Noto Sans')
    run.font.size = Pt(size); run.font.color.rgb = color
    if bold is not None: run.font.bold = bold
def runs(p, text, size=10.5, color=INK, bold=False):
    for i, part in enumerate(re.split(r'\*\*(.+?)\*\*', text)):
        if part: fmt(p.add_run(part), size, color, bold or i % 2 == 1)
def para(text, style=None, size=10.5, color=INK, bold=False, before=0, after=7):
    p = doc.add_paragraph(style=style); pf = p.paragraph_format
    pf.space_before, pf.space_after, pf.line_spacing = Pt(before), Pt(after), 1.12
    lines = text.split('\n')
    for k, ln in enumerate(lines):
        runs(p, ln, size, color, bold)
        if k < len(lines) - 1: p.add_run().add_break()
    return p
def borde(cell, top=None, bottom=None):
    tcPr = cell._element.get_or_add_tcPr(); b = OxmlElement('w:tcBorders')
    for k, v in (('top', top), ('bottom', bottom)):
        if v:
            e = OxmlElement('w:' + k); e.set(qn('w:val'), 'single'); e.set(qn('w:sz'), str(v)); e.set(qn('w:color'), 'B8C4CC'); b.append(e)
    tcPr.append(b)
def tabla(rows):
    n = len(rows[0]); t = doc.add_table(rows=len(rows), cols=n); t.autofit = False
    maxlen = [max(len(r[c]) for r in rows) for c in range(n)]
    w = [min(max(m, 13), 60) for m in maxlen]; tot = sum(w); W = 16.0
    for i, r in enumerate(rows):
        for c, txt in enumerate(r):
            cell = t.cell(i, c); cell.width = Cm(W * w[c] / tot); p = cell.paragraphs[0]
            p.paragraph_format.space_after = Pt(3); p.paragraph_format.space_before = Pt(3)
            runs(p, txt, 9.5, NAVY if i == 0 else INK, bold=(i == 0))
            borde(cell, bottom=8 if i == 0 else 4)
    for c, g in enumerate(t._tbl.tblGrid.findall(qn('w:gridCol'))): g.set(qn('w:w'), str(int(W * w[c] / tot * 567)))
    doc.add_paragraph().paragraph_format.space_after = Pt(2)
L = open(src, encoding='utf-8').read().split('\n'); i = 0
while i < len(L):
    ln = L[i]
    if not ln.strip(): i += 1; continue
    if ln.startswith('# '): para(ln[2:], 'Heading 1', 19, NAVY, True, 0, 7)
    elif ln.startswith('## '): para(ln[3:], 'Heading 2', 16, NAVY, True, 10, 7)
    elif ln.startswith('### '): para(ln[4:], 'Heading 3', 12, TEAL, True, 6, 5)
    elif ln.startswith('|'):
        rows = []
        while i < len(L) and L[i].startswith('|'):
            if not re.match(r'^\|[\s:|-]+\|$', L[i]): rows.append([c.strip() for c in L[i].strip().strip('|').split('|')])
            i += 1
        tabla(rows); continue
    elif ln.startswith('- '):
        while i < len(L) and L[i].startswith('- '):
            p = para(L[i][2:], 'List Bullet', after=3); i += 1
        continue
    else:
        buf = [ln]
        while i + 1 < len(L) and L[i + 1].strip() and not re.match(r'^(#|\||- )', L[i + 1]): i += 1; buf.append(L[i])
        text = ''
        for b in buf: text += (b[:-2] + '\n') if b.endswith('  ') else (b + ' ')
        para(text.strip())
    i += 1
sect = body.find(qn('w:sectPr')); body.remove(sect); body.append(sect)
doc.save(out)
