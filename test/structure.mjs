/**
 * Builds suites/structure.blood, serves what it tests and checks what bloodtest reports: groups, hooks, what is made once,
 * tags, steps, soft expectations, frames, retries with their reasons, quarantine, and the HTML, JUnit and Allure reports.
 *
 *   node test/structure.mjs <path of Chromium>
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createServer as createSecureServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const browser = process.argv[2];
if (!browser) { console.error("usage: node test/structure.mjs <path of Chromium>"); process.exit(2); }

const html = (body) => `<!DOCTYPE html><html lang="en"><meta charset="utf-8"><title>Shop</title><link rel="icon" href="data:,">${body}</html>`;
const CARD = html(`<form><label>Card number <input name="card-holder-ref"></label> <button>Pay</button></form><p role="status"></p><script>
document.querySelector("form").onsubmit = (e) => { e.preventDefault(); document.querySelector("[role=status]").textContent = "Paid with " + document.querySelector("input").value; };</script>`);
let state;
const reset = () => { state = { seeds: 0, logins: 0, ended: 0, unsteady: 0 }; };
reset();

const server = createServer((req, res) => {
  const send = (status, body, type = "text/plain", headers = {}) => { res.writeHead(status, { "Content-Type": type, ...headers }); res.end(body); };
  const other = `http://localhost:${server.address().port}`;
  if (req.url === "/") send(200, html(`<h1>Home</h1><p id="price">12</p>`), "text/html");
  else if (req.url === "/host") send(200, html(`<h1>Checkout</h1><iframe id="same" src="/card" style="border:8px solid #ccc;width:420px;height:120px"></iframe><iframe id="other" src="${other}/card" style="width:420px;height:120px"></iframe><div style="height:1400px"></div><iframe id="nested" src="${other}/wrap" style="width:520px;height:220px"></iframe>`), "text/html");
  else if (req.url === "/wrap") send(200, html(`<p>Wrapped</p><iframe src="http://127.0.0.1:${server.address().port}/card" style="margin:20px;width:400px;height:110px"></iframe>`), "text/html");
  else if (req.url === "/card") send(200, CARD, "text/html");
  else if (req.url === "/seed") { state.seeds += 1; send(200, "ok"); }
  else if (req.url === "/unseed") { state.seeds -= 1; send(200, "ok"); }
  else if (req.url === "/seeds") send(200, String(state.seeds));
  else if (req.url === "/ended") { state.ended += 1; send(200, "ok"); }
  else if (req.url === "/login") { state.logins += 1; send(200, "{}", "application/json", { "Set-Cookie": "session=ada; Path=/" }); }
  else if (req.url === "/logins") send(200, String(state.logins));
  else if (req.url === "/me") send(200, /session=(\w+)/.exec(req.headers.cookie ?? "")?.[1] ?? "nobody");
  else if (req.url === "/secure-address") send(200, `https://localhost:${secure.address().port}`);
  else if (req.url === "/unsteady") send(200, html(`<p id="state">loading</p><script>fetch("/api/state").then((r) => r.json()).then((s) => { document.getElementById("state").textContent = s.state; }, () => {});</script>`), "text/html");
  else if (req.url === "/api/state") { state.unsteady += 1; if (state.unsteady === 1) send(503, `{"state":"busy"}`, "application/json"); else send(200, `{"state":"ready"}`, "application/json"); }
  else send(404, "not here");
});
// On both families, so that `localhost` is answered whichever the caller tries first.
await new Promise((done) => server.listen(0, "::", done));
const url = `http://127.0.0.1:${server.address().port}`;
const scratch = mkdtempSync(join(tmpdir(), "bloodtest-"));
// A site with a leaf certificate signed by its own CA, as a staging system has (`tls.awslc` rejects CA:TRUE leaves).
writeFileSync(join(scratch, "ca.cnf"), "[req]\ndistinguished_name=dn\nx509_extensions=v3_ca\n[dn]\n[v3_ca]\nbasicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign\n");
writeFileSync(join(scratch, "leaf.ext"), "[v3_leaf]\nbasicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=serverAuth\nsubjectAltName=DNS:localhost\n");
execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", join(scratch, "ca-key.pem"), "-out", join(scratch, "ca.pem"), "-days", "2", "-subj", "/CN=Bloodtest Test CA", "-config", join(scratch, "ca.cnf")], { stdio: "ignore" });
execFileSync("openssl", ["req", "-new", "-newkey", "rsa:2048", "-nodes", "-keyout", join(scratch, "key.pem"), "-out", join(scratch, "leaf.csr"), "-subj", "/CN=localhost"], { stdio: "ignore" });
execFileSync("openssl", ["x509", "-req", "-in", join(scratch, "leaf.csr"), "-CA", join(scratch, "ca.pem"), "-CAkey", join(scratch, "ca-key.pem"), "-CAcreateserial", "-out", join(scratch, "cert.pem"), "-days", "2", "-extfile", join(scratch, "leaf.ext"), "-extensions", "v3_leaf"], { stdio: "ignore" });
const secure = createSecureServer({ key: readFileSync(join(scratch, "key.pem")), cert: readFileSync(join(scratch, "cert.pem")) }, (req, res) => {
  let text = "";
  req.setEncoding("utf8").on("data", (chunk) => { text += chunk; }).on("end", () => {
    if (req.url === "/moved") { res.writeHead(302, { Location: "/echo" }); res.end(); return; }
    if (req.method === "HEAD") { res.writeHead(204, { "x-served-by": "tls" }); res.end(); return; }
    res.writeHead(201, { "Content-Type": "application/json", "x-served-by": "tls" });
    res.end(JSON.stringify({ sent: text ? JSON.parse(text) : null, run: req.headers["x-run-id"] ?? null }));
  });
});
await new Promise((done) => secure.listen(0, "::", done));
const run = (program, args) => new Promise((done, fail) => {
  let log = "";
  const child = spawn(program, ["--browser", browser, "--base-url", url, "--action-timeout", "3000", "--expect-timeout", "1500", ...(process.env.WORKERS ? ["--workers", process.env.WORKERS] : []), ...args], { stdio: ["ignore", "ignore", "pipe"], env: { ...process.env, BLOODTEST_HEADERS: JSON.stringify({ "x-run-id": "run-7" }), BLOODTEST_CA: join(scratch, "ca.pem") } });
  child.stderr.setEncoding("utf8").on("data", (chunk) => { log += chunk; });
  child.on("error", fail).on("close", (code) => done({ code, log }));
});
try {
  const program = join(scratch, "structure");
  execFileSync("blood", ["build", "suites.structure.main", "--dev", "-o", program], { cwd: root, stdio: ["ignore", "ignore", "inherit"] });
  const files = { report: join(scratch, "report.json"), html: join(scratch, "report.html"), junit: join(scratch, "junit.xml"), allure: join(scratch, "allure"), quarantine: join(scratch, "quarantine.json") };
  writeFileSync(files.quarantine, JSON.stringify([{ title: "[quarantined] is known to fail", reason: "the price service is being replaced", until: "2999-01-01" }]));
  const { code, log } = await run(program, ["--retries", "1", "--report", files.report, "--html", files.html, "--junit", files.junit, "--allure", files.allure, "--quarantine", files.quarantine, ...(process.env.KEEP ? ["--evidence", join(scratch, "evidence")] : [])]);
  if (process.env.KEEP) console.log(`kept in ${scratch}`);
  const report = JSON.parse(readFileSync(files.report, "utf8"));
  const specs = report.suites.flatMap((suite) => suite.specs);
  const by = (part) => { const spec = specs.find((s) => s.title.includes(part)); assert.ok(spec, `no test "${part}"\n${log}`); return spec; };
  const text = (spec) => JSON.stringify(spec).replaceAll('\\"', '"');
  assert.equal(specs.length, 17, log);
  for (const spec of specs) {
    const wanted = spec.title.includes("[fails]") ? "unexpected" : spec.title.includes("[flaky]") ? "flaky" : spec.title.includes("[quarantined]") ? "skipped" : "expected";
    assert.equal(spec.tests[0].status, wanted, `${spec.title}\n${log}`);
  }
  assert.equal(code, 1, "three tests fail, and neither the flaky one nor the one in quarantine does");
  // Groups name their tests, and their tags are the tests' own.
  assert.equal(by("pays in a frame of another site").title, "frames @smoke › pays in a frame of another site");
  assert.equal(by("has the hooks").title, "hooks › inside › has the hooks of the group around it");
  // What comes after each test ran after every test of the group, and what comes after all ran once.
  assert.equal(state.ended, 4, "after each of the three tests of the group, and once more for the one with hooks inside hooks");
  assert.equal(state.seeds, 0, "after_all cleared what before_all made");
  assert.match(log, /✓ after all: the seed is cleared/);
  // The locator's steps, with how many elements each left.
  const lost = by("says which step of a locator");
  assert.match(text(lost), /"locator":\[\{"step":"form","found":1\},\{"step":"button "Refund"","found":0\}\]/);
  // Soft expectations.
  assert.match(text(by("soft expectations")), /2 soft expectations failed: .*to be 13.*to be Away/);
  // Named steps hold their own.
  const named = by("names its steps").tests[0].results[0].steps;
  assert.deepEqual(named.map((s) => [s.title, s.steps.length]), [["open the shop", 2], ["look at the price", 1]]);
  // A flaky test keeps both attempts, and says what differed.
  const flaky = by("[flaky]").tests[0];
  assert.deepEqual(flaky.results.map((r) => [r.retry, r.status]), [[0, "failed"], [1, "passed"]]);
  const why = flaky.annotations.filter((a) => a.type === "flaky").map((a) => a.description).join("\n");
  assert.match(why, /(GET|\?) http:\/\/127\.0\.0\.1:\d+\/api\/state answered 503 in the run that failed and 200 in the run that passed/, why);
  assert.match(why, /the check saw busy in the run that failed, and ready in the run that passed/, why);
  assert.equal(report.stats.flaky, 1);
  assert.equal(report.bloodtest.flaky[0].attempts, 2);
  // Quarantine.
  assert.match(text(by("[quarantined]")), /in quarantine: the price service is being replaced/);
  assert.equal(report.bloodtest.quarantined[0].failed, true);
  assert.match(log, /1 flaky.*3 failed.*1 failed in quarantine/);

  // An HTTPS call that gets no answer says why.
  assert.match(text(by("says why an HTTPS call")), /GET https:\/\/bloodtest\.invalid\/nothing got no answer: .*Dns/);

  // JUnit.
  const junit = readFileSync(files.junit, "utf8");
  assert.match(junit, /<testsuites name="bloodtest" tests="17" failures="3" errors="0" skipped="1"/);
  assert.match(junit, /<testcase name="\[flaky\][^>]*>.*<flakyFailure message="[^"]*its text differs/s);
  assert.match(junit, /<failure message="[^"]*2 soft expectations failed/);
  assert.match(junit, /<property name="tags" value="smoke"\/>/);
  assert.match(junit, /<skipped message="in quarantine: the price service is being replaced; it failed:/);
  execFileSync("python3", ["-c", "import sys, xml.etree.ElementTree as ET; ET.parse(sys.argv[1])", files.junit]);

  // Allure.
  const results = readdirSync(files.allure).filter((name) => name.endsWith("-result.json")).map((name) => JSON.parse(readFileSync(join(files.allure, name), "utf8")));
  assert.equal(results.length, 17);
  const pays = results.find((r) => r.name.includes("frame of another site"));
  assert.equal(pays.status, "passed");
  assert.ok(pays.stop >= pays.start && pays.start > 1.7e12, "it says when it ran");
  assert.ok(pays.labels.some((l) => l.name === "tag" && l.value === "smoke"));
  assert.ok(pays.attachments.some((a) => a.type === "image/jpeg" && readdirSync(files.allure).includes(a.source)), "it has a picture");
  assert.equal(results.find((r) => r.name.includes("[flaky]")).statusDetails.flaky, true);

  // The HTML report is one file with everything in it.
  const page = readFileSync(files.html, "utf8");
  const data = JSON.parse(/<script id="data" type="application\/json">(.*?)<\/script>/s.exec(page)[1]);
  assert.equal(data.tests.length, 17);
  const kept = data.tests.find((t) => t.index === lost.index).attempts.at(-1);
  assert.ok(kept.evidence.pictures.length > 0 && Object.values(kept.files).every((file) => file.startsWith("data:image/")), "a failure keeps its pictures in the file");
  assert.ok(!/src="https?:/.test(page) && !/<link[^>]+href="https?:/.test(page), "it needs nothing from the network");
  console.log(`ok: ${specs.length} tests as they should be, with the JSON, JUnit, Allure and HTML reports (${browser})`);

  // Tags pick tests, and leave them out.
  const tagged = async (args) => JSON.parse((await new Promise((done) => { let out = ""; const child = spawn(program, ["--list", "--json", ...args]); child.stdout.on("data", (c) => { out += c; }); child.on("close", () => done(out)); }))).tests.map((t) => t.title);
  assert.equal((await tagged(["--tag", "smoke"])).length, 5);
  assert.equal((await tagged(["--tag", "smoke,fixtures"])).length, 7);
  assert.equal((await tagged(["--tag", "@smoke", "--not-tag", "fixtures"])).length, 5);
  assert.equal((await tagged(["--not-tag", "smoke"])).length, 12);
  console.log("ok: tags");
} finally {
  server.closeAllConnections();
  server.close();
  secure.closeAllConnections();
  secure.close();
  if (!process.env.KEEP) rmSync(scratch, { recursive: true, force: true });
}
