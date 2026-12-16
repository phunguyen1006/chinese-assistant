"""Read-only analysis, with a separate optional media refresh."""

import datetime as dt
import hashlib
import html
import json
import os
import re
import tempfile
from collections import Counter, defaultdict
from functools import lru_cache
from pathlib import Path

BASE = Path(__file__).parent
CONTEXT = "_phu_context_en_v5.json"


def plain(s):
    return html.unescape(re.sub("<[^>]*>", "", s)).strip()


def sound(s):
    r = re.search(r"\[sound:([^\]]+)\]", s)
    return r[1] if r else ""


def safe_media(s):
    return (
        s
        and s == os.path.basename(s)
        and not re.search(r"[/\\:\x00\[\]]", s)
        and s not in (".", "..")
    )


def norm(s):
    return re.sub(r"[^一-龥A-Za-z0-9]", "", s).lower()


def han(k):
    return k.split("@")[0]


def date(ms):
    return dt.datetime.fromtimestamp(ms / 1000).date().isoformat()


@lru_cache(maxsize=1)
def dictionary():
    out = {}
    for row in (BASE / "dictionary.txt").read_text("utf8").splitlines():
        d = json.loads(row)
        out[d["character"]] = [
            d["radical"],
            d["decomposition"],
            d.get("definition", ""),
        ]
    return out


def extra_pairs():
    for line in (BASE / "contrasts.txt").read_text("utf8").splitlines():
        a, b, q1, q2, n1, n2, v1, v2, reason = line.split("|")

        def fill(q, w, n):
            return (
                q.replace("___", "<strong>" + w + "</strong>")
                + "<small>"
                + n
                + "</small>"
            )

        yield dict(
            Pair=a + " / " + b,
            Q1=q1,
            Q2=q2,
            A1=fill(q1, a, n1),
            A2=fill(q2, b, n2),
            V1=v1,
            V2=v2,
            Reason=reason,
        )


def inspect_collection(col, cfg, refresh=False):
    media = Path(col.media.dir())
    files = set(os.listdir(media))
    src = media / CONTEXT
    raw = src.read_bytes() if src.exists() else b"{}"
    ctx = json.loads(raw)
    if not isinstance(ctx, dict):
        raise ValueError("Invalid word connections file")
    mids = {}
    names = {}
    for mid in col.db.list("select distinct mid from notes"):
        model = col.models.get(mid)
        fields = [x["name"] for x in model["flds"]]
        if {"Simplified", "Pinyin.1", "Meaning"} <= set(fields):
            kind = "Word"
        elif {"Hanzi", "ExampleChinese", "SourceNoteId"} <= set(fields):
            kind = "Hanyu"
        elif {"FocusHanzi", "Chinese", "English"} <= set(fields):
            kind = "Sentence"
        elif {"Pair", "Q1", "Q2", "A1", "A2", "Reason"} <= set(fields):
            kind = "Pair"
        else:
            continue
        mids[mid] = (kind, fields)
        names[mid] = model["name"]
    decks = {
        d.id: d.name
        for d in col.decks.all_names_and_ids()
        if d.name == "Chinese" or d.name.startswith("Chinese::")
    }
    cards = {}
    notes = defaultdict(list)
    reps = Counter()
    for cid, nid, did, odid, n, ord_, q in col.db.all(
        "select id,nid,did,odid,reps,ord,queue from cards"
    ):
        if (odid or did) in decks:
            notes[nid].append((cid, ord_, q, n))
            cards[cid] = (nid, ord_)
            reps[nid] += n
    issues = []
    words = {}
    note_keys = {}
    pairs = []
    donors = defaultdict(dict)
    empty = []
    for nid, mid, values in col.db.all("select id,mid,flds from notes"):
        if mid not in mids or nid not in notes:
            continue
        kind, fields = mids[mid]
        f = dict(zip(fields, values.split("\x1f")))
        if kind == "Pair":
            pairs.append(
                {
                    k: f.get(k, "")
                    for k in ("Pair", "Q1", "Q2", "A1", "A2", "V1", "V2", "Reason")
                }
            )
            continue
        w = plain(f.get("Simplified") or f.get("Hanzi") or f.get("FocusHanzi", ""))
        if not w:
            continue
        p = plain(f.get("Pinyin.1") or f.get("FocusPinyin") or f.get("Pinyin", ""))
        alt = w + "@" + re.sub(r"\s", "", p)
        k = alt if alt in ctx else w
        note_keys[nid] = (k, kind)
        en = plain(f.get("Meaning") or f.get("FocusMeaning", ""))
        t = ctx.get(k, [p, en, 0, [], [], []])
        obj = words.setdefault(
            k,
            dict(
                key=k,
                w=w,
                py=t[0],
                en=t[1],
                links=t[3],
                eg=t[5] if len(t) > 5 else [],
                nids=[],
                seen=False,
                active=False,
                audio="",
                sent="",
                zh="",
                tr="",
                events=[],
                modes={},
                pairs=[],
            ),
        )
        obj["nids"].append(nid)
        obj["seen"] |= reps[nid] > 0
        obj["active"] |= any(c[2] >= 0 for c in notes[nid])
        wa = sound(f.get("Audio", "")) if kind != "Sentence" else ""
        sa = sound(
            f.get("SentenceAudio")
            or f.get("ExampleAudio")
            or (f.get("Audio", "") if kind == "Sentence" else "")
        )
        zh = plain(
            f.get("SentenceSimplified")
            or f.get("ExampleChinese")
            or f.get("Chinese", "")
        )
        tr = plain(
            f.get("SentenceMeaning") or f.get("ExampleEnglish") or f.get("English", "")
        )
        if " (" in tr and re.search("[ạ-ỹĐđơư]", tr):
            tr = tr.rsplit(" (", 1)[-1].rstrip(")")
        if wa in files and safe_media(wa) and not obj["audio"]:
            obj["audio"] = wa
        if (
            zh
            and norm(zh) != norm(w)
            and not re.search("__|WoA|°", zh)
            and (not obj["zh"] or (sa in files and not obj["sent"]))
        ):
            obj.update(zh=zh, tr=tr, sent=sa if sa in files and safe_media(sa) else "")
        img = "SentenceImage" if "SentenceImage" in f else "Illustration"
        source = f.get("SourceNoteId") or str(nid)
        for field, label in [
            (img, "Image"),
            ("Audio", "Audio"),
            ("SentenceAudio", "Sentence audio"),
            ("ExampleAudio", "Sentence audio"),
            ("SentenceSimplified", "Example"),
            ("ExampleChinese", "Example"),
            ("Chinese", "Example"),
        ]:
            if field not in f:
                continue
            val = f[field]
            role = label if kind != "Sentence" or label != "Audio" else "Sentence audio"
            key = (source, w, p, role, norm(zh) if role == "Sentence audio" else "")
            if label == "Image":
                refs = re.findall(r'<img[^>]*?src=["\x27]([^"\x27]+)', val, re.I)
                bad = not refs or any(
                    not (r.startswith("data:image/") or html.unescape(r) in files)
                    for r in refs
                )
            elif "udio" in label:
                bad = sound(val) not in files
            else:
                bad = not plain(val) or bool(re.search("__|WoA|°", plain(val)))
            if bad:
                entry = dict(
                    nid=nid,
                    w=w,
                    issue=label,
                    model=names[mid],
                    field=field,
                    state=(
                        "Empty"
                        if not val.strip()
                        else "Check"
                        if label == "Example"
                        or (label == "Image" and not refs)
                        or ("udio" in label and not sound(val))
                        else "Missing file"
                    ),
                )
                issues.append(entry)
                if (
                    not val.strip()
                    and label != "Example"
                    and (role != "Sentence audio" or zh)
                ):
                    empty.append((key, entry))
            else:
                donors[key][nid] = (field, val)
    for key, entry in empty:
        if donors[key]:
            donor, (field, val) = next(iter(donors[key].items()))
            entry.update(
                donor=donor,
                other=field,
                checksum=hashlib.sha256(val.encode()).hexdigest(),
            )
    found = {re.sub(r"\s", "", p["Pair"]) for p in pairs}
    for pair in extra_pairs():
        if pair["Pair"].replace(" ", "") not in found:
            pairs.append(pair)
    for i, pair in enumerate(pairs):
        for k in re.split(r"\s*/\s*", pair["Pair"]):
            if k in words:
                words[k]["pairs"].append(i)
    today = dt.date.today()
    days = cfg["days"]
    start = (today - dt.timedelta(days=days - 1)).isoformat()
    trend = Counter()
    count = Counter()
    for ms, cid, ease, typ in col.db.all(
        "select id,cid,ease,type from revlog where ease between 1 and 4 and type in (0,1,2,3) order by id"
    ):
        if cid not in cards:
            continue
        nid, ord_ = cards[cid]
        if nid not in note_keys:
            continue
        k, mode = note_keys[nid]
        if ord_ and mode == "Word":
            mode = "Sentence"
        day = date(ms)
        obj = words[k]
        obj["events"].append((day, ease, mode))
        if day >= start:
            trend[day] += 1
            count[ease] += 1
            stat = obj["modes"].setdefault(mode, [0, 0])
            stat[0] += 1
            stat[1] += int(ease == 1)
    for obj in words.values():
        ev = obj["events"]
        recent = [e for e in ev if e[0] >= start]
        # A reset card may retain its review history.
        n = len(recent)
        a = sum(e[1] == 1 for e in recent)
        h = sum(e[1] == 2 for e in recent)
        last = ev[-1][1] if ev else 0
        risk = round(
            (a + 0.38 * h) / (n + 2) * 80
            + min(12, a * 2)
            + ({1: 20, 2: 10}.get(last, 0) if n else 0)
        )
        level = (
            "new"
            if not obj["seen"]
            else "weak"
            if n and (last == 1 or risk >= 26)
            else "strong"
            if len(ev) >= 4 and not a and last >= 3 and risk <= 8
            else "learning"
        )
        obj.update(
            n=n,
            again=a,
            hard=h,
            score=min(100, risk),
            level=level,
            total=len(ev),
            events=ev[-10:][::-1],
        )
    rank = sorted(
        words, key=lambda k: (-words[k]["score"], -words[k]["again"], -words[k]["n"], k)
    )
    queue = [k for k in rank if words[k]["active"] and words[k]["seen"]]
    # Preserve manually curated edges. Suggest additional same-character words for new entries.
    charmap = defaultdict(list)
    for k in queue + rank:
        for ch in han(k):
            if "一" <= ch <= "龥" and len(charmap[ch]) < 16 and k not in charmap[ch]:
                charmap[ch].append(k)
    changed = 0
    added = 0
    for k, o in words.items():
        if k not in ctx:
            ctx[k] = [o["py"], o["en"], 0, [], [], []]
            added += 1
            for ch in o["w"]:
                for v in charmap[ch]:
                    if len(o["links"]) >= 3:
                        break
                    if han(v) == o["w"] or any(x[0] == v for x in o["links"]):
                        continue
                    o["links"].append([v, "Shared character", ch])
                    words[v]["links"].append([k, "Shared character", ch])
            ctx[k][3] = o["links"]
        if ctx[k][2] != int(o["seen"]):
            changed += 1
        ctx[k][2] = int(o["seen"])

    def priority(r):
        other = words.get(r[0], {})
        return (
            not other.get("seen"),
            r[1] == "Shared character",
            -other.get("score", 0) // 10,
        )

    reordered = 0
    for k, o in words.items():
        rel = sorted(o["links"], key=priority)
        ex = sorted(
            o["eg"],
            key=lambda r: (
                r[2] != k,
                not words.get(r[4], {}).get("seen"),
                -words.get(r[4], {}).get("score", 0) // 10,
            ),
        )
        if rel != o["links"] or ex != o["eg"]:
            reordered += 1
        o["links"] = rel
        o["eg"] = ex
        ctx[k][3] = rel
        if len(ctx[k]) >= 6:
            ctx[k][5] = ex
    wrote = False
    if (
        refresh
        and src.exists()
        and len(words) > 100
        and (changed or added or reordered)
    ):
        if src.read_bytes() != raw:
            raise ValueError("Media changed during scan. Retry after sync.")
        bak = media.parent / "cla-context-before.json"
        if not bak.exists():
            bak.write_bytes(raw)
        fd, temp = tempfile.mkstemp(dir=media.parent)
        try:
            with os.fdopen(fd, "wb") as stream:
                stream.write(
                    json.dumps(ctx, ensure_ascii=False, separators=(",", ":")).encode()
                )
            os.replace(temp, src)
            os.utime(media, None)
        finally:
            if os.path.exists(temp):
                os.unlink(temp)
        wrote = True
    for pair in pairs:
        sides = [x.strip() for x in pair["Pair"].split("/")]
        if len(sides) == 2 and all(x in words for x in sides):
            for x, y in (sides, sides[::-1]):
                w = words[x]
                if not any(link[0] == y for link in w["links"]):
                    w["links"] = [[y, "Compare", ""]] + w["links"]
    return dict(
        words=words,
        queue=queue,
        issues=issues,
        pairs=pairs,
        trend=[
            [
                (today - dt.timedelta(days=i)).isoformat(),
                trend[(today - dt.timedelta(days=i)).isoformat()],
            ]
            for i in reversed(range(days))
        ],
        ratings=[count[i] for i in range(1, 5)],
        date=today.isoformat(),
        media=str(media),
        updated=wrote,
        delta=changed,
        context=src.exists(),
        rank=rank,
    )
