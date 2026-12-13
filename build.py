"""Build a local, browsable copy of the صناع الحجة design system.

Reads project/ (downloaded from the artifact) and writes:
  tokens.css         CSS variables from project/tokens.json (light on :root, stage on [data-theme="stage"])
  cards/<Comp>.html  each component preview as a standalone page
  index.html         a gallery of every component, grouped
Run:  python3 build.py   then   python3 -m http.server 8000
"""
import html, json, re
from pathlib import Path

ROOT = Path(__file__).parent
P = ROOT / "project"
tokens = json.loads((P / "tokens.json").read_text())

# ---- tokens.css ------------------------------------------------------------
themes = [t["id"] for t in tokens["color"]["themes"]]
first = themes[0]
color = {t["name"]: t["value"] for t in tokens["color"]["tokens"]}

def val(v, theme):
    if isinstance(v, str):
        return v if theme == first else None
    out = v.get(theme, v.get(first) if theme != first else None)
    if theme != first and out == v.get(first) and theme not in v:
        return None
    return out

def resolve(s):
    m = re.fullmatch(r"\{(.+)\}", s or "")
    return f"var(--{m.group(1)})" if m else s

lines = ["/* صناع الحجة — generated from tokens.json */", ":root {"]
for name, v in color.items():
    lines.append(f"  --{name}: {resolve(val(v, first))};")
for fam, stack in tokens["type"]["families"].items():
    lines.append(f"  --font-{fam}: {stack};")
for fam in ("spacing", "radius", "shadow", "breakpoint", "duration"):
    for t in tokens.get(fam, {}).get("tokens", []):
        lines.append(f"  --{t['name']}: {t['value']};")
lines.append("}")
for th in themes[1:]:
    lines.append(f'[data-theme="{th}"] {{')
    for name, v in color.items():
        x = val(v, th)
        if x:
            lines.append(f"  --{name}: {resolve(x)};")
    lines.append("}")
(ROOT / "tokens.css").write_text("\n".join(lines) + "\n")

# ---- cards -----------------------------------------------------------------
cards_dir = ROOT / "cards"
cards_dir.mkdir(exist_ok=True)
cards = []
for prev in sorted((P / "components").glob("*/preview.html")):
    comp = prev.parent.name
    body = prev.read_text()
    first_line = body.splitlines()[0] if body else ""
    meta = {k: a or b for k, a, b in re.findall(r'(\w+)=(?:"([^"]*)"|([^\s>]+))', first_line)}
    page = f"""<!DOCTYPE html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{comp} — صناع الحجة</title>
<link rel="stylesheet" href="../tokens.css">
<link rel="stylesheet" href="../project/components/bundle.css">
<style>body{{padding:16px;box-sizing:border-box}}</style>
</head><body>
{body}
</body></html>
"""
    (cards_dir / f"{comp}.html").write_text(page)
    cards.append({"comp": comp, "group": meta.get("group", "Cover" if comp == "Cover" else "Other"),
                  "height": int(meta.get("height", 300)), "subtitle": meta.get("subtitle", "")})

# ---- index -----------------------------------------------------------------
order = ["Cover", "Layout", "Actions", "Display", "Forms", "Debate", "The Mountain",
         "Weekly points", "My Profile", "Calendar for Bees"]
groups = {}
for c in cards:
    groups.setdefault(c["group"], []).append(c)
sections = []
for g in sorted(groups, key=lambda g: order.index(g) if g in order else 99):
    items = []
    for c in groups[g]:
        label = "" if c["comp"] == "Cover" else f'<h3>{c["comp"]}<small>{html.escape(c["subtitle"])}</small></h3>'
        items.append(f'''<figure>{label}
<iframe src="cards/{c["comp"]}.html" style="height:{c["height"] + 40}px" loading="lazy" title="{c["comp"]}"></iframe>
<a class="open" href="cards/{c["comp"]}.html" target="_blank">فتح في صفحة مستقلة ↗</a></figure>''')
    head = "" if g == "Cover" else f"<h2>{g}</h2>"
    sections.append(f"<section>{head}{''.join(items)}</section>")

nav = " · ".join(f'<a href="#g-{i}">{g}</a>' for i, g in enumerate(
    sorted([g for g in groups if g != "Cover"], key=lambda g: order.index(g) if g in order else 99)))

index = f"""<!DOCTYPE html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>صناع الحجة — Design system</title>
<link rel="stylesheet" href="tokens.css">
<link rel="stylesheet" href="project/components/bundle.css">
<style>
  header.top{{background:var(--navy);color:#fff;display:flex;align-items:center;gap:16px;padding:12px 24px}}
  header.top img{{height:56px;border-radius:8px}}
  header.top h1{{font:900 24px/1.2 var(--font-sans);margin:0}}
  header.top p{{margin:0;opacity:.8;font-size:14px}}
  main{{max-width:1200px;margin:0 auto;padding:24px}}
  nav{{font-size:14px;margin-bottom:16px;color:var(--ink-muted)}}
  nav a{{color:var(--brand-ink);text-decoration:none;font-weight:700}}
  h2{{font:800 22px/1.3 var(--font-sans);margin:40px 0 12px;color:var(--navy)}}
  h3{{font:800 16px/1.3 var(--font-sans);margin:0 0 8px;display:flex;gap:10px;align-items:baseline;flex-wrap:wrap}}
  h3 small{{font:500 13px/1.4 var(--font-sans);color:var(--ink-muted)}}
  figure{{margin:0 0 24px;background:var(--surface-000);border:1px solid var(--line);border-radius:var(--radius-md);padding:16px}}
  iframe{{width:100%;border:0;display:block;border-radius:10px;background:var(--surface-100)}}
  .open{{font-size:13px;color:var(--accent-ink);text-decoration:none}}
</style></head><body>
<header class="top"><img src="_blob/38eb2fcc9b7da301b5838fcb67aa5538" alt="صناع الحجة">
<div><h1>صناع الحجة</h1><p>نادي الفريق الوطني للمناظرات — نظام التصميم</p></div>
<a class="btn btn-primary" style="margin-inline-start:auto;text-decoration:none" href="session.html">دليل الجلسة</a></header>
<main><nav>{nav} · <a href="project/README.md">README</a> · <a href="project/HANDOFF.md">Build guide</a></nav>
{"".join(sections)}
</main></body></html>
"""
# give each non-cover section an anchor id matching the nav
i = 0
def add_id(m):
    global i
    s = f'<section id="g-{i}"><h2>'
    i += 1
    return s
index = re.sub(r"<section><h2>", add_id, index)
(ROOT / "index.html").write_text(index)
print(f"Built {len(cards)} cards into {ROOT}")
