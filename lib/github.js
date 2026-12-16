// Copyright 2026 StoatWorks Software Inc. All rights reserved.

// What a JavaScript action needs from GitHub without the toolkit packages: inputs, outputs, the job
// summary, the pull request, and one pull request comment that the action edits in place.

import { appendFileSync, readFileSync } from "node:fs";

/** An input from `with:`, trimmed. */
export const input = (name, fallback = "") => (process.env[`INPUT_${name.replace(/ /g, "_").toUpperCase()}`] ?? "").trim() || fallback;

export const bool = (name, fallback) => {
  const value = input(name, String(fallback)).toLowerCase();
  return value === "true" || value === "yes" || value === "1";
};

/** Writes a workflow command. Values are escaped so a message cannot start another command. */
export function command(name, message) {
  const text = String(message).replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
  process.stdout.write(`::${name}::${text}\n`);
}

/** Hides a secret in every later log line. */
export const mask = (secret) => secret && command("add-mask", secret);

export function setOutput(name, value) {
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${String(value).replace(/\n/g, " ")}\n`);
}

export function summary(markdown) {
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`);
}

/** The run's repository, pull request number (0 outside a pull request) and the commit it checks. */
export function context(env = process.env) {
  let event = {};
  try {
    event = env.GITHUB_EVENT_PATH ? JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, "utf8")) : {};
  } catch {
    // Without an event file the action still writes its job summary.
  }
  const pull = event.pull_request ?? (event.issue?.pull_request ? event.issue : null);
  return {
    repo: env.GITHUB_REPOSITORY ?? "",
    pr: pull?.number ?? 0,
    sha: event.pull_request?.head?.sha ?? env.GITHUB_SHA ?? "",
    api: env.GITHUB_API_URL || "https://api.github.com",
  };
}

/** The first line of every comment the action writes, keyed so several runs in one pull request keep separate comments. */
export const marker = (action, key = "") => `<!-- ${action}${key ? `:${key.replace(/--+|[<>]/g, "-")}` : ""} -->`;

/**
 * Creates the action's comment on a pull request, or edits the one it wrote before. The comment
 * is the one whose body starts with `mark`, so a person quoting it never matches. `body` is the
 * text, or a function of the previous comment's text (null for none). Returns the comment.
 */
export async function upsertComment({ token, repo, pr, mark, body, api = "https://api.github.com", fetch = globalThis.fetch }) {
  const headers = { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": "aldermark-actions" };
  const request = async (method, path, payload) => {
    const response = await fetch(`${api}${path}`, { method, headers: payload ? { ...headers, "content-type": "application/json" } : headers, body: payload ? JSON.stringify(payload) : undefined });
    if (!response.ok) {
      const hint = response.status === 403 || response.status === 404 ? " Give the job `pull-requests: write` permission. Pull requests from forks get a read-only token." : "";
      throw new Error(`GitHub answered HTTP ${response.status} to ${method} ${path}.${hint}`);
    }
    return response.json();
  };
  let existing = null;
  for (let page = 1; !existing; page++) {
    const comments = await request("GET", `/repos/${repo}/issues/${pr}/comments?per_page=100&page=${page}`);
    existing = comments.find((comment) => comment.body?.startsWith(mark)) ?? null;
    if (comments.length < 100) break;
  }
  const text = `${mark}\n${typeof body === "function" ? body(existing?.body ?? null) : body}`;
  if (existing) return request("PATCH", `/repos/${repo}/issues/comments/${existing.id}`, { body: text });
  return request("POST", `/repos/${repo}/issues/${pr}/comments`, { body: text });
}

/** Text from a website, a plan or a person, made safe to put in Markdown: no HTML, links, tables or mentions. */
export function escape(text) {
  return String(text ?? "")
    .replace(/[\r\n]+/g, " ")
    .replace(/[\\`*_{}[\]()#+!|<>~]/g, "\\$&")
    .replace(/@/g, "@​")
    .slice(0, 300);
}
