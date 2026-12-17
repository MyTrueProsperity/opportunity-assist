"use strict";
// Truth Review, made faster and safer (fix plan 3.2).
//
// 1. Conflicts. Two facts that describe the same thing with different values
//    ("Current legal name" and "Proposed new legal name", two EINs) become one
//    decision card, not two loose facts. The owner picks the current value and
//    says what each other value is: a former name, a proposal not yet in
//    effect, or wrong. Nothing is deleted; replaced facts are superseded and
//    keep their history.
// 2. Legal name history: current legal name, former names, the effective date
//    of the change and whether the IRS has accepted it, in one fact.
// 3. Sensible defaults. Results from the organization's own reports and
//    basics from official documents are "Ready pending your OK"; internal
//    notes, meeting summaries and budget targets are suggested as Internal
//    Only. A suggestion is never an approval.
// 4. A queue sorted by what blocks an application, eligibility basics first,
//    and bulk decisions with the source beside each fact.
const C = require("./core");
const Profile = require("./portal-profile");
const Programs = require("./program-status");

// Profile fields that hold one current value, so different values conflict.
// Budgets, missions and populations legitimately differ by year or wording.
const SINGLE = new Set(["legal_name", "ein", "mailing_address", "physical_address", "phone", "website", "email", "tax_status", "tax_exemption_date",
  "determination_letter_date", "year_founded", "fiscal_year_end", "executive_director", "board_chair", "uei"]);
// Eligibility basics, in the order portals and eligibility checks ask for them.
const BASICS = ["legal_name", "ein", "tax_status", "tax_exemption_date", "mailing_address"];
const PROPOSED = /\b(?:proposed|planned|pending|future|new legal name|to be|will be|target)\b/i;
const FORMER = /\b(?:former|previous|prior|formerly|old)\b/i;
const NAME_HISTORY = "NAME_HISTORY";

const LEGAL = Profile.FIELDS.find((f) => f.id === "legal_name");
// Which subject a fact describes, and in what role: the current value, a
// proposal, or (for the legal name) a former name.
function subjectOf(f) {
  if (!f || f.research || f.program_id || f.application_id || f.fact_type === NAME_HISTORY) return null;
  const field = Profile.fieldFor(f);
  if (!field) return null;
  const text = [f.fact_key, f.display_name].filter(Boolean).join(" ").replace(/_/g, " ");
  const planned = PROPOSED.test(text) || f.temporal_context === "PLANNED" || f.verification_status === "PROJECTED";
  if (field.id === "legal_name") return { subject: "legal_name", field: LEGAL, role: FORMER.test(text) ? "FORMER" : planned ? "PROPOSED" : "CURRENT" };
  // Former legal names live under "Other names"; a DBA is not a former name.
  if (field.id === "other_names") return /\bformer|previous|prior\b/i.test(text) && !/\bdba|doing business|also known/i.test(text) ? { subject: "legal_name", field: LEGAL, role: "FORMER" } : null;
  return { subject: field.id, field, role: planned ? "PROPOSED" : "CURRENT" };
}

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const STREET = [[/\bstreet\b/g, "st"], [/\bavenue\b/g, "ave"], [/\bsuite\b/g, "ste"], [/\broad\b/g, "rd"], [/\bdrive\b/g, "dr"], [/\bboulevard\b/g, "blvd"], [/\bnorth\b/g, "n"], [/\bsouth\b/g, "s"], [/\beast\b/g, "e"], [/\bwest\b/g, "w"], [/#/g, " ste "]];
function isoDate(v) {
  const s = String(v).trim().toLowerCase();
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (m) return m[0];
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  if (m) return m[3] + "-" + m[1].padStart(2, "0") + "-" + m[2].padStart(2, "0");
  m = /^([a-z]+)\.?\s+(\d{1,2}),?\s+(\d{4})$/.exec(s);
  const month = m && MONTHS.findIndex((x) => x.startsWith(m[1].slice(0, 3)));
  if (m && month >= 0) return m[3] + "-" + String(month + 1).padStart(2, "0") + "-" + m[2].padStart(2, "0");
  return null;
}
// Values that mean the same thing compare equal: "BANK ROLL'D INC." and
// "Bank Roll'd Inc.", "12-3456789" and "123456789", "Jan 5, 2021" and "2021-01-05".
function normalize(subject, value) {
  const v = String(value ?? "").trim();
  const text = v.toLowerCase().replace(/[.,;:'’"()]/g, "").replace(/\s+/g, " ").trim();
  switch (subject) {
    case "ein": case "phone": { const d = v.replace(/\D/g, ""); return subject === "phone" ? d.slice(-10) : d; }
    case "uei": return v.toUpperCase().replace(/[^A-Z0-9]/g, "");
    case "website": return v.toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/+$/, "");
    case "email": return v.toLowerCase();
    case "tax_exemption_date": case "determination_letter_date": return isoDate(v) || text;
    case "year_founded": return (/\b(18|19|20)\d{2}\b/.exec(v) || [text])[0];
    case "tax_status": { const m = /501\s*\(?\s*c\s*\)?\s*\(?\s*(\d+)\s*\)?/i.exec(v); return m ? "501(c)(" + m[1] + ")" : text; }
    case "fiscal_year_end": { const m = MONTHS.find((x) => text.includes(x) || text.includes(x.slice(0, 3))); return m || text; }
    case "mailing_address": case "physical_address": return STREET.reduce((s, [re, to]) => s.replace(re, to), text).replace(/\s+/g, " ").trim();
    default: return text;
  }
}

const OFFICIAL = new Set(["IRS_DETERMINATION", "ARTICLES", "ARTICLES_AMENDMENT", "BYLAWS", "FORM_990", "AUDIT", "FINANCIAL_STATEMENTS", "BOARD_ROSTER", "BOARD_RESOLUTION", "INSURANCE"]);
const OWN_REPORTS = new Set(["IMPACT_REPORT", "OUTCOME_REPORT", "GRANT_REPORT"]);
const BUDGETS = new Set(["ORGANIZATIONAL_BUDGET", "PROGRAM_BUDGET", "STARTUP_BUDGET"]);
const PLANS = new Set(["PROGRAM_PLAN", "STRATEGIC_PLAN"]);
const TYPE_LABEL = { IMPACT_REPORT: "impact report", OUTCOME_REPORT: "outcome report", GRANT_REPORT: "grant report", IRS_DETERMINATION: "IRS determination letter",
  ARTICLES: "articles of incorporation", ARTICLES_AMENDMENT: "articles amendment", BYLAWS: "bylaws", FORM_990: "Form 990", AUDIT: "audit",
  FINANCIAL_STATEMENTS: "financial statements", BOARD_ROSTER: "board roster", BOARD_RESOLUTION: "board resolution", INSURANCE: "insurance certificate" };
const INTERNAL_TITLE = /\b(?:minutes|meeting|notes|summary|memo|internal|retreat|debrief)\b/i;
const TARGET = /\b(?:target|goal|projected|projection|plan(?:ned|s)?|forecast|aim)\b/i;
const planned = (f) => f.temporal_context === "PLANNED" || f.verification_status === "PROJECTED";
// What OA suggests for a fact still waiting for review. A suggestion is a
// default for the owner's decision; it never approves anything.
function suggest(f, doc) {
  const type = doc?.document_type, text = [f.display_name, f.fact_key, f.value].join(" ");
  const ownReport = OWN_REPORTS.has(type) || doc?.seed_key === "impact-report";
  if (doc?.sensitivity_level === "RESTRICTED") return null;
  if (type === "BOARD_MINUTES" || (type === "OTHER" && INTERNAL_TITLE.test(doc?.title || "")))
    return { decision: "private", label: "Suggested: keep internal only", reason: "From internal notes or a meeting summary." };
  if (BUDGETS.has(type) && (planned(f) || TARGET.test(text)))
    return { decision: "private", label: "Suggested: keep internal only", reason: "A budget target, not an actual figure." };
  if (planned(f) && (PLANS.has(type) || ownReport || OFFICIAL.has(type) || BUDGETS.has(type)))
    return { decision: "planned", label: "Suggested: approve as a plan", reason: "Describes planned work, so drafts will present it as a plan." };
  if (f.confidence === "LOW" || planned(f)) return null;
  if (ownReport && Programs.isResult(f))
    return { decision: "approve", label: "Ready pending your OK", reason: "A result from your own " + (TYPE_LABEL[type] || "impact report") + "." + (f.internal_only || f.verification_status === "INTERNAL_ONLY" ? " Internal Only may be stricter than you need." : "") };
  if (OFFICIAL.has(type))
    return { decision: "approve", label: "Ready pending your OK", reason: "From your " + (TYPE_LABEL[type] || "official records") + "." + (f.internal_only || f.verification_status === "INTERNAL_ONLY" ? " Internal Only may be stricter than you need." : "") };
  return null;
}

function documentsById(brain) { return new Map((brain.documents || []).map((d) => [d.id, d])); }
function factView(f, docs, role) {
  const d = f.source_document_id ? docs.get(f.source_document_id) : null;
  return { id: f.id, revision: f.revision, display_name: f.display_name || f.fact_key, value: f.value, status: f.verification_status, role,
    internal_only: !!(f.internal_only || f.verification_status === "INTERNAL_ONLY"), source_reference: f.source_reference || null,
    source_locator: f.source_locator || null, source_quote: f.source_quote || null, source_document_id: f.source_document_id || null,
    document_title: d?.title || null, document_type: d?.document_type || null, document_date: d?.document_date || null };
}
const live = (f) => !f.research && f.verification_status !== "SUPERSEDED" && f.verification_status !== "EXPIRED" && String(f.value ?? "").trim();
// Every subject's facts, grouped by value.
function subjects(brain) {
  const docs = documentsById(brain), out = new Map();
  for (const f of brain.facts || []) {
    if (!live(f)) continue;
    const s = subjectOf(f);
    if (!s || (s.subject !== "legal_name" && !SINGLE.has(s.subject))) continue;
    if (!out.has(s.subject)) out.set(s.subject, { subject: s.subject, label: s.field.label, name: s.subject === "legal_name", facts: [] });
    out.get(s.subject).facts.push({ f, role: s.role, norm: normalize(s.subject, f.value) });
  }
  const approved = new Set(C.authorizedFacts(brain).map((f) => f.id));
  for (const g of out.values()) {
    const values = new Map();
    for (const x of g.facts) {
      if (!values.has(x.norm)) values.set(x.norm, { key: x.norm, value: String(x.f.value).trim(), roles: new Set(), facts: [] });
      const v = values.get(x.norm);
      v.roles.add(x.role);
      v.facts.push(factView(x.f, docs, x.role));
    }
    const current = [...values.values()].filter((v) => v.roles.has("CURRENT"));
    const open = g.facts.filter((x) => x.role === "PROPOSED" && x.f.conflict_resolution?.subject !== g.subject && !current.some((v) => v.key === x.norm));
    g.conflict = current.length > 1 || (g.name && current.length > 0 && open.length > 0);
    g.values = [...values.values()].map((v) => ({ key: v.key, value: v.value, role: v.roles.has("CURRENT") ? "CURRENT" : v.roles.has("PROPOSED") ? "PROPOSED" : "FORMER", facts: v.facts }));
    const trusted = g.values.filter((v) => v.role === "CURRENT" && v.facts.some((f) => approved.has(f.id)));
    g.suggested_current = trusted.length === 1 ? trusted[0].key : null;
    g.fact_ids = g.facts.map((x) => x.f.id);
    delete g.facts;
  }
  return out;
}
function nameHistory(brain) {
  const f = (brain.facts || []).find((x) => x.fact_type === NAME_HISTORY && live(x));
  return f ? { id: f.id, revision: f.revision, ...f.name_history, value: f.value, status: f.verification_status } : null;
}

// Lowercase a label for use mid-sentence, keeping acronyms such as EIN.
const lower = (l) => (/^[A-Z0-9]{2,}\b/.test(l) ? l : l.charAt(0).toLowerCase() + l.slice(1));
const listOf = (a) => (a.length < 2 ? a.join("") : a.slice(0, -1).join(", ") + " and " + a[a.length - 1]);
function dateText(v) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v || "");
  return m ? MONTHS[+m[2] - 1].replace(/^./, (c) => c.toUpperCase()) + " " + +m[3] + ", " + m[1] : v || "";
}
const stop = (t) => (/[.!?]$/.test(t) ? t : t + ".");
function historyText(h) {
  const parts = [h.current_legal_name + " is the organization’s legal name" + (h.effective_date ? ", effective " + dateText(h.effective_date) : "") + "."];
  if (h.former_names.length) parts.push(stop("Former legal name" + (h.former_names.length === 1 ? ": " : "s: ") + listOf(h.former_names)));
  if (h.irs_accepted === "YES") parts.push("The IRS has accepted the name change" + (h.irs_accepted_date ? " (" + dateText(h.irs_accepted_date) + ")" : "") + ".");
  if (h.irs_accepted === "NO") parts.push("The IRS has not yet accepted the name change.");
  return parts.join(" ");
}

// Apply the owner's decision for one subject. Returns brain changes.
// body: { subject, facts:[{id,revision}] as seen, current, others:[{value, role}],
//         notes, share_former, name_change:{effective_date, irs_accepted, irs_accepted_date} }
function resolve(brain, body, ctx) {
  const all = subjects(brain), subject = String(body.subject || "");
  const field = subject === "legal_name" ? LEGAL : Profile.FIELDS.find((f) => f.id === subject);
  if (!field || (subject !== "legal_name" && !SINGLE.has(subject))) C.fail("Choose a fact to decide.");
  const group = all.get(subject) || { subject, label: field.label, name: subject === "legal_name", values: [], fact_ids: [] };
  // The decision covers exactly the facts the owner saw.
  const seen = new Map((Array.isArray(body.facts) ? body.facts : []).map((x) => [x?.id, x?.revision]));
  const byId = new Map(brain.facts.map((f) => [f.id, f]));
  if (seen.size !== group.fact_ids.length || group.fact_ids.some((id) => !seen.has(id) || seen.get(id) !== byId.get(id).revision))
    C.fail("These facts changed since you opened them. Refresh and decide again.", 409);
  const current = C.str(String(body.current ?? ""), 4000).trim();
  if (!current) C.fail("Choose or enter the current " + lower(field.label) + ".");
  const roles = { FORMER: group.name, PROPOSED: true, WRONG: true };
  const others = (Array.isArray(body.others) ? body.others : []).map((o) => ({ value: C.str(String(o?.value ?? ""), 4000).trim(), role: o?.role })).filter((o) => o.value);
  for (const o of others) if (!roles[o.role]) C.fail("Choose what " + o.value + " is.");
  const key = (v) => normalize(subject, v);
  const assigned = new Map([[key(current), "CURRENT"]]);
  for (const o of others) {
    if (assigned.has(key(o.value))) C.fail(o.value + " is listed twice.");
    assigned.set(key(o.value), o.role);
  }
  // Every value that claims to be current or proposed needs a decision.
  for (const v of group.values) if (v.role !== "FORMER" && !assigned.has(v.key)) C.fail("Choose what “" + v.value + "” is: the current value, " + (group.name ? "a former name, " : "") + "a proposal or wrong.");
  const change = body.name_change || {};
  for (const k of ["effective_date", "irs_accepted_date"]) if (change[k] && !/^\d{4}-\d{2}-\d{2}$/.test(change[k])) C.fail("Dates must use YYYY-MM-DD.");
  if (change.effective_date && new Date(change.effective_date + "T00:00:00Z") > new Date()) C.fail("A name that takes effect later is a proposed name. Choose Proposed for it, and keep the current name as current.");
  if (change.irs_accepted && !["YES", "NO", "UNKNOWN"].includes(change.irs_accepted)) C.fail("Choose whether the IRS has accepted the change.");

  const note = C.str(String(body.notes || ""), 2000).trim() || "Decided in Truth Review: " + field.label + ".";
  const stamp = { resolved: true, subject, note, by: ctx.user_id, at: C.now() };
  const today = C.now().slice(0, 10);
  const facts = (v) => group.fact_ids.map((id) => byId.get(id)).filter((f) => key(f.value) === v);
  const rank = (f) => (f.source_document_id && f.source_quote ? 4 : 0) + (f.source_locator && (f.source_document_id || f.source_reference) ? 2 : 0) + (["APPROVED", "VERIFIED"].includes(f.verification_status) ? 1 : 0);
  const best = (list) => [...list].sort((a, b) => rank(b) - rank(a) || String(b.updated_at || "").localeCompare(String(a.updated_at || "")))[0];
  const changes = [], put = (id, content) => changes.push({ table: "gf_facts", id, content });
  const strip = (f) => { const { id, revision, updated_at, draft_ready, draft_blockers, ...c } = f; return c; };
  const attested = (c, what) => (c.source_locator && (c.source_document_id || c.source_reference) ? c : { ...c, source_reference: "Confirmed in Truth Review", source_locator: what + " decision, " + today });
  const approve = (c) => ({ ...c, verification_status: c.source_document_id && c.source_quote ? "VERIFIED" : "APPROVED", grant_use_allowed: true, external_use_allowed: true,
    internal_only: false, review_required: false, conflict_ids: [], conflict_resolution: stamp, approved_by: ctx.user_id, approved_at: C.now(), updated_by: ctx.user_id });
  const supersede = (f, by, why) => put(f.id, { ...strip(f), verification_status: "SUPERSEDED", grant_use_allowed: false, external_use_allowed: false, superseded_by: by,
    conflict_resolution: { ...stamp, note: why }, updated_by: ctx.user_id });
  const create = (extra) => ({ org_id: ctx.org_id, program_id: null, sensitivity_level: "PUBLIC", category: "Organization profile", created_by: ctx.user_id, ...extra });

  // The current value.
  const chosen = facts(key(current)), keep = best(chosen), currentId = keep?.id || C.randomUUID();
  let content = keep ? strip(keep) : create({ value: current, notes: "Entered as the current " + lower(field.label) + " in Truth Review." });
  const role = keep ? subjectOf(keep)?.role : null;
  if (!keep || role !== "CURRENT") content = { ...content, fact_key: field.keys[0], display_name: field.label };
  put(currentId, approve({ ...attested(content, field.label), temporal_context: "CURRENT" }));
  for (const f of chosen) if (f.id !== currentId) supersede(f, currentId, "Same value as the chosen " + lower(field.label) + ".");

  // Every other value, by the role the owner gave it.
  const formerNames = [];
  for (const o of others) {
    const list = facts(key(o.value)), top = best(list);
    if (o.role === "WRONG") { for (const f of list) supersede(f, currentId, "Marked wrong or outdated: " + note); continue; }
    if (o.role === "FORMER") {
      formerNames.push(top ? String(top.value).trim() : o.value);
      const base = top ? strip(top) : create({ value: o.value, notes: "Entered as a former legal name in Truth Review." });
      const c = attested({ ...base, fact_key: "former_legal_name", display_name: "Former legal name", temporal_context: "HISTORICAL" }, "Legal name history");
      put(top?.id || C.randomUUID(), body.share_former === false
        ? { ...c, verification_status: "INTERNAL_ONLY", internal_only: true, grant_use_allowed: false, external_use_allowed: false, conflict_ids: [], conflict_resolution: stamp, updated_by: ctx.user_id }
        : approve(c));
      for (const f of list) if (f.id !== top?.id) supersede(f, top.id, "Same former name.");
      continue;
    }
    // PROPOSED: kept as a plan, never as the current value.
    const base = top ? strip(top) : create({ value: o.value, notes: "Entered as a proposed " + lower(field.label) + " in Truth Review." });
    const c = { ...base, fact_key: "proposed_" + field.keys[0], display_name: "Proposed " + lower(field.label), temporal_context: "PLANNED", conflict_ids: [], conflict_resolution: stamp, updated_by: ctx.user_id };
    const sourced = c.source_locator && (c.source_document_id || c.source_reference);
    put(top?.id || C.randomUUID(), sourced ? { ...c, verification_status: "PROJECTED", grant_use_allowed: true, external_use_allowed: true, internal_only: false, review_required: false, approved_by: ctx.user_id, approved_at: C.now() }
      : { ...c, verification_status: "NEEDS_VERIFICATION", grant_use_allowed: false, external_use_allowed: false });
    for (const f of list) if (f.id !== top?.id) supersede(f, top.id, "Same proposed value.");
  }

  // The legal name history, when there is any history to record.
  if (group.name) {
    const kept = group.values.filter((v) => v.role === "FORMER" && !assigned.has(v.key)).map((v) => v.value);
    const formers = [...new Set([...formerNames, ...kept])];
    const old = nameHistory(brain);
    if (formers.length || change.effective_date || change.irs_accepted === "YES" || change.irs_accepted === "NO" || old) {
      const h = { current_legal_name: String(keep?.value || current).trim(), former_names: formers, effective_date: change.effective_date || null,
        irs_accepted: change.irs_accepted || "UNKNOWN", irs_accepted_date: change.irs_accepted === "YES" ? change.irs_accepted_date || null : null };
      const base = old ? strip(brain.facts.find((f) => f.id === old.id)) : create({});
      put(old?.id || C.randomUUID(), approve({ ...base, fact_type: NAME_HISTORY, fact_key: "name_change_history", display_name: "Name change history", category: "Organization profile",
        name_history: h, value: historyText(h), temporal_context: "CURRENT", source_reference: "Confirmed in Truth Review", source_locator: "Legal name history, " + today,
        source_document_id: null, source_quote: null, notes: note }));
    }
  }
  return changes;
}

// The review queue: facts still waiting, sorted by what blocks an application.
function queue(brain, apps = []) {
  const docs = documentsById(brain), ready = new Set(C.authorizedFacts(brain).map((f) => f.id));
  const open = apps.filter((a) => !a.deleted_at && !["SUBMITTED", "ARCHIVED"].includes(a.status) && a.kind !== "CORE_PROPOSAL");
  const conflicted = new Map();
  for (const g of subjects(brain).values()) if (g.conflict) for (const id of g.fact_ids) conflicted.set(id, g.label);
  const programName = new Map((brain.programs || []).map((p) => [p.id, p.name]));
  const items = [];
  for (const f of brain.facts || []) {
    if (!live(f) || ready.has(f.id)) continue;
    const doc = f.source_document_id ? docs.get(f.source_document_id) : null;
    const internal = f.internal_only || f.verification_status === "INTERNAL_ONLY";
    const suggestion = suggest(f, doc);
    // Internal Only facts stay out of the queue unless OA thinks that is too strict.
    if (internal && suggestion?.decision !== "approve") continue;
    const s = subjectOf(f), basic = s ? BASICS.indexOf(s.subject) : -1;
    const users = open.filter((a) => a.id === f.application_id || (f.program_id && (a.primary_program_id === f.program_id || (a.secondary_program_ids || []).includes(f.program_id))));
    let tier, reason;
    if (basic >= 0 && s.role !== "PROPOSED") { tier = 1; reason = "Eligibility basic: portals and eligibility checks ask for the " + lower(s.field.label) + " first."; }
    else if (users.length) { tier = 2; reason = "Used by " + listOf(users.slice(0, 3).map((a) => (a.funder_name || a.grant_program_name || "an application"))) + (users.length > 3 ? " and " + (users.length - 3) + " more" : "") + "."; }
    else if (s && s.role !== "PROPOSED") { tier = 3; reason = "Portal Profile field: " + s.field.label + "."; }
    else if (Programs.isResult(f)) { tier = 4; reason = "A result drafts can lead with" + (f.program_id ? " (" + (programName.get(f.program_id) || "a program") + ")" : "") + "."; }
    else { tier = 5; reason = "Other organization fact."; }
    items.push({ id: f.id, tier, basic: basic >= 0 ? basic : 99, reason, suggestion, internal, conflict: conflicted.get(f.id) || null,
      name: String(f.display_name || f.fact_key || "") });
  }
  const weight = (x) => (x.suggestion?.decision === "approve" ? 0 : x.suggestion ? 1 : 2);
  items.sort((a, b) => a.tier - b.tier || a.basic - b.basic || weight(a) - weight(b) || a.name.localeCompare(b.name));
  return items.map(({ basic, name, ...x }) => x);
}
const TIERS = { 1: "Eligibility basics", 2: "Used by an open application", 3: "Portal Profile", 4: "Results", 5: "Other facts" };

function build(brain, apps) {
  const all = subjects(brain);
  const items = queue(brain, apps);
  const name = all.get("legal_name") || { subject: "legal_name", label: LEGAL.label, name: true, values: [], fact_ids: [], conflict: false, suggested_current: null };
  return {
    conflicts: [...all.values()].filter((g) => g.conflict).sort((a, b) => (BASICS.indexOf(a.subject) + 1 || 99) - (BASICS.indexOf(b.subject) + 1 || 99)),
    legal_name: name, name_history: nameHistory(brain),
    queue: items, tiers: TIERS,
    counts: { waiting: items.length, ready_pending: items.filter((x) => x.suggestion?.decision === "approve" && !x.conflict).length, basics: items.filter((x) => x.tier === 1).length },
  };
}

// Bulk decisions from the side-by-side review. Owner only. A fact in an open
// conflict waits for its decision card; every approval keeps the source rule.
const DECISIONS = { approve: true, planned: true, private: true };
function bulk(brain, body, ctx) {
  const decisions = Array.isArray(body.decisions) ? body.decisions : [];
  if (!decisions.length) C.fail("Choose at least one fact.");
  if (decisions.length > 100) C.fail("Decide at most 100 facts at a time.");
  if (body.reviewed !== true) C.fail("Confirm that you checked these facts against their sources.");
  const conflicted = new Map();
  for (const g of subjects(brain).values()) if (g.conflict) for (const id of g.fact_ids) conflicted.set(id, g.label);
  const seen = new Set(), changes = [], missing = [];
  for (const d of decisions) {
    const f = brain.facts.find((x) => x.id === d?.id);
    if (!f) C.fail("Fact not found", 404);
    if (f.research || f.read_only) C.fail("Research records are read-only.", 403);
    if (seen.has(f.id)) C.fail("Each fact can be listed once.");
    seen.add(f.id);
    if (d.revision !== f.revision) C.fail("A fact changed since you opened this review. Refresh and try again.", 409);
    if (!DECISIONS[d.decision]) C.fail("Choose approve, approve as a plan, or keep internal only.");
    if (conflicted.has(f.id) && d.decision !== "private") C.fail("Decide the " + lower(conflicted.get(f.id)) + " in its decision card first.");
    if (f.conflict_ids?.length && !f.conflict_resolution?.resolved && d.decision !== "private") C.fail("“" + (f.display_name || f.fact_key) + "” conflicts with another fact. Open it to resolve the conflict.");
    const { id, revision, updated_at, draft_ready, draft_blockers, ...content } = f;
    const permit = d.decision !== "private";
    if (permit && !(content.source_locator && (content.source_document_id || content.source_reference))) { missing.push(content.display_name || content.fact_key); continue; }
    const next = C.validateFact({ ...content, sensitivity_level: content.sensitivity_level || "INTERNAL", verification_status: d.decision === "private" ? "INTERNAL_ONLY" : d.decision === "planned" ? "PROJECTED" : content.source_document_id && content.source_quote ? "VERIFIED" : "APPROVED",
      external_use_allowed: permit, grant_use_allowed: permit, internal_only: !permit, review_required: false,
      ...(d.decision === "planned" ? { temporal_context: "PLANNED" } : {}) }, ctx, f);
    changes.push({ table: "gf_facts", id: f.id, content: next });
  }
  if (missing.length) C.fail("These facts have no source yet, so they cannot be approved: " + listOf(missing.slice(0, 5)) + (missing.length > 5 ? " and " + (missing.length - 5) + " more" : "") + ". Open each one to add its source.");
  return changes;
}

module.exports = { SINGLE, BASICS, NAME_HISTORY, TIERS, subjectOf, normalize, suggest, subjects, nameHistory, historyText, resolve, queue, build, bulk };
