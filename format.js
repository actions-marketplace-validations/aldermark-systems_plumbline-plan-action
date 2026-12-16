// Copyright 2026 StoatWorks Software Inc. All rights reserved.

import { escape } from "./lib/github.js";

export const ACTION = "plumbline-plan-action";
// GitHub refuses comments over 65,536 characters; the plan output gets what the rest leaves.
const MAX_COMMENT = 60_000;
const MAX_ROWS = 200;
const ICONS = { create: "create", update: "update in place", replace: "replace", delete: "destroy" };

/** What each resource change does, from `tofu show -json` output. Reads and no-ops are left out. */
export function summarize(plan) {
  const changes = [];
  for (const rc of plan.resource_changes ?? []) {
    const actions = rc.change?.actions ?? [];
    const action = actions.includes("delete") && actions.includes("create") ? "replace" : actions.find((a) => a in ICONS);
    if (action) changes.push({ address: rc.address, action });
  }
  const count = (...kinds) => changes.filter((c) => kinds.includes(c.action)).length;
  // Counted the way OpenTofu's own "Plan:" line counts: a replacement adds one and destroys one.
  return { changes, add: count("create", "replace"), change: count("update"), destroy: count("delete", "replace") };
}

/** A code fence longer than any run of backticks in `text`, so the text cannot close it. */
function fence(text, info = "") {
  const longest = Math.max(2, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  const ticks = "`".repeat(longest + 1);
  return `${ticks}${info}\n${text}\n${ticks}`;
}

/** An inline code span that holds any address, including one with backticks or line breaks. */
function code(address) {
  const text = String(address).replace(/[\r\n]+/g, " ");
  const ticks = "`".repeat(Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length)) + 1);
  return `${ticks} ${text} ${ticks}`;
}

/**
 * The pull request comment. `plan` is the summary from `summarize` (or null without a plan file),
 * `text` the human plan output, and `run` a Plumbline run with its links (or null).
 */
export function comment({ name = "", plan = null, text = "", run = null, sha = "" }) {
  const lines = [`### OpenTofu plan${name ? `: ${escape(name)}` : ""}`, ""];
  if (plan) {
    lines.push(plan.changes.length ? `**Plan:** ${plan.add} to add, ${plan.change} to change, ${plan.destroy} to destroy.` : "**No changes.** The infrastructure matches the configuration.");
    const destroys = plan.changes.filter((c) => c.action === "delete" || c.action === "replace");
    if (destroys.length) {
      lines.push("", "> [!CAUTION]", `> This plan destroys ${destroys.length === 1 ? "1 resource" : `${destroys.length} resources`}:`);
      for (const c of destroys.slice(0, 20)) lines.push(`> - ${code(c.address)}${c.action === "replace" ? " (replaced)" : ""}`);
      if (destroys.length > 20) lines.push(`> - and ${destroys.length - 20} more`);
    }
    if (plan.changes.length) {
      lines.push("", `<details><summary>Resource changes (${plan.changes.length})</summary>`, "", "| Action | Resource |", "|---|---|");
      for (const c of plan.changes.slice(0, MAX_ROWS)) lines.push(`| ${ICONS[c.action]} | ${code(c.address).replace(/\|/g, "\\|")} |`);
      if (plan.changes.length > MAX_ROWS) lines.push(`| | and ${plan.changes.length - MAX_ROWS} more |`);
      lines.push("", "</details>");
    }
  }
  if (run) {
    const status = run.status === "waiting" ? "waiting for approval" : run.status;
    const counts = plan ? "" : `: ${run.add} to add, ${run.change} to change, ${run.destroy} to destroy`;
    lines.push("", `**Plumbline:** [run ${escape(run.id)}](${run.url}) is ${escape(status)}${counts}. [Stack and drift checks](${run.stackUrl})`);
  }
  const footer = `\n<sub>${sha ? `Planned for ${sha.slice(0, 7)}. ` : ""}Formatted by [Plumbline](https://aldermark.systems/plumbline/): managed OpenTofu runs and state. This comment updates on every run.</sub>`;
  let body = lines.join("\n");
  if (text) {
    const room = MAX_COMMENT - body.length - footer.length - 200;
    const output = text.length > room ? `${text.slice(0, Math.max(0, room))}\n... (output cut; see the job log)` : text;
    body += `\n\n<details><summary>Plan output</summary>\n\n${fence(output, "text")}\n\n</details>`;
  }
  return body + footer;
}
