import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Posts Vercel production deployment lifecycle events to Discord.
 *
 * Vercel's GitHub integration emits a `Vercel` commit status (`status` event) when a build
 * starts (-> started) and `deployment_status` events when it finishes (-> succeeded/failed);
 * the workflow in .github/workflows/deploy-notifications.yml feeds the payload to this script.
 *   - started / succeeded -> DISCORD_DEPLOY_WEBHOOK_URL
 *   - failed              -> DISCORD_FAILURE_WEBHOOK_URL
 * Successful deploys list what shipped: commits since the previous successful
 * production deployment.
 */

const GITHUB_API = "https://api.github.com";
const MAX_BULLETS = 15;
const MAX_BULLET_LENGTH = 200;
const DISCORD_LIMIT = 2000;
const SUPPRESS_EMBEDS = 4;

/**
 * Maps a GitHub deployment status state to a notification kind, or null to ignore it.
 * "started" never comes from a deployment status: Vercel creates the GitHub deployment
 * only once the build finishes. See classifyCommitStatus.
 */
export function classifyState(state) {
  if (state === "success") return "succeeded";
  if (state === "failure" || state === "error") return "failed";
  return null;
}

const VERCEL_STATUS_CONTEXT = "Vercel";

/** True for Vercel's build-start commit status (`Vercel`, state `pending`). */
export function isVercelStart(event) {
  return event.context === VERCEL_STATUS_CONTEXT && event.state === "pending";
}

/** Picks the Discord webhook for a notification kind; throws if it is not configured. */
export function webhookFor(kind, env) {
  const name = kind === "failed" ? "DISCORD_FAILURE_WEBHOOK_URL" : "DISCORD_DEPLOY_WEBHOOK_URL";
  const url = env[name]?.trim();
  if (!url) throw new Error(`Set ${name} (repository variable or secret) to post deploy notifications.`);
  return url;
}

/** One-line summary of a commit message; null for noise such as branch-sync merges. */
export function commitHeadline(message) {
  const lines = (message ?? "").split("\n").map((line) => line.trim());
  if (/^Merge pull request #\d+/.test(lines[0])) {
    // GitHub puts the PR title on the first non-blank line after the subject.
    return lines.slice(1).find(Boolean) ?? null;
  }
  if (/^Merge (branch|remote-tracking branch)/.test(lines[0])) return null;
  return lines[0] || null;
}

const truncate = (text, max) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/** Builds the Discord webhook body (embeds and mentions suppressed). */
export function buildDiscordPayload({ kind, repo, sha, branch, logUrl, bullets }) {
  const headline = {
    started: "🚀 Deploy started",
    succeeded: "🪐 Deploy **succeeded**",
    failed: "💥 Deploy **failed**",
  }[kind];
  const logs = logUrl ? ` — [Logs](<${logUrl}>)` : "";
  let content = `${headline} for **${repo}** @ \`${sha.slice(0, 7)}\` (branch \`${branch}\`)${logs}`;

  if (kind === "succeeded" && bullets.length) {
    // Fill against Discord's length limit, reserving room for the overflow line.
    const shown = [];
    const overflowLine = (n) => `> …and ${n} more`;
    const reserve = overflowLine(bullets.length).length + 1;
    let used = content.length;
    for (const bullet of bullets.slice(0, MAX_BULLETS)) {
      const line = `> • ${truncate(bullet, MAX_BULLET_LENGTH)}`;
      if (used + 1 + line.length + reserve > DISCORD_LIMIT) break;
      shown.push(line);
      used += 1 + line.length;
    }
    if (shown.length < bullets.length) shown.push(overflowLine(bullets.length - shown.length));
    content += `\n${shown.join("\n")}`;
  }
  return {
    content: truncate(content, DISCORD_LIMIT),
    flags: SUPPRESS_EMBEDS,
    allowed_mentions: { parse: [] },
  };
}

async function github(fetch, token, path) {
  const response = await fetch(`${GITHUB_API}${path}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
    },
  });
  if (!response.ok) throw new Error(`GitHub API ${path} failed (${response.status}).`);
  return response.json();
}

const PER_PAGE = 100;
const MAX_PAGES = 10; // bounds API usage: at most 1000 deployments of history

/** SHA of the newest production deployment before `deployment` that reached success, or null. */
export async function findPreviousSuccessSha({ fetch, token, repo, deployment }) {
  const environment = encodeURIComponent(deployment.environment);
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const deployments = await github(fetch, token, `/repos/${repo}/deployments?environment=${environment}&per_page=${PER_PAGE}&page=${page}`);
    const earlier = deployments
      .filter((d) => d.id !== deployment.id && new Date(d.created_at) < new Date(deployment.created_at))
      .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
    for (const candidate of earlier) {
      const statuses = await github(fetch, token, `/repos/${repo}/deployments/${candidate.id}/statuses?per_page=100`);
      if (statuses.some((s) => s.state === "success")) return candidate.sha;
    }
    if (deployments.length < PER_PAGE) return null; // history exhausted
  }
  return null;
}

const MAX_COMPARE_PAGES = 30; // 3000 commits; bounds API usage

/** Commit messages in base...head, following the compare API's pagination. */
async function compareMessages({ fetch, token, repo, base, head }) {
  const messages = [];
  for (let page = 1; page <= MAX_COMPARE_PAGES; page += 1) {
    const compare = await github(fetch, token, `/repos/${repo}/compare/${base}...${head}?per_page=${PER_PAGE}&page=${page}`);
    messages.push(...compare.commits.map((c) => c.commit.message));
    if (compare.commits.length < PER_PAGE || messages.length >= (compare.total_commits ?? 0)) break;
  }
  return messages;
}

/** Commit headlines shipped in this deployment (since the last successful one). */
async function shippedBullets({ fetch, token, repo, deployment }) {
  const base = await findPreviousSuccessSha({ fetch, token, repo, deployment });
  let messages;
  if (!base) {
    const commit = await github(fetch, token, `/repos/${repo}/commits/${deployment.sha}`);
    messages = [commit.commit.message];
  } else if (base === deployment.sha) {
    messages = [];
  } else {
    messages = await compareMessages({ fetch, token, repo, base, head: deployment.sha });
  }
  return messages.map(commitHeadline).filter(Boolean);
}

const SHA_PATTERN = /^[0-9a-f]{7,40}$/i;

/**
 * Vercel often reports the commit sha as the deployment ref. In that case look up
 * which branch currently points at the commit (preferring the default branch);
 * if that fails or finds nothing, fall back to the short sha rather than blocking the notification.
 */
export async function resolveBranch({ fetch, token, repo, deployment, defaultBranch }) {
  const { ref, sha } = deployment;
  if (!SHA_PATTERN.test(ref ?? "")) return ref;
  try {
    const branches = await github(fetch, token, `/repos/${repo}/commits/${sha}/branches-where-head`);
    const names = branches.map((b) => b.name);
    return (defaultBranch && names.includes(defaultBranch) ? defaultBranch : names[0]) ?? ref.slice(0, 7);
  } catch {
    return ref.slice(0, 7);
  }
}

/**
 * Handles one `status` or `deployment_status` event payload. Returns the kind posted
 * ("started" | "succeeded" | "failed") or "skipped" when nothing was reported.
 */
export async function runNotify(event, env, fetch = globalThis.fetch) {
  if (event.deployment_status === undefined && event.context !== undefined) {
    return runStarted(event, env, fetch);
  }
  const { deployment, deployment_status: status, repository } = event;
  if (deployment?.environment !== "Production") return "skipped";
  const kind = classifyState(status?.state);
  if (!kind) return "skipped";

  const token = env.GITHUB_TOKEN;
  const repo = repository.full_name;
  const webhook = webhookFor(kind, env); // fail early, before any API calls

  const bullets = kind === "succeeded" ? await shippedBullets({ fetch, token, repo, deployment }) : [];

  const payload = buildDiscordPayload({
    kind,
    repo: repository.name,
    sha: deployment.sha,
    branch: await resolveBranch({ fetch, token, repo, deployment, defaultBranch: repository.default_branch }),
    logUrl: status.log_url || status.target_url,
    bullets,
  });
  await postDiscord(fetch, webhook, payload);
  return kind;
}

async function postDiscord(fetch, webhook, payload) {
  const response = await fetch(webhook, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!response.ok) throw new Error(`Discord webhook post failed (${response.status}): ${await response.text()}`);
}

/**
 * Vercel posts a `Vercel` commit status of `pending` ("Vercel is deploying your app") when a
 * build begins, redeploys included. The status carries no environment (the GitHub deployment
 * only exists once the build ends), and `branches` merely lists branches containing the commit,
 * so a Preview rebuild of an already-merged commit would look the same. Production builds the
 * default branch's head, so require the commit to be exactly that head.
 */
async function runStarted(event, env, fetch) {
  if (!isVercelStart(event)) return "skipped";
  const { repository } = event;
  const webhook = webhookFor("started", env); // fail early, before any API calls
  const head = await github(fetch, env.GITHUB_TOKEN, `/repos/${repository.full_name}/commits/${encodeURIComponent(repository.default_branch)}`);
  if (head.sha !== event.sha) return "skipped";
  await postDiscord(fetch, webhook, buildDiscordPayload({
    kind: "started",
    repo: repository.name,
    sha: event.sha,
    branch: repository.default_branch,
    logUrl: event.target_url,
    bullets: [],
  }));
  return "started";
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
    console.log(`deploy notification: ${await runNotify(event, process.env)}`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
