"use strict";
// Fix plan 4.2: a required item that is unknown holds "Strongly pursue" but
// no longer caps the score at 74. Saved scores are recalculated from their
// ratings in the app, outdated scores stay visible, and only pipeline cards
// and opened opportunities are re-scored. Synthetic data; no network.
const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("fs"), vm = require("vm");
const M = require("../assets/matching");

const ORG = "org-1";
const all = (state, value) => M.FACTORS.map((f) => ({ id: f.id, state, value }));
// A row as the old arithmetic saved it: 86 underneath, capped at 74.
function cappedRow(id, extra = {}) {
  const r = M.computeHeadline(all("MATCH", 86).map((x) => (x.id === "eligibility" ? { id: x.id, state: "UNKNOWN", value: null, required: true, reason: "The opportunity requires 501(c)(3) status but the profile does not confirm it." } : x)));
  return { org_id: ORG, opportunity_id: id, headline_score: 74, recommendation: "Worth reviewing", confidence: r.confidence, factors: r.factors, rubric_version: M.RUBRIC_VERSION, source_stale: false, eligibility_status: "ELIGIBLE", eligibility_reasons: [], ...extra };
}

function harness(rows) {
  const code = fs.readFileSync("app.html", "utf8").match(/\/\* Opportunity Assist — MVP app[\s\S]*?<\/script>/)[0].replace(/<\/script>$/, "")
    .replace(/\n  boot\(\);\n\}\)\(\);\s*$/, "\n  window.testApp={state,fitFromScore,loadFitScores,refreshStale,scoreLabel};\n})();");
  const scored = [];
  const query = (table) => {
    const q = { select() { return q; }, eq() { return q; }, order() { return q; }, range() { return q; },
      then(resolve, reject) { return Promise.resolve({ data: table === "fit_scores" ? rows : [], error: null }).then(resolve, reject); } };
    return q;
  };
  const sb = { from: query, auth: { getSession: () => Promise.resolve({ data: { session: { access_token: "token" } } }) } };
  const window = { OAOpportunityWorkflow: require("../assets/opportunity-workflow"), OAMatching: M, OA_CONFIG: {}, supabase: { createClient: () => sb }, addEventListener() {} };
  const fetch = (url, init) => {
    const ids = JSON.parse(init.body).opportunity_ids;
    scored.push(...ids);
    return Promise.resolve({ status: 200, json: () => Promise.resolve({ results: ids.map((id) => ({ ...cappedRow(id), headline_score: 90, factors: M.computeHeadline(all("MATCH", 90)).factors, recommendation: "Strongly pursue", confidence: 1 })) }) });
  };
  const context = { window, document: { getElementById() { return {}; }, createElement() { return { innerHTML: "", content: { firstChild: {} } }; } }, console, Promise, Set, fetch, alert() {} };
  vm.runInNewContext(code, context);
  const app = window.testApp;
  Object.assign(app.state, { org: { id: ORG }, user: { id: "u1" }, subscription: { status: "active" }, view: "settings", pipeline: [], opps: [] });
  return { app, scored };
}
const settle = () => new Promise((r) => setTimeout(r, 20));

test("a saved 74 that was capped shows its real score, with the hold in words", () => {
  const { app } = harness([]);
  const fit = app.fitFromScore(cappedRow("a"));
  assert.equal(fit.headline, 86);
  assert.equal(fit.rec, "Worth reviewing");
  assert.deepEqual(fit.holds.map((h) => h.confirm), ["Confirm 501(c)(3) status"]);
  assert.equal(app.scoreLabel(fit), "Worth reviewing · confirm 501(c)(3) status");
  assert.equal(M.isStrong(fit), false, "not counted as a strong match until confirmed");
});

test("outdated scores stay visible and are re-scored only for pipeline cards and opened opportunities", async () => {
  const rows = ["p1", "p2", "other", "fresh"].map((id) => cappedRow(id, { source_stale: id !== "fresh" }));
  const { app, scored } = harness(rows);
  await app.loadFitScores();
  assert.deepEqual(Object.keys(app.state.fit).sort(), ["fresh", "other", "p1", "p2"], "nothing is dropped");
  assert.equal(app.state.fit.other.stale, true);
  assert.equal(app.state.fit.fresh.stale, false);
  assert.equal(app.scoreLabel(app.state.fit.other), "Worth reviewing · outdated");
  // The pipeline asks for its active cards; the fresh score and unopened leads are left alone.
  assert.equal(app.refreshStale(["p1", "p2", "fresh"]), 2);
  assert.equal(app.refreshStale(["p1"]), 0, "never bought twice in a session");
  await settle();
  assert.deepEqual(scored.sort(), ["p1", "p2"]);
  assert.equal(app.state.fit.p1.headline, 90);
  assert.equal(app.state.fit.p1.stale, false);
  assert.equal(app.state.fit.other.stale, true, "an outdated lead waits until it is opened");
  // Opening it re-scores it.
  assert.equal(app.refreshStale(["other"]), 1);
  await settle();
  assert.deepEqual(scored.sort(), ["other", "p1", "p2"]);
});

test("without an active subscription nothing is re-scored", async () => {
  const { app, scored } = harness([cappedRow("p1", { source_stale: true })]);
  app.state.subscription = null;
  await app.loadFitScores();
  assert.equal(app.refreshStale(["p1"]), 0);
  await settle();
  assert.deepEqual(scored, []);
});

test("the scoring prompt limits 'required' to eligibility and geography", () => {
  const src = fs.readFileSync("netlify/functions/score-opportunities.js", "utf8");
  assert.match(src, /required=true only on the eligibility or geography factor/);
  assert.match(src, /simply does not state is UNKNOWN with required=false/);
});

test("Grant Factory offers its approved 501(c)(3), UEI and SAM facts to the Funding Radar profile, read only", async () => {
  const { service } = require("../netlify/lib/grant-factory/service");
  const { createTestRepo, ORG: GF_ORG } = require("./helpers/grant-db");
  const C = require("../netlify/lib/grant-factory/core");
  const { pg, owner, repo } = await createTestRepo();
  try {
    const fact = (key, name, value, extra = {}) => ({ table: "gf_facts", id: C.randomUUID(), content: { org_id: GF_ORG, program_id: null, fact_key: key, display_name: name, value,
      verification_status: "APPROVED", grant_use_allowed: true, external_use_allowed: true, sensitivity_level: "PUBLIC", source_reference: "IRS determination letter", source_locator: "Page 1",
      approved_by: "synthetic", approved_at: "2026-01-01T00:00:00.000Z", ...extra } });
    await repo.writeBrain(owner, await repo.brain(owner), [fact("tax_status", "501(c)(3) status", "501(c)(3) public charity"), fact("uei", "UEI", "SYNTH1234567"),
      fact("sam_status", "SAM registration status", "Active", { verification_status: "NEEDS_VERIFICATION", grant_use_allowed: false })]);
    const before = (await repo.brain(owner)).revision;
    const r = await service(repo, { enabled: false }, { dispatch: async () => {} }).handle(owner, { action: "radar_profile" });
    const by = Object.fromEntries(r.fields.map((f) => [f.id, f]));
    assert.deepEqual([by.tax_status.value, by.tax_status.target, by.tax_status.source], ["501(c)(3) public charity", "certifications", "IRS determination letter · Page 1"]);
    assert.deepEqual([by.uei.value, by.uei.target], ["SYNTH1234567", "uei"]);
    assert.deepEqual([by.sam_status.status, by.sam_status.value], ["NEEDED", ""], "an unapproved fact is never offered");
    assert.match(by.sam_status.hints.join(" "), /waiting in Truth Review/);
    assert.equal((await repo.brain(owner)).revision, before, "nothing was written");
  } finally { await pg.close(); }
});
