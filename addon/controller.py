import hashlib
import json
import tempfile
from pathlib import Path

import aqt
from aqt import gui_hooks, mw
from aqt.operations import CollectionOp, QueryOp
from aqt.qt import QAction, QDialog, QTimer, QVBoxLayout
from aqt.sound import av_player
from aqt.webview import AnkiWebView

from .engine import BASE, inspect_collection, safe_media
from .practice import local_ai, pick_story, publish, synth
from .session import detail, flagged, prepare

DEFAULTS = json.loads((BASE / "config.json").read_text("utf8"))


def validate(raw):
    cfg = DEFAULTS.copy()
    for k, v in cfg.items():
        if type(raw.get(k)) is type(v):
            cfg[k] = raw[k]
    for k, opts in [
        ("days", [7, 14, 30, 60, 90]),
        ("session_size", [5, 10, 15, 20, 25]),
        ("daily_limit", [1, 2, 3, 4, 5]),
    ]:
        if cfg[k] not in opts:
            cfg[k] = DEFAULTS[k]
    cfg["local_model"] = cfg["local_model"].strip()[:90]
    return cfg


def config():
    return validate(mw.addonManager.getConfig(__package__) or {})


def repair(col, item):
    target = col.get_note(item["nid"])
    source = col.get_note(item["donor"])
    val = source[item["other"]]
    if (
        target[item["field"]].strip()
        or hashlib.sha256(val.encode()).hexdigest() != item["checksum"]
    ):
        raise ValueError("The note has changed. Please refresh.")
    target[item["field"]] = val
    return col.update_note(target)


class Window(QDialog):
    def __init__(self):
        super().__init__(mw)
        self.setWindowTitle("Chinese Learning Assistant")
        area = mw.screen().availableGeometry()
        self.resize(min(1180, area.width() - 36), min(820, area.height() - 70))
        self.setMinimumSize(550, 400)
        layout = QVBoxLayout(self)
        layout.setContentsMargins(0, 0, 0, 0)
        self.web = AnkiWebView(self, title="Chinese Learning Assistant")
        layout.addWidget(self.web)
        self.web.set_bridge_command(self.command, self)
        css = (BASE / "ui.css").read_text("utf8")
        js = (BASE / "ui.js").read_text("utf8")
        self.web.stdHtml(
            "<nav></nav><main><h1>Chinese Learning Assistant</h1><p>Reading your collection…</p></main>"
            '<div class="hint hide" role="status"></div><script>(()=>{'
            + js
            + "\nwindow.claReceive=receive;})();</script>",
            head="<style>" + css + "</style>",
            context=self,
            default_css=False,
        )
        self.finished.connect(self.end)
        self.data = None
        self.skip = 0
        self.ai_busy = False
        self.voice = tempfile.TemporaryDirectory(prefix="cla-")
        self.epoch = 0

    def end(self, *args):
        global window
        if window is self:
            window = None
        self.web.cleanup()
        self.voice.cleanup()
        self.deleteLater()

    def send(self, type_, v):
        if window is self:
            self.web.eval(
                "window.claReceive("
                + json.dumps(type_)
                + ","
                + json.dumps(v, ensure_ascii=False)
                + ")"
            )

    def error(self, err):
        self.send("error", str(err)[:300] or "Action failed. Refresh and try again.")

    def command(self, message):
        if not message.startswith("cla:") or window is not self:
            return
        try:
            self.handle(json.loads(message[4:]))
        except Exception as err:
            self.error(err)

    def handle(self, p):
        c = p["cmd"]
        if c == "refresh":
            scan(True)
            return
        if not self.data:
            return
        d = self.data
        if c == "word":
            self.send("word", detail(d, p["k"]))
        elif c == "checks":
            self.send("checks", flagged(d, p["category"], max(0, int(p["page"]))))
        elif c in ("browse", "note"):
            nids = (
                d["words"][p["k"]]["nids"]
                if c == "browse"
                else [d["issues"][int(p["i"])]["nid"]]
            )
            browser = aqt.dialogs.open("Browser", mw)
            browser.search_for("nid:" + ",".join(map(str, nids)))
            browser.raise_()
        elif c == "fill":
            item = d["issues"][int(p["i"])]
            if "donor" in item:
                CollectionOp(parent=mw, op=lambda col: repair(col, item)).success(
                    lambda _: scan(True)
                ).failure(self.error).run_in_background()
        elif c == "play":
            field = p["field"]
            if field not in ("sent", "audio"):
                return
            file = d["words"][p["k"]][field]
            if not safe_media(file) or not (Path(d["media"]) / file).is_file():
                raise ValueError("No recording available.")
            av_player.play_file(str(Path(d["media"]) / file))
        elif c == "read":
            text = "".join(x[0] for x in self.plan["story"]["lines"])
            file = Path(self.voice.name) / (
                hashlib.sha256(text.encode()).hexdigest() + ".wav"
            )
            if file.exists():
                av_player.play_file(str(file))
                return

            def ready(future):
                if window is not self:
                    return
                try:
                    wav = future.result()
                    if not wav:
                        raise ValueError(
                            "Install eSpeak NG to play synthesized stories."
                        )
                    file.write_bytes(wav)
                    av_player.play_file(str(file))
                except Exception as err:
                    self.error(err)

            mw.taskman.run_in_background(
                lambda: synth(text), ready, uses_collection=False
            )
        elif c == "story":
            self.skip += 1
            self.epoch += 1
            self.plan["story"] = pick_story(d, self.skip)
            self.send("story", self.plan["story"])
        elif c in ("ai", "tutor"):
            if self.ai_busy:
                raise ValueError("A generation is already running.")
            model = config()["local_model"]
            keys = d["queue"][:12] if c == "ai" else [d["words"][p["k"]]["key"]]
            if not keys:
                raise ValueError("Review some words first.")
            stamp = self.epoch
            self.ai_busy = True

            def finish(future):
                self.ai_busy = False
                if window is not self or stamp != self.epoch:
                    return
                try:
                    result = future.result()
                    if c == "ai":
                        self.plan["story"] = result
                        self.send("story", result)
                    else:
                        self.send("reply", dict(k=keys[0], text=result))
                except Exception as err:
                    self.error("Ollama · " + str(err))
                    if c == "tutor":
                        self.send(
                            "reply",
                            dict(
                                k=keys[0],
                                text="Check that your local model is running.",
                            ),
                        )

            mw.taskman.run_in_background(
                lambda: local_ai(
                    model,
                    "story" if c == "ai" else "feedback",
                    keys,
                    p.get("draft", ""),
                ),
                finish,
                uses_collection=False,
            )
        elif c == "publish":
            add_daily(d, self.plan, config(), self)
        elif c == "settings":
            mw.addonManager.writeConfig(__package__, validate(p["cfg"]))
            self.send("notice", "Settings saved. Updating…")
            scan(True)


window = None
generation = 0
dirty = False
busy = False
pending = None
saving = False
timer = QTimer(mw)
timer.setSingleShot(True)


def add_daily(d, plan, cfg, owner=None):
    global saving
    if saving or not d["queue"]:
        if owner:
            owner.error("A save is running or there are no reviewed words.")
        return
    saving = True
    stamp = generation
    snapshot = plan.copy()

    def done(result):
        global saving
        if stamp != generation:
            return
        saving = False
        if owner:
            owner.send(
                "notice",
                "Saved to Chinese Assistant → Daily practice. Sync to study on your phone.",
            )

    def failed(err):
        global saving
        if stamp != generation:
            return
        saving = False
        if owner:
            owner.error(err)
        elif "already been saved" not in str(err):
            print("Chinese Assistant:", err)

    CollectionOp(parent=mw, op=lambda col: publish(col, d, snapshot, cfg)).success(
        done
    ).failure(failed).run_in_background()


def scan(manual=False, after_study=False):
    global busy, pending
    if not mw.col:
        return
    cfg = config()
    if not manual and not (cfg["automatic"] or (after_study and cfg["auto_daily"])):
        return
    if busy:
        was = pending or (False, False)
        pending = (manual or was[0], after_study or was[1])
        return
    busy = True
    stamp = generation
    owner = window if manual else None

    def run(col):
        data = inspect_collection(
            col, cfg, cfg["refresh_links"] and (manual or cfg["automatic"])
        )
        plan, content = prepare(data, cfg)
        return data, plan, content

    def finish(result):
        global busy, pending
        if stamp != generation:
            return
        busy = False
        nxt = pending
        pending = None
        if isinstance(result, Exception):
            if owner:
                owner.error(result)
            else:
                print("Chinese Assistant:", result)
        else:
            d, plan, content = result
            if owner and window is owner:
                owner.epoch += 1
                owner.data = d
                owner.plan = plan
                owner.skip = 0
                owner.send("data", content)
            elif window:
                window.send(
                    "notice", "Reviews updated. Refresh the dashboard for new results."
                )
            if after_study and cfg["auto_daily"]:
                add_daily(d, plan, cfg)
        if nxt:
            scan(*nxt)

    QueryOp(parent=mw, op=run, success=finish).failure(finish).run_in_background()


def show():
    global window
    if not mw.col:
        return
    if window is None:
        window = Window()
        window.show()
        scan(True)
    else:
        window.showNormal()
    window.raise_()
    window.activateWindow()


def answered(reviewer, card, ease):
    global dirty
    if dirty:
        return
    deck = mw.col.decks.name(card.odid or card.did)
    if deck == "Chinese" or deck.startswith("Chinese::"):
        dirty = True


def changed(new, old):
    if old == "review" and dirty:
        timer.start(1200)


def refresh_idle():
    global dirty
    if not mw.col or mw.state == "review":
        return
    was = dirty
    dirty = False
    scan(after_study=was)


def closing():
    global generation, dirty, busy, pending, saving
    generation += 1
    timer.stop()
    dirty = busy = saving = False
    pending = None
    if window:
        window.close()


timer.timeout.connect(refresh_idle)
gui_hooks.reviewer_did_answer_card.append(answered)
gui_hooks.state_did_change.append(changed)
gui_hooks.sync_did_finish.append(lambda: timer.start(1800))
gui_hooks.profile_will_close.append(closing)
action = QAction("Chinese Learning Assistant", mw)
action.setShortcut("Ctrl+Alt+J")
action.triggered.connect(show)
mw.form.menuTools.addAction(action)
