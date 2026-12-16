import re

from .engine import dictionary, plain
from .practice import lesson


def contrast(pair):
    out = {k: plain(v) for k, v in pair.items()}
    for i in ("1", "2"):
        raw = pair["A" + i]
        parts = raw.split("<small>")
        cell = re.search(r"<strong>([^<]+)</strong>", raw)
        out["key" + i] = plain(cell[1]) if cell else ""
        out["A" + i] = plain(parts[0])
        out["note" + i] = plain(parts[1]) if len(parts) > 1 else ""
    return out


def prepare(d, cfg, offset=0):
    plan = lesson(d, cfg, offset)
    w = d["words"]
    idx = {
        k: [o["py"], o["en"], o["level"], o["n"], o["again"], o["hard"]]
        for k, o in w.items()
    }
    keys = set(plan["weak"] + plan["word"] + plan["sentence"])
    drills = {
        k: {f: w[k][f] for f in ("zh", "tr", "w", "py", "en", "audio", "sent")}
        for k in keys
    }
    counts = {}
    for i in d["issues"]:
        key = i["issue"] + " · " + i["state"]
        counts[key] = counts.get(key, 0) + 1
    return plan, dict(
        index=idx,
        queue=d["queue"],
        trend=d["trend"],
        ratings=d["ratings"],
        date=d["date"],
        config=cfg,
        bank=[contrast(f) for f in d["pairs"]],
        plan={**plan, "grammar": [contrast(f) for f in plan["grammar"]]},
        drills=drills,
        counts=counts,
        updated=d["updated"],
        context=d["context"],
    )


def detail(data, k):
    word = data["words"][k]
    chars = dictionary()
    parts = []
    for ch in word["w"]:
        if ch not in chars:
            continue
        rad, ids, meaning = chars[ch]
        components = [
            [c, chars[c][2]] for c in dict.fromkeys(ids) if c != ch and c in chars
        ]
        parts.append([ch, rad, components, meaning])
    return dict(
        **word,
        parts=parts,
        examples=[contrast(data["pairs"][i]) for i in word["pairs"]],
    )


def flagged(data, category, page):
    matches = [
        (i, o)
        for i, o in enumerate(data["issues"])
        if category == o["issue"] + " · " + o["state"]
    ]
    return dict(
        category=category,
        page=page,
        items=matches[page * 12 : (page + 1) * 12],
        total=len(matches),
    )
