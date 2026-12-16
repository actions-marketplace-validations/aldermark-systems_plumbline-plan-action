// Copyright 2026 StoatWorks Software Inc. All rights reserved.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { comment, summarize } from "../format.js";

const change = (address, ...actions) => ({ address, change: { actions } });
const PLAN = {
  format_version: "1.2",
  resource_changes: [
    change("aws_s3_bucket.logs", "create"),
    change("aws_instance.web", "update"),
    change("aws_db_instance.main", "delete", "create"),
    change("aws_iam_role.old", "delete"),
    change("data.aws_ami.ubuntu", "read"),
    change("aws_vpc.main", "no-op"),
    change('module.x["a`b|c"].aws_sns_topic.t', "create"),
  ],
};

test("counts like OpenTofu's Plan line", () => {
  const plan = summarize(PLAN);
  assert.deepEqual([plan.add, plan.change, plan.destroy], [3, 1, 2]);
  assert.equal(plan.changes.length, 5);
  assert.deepEqual(summarize({}).changes, []);
});

test("calls out destroys and keeps addresses in code", () => {
  const body = comment({ name: "prod", plan: summarize(PLAN), sha: "abcdef0123" });
  assert.match(body, /### OpenTofu plan: prod/);
  assert.match(body, /\*\*Plan:\*\* 3 to add, 1 to change, 2 to destroy\./);
  assert.match(body, /> \[!CAUTION\]\n> This plan destroys 2 resources:\n> - ` aws_db_instance\.main ` \(replaced\)\n> - ` aws_iam_role\.old `/);
  assert.match(body, /\| replace \| ` aws_db_instance\.main ` \|/);
  // A backtick in an address lengthens the code span; a pipe is escaped for the table.
  assert.ok(body.includes('| create | `` module.x["a`b\\|c"].aws_sns_topic.t `` |'));
  assert.match(body, /Planned for abcdef0\. Formatted by \[Plumbline\]/);
  assert.match(comment({ plan: summarize({}) }), /\*\*No changes\.\*\*/);
});

test("fences plan output that contains backticks and cuts long output", () => {
  const body = comment({ plan: summarize(PLAN), text: "  + tags = ```x```\n" });
  assert.match(body, /````text\n {2}\+ tags = ```x```\n\n````/);
  const long = comment({ plan: summarize(PLAN), text: "x".repeat(100_000) });
  assert.ok(long.length < 65_536);
  assert.match(long, /output cut; see the job log/);
});

test("links a Plumbline run", () => {
  const body = comment({ run: { id: "run_1", status: "waiting", add: 1, change: 0, destroy: 2, url: "https://a/runs/run_1", stackUrl: "https://a/stacks/s" } });
  assert.match(body, /\*\*Plumbline:\*\* \[run run\\_1\]\(https:\/\/a\/runs\/run_1\) is waiting for approval: 1 to add, 0 to change, 2 to destroy\. \[Stack and drift checks\]\(https:\/\/a\/stacks\/s\)/);
});

test("runs as an action: one comment per name, edited on the next push, with a connected stack", async () => {
  const comments = [];
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    if (req.method === "GET") return res.writeHead(200).end(JSON.stringify(comments));
    if (req.method === "POST") comments.push({ id: comments.length + 1, body: JSON.parse(body).body });
    else comments[Number(req.url.split("/").pop()) - 1].body = JSON.parse(body).body;
    res.writeHead(200).end("{}");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const dir = mkdtempSync(join(tmpdir(), "plan-action-"));
  writeFileSync(join(dir, "plan.json"), JSON.stringify(PLAN));
  writeFileSync(join(dir, "event.json"), JSON.stringify({ pull_request: { number: 4, head: { sha: "c0ffee1234567890" } } }));
  // A fake am that answers the run list with a run for this commit.
  writeFileSync(join(dir, "am"), `#!${process.execPath}\nconsole.log(JSON.stringify({runs:[{id:"run_7",status:"planned",commit:"c0ffee1234567890",add:3,change:1,destroy:2}]}))\n`);
  chmodSync(join(dir, "am"), 0o755);
  const env = {
    ...process.env,
    AM_BIN: join(dir, "am"),
    "INPUT_PLAN-JSON": join(dir, "plan.json"),
    INPUT_NAME: "prod",
    "INPUT_GITHUB-TOKEN": "ghs_x",
    "INPUT_ALDERMARK-TOKEN": "amk_secret",
    "INPUT_PROJECT-ID": "prj_1",
    "INPUT_ORG-ID": "org_1",
    "INPUT_STACK-ID": "net",
    GITHUB_API_URL: base,
    GITHUB_REPOSITORY: "o/r",
    GITHUB_EVENT_PATH: join(dir, "event.json"),
    GITHUB_OUTPUT: join(dir, "output"),
  };
  const run = (extra = {}) => promisify(execFile)(process.execPath, [new URL("../index.js", import.meta.url).pathname], { env: { ...env, ...extra } });
  try {
    const first = await run();
    assert.match(first.stdout, /::add-mask::amk_secret/);
    await run();
    assert.equal(comments.length, 1);
    assert.match(comments[0].body, /^<!-- plumbline-plan-action:prod -->\n### OpenTofu plan: prod/);
    assert.match(comments[0].body, /\[run run\\_7\]\(https:\/\/app\.aldermark\.systems\/o\/org_1\/p\/prj_1\/plumbline\/runs\/run_7\) is planned\./);
    await run({ INPUT_NAME: "staging" });
    assert.equal(comments.length, 2);
    assert.match(readFileSync(env.GITHUB_OUTPUT, "utf8"), /destroy=2\nhas-changes=true\nrun-url=/);
  } finally {
    server.close();
  }
});
