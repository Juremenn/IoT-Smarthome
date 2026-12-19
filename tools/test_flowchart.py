#!/usr/bin/env python3
"""
Automated Quality, Geometry, Monochrome, Clean-Text & Anti-Slop Audit for the
8-Tab Indonesian ISO 5807 Flowcharts (IotSmarthome.drawio + guides).
"""
import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DRAWIO_PATH = ROOT / "IotSmarthome.drawio"
MD_GUIDE_PATH = ROOT / "PANDUAN_FLOWCHART_SMART_HOME.md"
TXT_GUIDE_PATH = ROOT / "ALUR_FLOWCHART_SMART_HOME.txt"

EXPECTED_TABS = [
    ("pg_main", "1. Alur Sistem Utama"),
    ("pg_boot", "2. Pembukaan Sistem"),
    ("pg_flame", "3. Sensor Api & Evakuasi"),
    ("pg_ultra", "4. Sensor Ultrasonik"),
    ("pg_door", "5. Kontrol Servo Pintu"),
    ("pg_dht", "6. Sensor Suhu & Kelembaban"),
    ("pg_display", "7. Layar OLED & Serial"),
    ("pg_web", "8. Web Dashboard"),
]

# Enforce clean human-readable labels: no GPIO pin codes or low-level jargon
FORBIDDEN_LABELS = [
    (r"\bD(?:12|13|21|22|23|25|26|27|34|4|5)\b", "GPIO pin label"),
    (r"\bGPIO\b", "GPIO jargon"),
    (r"\b0x3[CD]\b", "I2C hex address"),
    (r"\b(?:IRAM_ATTR|usMux|dhtMux|PROGMEM|TCP_NODELAY|logRing|frameBuf)\b", "Low-level code jargon"),
    (r"\b(?:easeSoftEdge|easeSoftClose|easeInOutSine|activeStreak|nearStreak)\b", "Internal variable/function jargon"),
]

ALLOWED_HEX_COLORS = {"#FFFFFF", "#000000"}


def check_no_em_dash(path: Path, errors: list[str]) -> None:
    text = path.read_text(encoding="utf-8")
    if "\u2014" in text or "&mdash;" in text:
        errors.append(f"[R-02 FAIL] Em dash found in {path.name}")


def check_clean_text(text: str, label: str, errors: list[str]) -> None:
    for pat, desc in FORBIDDEN_LABELS:
        m = re.search(pat, text)
        if m:
            errors.append(f"[CLEAN-TEXT FAIL] {desc} ('{m.group(0)}') found in {label}")


def seg_hits_rect(
    x1: float, y1: float, x2: float, y2: float,
    rx: float, ry: float, rw: float, rh: float,
    pad: float = 2.0,
) -> bool:
    rx1, ry1, rx2, ry2 = rx + pad, ry + pad, rx + rw - pad, ry + rh - pad
    if abs(x1 - x2) < 1e-6:
        if rx1 < x1 < rx2:
            lo, hi = min(y1, y2), max(y1, y2)
            return hi > ry1 and lo < ry2
    elif abs(y1 - y2) < 1e-6:
        if ry1 < y1 < ry2:
            lo, hi = min(x1, x2), max(x1, x2)
            return hi > rx1 and lo < rx2
    return False


def check_drawio(errors: list[str]) -> set[str]:
    all_node_ids: set[str] = set()
    if not DRAWIO_PATH.exists():
        errors.append("IotSmarthome.drawio does not exist")
        return all_node_ids

    check_no_em_dash(DRAWIO_PATH, errors)

    # Check monochrome compliance
    raw = DRAWIO_PATH.read_text(encoding="utf-8")
    hex_found = {c.upper() for c in re.findall(r"#[0-9A-Fa-f]{6}\b", raw)}
    non_mono = hex_found - ALLOWED_HEX_COLORS
    if non_mono:
        errors.append(f"[MONOCHROME FAIL] Non-black/white colors found: {sorted(non_mono)}")

    tree = ET.parse(DRAWIO_PATH)
    root = tree.getroot()
    for c in root.findall(".//mxCell"):
        val = c.get("value") or ""
        if val:
            check_clean_text(val, f"IotSmarthome.drawio cell '{c.get('id', '')}'", errors)
    diagrams = root.findall("diagram")
    actual_tabs = [(d.get("id", ""), d.get("name", "")) for d in diagrams]
    if actual_tabs != EXPECTED_TABS:
        errors.append(f"[TAB MISMATCH] Expected {EXPECTED_TABS}, found {actual_tabs}")

    for diag in diagrams:
        dname = diag.get("name", "")
        cells = diag.findall(".//mxCell")
        rhombus_ids: set[str] = set()
        boxes: dict[str, tuple[float, float, float, float]] = {}
        edges = []

        for c in cells:
            cid = c.get("id", "")
            style = c.get("style", "")
            if c.get("vertex") == "1":
                g = c.find("mxGeometry")
                if g is not None:
                    boxes[cid] = (
                        float(g.get("x", 0)),
                        float(g.get("y", 0)),
                        float(g.get("width", 0)),
                        float(g.get("height", 0)),
                    )
                if "rhombus" in style:
                    rhombus_ids.add(cid)
                if not cid.startswith(("T", "B1", "B2", "B3", "B4", "BH", "BO", "LG", "LEG_")):
                    all_node_ids.add(cid)
            elif c.get("edge") == "1":
                edges.append(c)

        # 1. Node-to-node overlap check
        box_items = list(boxes.items())
        for i in range(len(box_items)):
            id1, (x1, y1, w1, h1) = box_items[i]
            for j in range(i + 1, len(box_items)):
                id2, (x2, y2, w2, h2) = box_items[j]
                if x1 < x2 + w2 and x1 + w1 > x2 and y1 < y2 + h2 and y1 + h1 > y2:
                    errors.append(f"[NODE COLLISION] Diagram '{dname}': '{id1}' overlaps '{id2}'")

        # 2. Strict binary decision diamond & edge-node crossing check
        out_by_rhombus: dict[str, list[tuple[str, str, str]]] = {rid: [] for rid in rhombus_ids}
        for e in edges:
            eid = e.get("id", "")
            src = e.get("source", "")
            dst = e.get("target", "")
            if src not in boxes or dst not in boxes:
                errors.append(f"[EDGE REF FAIL] Diagram '{dname}' edge '{eid}' invalid ({src}->{dst})")
                continue

            style = e.get("style", "")
            val = (e.get("value") or "").strip()
            ex_m = re.search(r"exitX=([0-9.]+)", style)
            ey_m = re.search(r"exitY=([0-9.]+)", style)
            nx_m = re.search(r"entryX=([0-9.]+)", style)
            ny_m = re.search(r"entryY=([0-9.]+)", style)

            if src in out_by_rhombus:
                out_by_rhombus[src].append((ex_m.group(1) if ex_m else "", ey_m.group(1) if ey_m else "", val))

            if ex_m and ey_m and nx_m and ny_m:
                sx, sy, sw, sh = boxes[src]
                dx, dy, dw, dh = boxes[dst]
                pts = [(sx + float(ex_m.group(1)) * sw, sy + float(ey_m.group(1)) * sh)]
                for p in e.findall(".//mxPoint"):
                    pts.append((float(p.get("x", 0)), float(p.get("y", 0))))
                pts.append((dx + float(nx_m.group(1)) * dw, dy + float(ny_m.group(1)) * dh))
                for k in range(len(pts) - 1):
                    ax, ay = pts[k]
                    bx, by = pts[k + 1]
                    segs = (
                        [(ax, ay, bx, by)]
                        if (abs(ax - bx) < 1e-6 or abs(ay - by) < 1e-6)
                        else [(ax, ay, bx, ay), (bx, ay, bx, by)]
                    )
                    for p1x, p1y, p2x, p2y in segs:
                        for bid, (rx, ry, rw, rh) in boxes.items():
                            if bid in (src, dst):
                                continue
                            if seg_hits_rect(p1x, p1y, p2x, p2y, rx, ry, rw, rh):
                                errors.append(
                                    f"[EDGE CROSS] Diagram '{dname}' edge '{eid}' ({src}->{dst}) crosses '{bid}'"
                                )

        for rid, outs in out_by_rhombus.items():
            if rid == "LG5":
                continue
            if len(outs) != 2:
                errors.append(
                    f"[ISO-5807 FAIL] Diagram '{dname}' decision '{rid}' has {len(outs)} outgoing edges (expected 2)"
                )
            ports = [(ex, ey) for ex, ey, _ in outs]
            if len(set(ports)) != len(ports):
                errors.append(
                    f"[PORT COLLISION] Diagram '{dname}' decision '{rid}' has duplicate ports: {ports}"
                )
            for _, _, val in outs:
                if not val:
                    errors.append(f"[LABEL FAIL] Diagram '{dname}' decision '{rid}' has unlabeled branch")

    return all_node_ids


def check_docs_sync(node_ids: set[str], errors: list[str]) -> None:
    for p in (MD_GUIDE_PATH, TXT_GUIDE_PATH):
        if not p.exists():
            errors.append(f"Missing guide file: {p.name}")
            continue
        check_no_em_dash(p, errors)
        text = p.read_text(encoding="utf-8")
        # Strip table/list node IDs (e.g. `D12`, `D13`, `-> D12`) before checking visible prose for pin codes
        prose = re.sub(r"(?:`D\d{2}[A-Z]?`|->\s*D\d{2}[A-Z]?|^\s*D\d{2}[A-Z]?\s*:)", "", text, flags=re.MULTILINE)
        check_clean_text(prose, p.name, errors)
        missing = sorted(nid for nid in node_ids if not re.search(rf"\b{re.escape(nid)}\b", text))
        if missing:
            errors.append(f"[DOC SYNC FAIL] {p.name} missing node IDs: {missing[:10]}")


def main() -> int:
    errors: list[str] = []
    node_ids = check_drawio(errors)
    check_docs_sync(node_ids, errors)

    if errors:
        print("FLOWCHART AUDIT FAILED:")
        for err in errors:
            print("  -", err)
        return 1

    print(
        f"ALL FLOWCHART AUDITS PASSED! "
        f"(8 monochrome tabs, {len(node_ids)} clean nodes, 0 pins/jargon, 0 collisions, 0 crossings, 0 em dashes)"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
