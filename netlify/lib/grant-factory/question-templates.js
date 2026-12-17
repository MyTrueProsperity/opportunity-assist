"use strict";
// Saved portal templates (fix plan 1.4: "capture each once and reuse it").
//
// When the funder's questions for a login portal are in (pasted, uploaded or
// read from screenshots), the owner can save them as a template for that
// portal, such as "Wells Fargo Common Grant Application". The next
// application on the same portal can start from it: likely questions,
// marked to confirm against the portal, exactly like OA's built-in templates.
//
// A template is stored as an application record with kind PORTAL_TEMPLATE,
// so it needs no new table. It never appears in the applications list.
const C = require("./core");
const Portals = require("./portals");

const KIND = "PORTAL_TEMPLATE";
const PREFIX = "WS:";
const MAX_QUESTIONS = 120;
const KEEP = ["section", "question_number", "question_text", "question_type", "input_format", "limit_type", "limit_value", "spaces_count",
  "required", "conditional_trigger", "options", "question_category"];

const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
function idFor(org, portalId, name) {
  const h = C.hash("grant-factory/template/" + org + "/" + portalId + "/" + norm(name)).slice(0, 32);
  return h.slice(0, 8) + "-" + h.slice(8, 12) + "-5" + h.slice(13, 16) + "-b" + h.slice(17, 20) + "-" + h.slice(20);
}
// The funder's own questions: not OA's standard set, not another template.
function own(app) { return (app.questions || []).filter((q) => !q.standard_set && !q.template_id && !q.core_key); }
// Strip the note a template adds, so a template saved from template-started
// questions does not stack notes.
function cleanText(t) { return String(t || "").replace(/\nLikely question from (?:the|your saved) .+ template\. Confirm it against the portal\.$/, ""); }

// Builds the template record content from an application.
function fromApp(app, name, ctx, previous) {
  const portal = Portals.forApp(app).portal;
  if (!portal?.id) C.fail("Templates are for applications behind a login portal such as CyberGrants. This application has no portal on record.");
  const questions = own(app);
  if (!questions.length) C.fail("Load the funder's questions first. A template is made from them.");
  if (questions.length > MAX_QUESTIONS) C.fail("A template can hold at most " + MAX_QUESTIONS + " questions.");
  const title = C.str(String(name || "").trim(), 160).trim();
  if (!title) C.fail("Name the template, for example Wells Fargo Common Grant Application.");
  return {
    kind: KIND, template_name: title, grant_program_name: title, funder_name: portal.name + " template", status: "TEMPLATE",
    portal: { id: portal.id, name: portal.name }, version: (previous?.version || 0) + 1,
    template_questions: questions.map((q) => ({ ...Object.fromEntries(KEEP.map((k) => [k, q[k] ?? null])), question_text: cleanText(q.question_text) })),
    source_application_id: app.id, source_funder: app.content.funder_name || app.content.grant_program_name || null,
    saved_by: ctx.user_id, saved_at: C.now(), inputs: [], warnings: [],
    created_by: previous?.created_by || ctx.user_id, created_at: previous?.created_at || C.now(),
  };
}
function summary(row) {
  const c = row.content || row;
  return { id: PREFIX + row.id, name: c.template_name, portal: c.portal, question_count: (c.template_questions || []).length, version: c.version,
    source_funder: c.source_funder, saved_at: c.saved_at };
}
// Saved templates for the portal this application uses.
function forApp(app, rows) {
  const portal = Portals.forApp(app).portal;
  if (!portal?.id) return [];
  return rows.filter((r) => r.kind === KIND && !r.deleted_at && r.portal?.id === portal.id).map((r) => summary({ id: r.id, content: r }));
}
// Likely questions from a saved template, marked to confirm in the portal.
function questions(row) {
  const c = row.content, name = c.template_name;
  return (c.template_questions || []).map((q, i) => ({
    ...q, id: C.randomUUID(), question_number: q.question_number || String(i + 1),
    question_text: cleanText(q.question_text) + "\nLikely question from your saved " + name + " template. Confirm it against the portal.",
    source_document_id: null, source_locator: "Saved template: " + name + " (version " + c.version + ")", source_quote: cleanText(q.question_text).slice(0, 2000),
    status: "NEEDS_REVIEW", instruction_sources: [], template_id: PREFIX + row.id, template_version: String(c.version), template_name: name,
  }));
}
const isSaved = (id) => typeof id === "string" && id.startsWith(PREFIX);
const recordId = (id) => C.id(String(id).slice(PREFIX.length));

module.exports = { KIND, PREFIX, idFor, own, fromApp, summary, forApp, questions, isSaved, recordId, cleanText };
