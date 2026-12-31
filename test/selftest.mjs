/**
 * Builds suites/selftest.blood and suites/tour.blood, serves what they test and checks what bloodtest reports: every test passes except
 * those titled "[fails]", which must fail and say why. Then it runs the folder of tests in test/suite with the bloodtest command (./install.sh --here builds it).
 *
 *   node test/selftest.mjs <browser> [<browser> …]
 *
 * A browser is the path of Chromium or Blood Browser. Needs Node 20 or newer, and `blood` and Clang on PATH.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = join(import.meta.dirname ?? new URL(".", import.meta.url).pathname, "..");
const browsers = process.argv.slice(2);
if (!browsers.length) {
  console.error("usage: node test/selftest.mjs <path of Chromium or Blood Browser> …");
  process.exit(2);
}

/** What each test that must fail says. */
const FAILURES = {
  "[fails] an expectation that never comes true": /expect the text of heading "Payees" to be Refunds: its text differs after 1000 ms, got "Payees"/,
  "[fails] an ambiguous click": /click #payees li: it matches 2 elements/,
  "[fails] an error the page throws": /the page threw: Error: the page broke/,
  "[fails] a body that stops the program": /the test stopped its program/,
  "[fails] a broken rule comes down to the smallest case": /the smallest that does is \(700\): it is not/,
  "[fails] rules find what keeps people out": /names no language.*without words for it.*without a label.*contrast of/,
  "[fails] a picture shows what moved": /% of the points differ/,
  "[fails] what a search shows depends on which answer is last": /bo.*b/,
  "[fails] a banner covers a button at some widths": /701.*799/,
};

const page = readFileSync(join(root, "test/page.html"), "utf8");
/** Shows the time and a number in the reader's own form, waits a minute, and sends once it is online. */
const conditions = (moved) => `<!DOCTYPE html><html lang="en"><title>Conditions</title><meta name="viewport" content="width=device-width"><link rel="icon" href="data:,"><h1${moved ? ' style="margin-left:40px"' : ""}>Conditions</h1><p id="now"></p><button id="wait">Wait</button> <button id="send">Send</button><p id="waited"></p><p id="sent"></p><script>
const $ = (id) => document.getElementById(id), post = () => fetch("/api/rate").then(() => { $("sent").textContent = "sent"; }, () => { $("sent").textContent = "waiting"; });
if (navigator.language === "de-DE") $("now").textContent = new Date().toLocaleString() + " " + (1234.5).toLocaleString();
$("wait").onclick = () => setTimeout(() => { $("waited").textContent = "a minute later"; }, 60000);
$("send").onclick = post; addEventListener("online", post);
</script></html>`;
const BARRIERS = `<!DOCTYPE html><title>Barriers</title><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" width="9" height="9"><input><p style="color:#bbb">Hard to read</p>`;
/** Shows whichever answer comes last, which is not always the last one asked for. */
const SEARCH = `<!DOCTYPE html><html lang="en"><title>Search</title><link rel="icon" href="data:,"><input id="q" autofocus><p id="found"></p><script>
const q = document.getElementById("q"); q.focus();
q.oninput = async () => { document.getElementById("found").textContent = await (await fetch("/find?q=" + q.value)).json(); };
</script></html>`;
const BANNER = `<!DOCTYPE html><html lang="en"><title>Pay</title><link rel="icon" href="data:,"><style>#banner{display:none;position:fixed;inset:0;background:#fff}@media (min-width:701px) and (max-width:799px){#banner{display:block}}</style><button>Pay</button><div id="banner">Offer</div></html>`;
let soldOut = false;

const server = createServer((req, res) => {
  const json = (status, body) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(body)); };
  if (req.url === "/api/orders" && req.method === "POST") {
    let text = "";
    req.setEncoding("utf8").on("data", (chunk) => { text += chunk; }).on("end", () => json(201, { order: JSON.parse(text), header: req.headers["x-run-id"] ?? null }));
  } else if (req.url === "/api/rate") json(200, { rate: 99 });
  else if (req.url === "/seat") { json(soldOut ? 409 : 201, {}); soldOut = true; }
  else if (req.url === "/invoices/1") json(req.headers["x-person"] === "ada" ? 200 : 404, {});
  else if (req.url.startsWith("/delivery/")) json(200, { price: Number(req.url.slice(10)) >= 50 ? 0 : 5 });
  else if (req.url === "/api/orders") json(404, {});
  else if (req.url.startsWith("/split/")) json(200, { sum: Number(req.url.slice(7)) });
  else if (req.url === "/pay") {
    let text = "";
    req.setEncoding("utf8").on("data", (chunk) => { text += chunk; }).on("end", async () => {
      const charge = () => fetch(`${JSON.parse(text).bank}/charges`, { method: "POST", body: "{}" });
      let answer = await charge();
      if (!answer.ok) answer = await charge();
      json(200, await answer.json());
    });
  } else if (req.url.startsWith("/conditions") || req.url === "/barriers") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(req.url === "/barriers" ? BARRIERS : conditions(req.url.endsWith("moved")));
  }
  else {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(req.url === "/search" ? SEARCH : req.url === "/banner" ? BANNER : req.url === "/statement" ? "<!DOCTYPE html><title>Statement</title><p>Nothing here yet</p>" : page);
  }
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const url = `http://127.0.0.1:${server.address().port}`;

const scratch = mkdtempSync(join(tmpdir(), "bloodtest-"));
try {
  const build = (suite) => {
    const program = join(scratch, suite);
    execFileSync("blood", ["build", `suites.${suite}.main`, "--dev", "-o", program], { cwd: root, stdio: ["ignore", "ignore", "inherit"] });
    return program;
  };
  const run = async (program, browser, args = [], env = {}) => {
    const path = join(scratch, "report.json");
    rmSync(path, { force: true });
    soldOut = false;
    const started = performance.now();
    const log = await new Promise((done, fail) => {
      let text = "";
      const child = spawn(program, ["--browser", browser, "--base-url", url, "--report", path, "--action-timeout", "2000", "--expect-timeout", "1000", ...args], {
        env: { ...process.env, BLOODTEST_HEADERS: JSON.stringify({ "x-run-id": "run-7" }), ...env }, stdio: ["ignore", "ignore", "pipe"],
      });
      child.stderr.setEncoding("utf8").on("data", (chunk) => { text += chunk; });
      child.on("error", fail).on("close", () => done(text));
    });
    return { log, took: Math.round(performance.now() - started), specs: JSON.parse(readFileSync(path, "utf8")).suites.flatMap((suite) => suite.specs) };
  };
  const check = ({ log, took, specs }, count, what) => {
    assert.equal(specs.length, count, log);
    for (const spec of specs) {
      const result = spec.tests[0].results.at(-1);
      const wanted = spec.title in FAILURES ? "failed" : spec.title === "is not written yet" ? "skipped" : "passed";
      assert.equal(result.status, wanted, `${spec.title}\n${log}`);
      if (wanted === "failed") assert.match(JSON.stringify(result).replaceAll('\\"', '"'), FAILURES[spec.title]);
    }
    console.log(`ok: ${specs.length} tests as they should be in ${took} ms (${what})`);
  };
  const selftest = build("selftest"), tour = build("tour");
  for (const [i, browser] of browsers.entries()) {
    check(await run(selftest, browser), 18, `selftest, ${browser}`);
    // Each browser makes the pictures it is compared with first.
    const env = { PICTURES: join(scratch, `pictures-${i}`) }, evidence = join(scratch, `evidence-${i}`);
    mkdirSync(env.PICTURES);
    await run(tour, browser, ["--grep", "looks as it did"], { ...env, BLOODTEST_PICTURES: "new" });
    check(await run(tour, browser, ["--evidence", evidence], env), 19, `tour, ${browser}`);
    assert.ok(readdirSync(evidence, { recursive: true }).some((name) => name.endsWith(".png")), "the evidence has no picture of the difference");
    const report = join(scratch, "folder.json"), folder = join(root, "test/suite");
    await new Promise((done, fail) => spawn(join(root, "bin/bloodtest"), ["run", folder, "--browser", browser, "--base-url", url, "--report", report], { stdio: "ignore" }).on("error", fail).on("close", done));
    const files = JSON.parse(readFileSync(report, "utf8")).suites.map((suite) => [suite.file, suite.specs.map((spec) => spec.tests[0].results.at(-1).status)]);
    // Cancelling an order is not built, and its test says so.
    assert.deepEqual(files, [["specs/orders.spec.blood", ["passed", "failed"]], ["specs/payees.spec.blood", ["passed"]]]);
    console.log(`ok: a folder of tests (${browser})`);
  }
} finally {
  server.closeAllConnections();
  server.close();
  rmSync(scratch, { recursive: true, force: true });
}
