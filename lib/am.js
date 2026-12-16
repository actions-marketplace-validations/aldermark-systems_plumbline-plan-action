// Copyright 2026 StoatWorks Software Inc. All rights reserved.

// Calls Aldermark through `am`, the Aldermark command line, which already handles sign-in,
// profiles, API tokens (AM_TOKEN) and every program's API. The request goes in on standard input,
// so no value reaches a shell or the process list.

import { execFileSync, spawn } from "node:child_process";
import { join } from "node:path";

export const INSTALL_HINT = "Install the Aldermark command line with `curl -fsSL https://app.aldermark.systems/install.sh | sh`, then run `am auth login` or set AM_TOKEN to an API token.";

/**
 * Runs `am <command...> --json - --output json` with `request` as the JSON request and returns the
 * parsed answer. `env` adds variables such as AM_TOKEN, AM_ENDPOINT or AM_PROJECT.
 */
export function am(command, request = {}, { bin = process.env.AM_BIN || "am", env = {}, args = [], timeoutMs = 120_000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, [...command, ...args, "--json", "-", "--output", "json", "--no-version-check"], {
      env: { ...process.env, ...env },
      stdio: ["pipe", "pipe", "pipe"],
      timeout: timeoutMs,
    });
    let out = "";
    let err = "";
    child.stdout.on("data", (chunk) => (out += chunk));
    child.stderr.on("data", (chunk) => (err += chunk));
    child.on("error", (error) => reject(new Error(error.code === "ENOENT" ? `am is not installed. ${INSTALL_HINT}` : error.message)));
    child.on("close", (code) => {
      if (code !== 0) return reject(new Error(err.trim() || `am ${command.join(" ")} exited with ${code}`));
      try {
        resolve(out.trim() ? JSON.parse(out) : {});
      } catch {
        reject(new Error(`am ${command.join(" ")} did not print JSON`));
      }
    });
    child.stdin.end(JSON.stringify(request));
  });
}

/** For a GitHub Action: am from AM_BIN, or installed from the server into the runner's temporary directory. Returns its path. */
export function installAm(endpoint) {
  if (process.env.AM_BIN) return process.env.AM_BIN;
  const dir = join(process.env.RUNNER_TEMP || "/tmp", "aldermark-am");
  execFileSync("sh", ["-c", 'curl -fsSL "$0/install.sh" | sh', endpoint], { env: { ...process.env, AM_INSTALL_DIR: dir }, stdio: ["ignore", "ignore", "inherit"] });
  return join(dir, "am");
}
