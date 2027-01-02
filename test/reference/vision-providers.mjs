/** Single-turn, tool-free vision requests. The caller owns the prompt, deadline and verdict. */
import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

// Only these fixed adapter messages may be shown in reports. Never wrap CLI output or a response body.
export class ProviderError extends Error {}

export async function complete({ provider, model, prompt, image, signal }) {
  signal?.throwIfAborted();
  if (!["claude", "codex", "openrouter"].includes(provider)) throw new ProviderError("Unknown vision provider");
  if (typeof prompt !== "string" || !prompt.trim()) throw new ProviderError("Missing vision prompt");
  if (model != null && (typeof model !== "string" || !model.trim() || /^-|\s/.test(model))) {
    throw new ProviderError("Invalid vision model");
  }
  if (image !== undefined && (!Buffer.isBuffer(image) || !image.length)) throw new ProviderError("Expected a PNG buffer");

  const answer = provider === "openrouter"
    ? await openrouter({ model, prompt, image, signal })
    : await cli({ provider, model, prompt, image, signal });
  signal?.throwIfAborted();
  if (typeof answer !== "string" || !answer.trim()) throw new ProviderError(`${provider} returned no answer`);
  return answer;
}

async function openrouter({ model, prompt, image, signal }) {
  if (!model) throw new ProviderError("OpenRouter requires an explicit model");
  const key = process.env.OPENROUTER_API_KEY?.trim();
  if (!key) throw new ProviderError("Set OPENROUTER_API_KEY to use OpenRouter");
  const content = image ? [
    { type: "text", text: prompt },
    { type: "image_url", image_url: { url: `data:image/png;base64,${image.toString("base64")}` } },
  ] : prompt;
  let response, body;
  try {
    response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST", signal, redirect: "error",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model, messages: [{ role: "user", content }], provider: { allow_fallbacks: false } }),
    });
    if (response.ok) body = await response.json();
    else await response.body?.cancel();
  } catch {
    signal?.throwIfAborted();
    throw new ProviderError("OpenRouter request or response failed");
  }
  if (!response.ok) throw new ProviderError(`OpenRouter request failed (HTTP ${response.status})`);
  const choice = body?.choices?.[0];
  if (body?.error || choice?.error || choice?.finish_reason !== "stop" || choice?.message?.refusal || choice?.message?.tool_calls?.length) {
    throw new ProviderError("OpenRouter did not complete the request");
  }
  return choice?.message?.content;
}

async function cli({ provider, model, prompt, image, signal }) {
  const cwd = await mkdtemp(join(resolve(tmpdir()), "bloodtest-vision-"));
  try {
    const args = model ? ["--model", model] : [];
    if (provider === "claude") {
      // --bare would disable the signed-in Claude Code account.
      args.push("-p", "--safe-mode", "--strict-mcp-config", "--tools", "", "--disallowedTools", "mcp__*",
        "--permission-mode", "dontAsk", "--no-session-persistence", "--disable-slash-commands",
        "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--max-turns", "1");
      const content = [{ type: "text", text: prompt }];
      if (image) content.push({ type: "image", source: { type: "base64", media_type: "image/png", data: image.toString("base64") } });
      const input = JSON.stringify({ type: "user", message: { role: "user", content }, parent_tool_use_id: null, session_id: "" });
      const events = await run(provider, args, cwd, input, signal);
      const result = events.findLast(e => e.type === "result");
      if (result?.is_error || result?.subtype !== "success") throw new ProviderError("Claude Code did not complete the request");
      return result.result;
    }

    args.unshift("--no-daemon", "exec", "--json", "--ephemeral", "--skip-git-repo-check",
      "--ignore-user-config", "--ignore-rules", "--sandbox", "read-only",
      "-c", 'approval_policy="never"', "-c", 'web_search="disabled"', "-c", "project_doc_max_bytes=0");
    for (const tool of ["shell_tool", "unified_exec", "view_image", "image_generation", "apps", "plugins",
      "multi_agent", "hooks", "browser_use", "computer_use", "code_mode_host", "workspace_dependencies"]) {
      args.push("--disable", tool);
    }
    if (image) {
      const path = join(cwd, "viewport.png");
      await writeFile(path, image, { mode: 0o600 });
      args.push("--image", path);
    }
    args.push("--color", "never", "-");
    const events = await run(provider, args, cwd, prompt, signal);
    // Codex 0.160 reports deliberately disabling its code host as a nonfatal error item.
    // Reject tool activity or other errors even when the turn eventually completes.
    const textOnly = item => !item || ["agent_message", "reasoning"].includes(item.type) ||
      (item.type === "error" && item.message?.startsWith("Code Mode is unavailable because code-mode host is disabled."));
    if (!events.some(e => e.type === "turn.completed") ||
        events.some(e => e.type === "turn.failed" || !textOnly(e.item))) {
      throw new ProviderError("Codex did not complete a text-only response");
    }
    return events.findLast(e => e.type === "item.completed" && e.item?.type === "agent_message")?.item.text;
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

// Retain the CLI login locations without forwarding API keys, runner headers or project settings.
function run(provider, args, cwd, input, signal) {
  signal?.throwIfAborted();
  const env = {};
  for (const name of ["PATH", "HOME", "USER", "LOGNAME", "LANG", "LC_ALL", "TMPDIR", "XDG_CONFIG_HOME",
    provider === "codex" ? "CODEX_HOME" : "CLAUDE_CONFIG_DIR"]) {
    if (process.env[name]) env[name] = process.env[name];
  }
  return new Promise((resolve, reject) => {
    const child = spawn(provider, args, { cwd, env, detached: true, stdio: ["pipe", "pipe", "ignore"] });
    // A CLI launcher can have a native child that also needs to stop on timeout.
    function stop() {
      if (!child.pid) return;
      try { process.kill(-child.pid, "SIGKILL"); } catch { child.kill("SIGKILL"); }
    }
    signal?.addEventListener("abort", stop, { once: true });
    child.on("error", () => reject(new ProviderError(`Could not start ${provider}. Check installation and PATH`)));
    const chunks = [];
    let bytes = 0;
    child.stdout.on("data", chunk => {
      bytes += chunk.length;
      if (bytes > 8 * 1024 * 1024) stop();
      else chunks.push(chunk);
    });
    child.stdin.on("error", () => {}); // An early CLI exit can close stdin before the image is sent.
    child.stdin.end(input + "\n");
    child.once("close", code => {
      signal?.removeEventListener("abort", stop);
      if (signal?.aborted) return reject(signal.reason);
      if (code !== 0) return reject(new ProviderError(`${provider} failed. Check CLI version, sign-in and model`));
      try {
        resolve(Buffer.concat(chunks).toString("utf8").split("\n").filter(line => line.trim()).map(JSON.parse));
      } catch {
        reject(new ProviderError(`Invalid ${provider} response`));
      }
    });
  });
}
