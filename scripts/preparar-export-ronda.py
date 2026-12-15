#!/usr/bin/env python3
"""Convert logger exports with comma delimiters AND decimal commas to CSV.

Usage: python3 scripts/preparar-export-ronda.py --output data/ultima_ronda Export*.txt
Numeric measurements must have exactly three decimal places. Unknown layouts
fail rather than silently shifting instrument columns. Status codes are kept.
"""

import argparse
import csv
import hashlib
import json
import re
from collections import Counter
from datetime import datetime, timedelta
from pathlib import Path


HEADER = ["Date Time", "O3_UNAL", "O3_Invitado1", "O3_invitado2"]
VALUE = r"(?:[+-]?\d+,\d{3}|Samp<|RS232|InVld|#VALUE!)"
ROW = re.compile(r"(\d{2}/\d{2}/\d{2} \d{2}:\d{2})," + ",".join([f"({VALUE})"] * 3))
NUMBER = re.compile(r"[+-]?\d+\.\d{3}")
FOOTER = {"_", "Min", "Max", "Date", "Time", "AVG", "Num", "Data[%]", "STD"}


def read_export(path):
    raw = path.read_bytes()
    lines = raw.decode("utf-8-sig").splitlines()
    if lines[:2] != [",".join(HEADER), " ,ppb,PPB,PPB"]:
        raise ValueError(f"{path}: encabezado o unidades inesperados")
    rows, footer = [], []
    footer_started = False
    previous = None
    for line_number, line in enumerate(lines[2:], 3):
        if not line.strip():
            continue
        match = ROW.fullmatch(line)
        if match and not footer_started:
            timestamp, *values = match.groups()
            # Logger writes midnight as 24:00 on the preceding date.
            instant = (datetime.strptime(timestamp[:8], "%d/%m/%y") + timedelta(days=1)
                       if timestamp.endswith(" 24:00") else
                       datetime.strptime(timestamp, "%d/%m/%y %H:%M"))
            if previous is not None and instant <= previous:
                raise ValueError(f"{path}:{line_number}: fecha repetida o desordenada")
            previous = instant
            rows.append([instant.isoformat(sep=" ", timespec="minutes"),
                         *[value.replace(",", ".") for value in values]])
        elif line.split(",", 1)[0] in FOOTER:
            footer_started = True
            footer.append({"linea": line_number, "texto": line})
        else:
            raise ValueError(f"{path}:{line_number}: registro no reconocido: {line!r}")
    if not rows:
        raise ValueError(f"{path}: sin mediciones")
    report = {
        "archivo": str(path), "sha256": hashlib.sha256(raw).hexdigest(),
        "filas": len(rows), "inicio": rows[0][0], "fin": rows[-1][0],
        "columnas": {
            name: {
                "numericos": sum(bool(NUMBER.fullmatch(row[i])) for row in rows),
                "codigos_estado": dict(Counter(row[i] for row in rows
                                               if not NUMBER.fullmatch(row[i]))),
            } for i, name in enumerate(HEADER[1:], 1)
        },
        "pie_excluido": footer,
    }
    return rows, report


def write_csv(path, header, rows):
    with path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.writer(handle)
        writer.writerow(header)
        writer.writerows(rows)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("inputs", type=Path, nargs="+")
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    # Validate all inputs before writing any output.
    exports = [(path, *read_export(path)) for path in args.inputs]
    combined = sorted([row for _, rows, _ in exports for row in rows])
    if len({row[0] for row in combined}) != len(combined):
        raise ValueError("Hay fechas repetidas entre archivos; resolver antes de unir")
    gaps = []
    for left, right in zip(combined, combined[1:]):
        minutes = int((datetime.fromisoformat(right[0]) -
                       datetime.fromisoformat(left[0])).total_seconds() / 60)
        if minutes > 1:
            gaps.append({"ultimo_registro": left[0], "siguiente_registro": right[0],
                         "minutos_sin_registro": minutes - 1})
    args.output.mkdir(parents=True, exist_ok=True)
    for path, rows, _ in exports:
        write_csv(args.output / f"{path.stem}.csv", HEADER, rows)
    write_csv(args.output / "O3_consolidado_interno.csv", HEADER, combined)
    for index, name in enumerate(HEADER[1:], 1):
        write_csv(args.output / f"{name}.csv", [HEADER[0], name],
                  [[row[0], row[index]] for row in combined])
    report = {
        "zona_horaria": "America/Bogota (hora local del equipo, sin conversion)",
        "unidad_origen": "ppb", "filas_totales": len(combined),
        "tratamiento": "Punto decimal; codigos conservados; sin interpolacion, "
                       "exclusion de negativos ni calculos por nivel.",
        "archivos": [report for _, _, report in exports], "huecos": gaps,
    }
    (args.output / "control_preparacion.json").write_text(
        json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"salida": str(args.output), "filas": len(combined),
                      "huecos": gaps}, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
