/**
 * Checks the tools for writing tests: recording what is done in a browser as a suite, picking a locator by clicking an
 * element, and stepping through a test from the terminal with --debug. The pages act on themselves, and
 * BLOODTEST_HEADLESS=1 keeps the window off the screen, so the test needs nobody at the machine.
 *
 *   node test/authoring.mjs <path of Chromium>
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const browser = process.argv[2];
if (!browser) { console.error("usage: node test/authoring.mjs <path of Chromium>"); process.exit(2); }

const html = (body) => `<!DOCTYPE html><html lang="en"><meta charset="utf-8"><title>Shop</title><link rel="icon" href="data:,">${body}</html>`;
const FORM = `<h1>Sign in</h1><form><label>Email <input name="email" type="email"></label><label>Password <input name="password" type="password"></label>
<label>Plan <select name="plan"><option>Free</option><option>Team $5</option></select></label><label><input type="checkbox" name="keep"> Keep me signed in</label>
<button type="submit">Sign in</button></form><p role="status">Nobody is signed in</p>
<script>document.querySelector("form").onsubmit = (e) => { e.preventDefault(); document.querySelector("[role=status]").textContent = "Signed in as " + document.querySelector("[name=email]").value; };</script>`;
// What a person would do, done by the page: each action waits for the one before it.
const ACTS = `<script>
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const type = (el, value) => { el.focus(); el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); };
addEventListener("load", async () => {
  while (!globalThis.__bloodtestRecording) await wait(50);
  await wait(100);
  type(document.querySelector("[name=email]"), "ada@example.com");
  type(document.querySelector("[name=password]"), "hunter2");
  const plan = document.querySelector("select"); plan.selectedIndex = 1; plan.dispatchEvent(new Event("change", { bubbles: true }));
  document.querySelector("[name=keep]").click();
  document.querySelector("button").click();
  await wait(100);
  document.querySelector("[role=status]").dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, altKey: true }));
});</script>`;
// Clicks the button again and again, as a person choosing an element would once.
const CLICKS = `<script>setInterval(() => document.querySelector("button").dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })), 150);</script>`;

const server = createServer((req, res) => {
  const send = (status, body, type = "text/html") => { res.writeHead(status, { "Content-Type": type }); res.end(body); };
  if (req.url === "/") send(200, html(`<h1>Home</h1><p id="price">12</p>`));
  else if (req.url === "/recorded") send(200, html(FORM + ACTS));
  else if (req.url === "/picked") send(200, html(FORM + CLICKS));
  else if (req.url === "/unseed") send(200, "ok", "text/plain");
  else send(404, "not here", "text/plain");
});
await new Promise((done) => server.listen(0, "::", done));
const url = `http://127.0.0.1:${server.address().port}`;
const scratch = mkdtempSync(join(tmpdir(), "bloodtest-"));
const env = { ...process.env, BLOODTEST_HEADLESS: "1" };

/** Runs the program until `enough` says its output will do, then stops it as Ctrl-C would. */
const until = (program, args, enough, feed = "") => new Promise((done, fail) => {
  let out = "", log = "";
  const child = spawn(program, ["--browser", browser, "--base-url", url, ...args], { stdio: ["pipe", "pipe", "pipe"], env, detached: true });
  const timer = setTimeout(() => { child.kill("SIGKILL"); fail(new Error(`it took too long\n${out}\n${log}`)); }, 60_000);
  // Stopped as a group, as Ctrl-C at a terminal reaches the program and its browser.
  const look = async () => { if (await enough(out, log, child)) process.kill(-child.pid, "SIGINT"); };
  child.stdout.setEncoding("utf8").on("data", (chunk) => { out += chunk; look(); });
  child.stderr.setEncoding("utf8").on("data", (chunk) => { log += chunk; look(); });
  // What is waited for may be a file, which no output announces.
  const poll = setInterval(look, 100);
  child.on("error", fail).on("close", (code) => { clearTimeout(timer); clearInterval(poll); done({ code, out, log }); });
  if (feed) child.stdin.write(feed);
});

try {
  const program = join(scratch, "structure");
  execFileSync("blood", ["build", "suites.structure.main", "--dev", "-o", program], { cwd: root, stdio: ["ignore", "ignore", "inherit"] });

  // Recording: the file holds each action as a line of a test, and is whole after every one of them.
  const recorded = join(scratch, "specs", "sign_in.spec.blood");
  const wanted = `page.expect_text(bloodtest.role("status", "")`;
  await until(program, ["--record", recorded, "--at", "/recorded"], async () => {
    return existsSync(recorded) && readFileSync(recorded, "utf8").includes(wanted);
  });
  const suite = readFileSync(recorded, "utf8");
  assert.match(suite, /^namespace sign_in$/m, suite);
  assert.match(suite, /page\.goto\("\/recorded"\)/, suite);
  assert.match(suite, /page\.fill\(bloodtest\.label\("Email"\), "ada@example\.com"\)/, suite);
  assert.doesNotMatch(suite, /hunter2/, "a password that was typed is not written down");
  assert.match(suite, /page\.fill\(bloodtest\.label\("Password"\), std\.sys\.Env\.var_non_empty\("BLOODTEST_PASSWORD"\)/, suite);
  assert.match(suite, /page\.choose\(bloodtest\.label\("Plan"\), "Team \$\$5"\)/, "a dollar sign is written twice, as Blood has it");
  assert.match(suite, /page\.set_checked\(bloodtest\.label\("Keep me signed in"\), true\)/, suite);
  assert.match(suite, /page\.click\(bloodtest\.role\("button", "Sign in"\)\)/, suite);
  assert.match(suite, /page\.expect_text\(bloodtest\.role\("status", ""\), "Signed in as ada@example\.com"\)/, suite);
  console.log("ok: a recording is a suite");

  // Picking: a click on an element prints the locator that finds it, and the page does not see the click.
  const picked = await until(program, ["--pick", "--at", "/picked"], (out) => out.includes("\n"));
  assert.equal(picked.out.split("\n")[0], `bloodtest.role("button", "Sign in")`, picked.log);
  console.log("ok: a click picks a locator");

  // Stepping: the test waits at each step for the terminal, and `c` lets it run to its end.
  const stepped = await until(program, ["--debug", "--grep", "names its steps"], () => false, "\n\nc\n");
  assert.equal(stepped.code, 0, stepped.log);
  const stops = stepped.log.split("\n").filter((line) => line.includes("Enter: next step")).length;
  assert.equal(stops, 3, `two steps by Enter, then one answered with c\n${stepped.log}`);
  assert.match(stepped.log, /✓ goto \/ \(\d+ ms\)/, stepped.log);
  assert.match(stepped.log, /1 passed/, stepped.log);
  console.log("ok: a test is stepped through from the terminal");
} finally {
  server.close();
  if (!process.env.KEEP) rmSync(scratch, { recursive: true, force: true }); else console.log(`kept in ${scratch}`);
}
