"use strict";
// Program status and the link between results and the programs that produced
// them (fix plan 3.1).
//
// A program is planned, running today (Active or Pilot), completed in the
// past, or stopped. The status decides how a draft may describe it: planned
// work only as a plan, a pilot as a pilot, a completed program in the past
// tense as track record. Results can name their program and the period they
// cover, so the writer knows which program produced a number and when.
//
// The status check asks once, during setup, which programs run today and
// which ran in the past with results. Each answer is recorded on the program
// (status_confirmed_at), so the question comes back only for new programs.
const C = require("./core");

const STATUSES = [
  { key: "PLANNING", label: "Planning", phase: "PLANNED", meaning: "Not running yet" },
  { key: "PRE_LAUNCH", label: "Pre-launch", phase: "PLANNED", meaning: "About to start" },
  { key: "PILOT", label: "Pilot", phase: "TODAY", meaning: "Runs today at a small scale or as a test" },
  { key: "ACTIVE", label: "Active", phase: "TODAY", meaning: "Runs today" },
  { key: "PAUSED", label: "Paused", phase: "STOPPED", meaning: "Not running right now" },
  { key: "COMPLETED", label: "Completed / Historical", phase: "PAST", meaning: "Ran in the past" },
  { key: "DISCONTINUED", label: "Discontinued", phase: "STOPPED", meaning: "Stopped for good" },
];
const KEYS = STATUSES.map((s) => s.key);
const BY_KEY = new Map(STATUSES.map((s) => [s.key, s]));

// How a draft may describe a program in each status. The writer and the
// auditor receive this with every piece of program evidence.
const TIMING = {
  PLANNING: "Planned and not running yet. Describe it only as a plan; it has no results of its own.",
  PRE_LAUNCH: "About to start and not running yet. Describe it only as a plan; it has no results of its own.",
  PILOT: "Running today as a pilot. Do not describe it as established or full scale.",
  ACTIVE: "Running today. Describe its current work in the present tense and each result within its own period.",
  PAUSED: "Paused. Do not describe it as running today.",
  COMPLETED: "Completed. It ran in the past; describe its work and results in the past tense, as track record.",
  DISCONTINUED: "Discontinued. Describe it only as past work, in the past tense.",
};

function valid(status) { return KEYS.includes(status); }
function label(status) { return BY_KEY.get(status)?.label || String(status || "Not set").replace(/_/g, " "); }
function phase(status) { return BY_KEY.get(status)?.phase || "PLANNED"; }
// A program that can be the one a new request funds.
function offerable(p) { return !["COMPLETED", "DISCONTINUED"].includes(p?.status); }
function runsToday(p) { return phase(p?.status) === "TODAY"; }
function timing(p) { return TIMING[p?.status] || TIMING.PLANNING; }

// A fact that reports something that already happened (not a plan or a projection).
const RESULT_WORDS = /outcome|result|impact|alumni|graduat|complet|served|participants?|achiev|placement|employ|retention|enrolled|earned|increase|improv|cohort/i;
function isResult(f) {
  return f.verification_status !== "PROJECTED" && f.temporal_context !== "PLANNED" &&
    RESULT_WORDS.test([f.category, f.fact_key, f.display_name].filter(Boolean).join(" "));
}

// Periods keep the precision people know: a year, a month or a day.
const PERIOD = /^\d{4}(?:-(?:0[1-9]|1[0-2])(?:-(?:0[1-9]|[12]\d|3[01]))?)?$/;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function bound(value, end) {
  const [y, m, d] = String(value).split("-").map(Number);
  if (d) return Date.UTC(y, m - 1, d);
  if (m) return end ? Date.UTC(y, m, 0) : Date.UTC(y, m - 1, 1);
  return end ? Date.UTC(y, 11, 31) : Date.UTC(y, 0, 1);
}
function show(value) {
  const [y, m, d] = String(value).split("-").map(Number);
  if (d) return MONTHS[m - 1] + " " + d + ", " + y;
  if (m) return MONTHS[m - 1] + " " + y;
  return String(y);
}
// Normalize the period fields in place. Empty fields are removed.
function normalizePeriod(f) {
  for (const k of ["period_start", "period_end"]) {
    const v = f[k] == null ? "" : String(f[k]).trim();
    if (!v) { delete f[k]; continue; }
    if (!PERIOD.test(v)) C.fail("Periods use a year (2023), a month (2023-09) or a date (2023-09-15).");
    f[k] = v;
  }
  const text = f.period_label == null ? "" : String(f.period_label).trim();
  if (text) f.period_label = C.str(text, 80); else delete f.period_label;
  if (f.period_start && f.period_end && bound(f.period_end, true) < bound(f.period_start, false))
    C.fail("The period ends before it starts.");
  return f;
}
// "2019 to 2023", "Sep 2024 to Dec 2024", "Since Mar 2022", "Fall 2024 cohort (Sep 2024 to Dec 2024)".
function periodText(f) {
  const a = f?.period_start, b = f?.period_end;
  let range = "";
  if (a && b) range = a === b ? show(a) : show(a) + " to " + show(b);
  else if (a) range = "Since " + show(a);
  else if (b) range = "Through " + show(b);
  const name = f?.period_label || "";
  if (name && range) return name + " (" + range + ")";
  return name || range;
}
function hasPeriod(f) { return !!(f?.period_start || f?.period_end || f?.period_label); }

// Copies of evidence that tell the writer and the auditor which program a
// fact belongs to, that program's status, and the period a result covers.
// The facts themselves are never changed.
function annotate(evidence, brain) {
  const programs = new Map((brain.programs || []).map((p) => [p.id, p]));
  return evidence.map((f) => {
    const p = f.program_id ? programs.get(f.program_id) : null, period = periodText(f);
    if (!p && !period) return f;
    return {
      ...f,
      ...(p ? { program_context: { name: p.name, status: label(p.status), timing: timing(p) } } : {}),
      ...(period ? { period } : {}),
    };
  });
}

// What the one-time status check shows: each program with its status and
// how many results are linked to it, and the results not linked to any program.
function check(brain) {
  const facts = (brain.facts || []).filter((f) => !f.research && f.verification_status !== "SUPERSEDED" && isResult(f));
  const usable = new Set(C.authorizedFacts(brain).map((f) => f.id));
  const programs = (brain.programs || []).map((p) => {
    const own = facts.filter((f) => f.program_id === p.id);
    return {
      id: p.id, name: p.name, status: p.status, label: label(p.status), phase: phase(p.status),
      confirmed: !!p.status_confirmed_at, revision: p.revision,
      results_ready: own.filter((f) => usable.has(f.id)).length,
      results_waiting: own.filter((f) => !usable.has(f.id)).length,
    };
  });
  const unconfirmed = programs.filter((p) => !p.confirmed);
  return {
    ask: unconfirmed.length > 0,
    unconfirmed: unconfirmed.length,
    all_planned: programs.length > 0 && programs.every((p) => p.phase === "PLANNED"),
    programs,
    results: facts.length,
    result_ids: facts.map((f) => f.id),
    unlinked_results: facts.filter((f) => !f.program_id).length,
    undated_results: facts.filter((f) => !hasPeriod(f)).length,
  };
}

// Apply the owner's answers to the status check. Every listed program is
// recorded as confirmed, changed or not.
function confirm(brain, answers, ctx) {
  if (!Array.isArray(answers) || !answers.length) C.fail("Choose a status for at least one program.");
  const seen = new Set();
  return answers.map((a) => {
    const old = brain.programs.find((p) => p.id === a?.id);
    if (!old) C.fail("Program not found", 404);
    if (seen.has(old.id)) C.fail("Each program can be listed once.");
    seen.add(old.id);
    if (a.revision !== old.revision) C.fail("A program changed. Refresh before saving.", 409);
    if (!valid(a.status)) C.fail("Invalid program status");
    const { id, revision, updated_at, ...content } = old;
    return { table: "gf_programs", id, content: { ...content, status: a.status, status_confirmed_at: C.now(), status_confirmed_by: ctx.user_id } };
  });
}

// Link results to a program and a period. Only these fields change; the
// fact's approval, source and wording stay as they are.
const LINK_FIELDS = ["program_id", "period_start", "period_end", "period_label"];
function link(brain, links) {
  if (!Array.isArray(links) || !links.length) C.fail("Nothing to link.");
  if (links.length > 200) C.fail("Link at most 200 results at a time.");
  const seen = new Set();
  return links.map((l) => {
    const old = brain.facts.find((f) => f.id === l?.id);
    if (!old) C.fail("Fact not found", 404);
    if (old.research || old.read_only) C.fail("Research records are read-only.", 403);
    if (seen.has(old.id)) C.fail("Each fact can be listed once.");
    seen.add(old.id);
    if (l.revision !== old.revision) C.fail("A fact changed. Refresh before saving.", 409);
    if (l.program_id && !brain.programs.some((p) => p.id === l.program_id)) C.fail("Program not found");
    const { id, revision, updated_at, draft_ready, draft_blockers, ...content } = old;
    for (const k of LINK_FIELDS) delete content[k];
    const next = normalizePeriod({ ...content, program_id: l.program_id || null, period_start: l.period_start, period_end: l.period_end, period_label: l.period_label });
    if (!next.program_id) delete next.program_id;
    return { table: "gf_facts", id, content: next };
  });
}

module.exports = {
  STATUSES, KEYS, TIMING, valid, label, phase, offerable, runsToday, timing,
  isResult, normalizePeriod, periodText, hasPeriod, annotate, check, confirm, link,
};
