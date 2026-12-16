<!-- Copyright 2026 StoatWorks Software Inc. All rights reserved. -->

# Plumbline OpenTofu plan comment

A GitHub Action that posts an OpenTofu plan on the pull request as one comment and edits it on every push: the add, change and destroy counts, a warning that lists every resource the plan destroys or replaces, a collapsed table of every change, and the plan output. It works on any OpenTofu (or Terraform) repository with no account. Connect a [Plumbline](https://aldermark.systems/plumbline/) stack and the comment also links the Plumbline run for the commit, its approval status and the stack's drift checks.

## Use

```yaml
name: Plan
on: pull_request
permissions:
  contents: read
  pull-requests: write
jobs:
  plan:
    runs-on: ubuntu-latest
    defaults:
      run:
        working-directory: envs/prod
    steps:
      - uses: actions/checkout@v4
      - uses: opentofu/setup-opentofu@v1
      - run: tofu init -input=false
      - run: tofu plan -input=false -out=plan.tfplan
      - run: |
          tofu show -json plan.tfplan > plan.json
          tofu show -no-color plan.tfplan > plan.txt
      - uses: aldermark-systems/plumbline-plan-action@v1
        with:
          name: prod
          plan-json: envs/prod/plan.json
          plan-text: envs/prod/plan.txt
```

Run one step per stack with a different `name`; each name keeps its own comment.

The comment reads:

```markdown
### OpenTofu plan: prod

**Plan:** 2 to add, 1 to change, 1 to destroy.

> [!CAUTION]
> This plan destroys 1 resource:
> - ` aws_db_instance.main ` (replaced)
```

followed by the collapsed list of changes and plan output.

## Connect a Plumbline stack

Plumbline plans every push and every change list on the stack's branch in its own runners, keeps the state and asks for approval before applying. Give the action an API token for a service account with a role in the project and it links the run for the pull request's head commit:

```yaml
      - uses: aldermark-systems/plumbline-plan-action@v1
        with:
          name: prod
          aldermark-token: ${{ secrets.ALDERMARK_TOKEN }}
          org-id: org_...
          project-id: prj_...
          stack-id: network
```

`plan-json` is optional when a stack is connected; without it the comment shows the run's counts. The action installs the Aldermark command line from `endpoint` and reads the run with it. The token is masked in the log.

## Inputs

| Input | Default | Use |
|---|---|---|
| `plan-json` | | Output of `tofu show -json <planfile>`. Required unless a stack is connected. |
| `plan-text` | | Output of `tofu show -no-color <planfile>`, in a collapsed section, cut to fit GitHub's comment limit. OpenTofu hides values marked sensitive; leave this empty if other values in your plan must not appear in the pull request. |
| `name` | | The stack name. One comment per name. |
| `comment` | `true` | Comment on the pull request. The job summary always gets the plan. |
| `github-token` | `github.token` | Writes the comment. The job needs `pull-requests: write`. |
| `endpoint` | `https://app.aldermark.systems` | A self-hosted Aldermark server. |
| `aldermark-token`, `org-id`, `project-id`, `stack-id` | | Connect a Plumbline stack. |

Outputs: `add`, `change`, `destroy`, `has-changes` and, with a connected stack, `run-url`.

Only resource addresses and actions from `plan-json` reach the comment, never attribute values. Pull requests from forks get a read-only token, so the plan goes to the job summary instead of a comment.

## License

MIT
