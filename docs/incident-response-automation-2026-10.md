# Incident-response automation: decision doc (deliverable 1 of 3)

Status: **draft for review**, 2026-10-02. Nothing is built. Facts were checked on 2026-10-02 against vendor docs and the live Sentry, UptimeRobot and Railway accounts. Anything marked ⚠ is unverified; anything marked "(est.)" is my arithmetic, to be replaced by measurements in deliverable 3.

## 1. Recommendation

1. **Poll, don't push.** On the free plans only Railway can send a webhook, and that webhook is unsigned. A webhook relay would cover one source of three (§2).
2. **One GitHub Actions workflow with three stages.** A **gate** (plain code, no LLM) polls, dedupes and builds an evidence bundle. An **investigator** (Sonnet 5.5) reads the bundle and the repo and emits a patch plus a structured report. A **publisher** (plain code) verifies the patch, then opens a PR or sends a private report.
3. **Agent proposes, harness disposes.** The investigator holds no credentials and no write token. Only the publisher can push, and only to `incident/*`, which a GitHub ruleset backs up (§6).
4. **Idle cost is $0.** Estimated cost is about $0.35 for an external/noise case and $1.50–4 for a full code-bug investigation. A dedicated API workspace with a $15 monthly hard cap bounds the worst case.
5. **Keep model and runner swappable.** Qualify OpenRouter and local models against the replay benchmark (deliverable 3) before they touch a real incident. The Mac mini is a deployment target for later, not a prerequisite (§5).
6. **Cadence is every 4 hours, adjustable.** The workflow fires hourly and reads a repo variable `POLL_INTERVAL_HOURS` (default 4). Changing it is a variable edit, not a commit. The existing UptimeRobot and Railway alerts stay the pager; the agent is the investigator.

## 2. What the free plans allow

| Service | Verified fact | Consequence |
|---|---|---|
| Sentry (free) | Queried your org's alert action catalog: **only `email`**. [Seer](https://docs.sentry.io/product/ai-in-sentry/seer/) is a billed add-on (about $40 per active contributor, per [Sentry pricing](https://docs.sentry.io/pricing/) as quoted by secondary sources); its PR generation needs the Seer GitHub app | No webhook, no Seer. Poll the issues API instead ⚠ (read-only org token on the free plan; the MCP already reads this org, but one `curl` will confirm) |
| UptimeRobot (free) | [Webhook integration is Team and Enterprise](https://uptimerobot.com/integrations/webhooks-integration). Free has Discord, Google Chat, Pushover, Pushbullet, Splunk. Your account has Email and iOS push only | No push to a relay. Poll the API ⚠ (free-plan API read access) |
| Railway | [Webhooks](https://docs.railway.com/guides/webhooks) are unsigned; custom headers are the only auth; retries 3×. Yours posts to Discord. Service deploys `main` only, with `checkSuites: true` | Poll public `/health` (uptime reset and version change expose restarts) |
| GitHub | Actions are [free on public repos](https://docs.github.com/en/billing/managing-billing-for-your-products/managing-billing-for-github-actions/about-billing-for-github-actions). [`schedule`](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows) minimum is 5 min, can be delayed under load, runs from the default branch only, and is disabled after 60 days without repo activity | Fine for a 4 h poll |
| Cloudflare | [Workers free](https://developers.cloudflare.com/workers/platform/limits/): 100k requests/day, 10 ms CPU. [Email Routing and Email Workers](https://developers.cloudflare.com/email-routing/limits) are free | A relay is free but only helps Railway. Email forwarding is the low-latency upgrade path |

## 3. Options compared

Setup effort is my estimate. "Cost" is dollars, or subscription usage where noted.

| Option | Idle | Per incident | Latency | Setup | Runs `npm run test:all` | Verdict |
|---|---|---|---|---|---|---|
| **A. Webhook → Worker relay → `repository_dispatch` → Action** (your option 1) | $0 | tokens only | seconds | 1–2 days | yes | **Not viable**: Sentry and UptimeRobot cannot push on free. It would also put a PAT with `repo` scope ([required](https://docs.github.com/en/rest/repos/repos#create-a-repository-dispatch-event) for classic PATs) in a Worker |
| **B. Poll gate + investigator + publisher in one Action** | $0 | $0.35–4 | 5–20 min after each poll | ~1 day | yes, on the runner | **Recommended** |
| C. [Routines](https://code.claude.com/docs/en/routines) (schedule or `/fire` API trigger) | $0 if polled by script; scheduled polling burns subscription usage | subscription usage, not dollars | minutes to the poll | ~½ day | yes, in the cloud sandbox | Strong runner-up, but see below |
| D. Agent SDK or [Managed Agents](https://platform.claude.com/docs/en/about-claude/pricing) | host cost | tokens + $0.08 per session-hour | poll-bound | 2+ days | partly | Overbuilt; still needs a host for the poller |
| E. Sentry Seer Autofix | paid add-on | paid | Sentry-only | low | no | Excluded: paid, and blind to UptimeRobot and Railway |
| F. Digest only (B with the investigator off) | $0 | about $0.02 | poll-bound | 2–3 h | n/a | This is **phase 0** of B |

**Why C ranks second.** The routines `/fire` trigger takes a freeform `text` body, which the platform wraps as untrusted data, and the docs list alert triage as a use case. Four things count against it here:
- Branch rules are applied to "the GitHub access you connected", so a rule your own access can bypass doesn't stop the run's push. Protecting `main` from the agent would mean giving up your direct pushes.
- Every included connector is fully usable. Railway's connector includes `set-variables` and `redeploy`, and its `list-webhooks` returns your Discord webhook URL in full.
- Routines are a research preview and the `/fire` beta header may change.
- They need a claude.ai subscription.

Two strengths are worth keeping: **API credentials** that the agent never sees (Pro/Max), and the repo's `.claude/settings.json` deny rules do apply in single-repo sessions. Revisit C if B proves a burden to maintain.

## 4. Design

```
hourly cron ─► gate (code) ─► bundle ─► investigator (Sonnet 5.5, no secrets, read-only token)
                 │ polls Sentry, UptimeRobot, /health        │ emits patch.diff + report.json
                 │ dedupes, merges, enforces caps            ▼
                 └──────────────────────────────► publisher (code, only writer)
                                                    verify ─► PR (public-safe) or private report
                                                    notify ─► Discord or Telegram (adapter)
```

- **Gate.**
  - **Query.** Unresolved Sentry issues that are new or regressed since the last cursor, new UptimeRobot incidents, and a `/health` snapshot.
  - **Merging.** Signals within ±15 minutes become one case.
  - **Case key.** `sentry:<shortId>` plus a regression marker, `uptimerobot:<incidentId>`, or a deploy marker.
  - **Ledger.** Held in the Actions cache. Losing it costs one repeat investigation per unresolved issue, bounded by the run cap. It stores only IDs, timestamps and verdict enums, because public-repo caches are readable by fork PR workflows.
- **Evidence bundle** is assembled by code, so the decisive evidence is guaranteed present. The Sentry connector's default issue view **omits breadcrumbs**, and those were the key to incident 1 (`html.translated-ltr`, clicks on `font > font`). The bundle fetches them explicitly, with release, tags, component stack, and the UptimeRobot incident and response body. It is never uploaded as an artifact, because artifacts and Actions logs on a public repo are public.
- **Caps (all enforced outside the model):**
  - 3 investigator runs/day.
  - 80 turns/run.
  - 45 min job timeout.
  - One retry per case per 24 h.
  - Circuit breaker: two consecutive investigator failures stop the pipeline and notify.
  - Dollar backstop: $15/month hard limit on a dedicated API workspace. Per Anthropic's rate-limit docs, workspace limits [can be set per workspace](https://platform.claude.com/docs/en/api/rate-limits) and requests stop at the cap.
- **Verifier** (in the publisher, plain code), before anything is published:
  1. A new test must fail on the base commit.
  2. The same test must pass with the patch.
  3. Reverting only the fix must turn it red again (mutation check).
  4. `npm run test:all` must be green.
  5. The report must declare a verdict, a confidence and a positive control. A report lacking any of these is treated as no-fix.

  This makes a cheaper or weaker model *safe*: a bad model fails the check and wastes cents, rather than opening a convincing wrong PR. It addresses the QA-fleet lesson that 2 of 10 agents were invalid.
- **Verdicts** are `code-bug`, `external`, `noise`, `needs-more-evidence`. `external` and `noise` are first-class outcomes with no branch.

## 5. Costs and model options

### Anthropic API (v1 default)

Prices per MTok ([source](https://platform.claude.com/docs/en/about-claude/pricing)): Sonnet 5.5 $2 in / $10 out / $0.20 cache read; Haiku 4.5 $1 / $5; Opus 5.5 $4 / $20 / $0.20 cache read.

Assumed token shapes (est.): light case 15 turns, 0.5M cached reads, 60k cache writes, 8k output. Heavy case 60 turns, 6M cached reads, 250k writes, 60k output.

| Case | Sonnet 5.5 | Opus 5.5 | Haiku gate |
|---|---|---|---|
| Light (external/noise) | ~$0.35 | ~$0.6 | ~$0.01 |
| Heavy (like incident 1) | ~$2.5 (range $1.5–4) | ~$3.7 | n/a |

At about 3 incidents a month (two light, one heavy) that is roughly **$3, with a $10 ceiling** including retries and eval runs. I would skip the Haiku gate in v1: it saves about $0.30 on a noise case and adds a moving part. Opus is a manual escalation input, not automatic.

### OpenRouter

- **Price.** Prices pulled from OpenRouter's public models list today: DeepSeek V4 Pro $0.209 in / $0.418 out / $0.017 cache read; Qwen3-Coder $0.30 / $1.00 / $0.10; MiniMax M3 $0.30 / $1.20; gpt-oss-120b $0.037 / $0.17. That is roughly 5–50× cheaper per token than Sonnet 5.5. Heavy case, est.: **$0.2–1.3** on DeepSeek V4 Pro (the spread is whether the provider honours prompt caching), about $0.7–1.9 on Qwen3-Coder.
- **Terms.** [No inference markup; 5.5% fee ($0.80 minimum) on credit purchases](https://openrouter.ai/docs/faq). Prompts are not logged by default. Free variants are limited to 50 requests/day, or 1,000/day with $10 of credits. An agent turn is one request, so a 60-turn run eats the no-credit allowance.
- **Real savings.** At your volume, the saving versus Sonnet is **at most a few dollars a month**.
- **Gotchas:**
  - [Anthropic does not support routing Claude Code to non-Claude models](https://code.claude.com/docs/en/llm-gateway), and [OpenRouter's own guide](https://openrouter.ai/docs/guides/coding-agents/claude-code-integration) says it "may not work correctly with other providers". A non-Claude model therefore needs a different agent harness, with different tools and prompts.
  - Provider choice matters: several of the cheapest models are hosted by providers with different retention terms. Pin US providers and the zero-retention routing toggle ⚠ (check the exact parameter before use).
  - Cache hit rates vary by provider.
  - Weaker agentic reliability is the real cost, not dollars.
- **Best use: a test bench.** OpenRouter rents the same open weights you would run locally (for example `qwen/qwen3-coder-30b-a3b-instruct` at $0.07/$0.28). Running the replay benchmark there costs cents and tells you whether a candidate is worth serving locally, before you depend on local hardware. Caveat: hosted providers usually run higher precision than your local Q4, so local will be somewhat worse.

### Local on a Mac mini M6, 32 GB

The M6 mini exists (announced 2026-08-25, shipping 2026-09-22). Third-party coverage ([aicybr](https://aicybr.com/blog/apple-mac-mini-m6-m5-pro-mac-studio-m5-ultra-2026), [starryhope](https://www.starryhope.com/minipcs/models/mac-mini-2026-m6/)) puts the 24/32 GB configurations at 170 GB/s memory bandwidth ⚠ (confirm on Apple's spec page).

| Candidate | Size at Q4 | Throughput ceiling (bandwidth ÷ bytes per token, est.) | Notes |
|---|---|---|---|
| Qwen3-Coder 30B-A3B (MoE, 3.3B active) | ~19 GB | ~85–95 tok/s; expect 35–60 | RL-trained on SWE-style tasks, 256K context; best fit for 32 GB per [roundups](https://www.morphllm.com/best-ollama-models) |
| Qwen3.6-27B (dense) | ~16 GB | ~10 tok/s; expect 7–9 | Highest claimed SWE-bench Verified (77.2%, blog claim, not independently verified) |
| Devstral 24B | ~14 GB | ~11 tok/s | Co-designed for agent scaffolds; 46.8% SWE-bench Verified (blog claim) |

- **Gotchas:**
  - **Self-hosted runners.** GitHub: ["Self-hosted runners should almost never be used for public repositories"](https://docs.github.com/en/actions/reference/security/secure-use). Anyone can open a PR that runs on your machine. **Do not register the Mac mini as an Actions runner for this repo.** Run the same gate and investigator as a pull-based `launchd` job that only makes outbound calls, in a dedicated macOS user or VM with no keychain access, a fresh clone per case, and no secrets in the investigator's environment.
  - **Memory.** 32 GB is tight: macOS, the model and the KV cache leave little for Node, the test suite and a headless browser. Context has to stay around 64–100k, which fights the minified-bundle and source-map reading that incident 1 needed.
  - **Prefill speed.** Agent loops resend context every turn. Without prefix caching, 60 turns × 80k tokens is about 4.8M prompt tokens, hours at plausible prefill speeds (est.). Measure before trusting it.
  - **Single point of failure.** If the Mac sleeps, updates or loses Wi-Fi, nothing watches. It needs a dead-man's switch (a heartbeat the monitor alerts on when it stops) and stateless catch-up from the ledger.
  - **Unsupported client.** Same non-Claude harness issue as OpenRouter.
- **Pay-back.** Marginal cost is about zero, but at $1–10/month of API spend this workload alone never pays back the hardware. Buy the machine for other reasons and treat this as a free rider.

### Suggested path

1. v1: Sonnet 5.5 on the API, GitHub Actions, as above.
2. Deliverable 3 adds a model-profile switch to the benchmark and runs each candidate three times per incident. First through OpenRouter (DeepSeek V4 Pro, Qwen3-Coder, MiniMax M3), then the local Qwen3-Coder 30B on the Mac. Pass means the correct verdict on both incidents and a verifier-clean patch on incident 1, in at least 2 of 3 runs.
3. Promote a cheaper model only if it passes. The local model's likely first role is a **private pre-triage** (external vs code-bug, plus drafting the notification), with Sonnet reserved for fixes.

## 6. Safety: threat → control

| Threat | Control |
|---|---|
| Agent pushes to or deploys `main` | Investigator token is read-only ⚠ (claude-code-action may insist on a write-capable token; if so, call the CLI or Agent SDK directly in the job instead). Publisher pushes only `incident/*`. A ruleset blocks `main` for the bot but not for you. **Canary test** before go-live: a deliberate bot push to `main` must be rejected. Railway deploys `main` only, behind CI ⚠ confirm PR/preview environments are off |
| Agent changes Railway variables, monitors or alert rules | The investigator has no connector and no secret. Credentials live only in the gate step, as read-only tokens. The Railway token is **excluded in v1**, so the gate uses only public `/health` |
| Prompt injection via Sentry events | Anyone with the public DSN can submit event text. Bundle content is wrapped as untrusted data. The verifier and caps bound what a hijacked run can do, because it cannot publish anything unchecked |
| Cost DoS | Run caps, circuit breaker, $15 workspace cap |
| False positive or silently ignored action | Failing → passing test, mutation check, and a required positive control, all checked by code |
| Public disclosure of a vulnerability | See §7 |
| Log or artifact leakage | `show_full_output` stays off, the bundle is never uploaded, and the transcript is never printed |
| Secrets | GitHub Secrets only, scoped to the gate/publisher steps. No `.env` in the repo |

## 7. Disclosure policy (private-first)

The repo and its Actions logs are public. Rules:
- The agent labels each report `sensitivity: private|public`. Code overrides to **private** for anything touching `server/client-ip.js`, `server/sentry-tunnel.js`, origin or rate-limit checks, resume tokens or abuse, and defaults to private when unsure.
- `private` reports and patches go **only** to the chat channel, as a message plus an attached report and `git format-patch` file. No public branch is created.
- `public` fixes open a PR, with the evidence in the body and no exploit detail.
- `external` and `noise` verdicts are private by default.

## 8. Decisions for you

1. **Channel: Discord or Telegram.** Both are one `curl` behind an adapter. Discord's webhook is scoped to one channel, which is less privilege. A Telegram bot token is broader but has better phone notifications.
2. **Billing path.** I assume v1 pays via a dedicated Console API workspace. Say if you'd rather use a subscription token, which shares limits with your interactive sessions.
3. **Railway read token in the gate.** Default **no**, which means incident 2 can reach "external, medium-high confidence" from the UptimeRobot response body plus `/health` uptime, but not the HTTP-log confirmation.
4. **Approve this doc** so I draft the playbook (deliverable 2).

## 9. Status and how to resume

**Decided so far (2026-10-02):**
- Poll cadence defaults to 4 h, adjustable without a commit (`POLL_INTERVAL_HOURS` repo variable).
- Disclosure is private-first (§7).
- Results go to a chat ping plus a PR. Linear was not chosen; revisit sharing a pipeline with the unbuilt feedback "Phase 2" agent when that is built.
- Billing path is **undecided**. You are weighing OpenRouter and local models, and plan to buy a Mac mini M6 with 32 GB (not yet bought). §5 holds the analysis.

**Still open:** Discord vs Telegram; billing path; Railway read token (default no); approval of this doc.

**Unverified (⚠), check before relying on them:**
- Read-only Sentry org token works on the free plan.
- UptimeRobot API is readable on the free plan.
- claude-code-action can run with a read-only token.
- Railway PR or preview environments are off.
- OpenRouter's exact zero-retention routing parameter.
- M6 32 GB memory bandwidth of 170 GB/s (third-party sources).

Prices, limits and plan terms drift, and Routines are a research preview. Re-check §2 and §5 before building.

**Benchmark references (for deliverable 3):**
- Incident 1: Sentry `HUDDLE-PLAY-ROOM-3` and `-4` (browser project), first seen 2026-10-01 02:39 UTC on release `huddle-play-room@1.22.3`. Chrome 154 on Windows, locale `es`, error `removeChild`. Fixed in `44414f6` (v1.22.4). Replay from `4902896`, the commit before the fix. The Sentry connector's default issue view omits breadcrumbs; `get_issue_breadcrumbs` is a separate call.
- Incident 2: UptimeRobot incident `363590436368974979`, monitor `804033693`. The API shows it started 2026-09-30 07:38 UTC and lasted 5 min, with a 404 on `/health`. The response body was Railway's own "Application not found" page. No code change was needed.

**Next steps:** deliverable 2 (the playbook), then deliverable 3 (the replay evaluation). Suggested build order after both: gate → bundle → investigator → verifier/publisher → notifier → `main`-push canary test.

**To resume:** tell Claude "Resume the incident-response automation from `docs/incident-response-automation-2026-10.md`", and it will pick up from §8–9.

## Sources

- [Claude pricing](https://platform.claude.com/docs/en/about-claude/pricing), [rate and spend limits](https://platform.claude.com/docs/en/api/rate-limits)
- Claude Code: [Routines](https://code.claude.com/docs/en/routines), [cloud sessions](https://code.claude.com/docs/en/claude-code-on-the-web), [cloud environments](https://code.claude.com/docs/en/cloud-environments), [GitHub Actions](https://code.claude.com/docs/en/github-actions), [LLM gateway](https://code.claude.com/docs/en/llm-gateway)
- [claude-code-action](https://github.com/anthropics/claude-code-action) and its [security notes](https://github.com/anthropics/claude-code-action/blob/main/docs/security.md)
- [Sentry pricing](https://docs.sentry.io/pricing/), [Seer](https://docs.sentry.io/product/ai-in-sentry/seer/)
- [UptimeRobot webhooks](https://uptimerobot.com/integrations/webhooks-integration), [Railway webhooks](https://docs.railway.com/guides/webhooks)
- [Cloudflare Workers limits](https://developers.cloudflare.com/workers/platform/limits/), [Email Routing limits](https://developers.cloudflare.com/email-routing/limits)
- GitHub: [events](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows), [billing](https://docs.github.com/en/billing/managing-billing-for-your-products/managing-billing-for-github-actions/about-billing-for-github-actions), [secure use](https://docs.github.com/en/actions/reference/security/secure-use)
- OpenRouter: [FAQ](https://openrouter.ai/docs/faq), [Claude Code guide](https://openrouter.ai/docs/guides/coding-agents/claude-code-integration), public models list (pulled 2026-10-02)
- Mac mini M6 and local-model coverage: [aicybr](https://aicybr.com/blog/apple-mac-mini-m6-m5-pro-mac-studio-m5-ultra-2026), [starryhope](https://www.starryhope.com/minipcs/models/mac-mini-2026-m6/), [morphllm](https://www.morphllm.com/best-ollama-models). Secondary sources, treat as claims.
