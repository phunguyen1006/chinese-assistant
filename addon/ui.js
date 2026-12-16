"use strict";
const $ = (q) => document.querySelector(q);
const e = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const cmd = (cmd, args = {}) =>
  pycmd("cla:" + JSON.stringify({ cmd, ...args }));
const btn = (action, text, v = "", cl = "") =>
  `<button class="${cl}" data-act="${action}" data-val="${e(v)}">${e(text)}</button>`;
const han = (k) => k.split("@")[0],
  count = (n) => n.toLocaleString("en-US");
const marks = ["", "Again", "Hard", "Good", "Easy"];
let D,
  I,
  P,
  O,
  page = 0,
  trail = [],
  session,
  mode = "word",
  storyPick = "",
  pin = false,
  en = false,
  category = "",
  checks,
  timer,
  feedback = "",
  draft = "";

const paths = {
  left: "M15 5l-7 7 7 7",
  right: "M9 5l7 7-7 7",
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 6 6",
  sound: "M3 9h4l5-5v16l-5-5H3zM16 8q4 4 0 8m3-11q7 7 0 14",
  settings:
    "M3 7h4m4 0h10M3 17h10m4 0h4M7 7a2 2 0 1 0 4 0 2 2 0 0 0-4 0m6 10a2 2 0 1 0 4 0 2 2 0 0 0-4 0",
  refresh: "M20 10A8 8 0 1 0 19 16M20 4v6h-6",
};
const svg = (k) =>
  `<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${paths[k]}"/></svg>`;
function icon(a, icon, label, v = "", cl = "square", disabled = false) {
  return `<button class="${cl}" data-act="${a}" data-val="${e(v)}" aria-label="${e(label)}" title="${e(label)}" ${disabled ? "disabled" : ""}>${svg(icon)}</button>`;
}
const play = (field = "audio") =>
  icon(
    "play",
    "sound",
    field === "audio" ? "Play word" : "Play sentence",
    field,
    "sound",
  );
const toggle = (a, name, v, selected) =>
  `<button data-act="${a}" data-val="${e(v)}" aria-pressed="${selected}">${e(name)}</button>`;
const navBtn = (i, label, active, cl = "tab") =>
  `<button data-act="go" data-val="${i}" class="${cl}" ${active ? 'aria-current="page"' : ""}>${label}</button>`;
const footer = (left = "", mid = "", right = "") =>
  `<div>${left}</div><div class="mid">${mid}</div><div>${right}</div>`;
const term = (k) =>
  I[k]
    ? `<button lang="zh-CN" class="term" title="${e(I[k][0] + " · " + I[k][1])}" data-act="word" data-val="${e(k)}">${e(han(k))}</button>`
    : e(han(k));
const body = $("main");
body.setAttribute("tabindex", "-1");
document.documentElement.lang = "en";
$("nav").setAttribute("aria-label", "Chinese learning");
body.insertAdjacentHTML("afterend", "<footer></footer>");
let level = "weak",
  offset = 0,
  mapStyle = "list",
  sessions = {},
  lastPractice = 2,
  wordOrigin = 0,
  returnTop = 0,
  waitingWord = "",
  pendingChecks = false,
  lookup = [],
  prefs,
  studySize = 10;
// Leave room for the toolbar, column labels and pager. Pinyin stacks under Hanzi below 661px.
function perPage() {
  const w = window.innerWidth,
    h = window.innerHeight;
  const row = w <= 660 ? 69 : h <= 715 ? 40 : 44;
  const overhead = w <= 660 ? 269 : h <= 715 ? 318 : 360;
  return Math.max(2, Math.min(10, Math.floor((h - overhead) / row)));
}
let resizeFrame;
window.addEventListener("resize", () => {
  cancelAnimationFrame(resizeFrame);
  resizeFrame = requestAnimationFrame(() => {
    const size = perPage();
    if (D && size !== studySize) {
      offset = Math.floor((offset * studySize) / size);
      studySize = size;
      if (page === 0) draw();
    }
  });
});
const levels = {
  weak: "Needs practice",
  learning: "Learning",
  strong: "Strong",
  all: "All reviewed",
};
const inDrill = (n) => n >= 2 && n <= 4;
const clean = (s) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f\s]/g, "")
    .toLowerCase();
const wordLevels = (filter) =>
  D.queue.filter((k) => filter === "all" || I[k][2] === filter);
function notice(message) {
  const box = $(".hint");
  box.textContent = message;
  box.classList.remove("hide");
  clearTimeout(timer);
  timer = setTimeout(() => box.classList.add("hide"), 4400);
}
function loadData(data) {
  D = data;
  I = D.index;
  P = D.plan;
  lookup = Object.keys(I).map((k) => [
    k,
    clean(han(k)),
    clean(I[k][0]),
    clean(I[k][1]),
  ]);
  O = session = checks = null;
  trail = [];
  sessions = {};
  storyPick = "";
  category = "";
  pendingChecks = false;
  prefs = { ...D.config };
  offset = 0;
  studySize = perPage();
  clearTimeout(timer);
  $(".hint").classList.add("hide");
  if (!wordLevels(level).length) level = "all";
  go(page);
}
function go(n) {
  if (!D) return;

  if ($("#draft")) draft = $("#draft").value;
  page = Number(n);
  if (page !== 1) waitingWord = "";
  if (page !== 6) pendingChecks = false;
  if (page === 1 && !O && lookup.length) {
    word(D.queue[0] || lookup[0][0]);
    return;
  }
  if (page === 6 && !checks && Object.keys(D.counts).length) {
    category = Object.keys(D.counts).sort(
      (a, b) => Number(b.includes("Missing")) - Number(a.includes("Missing")),
    )[0];
    requestChecks(category, 0);
    return;
  }
  if (inDrill(page)) {
    lastPractice = page;
    session = sessions[page];
    if (!session) start();
  }
  draw();
  body.scrollTop = 0;
  $("#attempt")?.scrollIntoView({ block: "nearest" });
}
// Each view returns [main content, bottom actions, layout class].
function draw() {
  const active = document.activeElement;
  const restore = active?.dataset?.act,
    val = active?.dataset?.val;
  $("nav").innerHTML = [
    [0, "Study"],
    [1, "Word map"],
    [lastPractice, "Practice"],
    [5, "Reading"],
    [8, "Stats"],
  ]
    .map(([i, label]) => navBtn(i, label, page === i))
    .join("");
  const [html, actions, layout] = [
    study,
    wordView,
    drill,
    drill,
    drill,
    reading,
    maintenance,
    settings,
    stats,
  ][page]();
  body.innerHTML = `<div class="page ${layout || ""}">${html}<div id="error" class="error" role="alert" hidden></div></div>`;
  $("footer").innerHTML = actions;
  const same =
    restore &&
    [...document.querySelectorAll("[data-act]")].find(
      (b) => b.dataset.act === restore && b.dataset.val === val && !b.disabled,
    );
  const target = $("#attempt") || $("[data-act=next]") || same;
  if (target) target.focus({ preventScroll: true });
  else if (active !== document.body) body.focus({ preventScroll: true });
}
const empty = (heading, text, action) =>
  `<h1>${e(heading)}</h1><p class="pad">${e(text)}</p><div class="pad">${action}</div>`;
const tools = () => navBtn(6, "Card checks", page === 6, "quiet");
const settingsButton = () =>
  navBtn(7, svg("settings") + "Settings", page === 7, "quiet");
const refresh = () => icon("refresh", "refresh", "Refresh collection");
function pager(act, n, size, total) {
  const max = Math.ceil(total / size);
  return `<div class="bar pager"><span class="muted">${count(n * size + 1)}–${count(Math.min(total, (n + 1) * size))} of ${count(total)}</span>${icon(act, "left", "Previous page", n - 1, "", n <= 0)}${icon(act, "right", "Next page", n + 1, "", n + 1 >= max)}</div>`;
}
function study() {
  const keys = wordLevels(level);
  const continuing =
    sessions[2] &&
    sessions[2].i < sessions[2].items.length &&
    (sessions[2].i || sessions[2].text || sessions[2].answer);
  const studyBtn = P.weak.length
    ? btn(
        "practice",
        continuing
          ? "Resume recall"
          : wordLevels("weak").length
            ? "Practice weak words"
            : "Practice recall",
        "",
        "primary",
      )
    : "";
  const actions = footer(tools(), studyBtn, settingsButton());
  if (!D.queue.length)
    return [
      empty(
        "Chinese",
        "Review a word in your Chinese deck, then refresh to see your study list.",
        btn("refresh", "Refresh"),
      ),
      actions,
      "study",
    ];
  const opts = Object.entries(levels)
    .map(([value, name]) => {
      const n = wordLevels(value).length;
      return `<option value="${value}" ${value === level ? "selected" : ""} ${!n ? "disabled" : ""}>${name} (${count(n)})</option>`;
    })
    .join("");
  const rows = keys
    .slice(offset * studySize, (offset + 1) * studySize)
    .map((k) => {
      const [py, en, l, reviews, again] = I[k];
      return `<tr class="live" data-key="${e(k)}"><td>${term(k)}<small>${e(py)}</small></td><td>${e(py)}</td><td>${e(en)}</td><td class="num">${reviews}</td><td class="num ${again ? "wrong" : ""}">${again}</td></tr>`;
    })
    .join("");
  return [
    `<div class="split title"><div><h1>Chinese</h1><p class="sub">${count(D.trend.at(-1)[1])} reviews today · ${count(D.queue.length)} words studied</p></div><div class="tools"><select id="level" aria-label="Filter words by level">${opts}</select>${refresh()}</div></div>
 <table class="table" aria-label="${levels[level]}"><thead><tr><th>Word</th><th>Pinyin</th><th>Meaning</th><th class="num">Reviews</th><th class="num">Again</th></tr></thead><tbody>${rows}</tbody></table>
 <div class="footnote"><span class="muted">Last ${D.config.days} days</span>${pager("list", offset, studySize, keys.length)}</div>`,
    actions,
    "study",
  ];
}
function stats() {
  const sum = D.ratings.reduce((a, b) => a + b, 0),
    recall = sum ? Math.round(100 * (1 - D.ratings[0] / sum)) + "%" : "—",
    peak = Math.max(1, ...D.trend.map((x) => x[1]));
  return [
    `<div class="split title"><h1>Review history</h1><div class="bar"><span class="muted">Last ${D.config.days} days</span>${refresh()}</div></div>
 <p><b>${count(sum)}</b> reviews · <b>${recall}</b> recall · <b>${D.trend.filter((x) => x[1]).length}</b> days studied</p>
 <div class="chart" role="img" aria-label="Daily reviews, up to ${peak} in a day">${D.trend.map(([d, n]) => `<i class="${n ? "" : "empty"}" style="height:${Math.max(1, (n / peak) * 100)}%" title="${d} · ${n} reviews"></i>`).join("")}</div>
 <div class="split muted"><span>${D.trend[0][0]}</span><span>${D.trend.at(-1)[1]} today</span></div>
 <div class="section"><h2>Answers</h2><table class="table"><thead><tr>${marks
   .slice(1)
   .map((x) => "<th>" + x + "</th>")
   .join(
     "",
   )}</tr></thead><tbody><tr>${D.ratings.map((n) => "<td>" + count(n) + "</td>").join("")}</tr></tbody></table></div>
 <div class="section"><h2>Words studied</h2><div class="bar wide-gap">${["weak", "learning", "strong"].map((k) => btn("filter", levels[k] + " (" + count(wordLevels(k).length) + ")", k, "link")).join("")}</div></div>
 <details class="pad"><summary>How are these calculated?</summary><p>Recall counts Hard, Good and Easy as remembered. The word list combines active cards with the same headword and reading. Recent Again ratings and repeated misses raise a word’s priority. Hard has less weight. Practice in this window leaves your Anki schedule unchanged.</p></details>
 <details><summary>Daily review counts</summary>${D.trend
   .slice()
   .reverse()
   .map(
     ([d, n]) =>
       `<div class="row split"><span>${d}</span><span>${count(n)}</span></div>`,
   )
   .join("")}</details>`,
    footer(tools(), btn("go", "Back to study", 0), settingsButton()),
    "narrow",
  ];
}
function word(k) {
  if (!I[k]) return notice("No matching word in this collection.");
  if (page !== 1) {
    wordOrigin = page;
    returnTop = body.scrollTop;
    trail = [];
    O = null;
  }
  waitingWord = k;
  cmd("word", { k });
}
function showWord(o) {
  if (waitingWord !== o.key) return;
  waitingWord = "";
  if (O && O.key !== o.key) trail.push(O.key);
  O = o;
  feedback = "";
  draft = "";
  go(1);
  body.focus({ preventScroll: true });
}
function search() {
  const q = clean($("#query").value),
    results = $("#matches");
  if (!q) {
    results.innerHTML = "";
    return;
  }
  const buckets = [[], [], []];
  for (const [k, h, p, g] of lookup) {
    const rank = [h, p, g].reduce(
      (r, s) =>
        Math.min(r, s === q ? 0 : s.startsWith(q) ? 1 : s.includes(q) ? 2 : 3),
      3,
    );
    if (rank < 3 && buckets[rank].length < 25) buckets[rank].push(k);
  }
  results.innerHTML =
    buckets
      .flat()
      .slice(0, 25)
      .map(
        (k) =>
          `<button class="item" data-act="word" data-val="${e(k)}"><span class="z" lang="zh-CN">${e(han(k))}</span>${e(I[k][0])}<small>${e(I[k][1])}</small></button>`,
      )
      .join("") || "<p>No matches. Try another spelling.</p>";
}
function graph(links) {
  const group = links.slice(0, 8);
  let edges = "",
    nodes = "";
  group.forEach(([k, t], i) => {
    const a = (2 * Math.PI * i) / group.length;
    const x = 50 + 34 * Math.sin(a),
      y = 50 - 38 * Math.cos(a);
    edges += `<line x1="50" y1="50" x2="${x}" y2="${y}" vector-effect="non-scaling-stroke" ${t === "Shared character" ? 'stroke-dasharray="4 4"' : ""}/>`;
    nodes += `<button class="node ${I[k][2]}" lang="zh-CN" aria-label="${e(han(k) + " · " + t + " · " + I[k][2])}" title="${e(t + " · " + I[k][0] + " · " + I[k][1])}" data-act="word" data-val="${e(k)}" style="left:${x}%;top:${y}%">${e(han(k))}</button>`;
  });
  return `<div class="net"><svg aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none">${edges}</svg>${nodes}<span class="node home" style="left:50%;top:50%" lang="zh-CN">${e(O.w)}</span></div><div class="bar legend"><span class="weak">Weak</span><span class="learning">Learning</span><span class="strong">Strong</span><span class="new">New</span></div><p class="sub center">Dashed lines mark shared characters.</p>${links.length > 8 ? btn("view", "View all " + links.length + " words", "list", "link pad") : ""}`;
}
function example(zh, tr, token, sound = false) {
  if (!zh) return "";
  return `<div class="example"><div class="z" lang="zh-CN">${
    token
      ? zh
          .split(token)
          .map(e)
          .join("<mark>" + e(token) + "</mark>")
      : e(zh)
  }${sound ? play("sent") : ""}</div><small>${e(tr)}</small></div>`;
}
function connections(links) {
  const groups = new Map();
  for (const [k, type, usage] of links) {
    if (!groups.has(type)) groups.set(type, []);
    groups
      .get(type)
      .push(
        `<button class="item related" data-act="word" data-val="${e(k)}" title="${e(I[k][2])}"><span class="z" lang="zh-CN">${e(han(k))}</span><span>${e(I[k][0])}${type === "Often paired" ? " · " + e(usage) : ""}<small>${e(I[k][1])}</small></span></button>`,
      );
  }
  return [...groups]
    .map(
      ([type, rows]) =>
        `<div class="relation"><h3>${e(type)}</h3>${rows.join("")}</div>`,
    )
    .join("");
}
function wordView() {
  if (!O)
    return [
      empty(
        "Word map",
        "Add Chinese vocabulary to your deck to explore related words.",
        btn("refresh", "Refresh"),
      ),
      footer("", btn("go", "Study", 0)),
      "narrow",
    ];
  const links = O.links.filter(([k]) => I[k]);
  const examples = O.eg.filter((r) => r[0] !== O.zh).slice(0, 4);
  return [
    `<div class="bar"><div class="search">${svg("search")}<input type="search" id="query" placeholder="Search ${count(lookup.length)} words by Hanzi, pinyin or English" aria-label="Search vocabulary" autocomplete="off"><div id="matches"></div></div></div>
 <div class="columns"><article class="column"><div class="entry"><h1 class="han" lang="zh-CN">${e(O.w)}</h1><span class="pron">${e(O.py)}</span>${O.audio ? play() : ""}</div><p class="gloss">${e(O.en)}</p>
 ${O.examples.map((f, i) => `<section class="section"><div class="split"><h2 class="pair" lang="zh-CN">${e(f.Pair)}</h2>${btn("compare", "Practice this pair", i, "link")}</div><p>${e(f.Reason)}</p></section>`).join("")}
 ${O.zh || examples.length ? `<section class="section"><h2>Examples</h2>${example(O.zh, O.tr, O.w, !!O.sent)}${examples.map(([zh, tr, k, t, peer, credit]) => example(zh, tr, t) + (credit ? "<small>" + e(credit) + "</small>" : "")).join("")}</section>` : ""}
 ${O.parts.length ? `<details class="section"><summary>Characters</summary>${O.parts.map(([c, r, parts, def]) => `<div class="row part"><span class="z">${e(c)}</span><div class="stretch">${e(def)}<div class="muted">Radical ${e(r)}　${parts.map(([x, d]) => `<span title="${e(d)}">${e(x)}</span>`).join(" + ")}</div></div></div>`).join("")}</details>` : ""}
 <details><summary>Review history · ${O.total} reviews</summary><p>${O.again} Again in ${D.config.days} days</p>
 ${Object.entries(O.modes)
   .map(([m, [n, a]]) => `<div>${e(m)} · ${n} reviews · ${a} Again</div>`)
   .join("")}
 ${O.events.map(([d, r, m]) => `<div class="row">${e(d)} · ${e(m)} · ${marks[r]}</div>`).join("") || "No ratings yet."}</details>
 ${D.config.local_model ? `<div class="section"><label for="draft">Sentence tutor</label><textarea id="draft" placeholder="Write a sentence or leave blank for a usage tip">${e(draft)}</textarea>${btn("tutor", "Ask local model")}<p class="pad" id="reply" aria-live="polite">${e(feedback)}</p></div>` : ""}</article>
 <aside class="side"><div class="split"><h2>Related words</h2>${links.length ? `<div class="segment">${toggle("view", "List", "list", mapStyle === "list")}${toggle("view", "Map", "map", mapStyle === "map")}</div>` : ""}</div><div id="related">${!links.length ? '<p class="sub">No connections yet.</p>' : mapStyle === "list" ? connections(links) : graph(links)}</div></aside></div>`,
    footer(btn("back", "Back"), btn("browse", "Browse notes", O.key), ""),
    "words",
  ];
}

// Each type of exercise keeps an independent, in-memory session.
const patterns = [
  "把",
  "过",
  "得",
  "一边",
  "只要",
  "虽然",
  "才",
  "无论",
  "不管",
  "又",
  "还是",
  "刚",
  "不过",
  "可是",
];
function start(items, set = "daily") {
  const kind = page === 2 ? "weak" : page === 3 ? mode : "grammar";
  session = sessions[page] = {
    kind,
    page,
    items: items || P[kind],
    base: items || P[kind],
    i: 0,
    miss: [],
    answer: null,
    text: "",
    set,
  };
}
function resetDrill() {
  const { base, set } = session;
  start(base, set);
  draw();
  body.scrollTop = 0;
  $("#attempt")?.scrollIntoView({ block: "nearest" });
}
function drill() {
  const { items, i, miss, kind, answer, set } = session,
    typed = kind !== "grammar",
    item = items[i],
    sentence = kind === "sentence",
    done = answer !== null;
  const modes =
    page === 4
      ? [
          ["daily", "Daily set"],
          ["patterns", "Grammar patterns"],
          ["all", "All " + D.bank.length + " pairs"],
          ...(set === "pair" ? [["pair", "Selected pair"]] : []),
        ]
      : [
          ["word", "Words"],
          ["sentence", "Sentences"],
        ];
  const tabs = `<div class="split"><div class="segment">${[2, 3, 4].map((i) => navBtn(i, ["Recall", "Listening", "Word choice"][i - 2], page === i, "")).join("")}</div>
 ${page === 2 ? "<small>Practice does not affect your schedule.</small>" : `<select aria-label="Exercise set" id="mode">${modes.map(([k, t]) => `<option value="${k}" ${k === (page === 3 ? mode : set) ? "selected" : ""}>${e(t)}</option>`).join("")}</select>`}</div>`;
  const leave =
    set === "pair" && O
      ? btn("go", "Back to word", 1, "quiet")
      : btn("go", "Study", 0, "quiet");
  if (!items.length)
    return [
      tabs +
        '<div class="exercise">' +
        empty(
          "No exercises yet",
          page === 3
            ? "Review words with recordings to start listening practice."
            : "Review some cards in your Chinese deck first.",
          btn("refresh", "Refresh"),
        ) +
        "</div>",
      footer(leave),
      "trainer",
    ];
  if (i >= items.length)
    return [
      tabs +
        `<div class="exercise"><h1>${items.length - miss.length} of ${items.length} correct</h1>
 ${miss.length ? `<p class="pad">Review these again</p><div class="bar center pad">${miss.map((item) => (typed ? term(item) : e(item.Pair))).join(" ")}</div>` : ""}</div>`,
      footer(
        leave,
        (miss.length ? btn("retry", "Retry mistakes", "", "primary") : "") +
          btn("restart", "Practice again"),
      ),
      "trainer",
    ];
  const w = typed ? D.drills[item] : null;
  const prompt = typed
    ? page === 2
      ? `<p class="prompt">Type the word in simplified Chinese.</p><h1>${e(w.en)}</h1>`
      : `<p class="prompt">Type the ${kind} you hear. Spaces and punctuation are optional.</p><button data-act="play" data-val="${sentence ? "sent" : "audio"}">${svg("sound")} Play ${kind}</button>`
    : `<p class="prompt">Choose the word for the first gap. The other goes in the second.</p><div lang="zh-CN" class="z q">${e(item.Q1)}<br>${e(item.Q2)}</div>`;
  const input = typed
    ? `<input id="attempt" class="z" type="text" lang="zh-CN" aria-label="Your answer in Chinese" autocomplete="off" value="${e(session.text)}" placeholder="Your answer"><p id="validation" class="error" role="alert" hidden></p>`
    : `<div class="choices center">${item.Pair.split("/")
        .map((s) => btn("answer", s.trim(), s.trim(), "z"))
        .join("")}</div>`;
  const response = done
    ? `<div class="feedback" role="status"><b class="${answer.ok ? "right" : answer.text ? "wrong" : ""}">${answer.ok ? "Correct" : answer.text ? "Incorrect" : "Answer"}</b>${answer.text && !answer.ok ? " · You entered " + e(answer.text) : ""}
 ${
   typed
     ? `<div class="bar pad">${term(item)} ${e(w.py)} · ${e(w.en)} ${w.audio ? play() : ""}</div>${example(w.zh, w.tr, w.w, !!w.sent)}`
     : example(item.A1, item.V1, item.key1) +
       `<small>${e(item.note1)}</small>` +
       example(item.A2, item.V2, item.key2) +
       `<small>${e(item.note2)}</small><p class="why">${e(item.Reason)}</p>`
 }</div>`
    : "";
  const actions = done
    ? btn("next", i + 1 === items.length ? "Finish" : "Next", "", "primary")
    : typed
      ? btn("skip", "Show answer") + btn("answer", "Check", "", "primary")
      : "";
  return [
    tabs +
      `<div class="exercise"><div class="step" aria-hidden="true">${items.map((_, j) => `<i class="${j === i ? "now" : j < i ? "past" : ""}"></i>`).join("")}</div><p class="muted progress">${i + 1} of ${items.length} · ${i + (done ? 1 : 0) - miss.length} correct</p><hr>${done ? response : prompt + input}</div>`,
    footer(leave, actions, btn("restart", "Restart", "", "quiet")),
    "trainer",
  ];
}
function answer(v, skip) {
  const s = session,
    k = s.items[s.i],
    w = D.drills[k];
  if (s.answer || k === undefined) return;
  const norm = (t) =>
    t
      .normalize("NFKC")
      .replace(/[\s\p{P}]/gu, "")
      .toLowerCase();
  const text = skip ? "" : ($("#attempt")?.value ?? v).trim();
  if (!text && !skip) {
    const validation = $("#validation");
    validation.textContent = "Enter a word or choose Show answer.";
    validation.hidden = false;
    $("#attempt").focus();
    validation.scrollIntoView({ block: "nearest" });
    return;
  }
  const target =
    s.kind === "grammar" ? k.key1 : s.kind === "sentence" ? w.zh : w.w;
  s.answer = { text, ok: !!text && norm(text) === norm(target) };
  if (!s.answer.ok) s.miss.push(k);
  draw();
  body.scrollTop = 0;
  $("#attempt")?.scrollIntoView({ block: "nearest" });
}
function reading() {
  const s = P.story;
  return [
    `<article><div class="split title"><h1>${e(s.title)}</h1><div class="bar"><button data-act="read">${svg("sound")} Listen</button>${toggle("pin", "Pinyin", "", pin)}${toggle("en", "English", "", en)}</div></div>
 ${s.lines.map(([zh, tr, py]) => `<div class="line"><p class="z" lang="zh-CN">${e(zh)}</p>${pin ? '<p class="pinyin">' + e(py) + "</p>" : ""}${en ? '<p class="translation">' + e(tr) + "</p>" : ""}</div>`).join("")}
 <section class="section"><p class="z" lang="zh-CN">${e(s.q)}</p><div class="bar choices">${s.choices.map((v) => toggle("pick", v, v, storyPick === v)).join("")}</div>
 ${storyPick ? `<p role="status" class="sub ${storyPick === s.correct ? "right" : "wrong"}">${storyPick === s.correct ? "Correct." : "Try another answer."}</p>` : ""}</section>
 ${s.keys.length ? `<section class="section"><h3>Words in this story</h3><div class="bar vocab">${s.keys.map(term).join("")}</div></section>` : ""}
 <div class="split pad"><span class="muted">${e(s.source)}</span>${D.config.local_model ? btn("ai", "Generate locally") : ""}</div>
 <details><summary>What gets saved?</summary><p>Save up to ${D.config.daily_limit} cards once a day to Chinese Assistant → Daily practice. The story comes first, followed by listening, word choice and recall as space permits. Sync Anki on both devices to study on your phone.</p></details></article>`,
    footer(
      btn("story", "Another story"),
      btn("publish", "Save daily cards"),
      settingsButton(),
    ),
    "narrow reader",
  ];
}
function requestChecks(key, n) {
  pendingChecks = true;
  cmd("checks", { category: key, page: n });
}
function maintenance() {
  const back = btn("go", "Study", 0, "quiet");
  if (!checks || !category)
    return [
      empty(
        "No fields flagged",
        "Refresh after editing your cards to check again.",
        btn("refresh", "Refresh"),
      ),
      footer(back, "", settingsButton()),
      "narrow",
    ];
  const { items, total, page: n } = checks;
  return [
    `<div class="split title"><h1>Card checks</h1><div class="tools"><select id="filter" aria-label="Issue type">${Object.entries(
      D.counts,
    )
      .map(
        ([k, v]) =>
          `<option ${category === k ? "selected" : ""} value="${e(k)}">${e(k)} (${count(v)})</option>`,
      )
      .join("")}</select>${refresh()}</div></div>
 <p class="muted">Empty fields can be optional. A missing file is media referenced by a note.</p>
 <div class="pad">${items.map(([i, o]) => `<div class="row"><span class="z" lang="zh-CN">${e(o.w)}</span><div class="stretch">${e(o.field)}<div class="muted">${e(o.model)}</div></div>${o.donor ? btn("fill", "Copy matching media", i) : ""}${btn("note", "Open note", i)}</div>`).join("")}</div>`,
    footer(back, pager("checks", n, 12, total), settingsButton()),
    "checks",
  ];
}
function settings() {
  const c = prefs;
  const box = (k, n) =>
    `<label><input id="${k}" type="checkbox" ${c[k] ? "checked" : ""}>${n}</label>`;
  const select = (k, n, values) =>
    `<label>${n}<select id="${k}">${values.map((v) => `<option ${v === c[k] ? "selected" : ""}>${v}</option>`).join("")}</select></label>`;
  return [
    `<h1>Settings</h1>
 <section class="setting-group"><h2>Practice</h2>
 ${select("days", "Review window in days", [7, 14, 30, 60, 90])}
 ${select("session_size", "Items per exercise", [5, 10, 15, 20, 25])}
 ${select("daily_limit", "Daily card limit", [1, 2, 3, 4, 5])}
 ${box("auto_daily", "Add daily cards automatically after studying Chinese")}</section>
 <section class="section"><h2>Collection</h2>
 ${box("automatic", "Refresh after a study session or sync")}
 ${box("refresh_links", "Update reviewed words on existing Chinese cards")}
 <p class="sub">${D.context ? "Your profile keeps a backup of the original connections." : "No compatible connections file found."}</p></section>
 <section class="section"><h2>Local tutor</h2><label for="local_model">Ollama model (optional)</label>
 <input type="text" id="local_model" placeholder="Leave empty to disable" value="${e(c.local_model)}">
 <p class="sub">Use an installed offline model. On request, your words and sentence go to localhost for story drafts or feedback. Check generated content before saving.</p></section>
 <details class="pad"><summary>About</summary><p>Chinese Learning Assistant 1.1 · Character data from Make Me a Hanzi (LGPL).</p></details>`,
    footer(
      tools(),
      btn("settings", "Save settings", "", "primary"),
      btn("cancel", "Cancel"),
    ),
    "narrow settings",
  ];
}
function receive(type, v) {
  if (type === "data") {
    const saving = $("[data-act=settings]")?.disabled;
    loadData(v);
    if (saving) notice("Settings saved.");
  }
  if (type === "word") showWord(v);
  if (type === "checks" && pendingChecks) {
    pendingChecks = false;
    checks = v;
    category = v.category;
    go(6);
  }
  if (type === "story") {
    P.story = v;
    storyPick = "";
    if (page === 5) {
      draw();
      body.scrollTop = 0;
    } else notice("Your story is ready.");
  }
  if (type === "reply" && O?.key === v.k) {
    feedback = v.text;
    if ($("#reply")) $("#reply").textContent = feedback;
  }
  if (type === "notice") notice(v);
  if (type === "error") {
    clearTimeout(timer);
    $(".hint").classList.add("hide");
    for (const button of document.querySelectorAll(
      "[data-act=refresh],[data-act=settings]",
    ))
      button.disabled = false;
    if (!D)
      body.innerHTML =
        '<div class="page narrow">' +
        empty("Could not read this collection", v, btn("refresh", "Retry")) +
        "</div>";
    else if ($("#error")) {
      const error = $("#error");
      error.textContent = v;
      error.hidden = false;
      error.scrollIntoView({ block: "nearest" });
    } else notice(v);
  }
}
document.addEventListener("click", (event) => {
  if (!event.target.closest(".search") && $("#matches"))
    $("#matches").innerHTML = "";
  const b = event.target.closest("[data-act]"),
    row = event.target.closest("tr[data-key]");
  if (!b) {
    if (row) word(row.dataset.key);
    return;
  }
  const { act: a, val: v } = b.dataset;
  if ($("#error")) $("#error").hidden = true;
  if (a === "go") go(v);
  if (a === "practice") {
    if (sessions[2] && sessions[2].i >= sessions[2].items.length)
      delete sessions[2];
    go(2);
  }
  if (a === "list") {
    offset = +v;
    draw();
    body.scrollTop = 0;
  }
  if (a === "filter") {
    if (wordLevels(v).length) {
      level = v;
      offset = 0;
      go(0);
    } else notice("No words at this level yet.");
  }
  if (a === "refresh") {
    b.disabled = true;
    notice("Reading your collection…");
    cmd("refresh");
  }
  if (a === "word") word(v);
  if (a === "back") {
    if (trail.length) {
      const k = trail.pop();
      O = null;
      word(k);
    } else {
      go(wordOrigin);
      body.scrollTop = returnTop;
    }
  }
  if (a === "view") {
    mapStyle = v;
    const links = O.links.filter(([k]) => I[k]);
    $("#related").innerHTML =
      mapStyle === "map" ? graph(links) : connections(links);
    for (const t of document.querySelectorAll(".segment [data-act=view]"))
      t.setAttribute("aria-pressed", String(t.dataset.val === v));
  }
  if (a === "browse") cmd(a, { k: v });
  if (a === "note" || a === "fill") cmd(a, { i: +v });
  if (a === "checks") requestChecks(category, +v);
  if (a === "compare") {
    page = 4;
    start([O.examples[+v]], "pair");
    go(4);
  }
  if (a === "play")
    cmd(a, { k: page === 1 ? O.key : session.items[session.i], field: v });
  if (a === "answer" || a === "skip") answer(v, a === "skip");
  if (a === "next") {
    session.i++;
    session.answer = null;
    session.text = "";
    draw();
    body.scrollTop = 0;
    $("#attempt")?.scrollIntoView({ block: "nearest" });
  }
  if (a === "restart") resetDrill();
  if (a === "retry") {
    session.items = session.miss;
    session.i = 0;
    session.miss = [];
    session.text = "";
    session.answer = null;
    draw();
    body.scrollTop = 0;
  }
  if (a === "pin" || a === "en" || a === "pick") {
    if (a === "pin") pin = !pin;
    if (a === "en") en = !en;
    if (a === "pick") storyPick = v;
    draw();
  }
  if (["read", "story", "publish", "ai"].includes(a)) {
    if (a === "publish") notice("Saving practice…");
    if (a === "ai") notice("Generating locally…");
    cmd(a);
  }
  if (a === "tutor") {
    draft = $("#draft").value;
    $("#reply").textContent = "Checking…";
    cmd(a, { k: O.key, draft });
  }
  if (a === "cancel") {
    prefs = { ...D.config };
    go(0);
  }
  if (a === "settings") {
    b.disabled = true;
    cmd(a, { cfg: prefs });
  }
});
document.addEventListener("input", (event) => {
  const f = event.target;
  if (f.id === "query") search();
  if (f.id === "attempt") {
    $("#validation").hidden = true;
    session.text = f.value;
  }
  if (f.id === "draft") draft = f.value;
  if (page === 7 && Object.hasOwn(prefs, f.id))
    prefs[f.id] =
      f.type === "checkbox"
        ? f.checked
        : f.id === "local_model"
          ? f.value.trim()
          : +f.value;
});
document.addEventListener("change", (event) => {
  const f = event.target;
  if (f.id === "filter") requestChecks(f.value, 0);
  if (f.id === "level") {
    level = f.value;
    offset = 0;
    draw();
    $("#level").focus();
  }
  if (f.id === "mode") {
    if (page === 3) {
      mode = f.value;
      start();
    } else if (f.value === "all") start(D.bank, "all");
    else if (f.value === "patterns")
      start(
        D.bank.filter((x) => patterns.includes(x.Pair.split("/")[0].trim())),
        "patterns",
      );
    else start();
    draw();
  }
});
document.addEventListener("keydown", (ev) => {
  if (ev.isComposing || ev.repeat) return;
  if (ev.key === "Escape" && $("#matches")?.childElementCount) {
    ev.preventDefault();
    $("#matches").innerHTML = "";
    $("#query").focus();
    return;
  }
  if (ev.key !== "Enter") return;
  if (ev.target.id === "query") {
    $("#matches button")?.click();
    ev.preventDefault();
  } else if (ev.target.id === "attempt") {
    ev.preventDefault();
    answer("", false);
  }
});
