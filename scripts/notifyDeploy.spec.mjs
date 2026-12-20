import { describe, expect, it, vi } from "vitest";
import {
  buildDiscordPayload,
  classifyState,
  commitHeadline,
  findPreviousSuccessSha,
  isVercelStart,
  resolveBranch,
  runNotify,
  webhookFor,
} from "./notifyDeploy.mjs";

const SHA = "dd53dc6aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const PREV = "1111111bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

const commitStatus = (overrides = {}) => ({
  sha: SHA,
  context: "Vercel",
  state: "pending",
  target_url: "https://vercel.com/inspect/y",
  repository: { full_name: "kamirov/repeater", name: "repeater", default_branch: "main" },
  ...overrides,
});

const event = (state = "success", overrides = {}) => ({
  deployment_status: { state, log_url: "https://vercel.com/inspect/x", target_url: "https://x.vercel.app", id: 9 },
  deployment: { id: 5, sha: SHA, ref: "main", environment: "Production", created_at: "2026-12-20T10:00:00Z" },
  repository: { full_name: "kamirov/repeater", name: "repeater" },
  ...overrides,
});

const env = { GITHUB_TOKEN: "t", DISCORD_DEPLOY_WEBHOOK_URL: "https://discord/deploy", DISCORD_FAILURE_WEBHOOK_URL: "https://discord/fail" };

/** Fake GitHub + Discord fetch keyed by URL substring. */
function fakeFetch(routes) {
  return vi.fn(async (url, init) => {
    for (const [needle, body] of Object.entries(routes)) {
      if (String(url).includes(needle)) return { ok: true, status: 200, json: async () => body, text: async () => "" };
    }
    throw new Error(`unrouted ${url} ${init?.method ?? "GET"}`);
  });
}

describe("classifyState", () => {
  it.each([["success", "succeeded"], ["failure", "failed"], ["error", "failed"]])(
    "%s -> %s", (state, kind) => expect(classifyState(state)).toBe(kind));
  it.each(["inactive", "weird", "pending", "queued", "in_progress"])("ignores %s", (state) => expect(classifyState(state)).toBeNull());
});

describe("isVercelStart", () => {
  it("matches only Vercel's pending status", () => {
    expect(isVercelStart(commitStatus())).toBe(true);
    expect(isVercelStart(commitStatus({ state: "success" }))).toBe(false);
    expect(isVercelStart(commitStatus({ context: "ci/other" }))).toBe(false);
  });
});

describe("webhookFor", () => {
  it("sends start and success to the deploy channel", () => {
    expect(webhookFor("started", env)).toBe("https://discord/deploy");
    expect(webhookFor("succeeded", env)).toBe("https://discord/deploy");
  });
  it("sends failures to the failure channel", () => expect(webhookFor("failed", env)).toBe("https://discord/fail"));
  it("fails loudly when a webhook is missing", () => {
    expect(() => webhookFor("failed", { ...env, DISCORD_FAILURE_WEBHOOK_URL: " " })).toThrow(/DISCORD_FAILURE_WEBHOOK_URL/);
    expect(() => webhookFor("started", {})).toThrow(/DISCORD_DEPLOY_WEBHOOK_URL/);
  });
});

describe("commitHeadline", () => {
  it("uses the subject of normal commits", () => expect(commitHeadline("Fix thing\n\nbody")).toBe("Fix thing"));
  it("uses the PR title for GitHub merge commits", () =>
    expect(commitHeadline("Merge pull request #12 from kamirov/x\n\nAdd announcements")).toBe("Add announcements"));
  it("skips branch merges", () => expect(commitHeadline("Merge branch 'main' into x")).toBeNull());
  it("skips empty messages", () => expect(commitHeadline("")).toBeNull());
});

describe("buildDiscordPayload", () => {
  const base = { repo: "repeater", sha: SHA, branch: "main", logUrl: "https://l", bullets: [] };
  it("formats a started message", () => {
    const { content } = buildDiscordPayload({ ...base, kind: "started" });
    expect(content).toBe("🚀 Deploy started for **repeater** @ `dd53dc6` (branch `main`) — [Logs](<https://l>)");
  });
  it("formats success with quoted bullets", () => {
    const { content } = buildDiscordPayload({ ...base, kind: "succeeded", bullets: ["A", "B"] });
    expect(content).toBe("🪐 Deploy **succeeded** for **repeater** @ `dd53dc6` (branch `main`) — [Logs](<https://l>)\n> • A\n> • B");
  });
  it("formats failure", () =>
    expect(buildDiscordPayload({ ...base, kind: "failed" }).content).toMatch(/^💥 Deploy \*\*failed\*\* for/));
  it("caps bullets and length", () => {
    const bullets = Array.from({ length: 40 }, (_, i) => `item ${i} ${"x".repeat(300)}`);
    const { content } = buildDiscordPayload({ ...base, kind: "succeeded", bullets });
    expect(content.length).toBeLessThanOrEqual(2000);
    expect(content).toMatch(/…and \d+ more/);
  });
  it("suppresses embeds and mentions", () => {
    const p = buildDiscordPayload({ ...base, kind: "started" });
    expect(p.flags).toBe(4);
    expect(p.allowed_mentions).toEqual({ parse: [] });
  });
});

describe("findPreviousSuccessSha", () => {
  it("returns the newest earlier successful deployment sha", async () => {
    const fetch = fakeFetch({
      "/deployments?": [
        { id: 5, sha: SHA, created_at: "2026-12-20T10:00:00Z" },
        { id: 4, sha: "failedsha", created_at: "2026-12-19T10:00:00Z" },
        { id: 3, sha: PREV, created_at: "2026-12-18T10:00:00Z" },
      ],
      "/deployments/4/statuses": [{ state: "error" }],
      "/deployments/3/statuses": [{ state: "success" }],
    });
    expect(await findPreviousSuccessSha({ fetch, token: "t", repo: "kamirov/repeater", deployment: event().deployment })).toBe(PREV);
  });
  it("follows pages until it finds a successful baseline", async () => {
    const failed = Array.from({ length: 100 }, (_, i) => ({ id: 1000 + i, sha: `f${i}`, created_at: `2026-12-19T10:${String(i % 60).padStart(2, "0")}:00Z` }));
    const fetch = vi.fn(async (url) => {
      const u = String(url);
      const body = u.includes("/statuses")
        ? [{ state: u.includes("/deployments/3/") ? "success" : "error" }]
        : u.includes("page=2")
          ? [{ id: 3, sha: PREV, created_at: "2026-12-10T10:00:00Z" }]
          : [{ id: 5, sha: SHA, created_at: "2026-12-20T10:00:00Z" }, ...failed];
      return { ok: true, status: 200, json: async () => body };
    });
    expect(await findPreviousSuccessSha({ fetch, token: "t", repo: "kamirov/repeater", deployment: event().deployment })).toBe(PREV);
  });
  it("returns null when none exists", async () => {
    const fetch = fakeFetch({ "/deployments?": [{ id: 5, sha: SHA, created_at: "2026-12-20T10:00:00Z" }] });
    expect(await findPreviousSuccessSha({ fetch, token: "t", repo: "kamirov/repeater", deployment: event().deployment })).toBeNull();
  });
});

describe("resolveBranch", () => {
  const args = (fetch, ref = SHA) => ({ fetch, token: "t", repo: "kamirov/repeater", deployment: { ...event().deployment, ref }, defaultBranch: "main" });

  it("uses the ref as-is when it is already a branch name", async () => {
    const fetch = fakeFetch({});
    expect(await resolveBranch(args(fetch, "feature/x"))).toBe("feature/x");
    expect(fetch).not.toHaveBeenCalled();
  });
  it("looks up the branch when Vercel reports a commit sha as the ref", async () => {
    const fetch = fakeFetch({ [`/commits/${SHA}/branches-where-head`]: [{ name: "feature/x" }, { name: "main" }] });
    expect(await resolveBranch(args(fetch))).toBe("main");
  });
  it("uses the first branch when the default branch is not among them", async () => {
    const fetch = fakeFetch({ [`/commits/${SHA}/branches-where-head`]: [{ name: "feature/x" }] });
    expect(await resolveBranch(args(fetch))).toBe("feature/x");
  });
  it("falls back to the short sha when no branch points at the commit", async () => {
    const fetch = fakeFetch({ [`/commits/${SHA}/branches-where-head`]: [] });
    expect(await resolveBranch(args(fetch))).toBe("dd53dc6");
  });
  it("falls back to the short sha instead of failing the notification when the lookup errors", async () => {
    const fetch = vi.fn(async () => ({ ok: false, status: 500, json: async () => ({}) }));
    expect(await resolveBranch(args(fetch))).toBe("dd53dc6");
  });
});

describe("runNotify", () => {
  const postedTo = (fetch) => fetch.mock.calls.filter(([, i]) => i?.method === "POST");

  it("ignores non-production deployments", async () => {
    const fetch = fakeFetch({});
    const r = await runNotify(event("success", { deployment: { ...event().deployment, environment: "Preview" } }), env, fetch);
    expect(r).toBe("skipped");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("ignores states that are not reportable", async () => {
    expect(await runNotify(event("inactive"), env, fakeFetch({}))).toBe("skipped");
  });

  it("posts success with commit headlines to the deploy channel", async () => {
    const fetch = fakeFetch({
      "/deployments?": [{ id: 5, sha: SHA, created_at: "2026-12-20T10:00:00Z" }, { id: 3, sha: PREV, created_at: "2026-12-18T10:00:00Z" }],
      "/deployments/3/statuses": [{ state: "success" }],
      "/compare/": { commits: [
        { commit: { message: "Merge pull request #1 from a/b\n\nAdd thing" } },
        { commit: { message: "Merge branch 'main' into b" } },
        { commit: { message: "Tidy" } },
      ] },
      "discord/deploy": {},
    });
    expect(await runNotify(event("success"), env, fetch)).toBe("succeeded");
    const [[url, init]] = postedTo(fetch);
    expect(url).toBe("https://discord/deploy");
    expect(JSON.parse(init.body).content).toContain("> • Add thing\n> • Tidy");
  });

  it("posts failure to the failure channel without calling GitHub", async () => {
    const fetch = fakeFetch({ "discord/fail": {} });
    expect(await runNotify(event("failure"), env, fetch)).toBe("failed");
    expect(postedTo(fetch)[0][0]).toBe("https://discord/fail");
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("posts start from a Vercel pending status for the default branch head", async () => {
    const fetch = fakeFetch({ "/commits/main": { sha: SHA }, "discord/deploy": {} });
    expect(await runNotify(commitStatus(), env, fetch)).toBe("started");
    const [[url, init]] = postedTo(fetch);
    expect(url).toBe("https://discord/deploy");
    expect(JSON.parse(init.body).content).toBe("🚀 Deploy started for **repeater** @ `dd53dc6` (branch `main`) — [Logs](<https://vercel.com/inspect/y>)");
  });

  it("skips a pending status for a commit that is not the default branch head", async () => {
    const fetch = fakeFetch({ "/commits/main": { sha: PREV } });
    expect(await runNotify(commitStatus(), env, fetch)).toBe("skipped");
    expect(postedTo(fetch)).toHaveLength(0);
  });

  it("skips commit statuses that are not a Vercel start without calling any API", async () => {
    const fetch = fakeFetch({});
    expect(await runNotify(commitStatus({ state: "success" }), env, fetch)).toBe("skipped");
    expect(await runNotify(commitStatus({ context: "ci/other" }), env, fetch)).toBe("skipped");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("requires the deploy webhook for starts", async () => {
    await expect(runNotify(commitStatus(), { GITHUB_TOKEN: "t" }, fakeFetch({}))).rejects.toThrow(/DISCORD_DEPLOY_WEBHOOK_URL/);
  });

  it("ignores in-flight statuses so a start is not announced twice", async () => {
    expect(await runNotify(event("pending"), env, fakeFetch({}))).toBe("skipped");
  });

  it("fails before calling any API when the needed webhook is missing", async () => {
    const fetch = fakeFetch({});
    await expect(runNotify(event("success"), { GITHUB_TOKEN: "t" }, fetch)).rejects.toThrow(/DISCORD_DEPLOY_WEBHOOK_URL/);
    await expect(runNotify(event("failure"), { GITHUB_TOKEN: "t", DISCORD_DEPLOY_WEBHOOK_URL: "x" }, fetch)).rejects.toThrow(/DISCORD_FAILURE_WEBHOOK_URL/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("falls back to the head commit when there is no previous successful deployment", async () => {
    const fetch = fakeFetch({
      "/deployments?": [{ id: 5, sha: SHA, created_at: "2026-12-20T10:00:00Z" }],
      [`/commits/${SHA}`]: { commit: { message: "First deploy\n\nbody" } },
      "discord/deploy": {},
    });
    expect(await runNotify(event("success"), env, fetch)).toBe("succeeded");
    expect(JSON.parse(postedTo(fetch)[0][1].body).content).toContain("> • First deploy");
  });

  it("lists no bullets when the previous successful deployment has the same sha", async () => {
    const fetch = fakeFetch({
      "/deployments?": [{ id: 5, sha: SHA, created_at: "2026-12-20T10:00:00Z" }, { id: 3, sha: SHA, created_at: "2026-12-18T10:00:00Z" }],
      "/deployments/3/statuses": [{ state: "success" }],
      "discord/deploy": {},
    });
    expect(await runNotify(event("success"), env, fetch)).toBe("succeeded");
    expect(JSON.parse(postedTo(fetch)[0][1].body).content).not.toContain("•");
  });

  it("fails loudly when GitHub API calls fail", async () => {
    const fetch = vi.fn(async () => ({ ok: false, status: 403, json: async () => ({}), text: async () => "" }));
    await expect(runNotify(event("success"), env, fetch)).rejects.toThrow(/GitHub API.*403/);
  });

  it("follows compare pagination so the shipped list covers the whole range", async () => {
    const commit = (i) => ({ commit: { message: `change ${i}` } });
    const page1 = Array.from({ length: 100 }, (_, i) => commit(i));
    const page2 = Array.from({ length: 20 }, (_, i) => commit(100 + i));
    const fetch = vi.fn(async (url) => {
      const u = String(url);
      let body = {};
      if (u.includes("/deployments?")) body = [{ id: 5, sha: SHA, created_at: "2026-12-20T10:00:00Z" }, { id: 3, sha: PREV, created_at: "2026-12-18T10:00:00Z" }];
      else if (u.includes("/deployments/3/statuses")) body = [{ state: "success" }];
      else if (u.includes("/compare/")) body = { total_commits: 120, commits: u.includes("page=2") ? page2 : page1 };
      return { ok: true, status: 200, json: async () => body, text: async () => "" };
    });
    expect(await runNotify(event("success"), env, fetch)).toBe("succeeded");
    const compareCalls = fetch.mock.calls.filter(([u]) => String(u).includes("/compare/"));
    expect(compareCalls).toHaveLength(2);
    const post = fetch.mock.calls.find(([, i]) => i?.method === "POST");
    expect(JSON.parse(post[1].body).content).toMatch(/…and \d+ more/);
  });

  it("shows the real branch name when Vercel reports a sha as the deployment ref", async () => {
    const fetch = fakeFetch({ [`/commits/${SHA}/branches-where-head`]: [{ name: "main" }], "discord/fail": {} });
    const ev = event("failure", { deployment: { ...event().deployment, ref: SHA } });
    expect(await runNotify(ev, env, fetch)).toBe("failed");
    expect(JSON.parse(postedTo(fetch)[0][1].body).content).toContain("(branch `main`)");
  });

  it("throws when Discord rejects the post", async () => {
    const fetch = vi.fn(async () => ({ ok: false, status: 400, text: async () => "bad" }));
    await expect(runNotify(event("failure"), env, fetch)).rejects.toThrow(/Discord.*400/);
  });
});
