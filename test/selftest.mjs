/**
 * Builds suites/selftest.blood, serves its page and checks what bloodtest reports: every test passes except
 * those titled "[fails]", which must fail and say why.
 *
 *   node test/selftest.mjs <browser> [<browser> …]
 *
 * A browser is the path of Chromium or Blood Browser. Needs Node 20 or newer, and `blood` and Clang on PATH.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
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
};

const page = readFileSync(join(root, "test/page.html"), "utf8");
const server = createServer((req, res) => {
  const json = (status, body) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(body)); };
  if (req.url === "/api/orders" && req.method === "POST") {
    let text = "";
    req.setEncoding("utf8").on("data", (chunk) => { text += chunk; }).on("end", () => json(201, { order: JSON.parse(text), header: req.headers["x-run-id"] ?? null }));
  } else if (req.url === "/api/rate") json(200, { rate: 99 });
  else {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(req.url === "/statement" ? "<!DOCTYPE html><title>Statement</title><p>Nothing here yet</p>" : page);
  }
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const url = `http://127.0.0.1:${server.address().port}`;

const scratch = mkdtempSync(join(tmpdir(), "bloodtest-"));
try {
  const program = join(scratch, "selftest");
  execFileSync("blood", ["build", "suites.selftest.main", "--dev", "-o", program], { cwd: root, stdio: ["ignore", "ignore", "inherit"] });
  for (const browser of browsers) {
    const path = join(scratch, "report.json");
    rmSync(path, { force: true });
    const started = performance.now();
    const log = await new Promise((done, fail) => {
      let text = "";
      const child = spawn(program, ["--browser", browser, "--base-url", url, "--report", path, "--action-timeout", "2000", "--expect-timeout", "1000"], {
        env: { ...process.env, BLOODTEST_HEADERS: JSON.stringify({ "x-run-id": "run-7" }) }, stdio: ["ignore", "ignore", "pipe"],
      });
      child.stderr.setEncoding("utf8").on("data", (chunk) => { text += chunk; });
      child.on("error", fail).on("close", () => done(text));
    });
    const took = Math.round(performance.now() - started);
    const specs = JSON.parse(readFileSync(path, "utf8")).suites.flatMap((suite) => suite.specs);
    assert.equal(specs.length, 18, log);
    for (const spec of specs) {
      const result = spec.tests[0].results.at(-1);
      const wanted = spec.title in FAILURES ? "failed" : spec.title === "is not written yet" ? "skipped" : "passed";
      assert.equal(result.status, wanted, `${spec.title}\n${log}`);
      if (wanted === "failed") assert.match(JSON.stringify(result).replaceAll('\\"', '"'), FAILURES[spec.title]);
    }
    console.log(`ok: ${specs.length} tests as they should be in ${took} ms (${browser})`);
  }
} finally {
  server.closeAllConnections();
  server.close();
  rmSync(scratch, { recursive: true, force: true });
}
