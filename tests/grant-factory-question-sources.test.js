"use strict";
// Fix plan 1.4, finished: screenshots of a portal form are read into text the
// person checks before loading, and a portal's questions can be saved once
// as a template and reused. Synthetic portal and questions; stand-in AI.
const test = require("node:test"), assert = require("node:assert/strict");
const C = require("../netlify/lib/grant-factory/core");
const AI = require("../netlify/lib/grant-factory/ai");
const { service } = require("../netlify/lib/grant-factory/service");
const { createTestRepo, ORG } = require("./helpers/grant-db");

const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da6364f8ff3f0005fe02fea7d6a5d70000000049454e44ae426082", "hex").toString("base64");
const PASTED = "Program Information\n1. Describe the program you are requesting support for. (2,000 characters)\n2. Describe the population served and how you reach them. (1,500 characters)\n3. How will you measure success? (1,500 characters)";

async function fixture(aiCall) {
  const f = await createTestRepo();
  await f.pg.exec(`alter table opportunities add column deadline timestamptz, add column source_active boolean default true, add column funding_program_id uuid, add column source_cycle_id uuid, add column source_url text, add column summary text;
    create table pipeline_items(id uuid primary key,org_id uuid,title text,stage text,opportunity_id uuid,updated_at timestamptz default now());
    create table funding_programs(id uuid primary key,source_name text,canonical_program_name text,source_url text,application_url text,review_status text,last_verified_at timestamptz,award_min numeric,award_max numeric);
    create table funding_cycles(id uuid primary key,program_id uuid,cycle_key text,deadline timestamptz,status text);`);
  const add = async (name) => {
    const pid = C.randomUUID(), opp = C.randomUUID(), item = C.randomUUID();
    await f.pg.query("insert into funding_programs(id,source_name,canonical_program_name,application_url,review_status) values($1,$2,$3,'https://synthetic.cybergrants.com/apply','APPROVED')", [pid, name, name + " grants"]);
    await f.pg.query("insert into opportunities(id,title,funding_program_id) values($1,$2,$3)", [opp, name, pid]);
    await f.pg.query("insert into pipeline_items(id,org_id,title,stage,opportunity_id) values($1,$2,$3,'Qualified',$4)", [item, ORG, name, opp]);
    return item;
  };
  const calls = [];
  const ai = { enabled: true, calls, async call(task, data) { calls.push({ task, data }); return aiCall(task, data); } };
  const svc = service(f.repo, ai, { applicationFetch: () => assert.fail("a login portal is never fetched") });
  return { ...f, add, svc, calls };
}
const transcript = () => ({ data: { lines: [{ image: 1, text: "Program Information" }, { image: 1, text: "1. Describe the program you are requesting support for. (2,000 characters)" },
  { image: 2, text: "2. Describe the population served and how you reach them. (1,500 characters)" }, { image: 2, text: "   " }], unreadable: ["Screenshot 2: the bottom of the page is cut off"] }, usage: {}, model: "synthetic" });

test("screenshots are read into text for the person to check; nothing is saved until they load it", async () => {
  const f = await fixture((task) => { assert.equal(task, "transcribe_questions"); return transcript(); });
  try {
    let app = await f.svc.handle(f.owner, { action: "import_pipeline", pipeline_item_id: await f.add("Synthetic Trust") });
    const images = [{ media_type: "image/png", base64: PNG, name: "page-1.png" }, { media_type: "image/png", base64: PNG, name: "page-2.png" }];
    await assert.rejects(f.svc.handle(f.owner, { action: "transcribe_screenshots", images: [] }), /at least one screenshot/);
    await assert.rejects(f.svc.handle(f.owner, { action: "transcribe_screenshots", images: Array(5).fill(images[0]) }), /at most four/);
    await assert.rejects(f.svc.handle(f.owner, { action: "transcribe_screenshots", images: [{ media_type: "application/pdf", base64: PNG }] }), /PNG, JPEG, WebP or GIF/);
    const before = (await f.repo.brain(f.owner)).revision;
    const r = await f.svc.handle(f.manager, { action: "transcribe_screenshots", application_id: app.id, images });
    assert.equal(r.text, "Program Information\n1. Describe the program you are requesting support for. (2,000 characters)\n\n2. Describe the population served and how you reach them. (1,500 characters)");
    assert.deepEqual([r.screenshots, r.lines, r.unreadable], [2, 3, ["Screenshot 2: the bottom of the page is cut off"]]);
    assert.equal((await f.repo.brain(f.owner)).revision, before, "reading screenshots saves nothing");
    assert.equal(f.calls[0].data.images.length, 2);
    // Loading the checked text labels its source and asks for a check against the portal.
    app = await f.svc.handle(f.owner, { action: "attach_application", application_id: app.id, revision: app.revision, text: r.text, transcribed: true });
    assert.equal(app.questions.length, 2);
    assert.ok(app.content.questions_transcribed);
    const brain = await f.repo.brain(f.owner);
    assert.match(brain.documents.find((d) => d.id === app.content.source_document_id).title, /\(questions read from screenshots\)$/);
    const view = (await f.svc.handle(f.owner, { action: "get_application", application_id: app.id })).app;
    assert.match(view.readiness.items.find((i) => i.id === "questions").detail, /2 questions loaded, read from screenshots\. Check each one against the portal/);
  } finally { await f.pg.close(); }
});

test("the AI provider sends screenshots as images with a copy-only prompt", async () => {
  let sent;
  const provider = AI.provider({ ANTHROPIC_API_KEY: "test" }, async (url, init) => {
    sent = JSON.parse(init.body);
    return { ok: true, json: async () => ({ stop_reason: "tool_use", usage: {}, content: [{ type: "tool_use", name: "result", input: { lines: [{ image: 1, text: "1. Describe your program." }], unreadable: [] } }] }) };
  });
  const r = await provider.call("transcribe_questions", { images: [{ media_type: "image/png", base64: PNG, name: "form.png" }] });
  assert.deepEqual(r.data.lines, [{ image: 1, text: "1. Describe your program." }]);
  assert.deepEqual(sent.messages[0].content[0], { type: "image", source: { type: "base64", media_type: "image/png", data: PNG } });
  assert.equal(JSON.parse(sent.messages[0].content[1].text).images[0].name, "form.png");
  assert.doesNotMatch(sent.messages[0].content[1].text, new RegExp(PNG.slice(0, 20)), "the image is not repeated as text");
  assert.match(sent.system, /^You transcribe screenshots/);
  assert.match(sent.system, /Never summarize, reword, translate, complete, correct or answer anything/);
});

test("a portal's questions are saved once as a template and reused on the next application", async () => {
  const f = await fixture(() => assert.fail("No AI"));
  try {
    let first = await f.svc.handle(f.owner, { action: "import_pipeline", pipeline_item_id: await f.add("Synthetic Trust") });
    first = await f.svc.handle(f.owner, { action: "attach_application", application_id: first.id, revision: first.revision, text: PASTED });
    assert.equal(first.questions.length, 3);
    await assert.rejects(f.svc.handle(f.manager, { action: "save_portal_template", application_id: first.id, name: "Synthetic Common Application" }), /Executive approval is required/);
    await assert.rejects(f.svc.handle(f.owner, { action: "save_portal_template", application_id: first.id, name: "  " }), /Name the template/);
    const saved = (await f.svc.handle(f.owner, { action: "save_portal_template", application_id: first.id, name: "Synthetic Common Application" })).template;
    assert.deepEqual([saved.name, saved.question_count, saved.version, saved.portal.name, saved.source_funder], ["Synthetic Common Application", 3, 1, "CyberGrants", "Synthetic Trust"]);
    assert.ok(saved.id.startsWith("WS:"));
    // Not an application: it stays out of the lists.
    const boot = await f.svc.handle(f.owner, { action: "bootstrap" });
    assert.equal(boot.applications.length, 1);
    // A second funder on the same portal is offered the saved template.
    let second = await f.svc.handle(f.owner, { action: "import_pipeline", pipeline_item_id: await f.add("Synthetic Foundation") });
    let view = (await f.svc.handle(f.owner, { action: "get_application", application_id: second.id })).app;
    assert.deepEqual(view.question_intake.saved_templates.map((t) => [t.id, t.name, t.question_count]), [[saved.id, "Synthetic Common Application", 3]]);
    second = await f.svc.handle(f.owner, { action: "apply_portal_template", application_id: second.id, revision: second.revision, template_id: saved.id });
    assert.equal(second.questions.length, 3);
    assert.ok(second.questions.every((q) => q.template_id === saved.id && q.status === "NEEDS_REVIEW"));
    assert.match(second.questions[0].question_text, /^Describe the program you are requesting support for\.[\s\S]*\nLikely question from your saved Synthetic Common Application template\. Confirm it against the portal\.$/);
    assert.equal(second.questions[0].limit_value, 2000);
    view = (await f.svc.handle(f.owner, { action: "get_application", application_id: second.id })).app;
    assert.match(view.readiness.items.find((i) => i.id === "questions").detail, /Using likely questions from the Synthetic Common Application template; confirm them in the portal/);
    // Saving again under the same name updates it; removing hides it.
    const again = (await f.svc.handle(f.owner, { action: "save_portal_template", application_id: first.id, name: "Synthetic common application" })).template;
    assert.deepEqual([again.id, again.version], [saved.id, 2]);
    await f.svc.handle(f.owner, { action: "delete_portal_template", template_id: saved.id });
    const third = await f.svc.handle(f.owner, { action: "import_pipeline", pipeline_item_id: await f.add("Synthetic Society") });
    assert.deepEqual((await f.svc.handle(f.owner, { action: "get_application", application_id: third.id })).app.question_intake.saved_templates, []);
    // Without a login portal there is nothing to reuse a template on.
    let standalone = await f.svc.handle(f.owner, { action: "new_application", funder_name: "Synthetic Fund", grant_program_name: "Open grants", text: PASTED });
    await assert.rejects(f.svc.handle(f.owner, { action: "save_portal_template", application_id: standalone.id, name: "Anything" }), /Templates are for applications behind a login portal/);
  } finally { await f.pg.close(); }
});
