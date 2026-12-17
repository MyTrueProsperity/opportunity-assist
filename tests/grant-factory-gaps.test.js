"use strict";
// Follow-ups after the fix plan: the funder's public page is kept when the
// application is behind a login, so the AI-policy scan and the
// giving-practice check have the funder's own words; and "What results has
// your organization achieved?" is read as a past-results question.
const test = require("node:test"), assert = require("node:assert/strict");
const C = require("../netlify/lib/grant-factory/core");
const W = require("../netlify/lib/grant-factory/writing");
const I = require("../netlify/lib/grant-factory/application-import");
const { service } = require("../netlify/lib/grant-factory/service");
const { createTestRepo, ORG } = require("./helpers/grant-db");

const PAGE = `<html><head><title>Frank L. Weyenberg Charitable Trust</title></head><body>
<h1>Frank L. Weyenberg Charitable Trust</h1>
<p>The trust awards grants to tax-exempt organizations supporting charitable, religious, scientific, literary, or educational purposes.</p>
<p>There are no geographic limitations; however, the trust has a practice of primarily supporting charitable organizations in Milwaukee, Wisconsin, and Palm Beach, Florida.</p>
<p>Applications are accepted year-round with an annual deadline of April 1 for review at the May grant meeting.</p>
<p><a href="https://www.cybergrants.com/wfps/common_grant_application">Apply online</a></p>
</body></html>`;

async function fixture() {
  const f = await createTestRepo();
  await f.pg.exec(`alter table opportunities add column deadline timestamptz, add column source_active boolean default true, add column funding_program_id uuid, add column source_cycle_id uuid, add column source_url text, add column summary text;
    create table pipeline_items(id uuid primary key,org_id uuid,title text,stage text,opportunity_id uuid,updated_at timestamptz default now());
    create table funding_programs(id uuid primary key,source_name text,canonical_program_name text,source_url text,application_url text,review_status text,last_verified_at timestamptz,award_min numeric,award_max numeric);
    create table funding_cycles(id uuid primary key,program_id uuid,cycle_key text,deadline timestamptz,status text);`);
  const pid = C.randomUUID(), opp = C.randomUUID(), item = C.randomUUID();
  await f.pg.query("insert into funding_programs(id,source_name,canonical_program_name,source_url,application_url,review_status) values($1,'Synthetic Charitable Trust','Synthetic Charitable Trust grants','https://example.org/trust','https://www.cybergrants.com/wfps/common_grant_application','APPROVED')", [pid]);
  await f.pg.query("insert into opportunities(id,title,funding_program_id,source_url) values($1,'Synthetic Charitable Trust',$2,'https://example.org/trust')", [opp, pid]);
  await f.pg.query("insert into pipeline_items(id,org_id,title,stage,opportunity_id) values($1,$2,'Synthetic Charitable Trust','Qualified',$3)", [item, ORG, opp]);
  await f.repo.writeBrain(f.owner, await f.repo.brain(f.owner), [{ table: "gf_facts", id: C.randomUUID(), content: { org_id: ORG, program_id: null, fact_key: "service_area", display_name: "Service area",
    value: "Seminole County, Orange County, Central Florida", verification_status: "APPROVED", grant_use_allowed: true, external_use_allowed: true, sensitivity_level: "PUBLIC",
    source_reference: "Organization profile", source_locator: "Service area", approved_by: "synthetic", approved_at: "2026-01-01T00:00:00.000Z" } }]);
  const fetched = [];
  const svc = service(f.repo, { enabled: false, call: () => assert.fail("No AI") }, { applicationFetch: async (url) => { fetched.push(url); return { url, raw: PAGE, text: I.pageText(PAGE), links: [{ url: "https://www.cybergrants.com/wfps/common_grant_application", text: "Apply online" }], bytes: Buffer.from(PAGE) }; } });
  return { ...f, svc, item, fetched };
}

test("the funder's public page is kept when the application is behind a login portal", async () => {
  const f = await fixture();
  try {
    const a = await f.svc.handle(f.owner, { action: "import_pipeline", pipeline_item_id: f.item });
    assert.deepEqual(f.fetched, ["https://example.org/trust"], "the overview page is read; the portal never is");
    assert.equal(a.content.application_import.failure_code, "LOGIN_PORTAL");
    const brain = await f.repo.brain(f.owner);
    const doc = brain.documents.find((d) => d.id === a.content.funder_page_document_id);
    assert.ok(doc, "the page copy is linked to the application");
    assert.deepEqual([doc.document_type, doc.sensitivity_level, doc.external_use_allowed, doc.source_url], ["FUNDER_PAGE", "PUBLIC", false, "https://example.org/trust"]);
    const full = await f.repo.document(f.owner, doc.id);
    assert.match(full.blocks.map((b) => b.text).join("\n"), /practice of primarily supporting charitable organizations in Milwaukee, Wisconsin, and Palm Beach, Florida/);
    // The readiness panel now has the funder's own words to check.
    const view = (await f.svc.handle(f.owner, { action: "get_application", application_id: a.id })).app;
    const ai = view.readiness.items.find((i) => i.id === "ai_policy");
    assert.doesNotMatch(ai.detail, /no funder source/i);
    assert.match(view.readiness.ai_badge, /Funder AI policy: not stated \(checked /);
    const eligibility = view.readiness.items.find((i) => i.id === "eligibility");
    assert.match(eligibility.detail, /Giving practice: the funder mostly supports Milwaukee and Palm Beach/);
    // The pipeline badge carries the same warning.
    const r = (await f.svc.handle(f.owner, { action: "pipeline_readiness" })).items[f.item];
    assert.deepEqual(r.practice.places, ["Milwaukee", "Palm Beach"]);
    // A funder's page is never mined for facts about the organization.
    await assert.rejects(f.svc.handle(f.owner, { action: "propose_facts", id: doc.id }), /describes the funder, not your organization/);
    // Retrying the import from the same page does not add a second copy.
    const again = await f.svc.handle(f.owner, { action: "retry_application_import", application_id: a.id, revision: view.revision, url: "https://example.org/trust", source_reviewed: true });
    assert.equal(again.content.funder_page_document_id, doc.id);
    assert.equal((await f.repo.brain(f.owner)).documents.filter((d) => d.document_type === "FUNDER_PAGE").length, 1);
  } finally { await f.pg.close(); }
});

test("a question about results already achieved is a past-results question; one about future results is not", () => {
  assert.equal(W.kind({ question_text: "What results has your organization achieved?" }), "past_results");
  assert.equal(W.kind({ question_text: "Describe your organization's track record." }), "past_results");
  assert.equal(W.kind({ question_text: "Describe the outcomes achieved to date." }), "past_results");
  assert.notEqual(W.kind({ question_text: "What results will your program have achieved by the end of the grant?" }), "past_results");
  assert.notEqual(W.kind({ question_text: "What outcomes do you expect?" }), "past_results");
});
