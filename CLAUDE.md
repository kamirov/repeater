# Repeater

## Default Skills

Apply the grill-me skill (`house-rules:grill-me`) to all prompts. Skip it for automated events and for review agents, since nobody is there to answer.

## Pull request workflow

When you finish a change, follow this flow end to end:

1. Open a pull request for your branch.
2. Mark it as ready for review (not a draft).
3. After opening a pull request or pushing commits to one, follow the pr-review skill (`house-rules:pr-review`): wait for Codex to try to review; if it hits its usage limits, errors, or posts nothing within 20 minutes, launch a separate Claude agent with fresh context to review the PR, and wait for it to finish. Don't hand off or merge before the latest commit has been reviewed.
4. After the review, fix every issue it raises, regardless of priority. Do not skip nits or low-priority findings.
5. Once everything is fixed and all checks pass, merge the PR.
