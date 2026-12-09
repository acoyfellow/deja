import json, os, re, collections

D = os.path.expanduser("~/.deja/experiments/21/")
inj = {json.loads(l)["key"]: json.loads(l) for l in open(D + "injections.jsonl")}
grades = {}
for line in open(D + "grades.jsonl"):
    row = json.loads(line)
    if not row.get("error"):
        grades[row["key"]] = row
recent = set(open(D + "recent-keys.txt").read().split())
before_keys = {json.loads(l)["key"] for l in open(D + "grades-before.jsonl")}


def pct(a, b):
    return f"{100 * a / b:.0f}%" if b else "-"


def stats(rows):
    notes = [n for r in rows for n in r["notes"]]
    chars = sorted(inj[r["key"]]["primerChars"] for r in rows)
    return {
        "injections": len(rows),
        "notes relevant": pct(sum(n["relevant"] for n in notes), len(notes)),
        "notes used": pct(sum(n["used"] for n in notes), len(notes)),
        "notes misleading": f'{sum(n["misleading"] for n in notes)} ({pct(sum(n["misleading"] for n in notes), len(notes))})',
        "any note used": pct(sum(any(n["used"] for n in r["notes"]) for r in rows), len(rows)),
        "saved work": f'{sum(r["savedWork"] == "yes" for r in rows)} ({pct(sum(r["savedWork"] == "yes" for r in rows), len(rows))})',
        "needed=no": pct(sum(r["needed"] == "no" for r in rows), len(rows)),
        "saved | needed=yes": f'{sum(r["savedWork"] == "yes" for r in rows if r["needed"] == "yes")}/{sum(r["needed"] == "yes" for r in rows)}',
        "primer tokens median": chars[len(chars) // 2] // 4 if chars else 0,
        "cost": round(sum(r["cost"] for r in rows), 2),
    }


before = [g for k, g in grades.items() if k in before_keys and inj[k]["timestamp"] < "2026-11-23"]
after = [g for k, g in grades.items() if k in recent]
b, a = stats(before), stats(after)
for key in b:
    print(f"{key:24} {str(b[key]):>14} {str(a[key]):>14}")
print()
print("recent misleading:")
for r in after:
    for n in r["notes"]:
        if n["misleading"]:
            print("  -", n["why"])
print()
print("recent saved-work summaries:")
for r in after:
    if r["savedWork"] == "yes":
        print("  +", r["summary"][:110])
