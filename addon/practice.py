import datetime
import hashlib
import html
import http.client
import json
import os
import random
import re
import shutil
import subprocess
import sys
from pathlib import Path

from .engine import BASE, han, plain, safe_media


def pick_story(data, skip=0):
    phonetics = json.loads((BASE / "phonetics.json").read_text("utf8"))
    stories = []
    seed = datetime.date.fromisoformat(data["date"]).toordinal()
    for idx, block in enumerate(
        (BASE / "reading.txt").read_text("utf8").strip().split("\n\n")
    ):
        top, *rows = block.splitlines()
        title, q, correct, *others = top.split("|")
        choices = [correct] + others
        random.Random(seed + idx).shuffle(choices)
        lines = [r.split("|") + [phonetics[r.split("|")[0]]] for r in rows]
        body = "".join(r[0] for r in lines)
        keys = [k for k in data["queue"] if len(han(k)) > 1 and han(k) in body][:15]
        weight = sum(data["words"][k]["score"] + 3 for k in keys) + random.Random(
            seed // 10 + idx
        ).randrange(20)
        stories.append(
            (
                weight,
                idx,
                dict(
                    title=title,
                    q=q,
                    correct=correct,
                    choices=choices,
                    lines=lines,
                    keys=keys,
                    source="Offline reading",
                ),
            )
        )
    ranked = sorted(stories, reverse=True)
    # Rotate readings while prioritizing pieces that contain reviewed words.
    matched = [r for r in ranked if r[2]["keys"]]
    n = len(matched) or len(ranked)
    order = matched + [r for r in ranked if not r[2]["keys"]]
    offset = seed % n
    cycle = order[offset:n] + order[:offset] + order[n:]
    return cycle[skip % len(cycle)][2]


def lesson(data, cfg, skip=0):
    size = cfg["session_size"]
    rank = data["queue"]
    seed = datetime.date.fromisoformat(data["date"]).toordinal()
    rng = random.Random(seed)

    def vary(items):
        # Keep sessions focused and vary the order of the highest priority items.
        top = items[:size]
        if top:
            top = top[seed % len(top) :] + top[: seed % len(top)]
        return top

    def audio(which):
        items = [k for k in rank if data["words"][k][which]]
        return vary(items)

    def relevance(x):
        return sum(
            data["words"].get(k.strip(), {}).get("score", 0)
            for k in x["Pair"].split("/")
        )

    pairs = list(data["pairs"])
    rng.shuffle(pairs)
    pairs = sorted(pairs, key=relevance, reverse=True)
    for i, item in enumerate(pairs):
        if rng.randrange(2):
            pairs[i] = {
                **item,
                **{
                    t + index: item[t + other]
                    for t in "QAV"
                    for index, other in [("1", "2"), ("2", "1")]
                },
            }
    return dict(
        story=pick_story(data, skip),
        word=audio("audio"),
        sentence=audio("sent"),
        grammar=vary(pairs),
        weak=vary(rank),
    )


def synth(text):
    command = shutil.which("espeak-ng")
    if command:
        cmd = [command, "-v", "cmn", "-s", "135", "--stdout", "--stdin"]
    elif sys.platform.startswith("linux") and Path("/usr/bin/python3").exists():
        cmd = ["/usr/bin/python3", "-I", str(BASE / "speak.py")]
    else:
        return None
    try:
        out = subprocess.run(
            cmd,
            input=text.encode(),
            capture_output=True,
            timeout=15,
            check=True,
            env={
                k: v
                for k, v in os.environ.items()
                if k not in ("PYTHONHOME", "PYTHONPATH", "LD_LIBRARY_PATH")
            },
        ).stdout
        if out[:4] == b"RIFF" and len(out) > 5000:
            return out
    except (OSError, subprocess.SubprocessError):
        pass
    return None


def local_ai(model, mode, words, attempt=""):
    if not re.fullmatch(r"[a-zA-Z0-9_:./-]{1,90}", model) or "cloud" in model.lower():
        raise ValueError("Set an installed local Ollama model in Settings.")
    if mode == "story":
        prompt = "Compose an original coherent Mandarin short story for HSK 3-4, using at least three listed words. Return JSON with title (English), lines (3 to 6 arrays of [Simplified Chinese, English translation, tone-marked pinyin]), q (Chinese comprehension question), choices (three distinct Chinese answers), correct (exact choice)."
    else:
        prompt = "As a Mandarin tutor, explain the nuance of the listed word and a similar one, provide one new example with pinyin and English, and correct the learner sentence if supplied. Reply in English as JSON with a single string field feedback."
    req = dict(
        model=model,
        stream=False,
        format="json",
        prompt=prompt
        + "\nInput data: "
        + json.dumps(
            dict(words=[han(k) for k in words], sentence=attempt[:500]),
            ensure_ascii=False,
        ),
        options={"num_predict": 1500},
    )
    conn = http.client.HTTPConnection("127.0.0.1", 11434, timeout=100)
    try:
        conn.request(
            "POST",
            "/api/generate",
            json.dumps(req).encode(),
            {"Content-Type": "application/json"},
        )
        resp = conn.getresponse()
        if resp.status != 200:
            raise ValueError("Local model returned HTTP " + str(resp.status))
        result = json.loads(json.loads(resp.read(300000))["response"])
    finally:
        conn.close()
    if mode != "story":
        if not isinstance(result.get("feedback"), str):
            raise ValueError("No feedback returned.")
        return result["feedback"][:3500]
    lines = result["lines"]
    choices = result["choices"]
    if not (
        3 <= len(lines) <= 6
        and all(
            isinstance(r, list)
            and len(r) == 3
            and all(isinstance(x, str) and 0 < len(x) < 350 for x in r)
            for r in lines
        )
        and isinstance(choices, list)
        and len(set(choices)) == len(choices) == 3
        and result["correct"] in choices
        and all(isinstance(t, str) for t in [result["title"], result["q"], *choices])
    ):
        raise ValueError("Invalid story format. Try again.")
    found = [k for k in words if han(k) in "".join(r[0] for r in lines)]
    if len(found) < min(3, len(words)):
        raise ValueError("Too few target words. Try again.")
    return dict(
        title=result["title"],
        lines=lines,
        q=result["q"],
        choices=choices,
        correct=result["correct"],
        keys=found,
        source="Local AI draft",
    )


MODEL = "Chinese Assistant · Daily"
DECK = "Chinese Assistant::Daily practice"


def esc(s):
    return html.escape(s).replace("[", "&#91;").replace("]", "&#93;")


def mobile_items(data, plan):
    w = data["words"]
    st = plan["story"]
    txt = "".join(r[0] for r in st["lines"])
    cn = "<br>".join(esc(r[0]) for r in st["lines"])
    front = (
        cn
        + "<hr>"
        + esc(st["q"])
        + "<p>"
        + " · ".join(map(esc, st["choices"]))
        + "</p>"
    )
    back = (
        "<b>"
        + esc(st["correct"])
        + "</b><br>"
        + "<br>".join(esc(r[1]) for r in st["lines"])
        + "<details><summary>Pinyin</summary>"
        + "<br>".join(esc(r[2]) for r in st["lines"])
        + "</details>"
    )
    yield "Read", front, back, txt
    for mode in ("sentence", "word"):
        if not plan[mode]:
            continue
        o = w[plan[mode][0]]
        file = o["sent" if mode == "sentence" else "audio"]
        if not safe_media(file):
            continue
        answer = (
            (o["zh"] + " · " + o["tr"])
            if mode == "sentence"
            else (o["w"] + " · " + o["py"] + " · " + o["en"])
        )
        yield (
            "Listen to the " + mode,
            "[sound:" + file + "]<p>What did you hear?</p>",
            esc(answer),
            "",
        )
    if plan["grammar"]:
        f = plan["grammar"][0]
        yield (
            "Choose the word",
            esc(f["Pair"]) + "<hr>" + esc(f["Q1"]) + "<br>" + esc(f["Q2"]),
            "<br>".join(
                esc(plain(f[k].replace("<small>", " · ")))
                for k in ("A1", "A2", "Reason")
            ),
            "",
        )
    if plan["weak"]:
        o = w[plan["weak"][0]]
        yield (
            "Recall",
            esc(o["en"]),
            esc(o["w"] + " · " + o["py"]) + "<br>" + esc(o["zh"]),
            "",
        )


def publish(col, data, plan, cfg):
    if data["date"] != datetime.date.today().isoformat():
        raise ValueError("Refresh before saving a new day.")
    tag = "cla_" + data["date"].replace("-", "")
    existing = col.find_notes("tag:" + tag)
    if existing:
        raise ValueError("Today’s practice has already been saved.")
    model = col.models.by_name(MODEL)
    if model and [f["name"] for f in model["flds"]] != [
        "DailyKey",
        "Skill",
        "Prompt",
        "Solution",
    ]:
        raise ValueError("Name conflict in Daily note type.")
    entries = list(mobile_items(data, plan))[: cfg["daily_limit"]]
    if not entries:
        raise ValueError("No practice available.")
    undo = col.add_custom_undo_entry("Save Chinese practice")
    if not model:
        model = col.models.new(MODEL)
        for name in ["DailyKey", "Skill", "Prompt", "Solution"]:
            col.models.add_field(model, col.models.new_field(name))
        t = col.models.new_template("Practice")
        t["qfmt"] = "<main><small>{{Skill}}</small><section>{{Prompt}}</section></main>"
        t["afmt"] = '{{FrontSide}}<main id="answer">{{Solution}}</main>'
        model["css"] = (
            ".card{font-family:Arial,sans-serif;text-align:left;line-height:1.6;font-size:20px;padding:10px}main{max-width:760px;overflow-wrap:anywhere;margin:auto;padding:14px}small,summary{font-size:16px;color:#0b806d;font-weight:bold}section{margin-top:12px;font-size:23px}hr,#answer{border:0;border-top:1px solid #8896a555}summary{padding:10px 0}.nightMode small,.nightMode summary{color:#8ae1c4}"
        )
        col.models.add_template(model, t)
        col.models.add(model)
        model = col.models.by_name(MODEL)
    did = col.decks.id(DECK)
    for i, (name, q, ans, text) in enumerate(entries):
        if text:
            wave = synth(text)
            if wave:
                file = col.media.write_data(
                    "cla_" + hashlib.sha256(wave).hexdigest()[:20] + ".wav", wave
                )
                q += "[sound:" + file + "]"
        note = col.new_note(model)
        note.fields[:] = [tag + "_" + str(i), name, q, ans]
        note.tags = [tag, "chinese_assistant"]
        col.add_note(note, did)
    return col.merge_undo_entries(undo)
