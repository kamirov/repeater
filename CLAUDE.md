# Repeater

## Default Skills

Apply the grill-me skill (`house-rules:grill-me`) to all prompts. Skip it for automated events and for review agents, since nobody is there to answer.

## Pull request workflow

When you finish a change, open a pull request. Follow the pr-review skill (`house-rules:pr-review`) whenever you open a pull request or push commits to one. It covers the Codex and Claude reviews, review comments, and merging. If the skill isn't available, tell the user and don't merge.
