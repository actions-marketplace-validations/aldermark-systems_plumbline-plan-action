// Copyright 2026 StoatWorks Software Inc. All rights reserved.

import { readFileSync } from "node:fs";
import { am, installAm } from "./lib/am.js";
import { bool, command, context, input, marker, mask, setOutput, summary, upsertComment } from "./lib/github.js";
import { ACTION, comment, summarize } from "./format.js";

/** Finds the Plumbline run for this commit on a stack, through am. */
async function plumblineRun({ endpoint, token, project, org, stack, sha }) {
  const bin = installAm(endpoint);
  const { runs = [] } = await am(["plumbline", "run", "list"], { stack_id: stack, q: sha.slice(0, 12) }, { bin, env: { AM_TOKEN: token, AM_ENDPOINT: endpoint, AM_PROJECT: project } });
  const run = runs.find((r) => r.commit && (r.commit.startsWith(sha) || sha.startsWith(r.commit)));
  if (!run) return null;
  const base = `${endpoint}/o/${encodeURIComponent(org)}/p/${encodeURIComponent(project)}/plumbline`;
  return { ...run, url: `${base}/runs/${encodeURIComponent(run.id)}`, stackUrl: `${base}/stacks/${encodeURIComponent(stack)}` };
}

async function main() {
  const jsonPath = input("plan-json");
  const textPath = input("plan-text");
  const token = input("aldermark-token");
  const endpoint = input("endpoint", "https://app.aldermark.systems").replace(/\/+$/, "");
  mask(token);
  const connected = token && input("project-id") && input("org-id") && input("stack-id");
  if (token && !connected) throw new Error("With aldermark-token, set project-id, org-id and stack-id.");
  if (!jsonPath && !connected) throw new Error("Set plan-json to the output of `tofu show -json`, or connect a Plumbline stack.");

  const ctx = context();
  let plan = null;
  if (jsonPath) {
    try {
      plan = summarize(JSON.parse(readFileSync(jsonPath, "utf8")));
    } catch (error) {
      throw new Error(`plan-json is not the JSON that \`tofu show -json\` prints: ${error.message}`);
    }
  }
  const text = textPath ? readFileSync(textPath, "utf8").replace(/\x1b\[[0-9;]*m/g, "") : "";

  let run = null;
  if (connected) {
    try {
      run = await plumblineRun({ endpoint, token, project: input("project-id"), org: input("org-id"), stack: input("stack-id"), sha: ctx.sha });
      if (!run) command("notice", `Plumbline has no run for ${ctx.sha.slice(0, 7)} on stack ${input("stack-id")} yet.`);
    } catch (error) {
      command("warning", `Could not read the Plumbline run: ${error.message}`);
    }
  }

  const body = comment({ name: input("name"), plan, text, run, sha: ctx.sha });
  if (ctx.pr && bool("comment", true)) {
    try {
      await upsertComment({ token: input("github-token"), repo: ctx.repo, pr: ctx.pr, mark: marker(ACTION, input("name")), body, api: ctx.api });
    } catch (error) {
      command("warning", `Could not comment on the pull request: ${error.message}`);
    }
  }
  summary(body);
  const counts = plan ?? run ?? { add: 0, change: 0, destroy: 0 };
  setOutput("add", counts.add);
  setOutput("change", counts.change);
  setOutput("destroy", counts.destroy);
  setOutput("has-changes", counts.add + counts.change + counts.destroy > 0);
  if (run) setOutput("run-url", run.url);
}

main().catch((error) => {
  command("error", error.message);
  process.exitCode = 1;
});
