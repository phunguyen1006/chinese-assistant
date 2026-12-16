const { chromium } = require("playwright-core"),
  fs = require("fs"),
  assert = require("node:assert/strict");
const data = JSON.parse(fs.readFileSync(process.argv[2]));
const folder = "test-results";
fs.mkdirSync(folder, { recursive: true });
(async () => {
  const b = await chromium.launch({
    executablePath: "/usr/bin/google-chrome",
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
  try {
    const p = await b.newPage({ viewport: { width: 1100, height: 688 } });
    p.setDefaultTimeout(2000);
    let errors = [];
    p.on("pageerror", (e) => {
      console.error(e);
      errors.push(e.message);
    });
    await p.setContent(
      "<style>" +
        fs.readFileSync("addon/ui.css", "utf8") +
        '</style><nav></nav><main></main><div class="hint hide" role="status"></div>',
    );
    await p.evaluate((d) => {
      window.test = d;
      window.cmds = [];
      window.pycmd = (m) => {
        const x = JSON.parse(m.slice(4));
        cmds.push(x);
        if (x.cmd === "word") claReceive("word", test.words[x.k]);
        if (x.cmd === "checks") claReceive("checks", test.checks);
      };
    }, data);
    await p.addScriptTag({
      content:
        "(()=>{" +
        fs.readFileSync("addon/ui.js", "utf8") +
        ';window.claReceive=receive;})();claReceive("data",test.data)',
    });
    const go = (n) => p.click('[data-act="go"][data-val="' + n + '"]'),
      act = (a) => p.click('[data-act="' + a + '"]'),
      snap = (name) => p.screenshot({ path: folder + "/" + name + ".png" });
    await snap("study");
    await p.click('[data-val="安排"]');
    await snap("word");
    await p.click('[data-val="map"]');
    await snap("graph");
    await act("compare");
    await snap("pair");
    await go(2);
    await snap("recall");
    await go(5);
    await snap("reading");
    await go(8);
    await snap("stats");
    await go(7);
    await snap("settings");
    await go(6);
    await snap("checks");
    const input = (sel, value) => p.fill(sel, value);
    const change = (sel, value) => p.selectOption(sel, value);
    const verify = async (where) => {
      const checks = await p.evaluate(() => {
        const vw = window.innerWidth;
        const scrollers = [
          document.documentElement,
          document.body,
          ...document.querySelectorAll(
            "main,footer,nav,.section,.table,.net,.columns,.page",
          ),
        ];
        const out = scrollers
          .filter((x) => x.scrollWidth > x.clientWidth + 1)
          .map((x) => [x.tagName, x.className, x.scrollWidth - x.clientWidth]);
        const controls = [
          ...document.querySelectorAll("button,select,input,textarea"),
        ].filter((x) => x.offsetHeight);
        const unexpected = controls
          .filter(
            (x) =>
              x.getBoundingClientRect().left < -0.5 ||
              x.getBoundingClientRect().right > vw + 0.5 ||
              !(
                x.innerText.trim() ||
                x.getAttribute("aria-label") ||
                x.labels?.length
              ),
          )
          .map((x) => x.outerHTML.slice(0, 160));
        const overlap = [];
        const nodes = [...document.querySelectorAll(".node")];
        for (const [i, a] of nodes.entries())
          for (const b of nodes.slice(i + 1)) {
            const r = a.getBoundingClientRect(),
              s = b.getBoundingClientRect();
            if (
              Math.min(r.right, s.right) - Math.max(r.left, s.left) > 0 &&
              Math.min(r.bottom, s.bottom) - Math.max(r.top, s.top) > 0
            )
              overlap.push([a.innerText, b.innerText]);
          }
        return [...out, ...unexpected, ...overlap];
      });
      if (checks.length) {
        console.log(where, JSON.stringify(checks));
        errors.push([where, checks]);
      }
    };
    const section = (n) => p.click('nav [data-val="' + n + '"]');
    const tab = (n) => p.click('.segment [data-val="' + n + '"]');
    const command = (a, v) =>
      p.click('[data-act="' + a + '"][data-val="' + v + '"]');
    for (const [width, height, dark] of [
      [1180, 650, false],
      [1180, 810, true],
      [840, 600, true],
      [550, 400, false],
      [550, 550, true],
      [950, 650, false],
      [1366, 710, true],
    ]) {
      const id = width + "x" + height;
      await p.setViewportSize({ width, height });
      await p.evaluate(async (d) => {
        document.body.classList.toggle("dark", d);
        await new Promise((r) =>
          requestAnimationFrame(() => requestAnimationFrame(r)),
        );
      }, dark);
      await section(0);
      await verify("study" + id);
      const scroll = await p.evaluate(() => {
        const x = document.querySelector("main");
        return x.scrollHeight - x.clientHeight;
      });
      console.log("Study vertical scroll", id, scroll);
      if (scroll > 0) errors.push(["extra scroll", id, scroll]);
      if (width === 550 || width === 1180) await snap("study" + id);
      await command("word", "安排");
      await command("view", "list");
      await verify("word" + id);
      if (width === 1180) await snap("list" + id);
      await command("view", "map");
      await verify("map" + id);
      if (width === 1180) await snap("map" + id);
      await act("compare");
      await verify("compare" + id);
      await act("answer");
      await verify("answer" + id);
      await tab(3);
      await verify("listening" + id);
      await tab(2);
      await verify("recall" + id);
      if (width === 550) await snap("recall" + id);
      await section(5);
      await act("pin");
      await act("en");
      await verify("reading" + id);
      await section(8);
      await verify("stats" + id);
      await go(6);
      await verify("checks" + id);
      await go(7);
      await verify("settings" + id);
      await act("cancel");
      await p.evaluate(() => {
        claReceive("data", { ...test.data, queue: [], index: {}, counts: {} });
      });
      await verify("empty" + id);
      await section(1);
      await verify("empty words" + id);
      await section(0);
      await go(6);
      await verify("empty checks" + id);
      await p.evaluate(() => claReceive("error", "Test failure"));
      assert(await p.locator("#error").isVisible());
      await p.evaluate(() => claReceive("data", test.data));
      await section(0);
    }
    console.log("Responsive and theme tests", JSON.stringify(errors));
    await p.setViewportSize({ width: 1130, height: 670 });
    await p.evaluate(() => document.body.classList.remove("dark"));
    await section(0);
    await p.waitForSelector(".study");
    await act("practice");
    await p.press("#attempt", "Enter");
    assert(await p.locator("#validation").isVisible());
    await input("#attempt", "keep draft");
    await section(1);
    await section(2);
    assert.equal(await p.inputValue("#attempt"), "keep draft");
    await input("#attempt", data.data.drills[data.data.plan.weak[0]].w);
    await p.press("#attempt", "Enter");
    assert.equal(await p.locator(".feedback b").innerText(), "Correct");
    await p.keyboard.press("Enter");
    for (let i = 1; i < data.data.plan.weak.length; i++) {
      await act("skip");
      await act("next");
    }
    await act("retry");
    assert((await p.locator(".progress").innerText()).includes("of 9"));
    await tab(3);
    await act("play");
    await change("#mode", "sentence");
    await act("play");
    assert.equal(await p.evaluate(() => cmds.at(-1).field), "sent");
    await input(
      "#attempt",
      data.data.drills[data.data.plan.sentence[0]].zh.replace(/[。\s]/g, ""),
    );
    await p.press("#attempt", "Enter");
    assert.equal(await p.locator(".feedback b").innerText(), "Correct");
    await tab(4);
    await change("#mode", "patterns");
    await act("answer");
    await act("next");
    await change("#mode", "all");
    assert((await p.locator(".progress").innerText()).includes("of 40"));
    await section(1);
    await input("#query", "anpai");
    await p.press("#query", "Enter");
    assert.equal(await p.locator(".han").innerText(), "安排");
    await command("view", "list");
    await p.click('.related[data-val="准备"]');
    await act("back");
    assert.equal(await p.locator(".han").innerText(), "安排");
    await act("play");
    await act("browse");
    assert.equal(await p.evaluate(() => cmds.at(-1).cmd), "browse");
    await act("compare");
    await act("answer");
    await act("next");
    await section(5);
    await act("pick");
    await act("read");
    await act("publish");
    await section(0);
    await change("#level", "all");
    await p.click(".pager button:last-child");
    await p.click(".pager button:first-of-type");
    await go(7);
    await change("#days", "14");
    await act("settings");
    assert.equal(await p.evaluate(() => cmds.at(-1).cfg.days), 14);
    await p.evaluate(() => {
      claReceive("data", { ...test.data, queue: [], index: {}, counts: {} });
    });
    await verify("empty");
    await section(1);
    await verify("empty word map");
    await section(0);
    await go(6);
    await verify("empty checks");
    await p.evaluate(() => claReceive("error", "Test failure"));
    assert(await p.locator("#error").isVisible());
    await p.evaluate(() => {
      claReceive("data", test.data);
    });
    await section(0);
    await p.locator("button.term").first().hover();
    await p.keyboard.press("Tab");
    console.log("Core interactions passed");
    assert.deepEqual(errors, []);
    console.log("Views rendered");
  } finally {
    await b.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
