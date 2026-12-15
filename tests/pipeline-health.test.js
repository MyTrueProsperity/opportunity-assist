"use strict";
// Fix plan Phase 4: Capture Pipeline readiness badges, the reason gate for
// low-fit cards, giving-practice geography, junk/stale/duplicate flags and
// Qualified aging. Synthetic records, with the Weyenberg page's own sentence.
const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("fs"), vm = require("vm");
const H = require("../assets/pipeline-health");
const M = require("../assets/matching");
const C = require("../netlify/lib/grant-factory/core");
const Readiness = require("../netlify/lib/grant-factory/readiness");
const { service } = require("../netlify/lib/grant-factory/service");
const { createTestRepo, ORG } = require("./helpers/grant-db");

const ORG_AREA = { service_areas: "Seminole County, Orange County, Central Florida, Florida" };
const WEYENBERG = "There are no geographic limitations; however, the trust has a practice of primarily supporting charitable organizations in Milwaukee, Wisconsin, and Palm Beach, Florida.";
const TODAY = "2026-12-15";
const aiFit = (headline) => { const r = M.computeHeadline(M.FACTORS.map((f) => ({ id: f.id, state: headline >= 60 ? "MATCH" : "PARTIAL", value: headline }))); return { headline: r.headline, rec: r.recommendation, factors: r.factors, confidence: r.confidence, holds: [] }; };

test("titles that repeat the funder read as one name; real program names stay", () => {
  assert.equal(H.cleanTitle("Walmart Spark Good Local Grants: Spark Good Local Grants"), "Walmart Spark Good Local Grants");
  assert.equal(H.cleanTitle("Frank L. Weyenberg Charitable Trust: The Frank L. Weyenberg Charitable Trust"), "Frank L. Weyenberg Charitable Trust");
  assert.equal(H.cleanTitle("McKeen Fund Grants: McKeen Fund Grant"), "McKeen Fund Grants");
  assert.equal(H.cleanTitle("Brooks and Joan Fortune Family Foundation: Brooks and Joan Fortune Fou"), "Brooks and Joan Fortune Family Foundation");
  assert.equal(H.cleanTitle("Taco Bell Foundation: Live Más Scholarship and Community Grants"), "Taco Bell Foundation: Live Más Scholarship and Community Grants");
  assert.equal(H.cleanTitle("MetLife Foundation: 2024 Community Impact Grant Program"), "MetLife Foundation: 2024 Community Impact Grant Program");
});

test("a giving practice outside the service area lowers the fit with a warning; inside it, nothing changes", () => {
  const p = H.practice([{ text: WEYENBERG, source: "Funder page" }], ORG_AREA);
  assert.deepEqual(p.places, ["Milwaukee", "Palm Beach"], "cities are compared, not the states around them");
  assert.equal(p.outside, true);
  assert.equal(H.practiceNote(p), "Gives mostly in Milwaukee and Palm Beach; you serve Seminole County, Orange County, Central Florida, Florida. Fit lowered, not excluded.");
  const fit = H.adjust(aiFit(84), p);
  assert.ok(fit.headline < 84 && fit.headline > 25, "lowered, not excluded: " + fit.headline);
  assert.equal(fit.adjusted_from, 84);
  assert.equal(fit.factors.find((f) => f.id === "geography").state, "PARTIAL");
  assert.equal(fit.rec, "Worth reviewing", "a funder that mostly gives elsewhere is not a strong pursue");
  assert.equal(M.isStrong({ ...fit, rubric_version: M.RUBRIC_VERSION }), false);
  assert.equal(H.practice([{ text: "The fund primarily supports nonprofits in Orange and Seminole counties." }], ORG_AREA).outside, false);
  assert.equal(H.practice([{ text: "Applications are generally reviewed in May at the grant meeting." }], ORG_AREA), null, "a month is not a place");
  assert.equal(H.adjust(aiFit(84), null).headline, 84);
  const estimate = H.adjust({ estimate: true, headline: 75 }, p);
  assert.equal(estimate.headline, 75, "an estimate keeps its number");
  assert.match(estimate.practice_note, /Milwaukee/);
});

test("cards flag low fit without a reason, 60 days idle, stale cycles, bad amounts, missing funders and duplicates", () => {
  const card = (extra) => ({ id: C.randomUUID(), stage: "Qualified", title: "Synthetic Foundation: Youth Jobs", opportunity_id: C.randomUUID(), updated_at: "2026-12-01T00:00:00Z", notes: "", ...extra });
  const kinds = (p, ctx) => H.flags(p, { today: TODAY, opp: { id: p.opportunity_id, summary: "", deadline: "2027-03-01" }, ...ctx }).map((x) => x.kind);
  assert.deepEqual(kinds(card(), { fit: aiFit(45) }), ["LOW_FIT"]);
  const reasoned = card({ notes: H.reasonNote(45, "The program officer invited us.", TODAY) });
  assert.deepEqual(kinds(reasoned, { fit: aiFit(45) }), []);
  assert.match(reasoned.notes, /^Reason to qualify below 60% fit \(45%, Dec 15, 2026\): The program officer invited us\.$/);
  assert.deepEqual(kinds(card(), { fit: { estimate: true, headline: 45 } }), [], "estimates never need a reason");
  const idle = H.flags(card({ updated_at: "2026-10-06T00:00:00Z" }), { today: TODAY, opp: { id: "x", deadline: "2027-03-01" }, fit: aiFit(80) });
  assert.deepEqual(idle.map((x) => [x.kind, x.label]), [["IDLE", "No activity in 70 days"]]);
  assert.deepEqual(kinds(card({ updated_at: "2026-10-06T00:00:00Z" }), { fit: aiFit(80), lastActivity: "2026-12-07T15:00:00Z" }), [], "Grant Factory work counts as activity");
  assert.deepEqual(kinds(card({ title: "MetLife Foundation: 2024 Community Impact Grant Program" }), { opp: { id: "m", deadline: null }, fit: aiFit(80) }), ["STALE"]);
  assert.deepEqual(kinds(card({ title: "Synthetic Fund: FY2026/2027 Community Grants" }), { opp: { id: "m", deadline: null }, fit: aiFit(80) }), [], "a cycle that names this year is current");
  assert.deepEqual(kinds(card({ title: "NOI: PROSPECT Program for Critical Technologies" }), { opp: { id: "n", funding_amount: 1, funding_amount_label: "Up to $1", deadline: "2027-01-15", summary: "Golden Field Office: The U.S. Department of Energy intends to establish..." }, fit: aiFit(80) }), ["AMOUNT"]);
  const nf = H.flags(card({ title: "Device Application", stage: "Submitted" }), { today: TODAY, opp: { id: "d", summary: "Aeras Foundation distributes refurbished electronic devices." } });
  assert.deepEqual(nf.map((x) => [x.kind, x.detail]), [["NO_FUNDER", "No funder named on this card. The listing points to Aeras Foundation."]]);
  assert.equal(H.noFunder("Advanced Technological Education", { id: "f", summary: "National Science Foundation: Advanced Technological Education." }), null, "a federal listing names its agency");
  assert.match(H.flags(card({ title: "Total Force eLearning" }), { today: TODAY, opp: { id: "t", summary: "View the full notice on SAM.gov for complete requirements and attachments.", deadline: "2027-01-01" }, fit: aiFit(80) })[0].detail, /Open the source to find who is funding it/);
  const a = card({ title: "VyStar Foundation Youth Grant Cycle: VyStar Foundation Youth Grant Cycle" }), b = card({ title: "VyStar Foundation Youth Grant Cycle", stage: "Ideas" });
  const dupes = H.duplicates([a, b]);
  assert.equal(dupes[a.id].id, b.id);
  assert.match(H.flags(a, { today: TODAY, opp: { id: "v", deadline: "2027-01-01" }, fit: aiFit(80), duplicateOf: dupes[a.id] })[0].detail, /Looks like “VyStar Foundation Youth Grant Cycle” in Ideas/);
  assert.deepEqual(H.board(Array.from({ length: 16 }, () => card())).map((x) => x.kind), ["QUALIFIED_SIZE"]);
  assert.deepEqual(H.board(Array.from({ length: 15 }, () => card())), []);
});

test("Grant Factory warns about a giving practice outside the service area, and never blocks on it", async () => {
  const { pg, owner, repo } = await createTestRepo();
  try {
    await repo.writeBrain(owner, await repo.brain(owner), [{ table: "gf_facts", id: C.randomUUID(), content: { org_id: ORG, program_id: null, fact_key: "service_area", display_name: "Service area", value: "Seminole County, Orange County, Central Florida",
      verification_status: "APPROVED", grant_use_allowed: true, external_use_allowed: true, sensitivity_level: "PUBLIC", source_reference: "Organization profile", source_locator: "Service area", approved_by: "synthetic", approved_at: "2026-01-01T00:00:00.000Z" } }]);
    const brain = await repo.brain(owner);
    const app = { id: C.randomUUID(), content: { eligibility: [] }, questions: [] };
    const reading = { blocks: [{ title: "Weyenberg page", locator: "Overview", text: WEYENBERG }] };
    const item = Readiness.evaluate(app, brain, reading).items.find((i) => i.id === "eligibility");
    assert.equal(item.status, "SUGGESTED");
    assert.match(item.detail, /Giving practice: the funder mostly supports Milwaukee and Palm Beach; your service area is Seminole County, Orange County, Central Florida\. Not excluded; expect a lower fit\./);
    assert.equal(Readiness.evaluate(app, brain, reading).can_draft, true);
    assert.doesNotMatch(Readiness.evaluate(app, brain, { blocks: [] }).items.find((i) => i.id === "eligibility").detail, /Giving practice/);
  } finally { await pg.close(); }
});

test("pipeline readiness: application link, login portal and questions for each card, from Grant Factory, read only", async () => {
  const f = await createTestRepo();
  try {
    await f.pg.exec(`alter table opportunities add column deadline timestamptz, add column source_active boolean default true, add column funding_program_id uuid, add column source_cycle_id uuid, add column source_url text, add column summary text;
      create table pipeline_items(id uuid primary key,org_id uuid,title text,stage text,opportunity_id uuid,updated_at timestamptz default now());
      create table funding_programs(id uuid primary key,source_name text,canonical_program_name text,source_url text,application_url text,review_status text,last_verified_at timestamptz,award_min numeric,award_max numeric);
      create table funding_cycles(id uuid primary key,program_id uuid,cycle_key text,deadline timestamptz,status text);`);
    const add = async (title, program) => {
      const pid = C.randomUUID(), opp = C.randomUUID(), item = C.randomUUID();
      await f.pg.query("insert into funding_programs(id,source_name,canonical_program_name,application_url,source_url,review_status) values($1,$2,$3,$4,$5,'APPROVED')", [pid, title, title + " grants", program.application_url || null, program.source_url || null]);
      await f.pg.query("insert into opportunities(id,title,funding_program_id,source_url) values($1,$2,$3,$4)", [opp, title, pid, program.source_url || null]);
      await f.pg.query("insert into pipeline_items(id,org_id,title,stage,opportunity_id) values($1,$2,$3,'Qualified',$4)", [item, ORG, title, opp]);
      return item;
    };
    const portalCard = await add("Synthetic Trust", { source_url: "https://example.org/trust", application_url: "https://www.cybergrants.com/wfps/common_grant_application" });
    const linkCard = await add("Synthetic Fund", { application_url: "https://example.org/apply.pdf" });
    const bareCard = await add("Synthetic Society", {});
    const svc = service(f.repo, { enabled: false }, { applicationFetch: () => assert.fail("a login portal is never fetched") });
    let app = await svc.handle(f.owner, { action: "import_pipeline", pipeline_item_id: portalCard });
    app = await svc.handle(f.owner, { action: "attach_application", application_id: app.id, revision: app.revision, text: "1. Describe your program.\nMaximum 250 words.\n\n2. What results do you expect?\nMaximum 250 words." });
    const before = (await f.repo.brain(f.owner)).revision;
    const r = (await svc.handle(f.owner, { action: "pipeline_readiness" })).items;
    assert.deepEqual([r[portalCard].application_id, r[portalCard].portal, r[portalCard].questions], [app.id, "CyberGrants", 2]);
    assert.deepEqual([r[linkCard].application_id, r[linkCard].link, r[linkCard].questions], [null, "FOUND", 0]);
    assert.deepEqual([r[bareCard].link, r[bareCard].portal], ["NONE", null]);
    assert.equal((await f.repo.brain(f.owner)).revision, before, "nothing was written");
  } finally { await f.pg.close(); }
});

// The real app script, run against stubs, for the reason gate.
function appHarness(pipeline, fits, answer) {
  const code = fs.readFileSync("app.html", "utf8").match(/\/\* Opportunity Assist — MVP app[\s\S]*?<\/script>/)[0].replace(/<\/script>$/, "")
    .replace(/\n  boot\(\);\n\}\)\(\);\s*$/, "\n  window.testApp={state,moveCard,qualifyReason};\n})();");
  const updates = [], activity = [];
  const query = (table) => {
    const q = { value: null, select() { return q; }, eq() { return q; }, order() { return q; }, range() { return q; }, not() { return q; }, limit() { return q; },
      update(v) { updates.push({ table, v }); return q; }, insert(v) { activity.push(v); return q; },
      then(resolve, reject) { return Promise.resolve({ data: [], error: null }).then(resolve, reject); } };
    return q;
  };
  const sb = { from: query, auth: { getSession: () => Promise.resolve({ data: { session: { access_token: "t" } } }) } };
  const prompts = [];
  const window = { OAOpportunityWorkflow: require("../assets/opportunity-workflow"), OAMatching: M, OAPipelineHealth: H, OA_CONFIG: {}, supabase: { createClient: () => sb }, addEventListener() {},
    prompt: (q) => { prompts.push(q); return answer; } };
  // An unlisted view paints nothing, so moveCard's repaint needs no page.
  const context = { window, document: { body: { appendChild() {} }, getElementById() { return null; }, querySelectorAll() { return []; }, createElement() { return { innerHTML: "", content: { firstChild: {} } }; } }, console, Promise, Set, setTimeout, fetch: () => Promise.resolve({ ok: false }), alert() {} };
  vm.runInNewContext(code, context);
  const app = window.testApp;
  Object.assign(app.state, { org: { id: "org", service_areas: "Central Florida" }, user: { id: "u" }, view: "none", pipeline, opps: pipeline.map((p) => ({ id: p.opportunity_id, title: p.title })), fit: fits });
  return { app, updates, prompts };
}

test("moving a card under 60% fit into Qualified asks why and saves the reason in its notes", async () => {
  const card = { id: "c1", stage: "Ideas", title: "Synthetic Fund: Youth Jobs", opportunity_id: "o1", notes: "Met the program officer." };
  let h = appHarness([card], { o1: aiFit(45) }, "");
  h.app.moveCard("c1", "Qualified");
  assert.equal(card.stage, "Ideas", "no reason, no move");
  assert.match(h.prompts[0], /has a 45% fit\. Cards under 60% need a reason/);
  h = appHarness([card], { o1: aiFit(45) }, "The program officer invited us to apply.");
  h.app.moveCard("c1", "Qualified");
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(card.stage, "Qualified");
  const saved = h.updates.find((u) => u.table === "pipeline_items").v;
  assert.equal(saved.stage, "Qualified");
  assert.match(saved.notes, /^Met the program officer\.\n\nReason to qualify below 60% fit \(45%, [A-Z][a-z]{2} \d+, \d{4}\): The program officer invited us to apply\.$/);
  const strong = { id: "c2", stage: "Ideas", title: "Synthetic Trust: Youth Jobs", opportunity_id: "o2", notes: "" };
  h = appHarness([strong], { o2: aiFit(80) }, "unused");
  h.app.moveCard("c2", "Qualified");
  assert.equal(h.prompts.length, 0, "60% and above moves without a question");
  assert.equal(strong.stage, "Qualified");
});
