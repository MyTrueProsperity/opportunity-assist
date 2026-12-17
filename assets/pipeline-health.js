// Opportunity Assist: Capture Pipeline health (fix plan Phase 4).
//
// Shared by app.html (window.OAPipelineHealth) and the Grant Factory service
// (require). Pure functions, no network:
//   cleanTitle()   "Walmart Spark Good Local Grants: Spark Good Local Grants"
//                  reads as one name.
//   practice()     a funder's stated giving practice ("primarily supports
//                  organizations in Milwaukee and Palm Beach") compared with
//                  the organization's service area. Outside it, the fit is
//                  lowered with a warning; the funder is never excluded.
//   adjust()       applies that warning to a fit score, recalculated in code.
//   flags()        what needs a look on one card: low fit without a reason,
//                  no activity in 60 days, a stale cycle, an amount that
//                  looks like a parsing error, no funder named, a duplicate.
//   board()        notes for the whole board, such as a long Qualified list.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./matching"));
  else root.OAPipelineHealth = factory(root.OAMatching);
})(typeof window !== "undefined" ? window : globalThis, function (M) {
  "use strict";

  var IDLE_DAYS = 60, QUALIFIED_LIMIT = 15, LOW_FIT = 60;
  var REASON_MARK = "Reason to qualify below 60% fit";
  var DAY = 86400000;
  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

  /* ---------- titles ---------- */
  var GENERIC = { grant: 1, grants: 1, program: 1, programs: 1, the: 1, of: 1, and: 1, for: 1, a: 1, an: 1, cycle: 1, application: 1, applications: 1, form: 1, inc: 1, opportunity: 1 };
  function significant(s) {
    return String(s || "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter(function (w) { return w && !GENERIC[w]; })
      .map(function (w) { return w.replace(/s$/, ""); });
  }
  // "Funder: Program" stays as it is. When the part after the colon only
  // repeats the part before it ("Walmart Spark Good Local Grants: Spark Good
  // Local Grants"), the card shows one name. Display only; nothing is renamed.
  function cleanTitle(title) {
    var t = String(title || "").trim(), i = t.indexOf(": ");
    if (i < 1) return t;
    var a = t.slice(0, i).trim(), b = t.slice(i + 2).trim(), wa = significant(a), wb = significant(b);
    if (!wa.length || !wb.length) return t;
    var inA = wb.filter(function (w) { return wa.indexOf(w) !== -1; }).length / wb.length;
    var inB = wa.filter(function (w) { return wb.indexOf(w) !== -1; }).length / wa.length;
    if (inA >= 0.75) return wa.length >= wb.length ? a : b;
    // A cut-off repeat ("Brooks Foundation: Brooks Fou") also reads as one name.
    if (/^[a-z]/i.test(b) && a.toLowerCase().indexOf(b.toLowerCase().replace(/\W+$/, "")) === 0) return a;
    if (inB >= 0.75 && wb.length > wa.length) return b;
    return t;
  }
  function titleKey(title) { return significant(cleanTitle(title)).sort().join(" "); }

  /* ---------- giving practice (4.3) ---------- */
  var PRACTICE = /\b(?:practice of|in practice|primarily|mostly|mainly|predominantly|largely|historically|traditionally|typically|generally|tends? to|most (?:of (?:its|the|their) )?(?:grants|funding|giving|awards|support))\b/i;
  var GIVING = /\b(?:fund|funds|funded|funding|grant|grants|giv|gives|giving|award|support|supports|supporting|concentrat|focus)/i;
  var NOT_PLACE = {};
  ("The A An Its Their Our Charitable Organizations Organization Nonprofits Nonprofit Programs Communities Community Grants Section Fiscal FY " +
   "January February March April May June July August September October November December Monday Tuesday Wednesday Thursday Friday Spring Summer Fall Winter English Spanish")
    .split(" ").forEach(function (w) { NOT_PLACE[w] = 1; });
  function placesIn(sentence) {
    var NAME = "(?:the\\s+)?[A-Z][\\w.'’-]*(?:\\s+(?:[A-Z][\\w.'’-]*|of))*", SEP = "\\s*(?:,\\s*(?:and\\s+|or\\s+)?|\\band\\s+|\\bor\\s+|&\\s*)";
    var out = [], re = new RegExp("\\b(?:in|within|throughout|across|around|to|serving|near)\\s+(" + NAME + "(?:" + SEP + NAME + ")*)", "g"), m;
    while ((m = re.exec(sentence))) {
      String(m[1]).split(/\s*(?:,|\band\b|\bor\b|&)\s*/).forEach(function (p) {
        p = p.replace(/^the\s+/i, "").replace(/[.,;:]+$/, "").replace(/\s+(?:of)$/i, "").trim();
        if (!p || NOT_PLACE[p.split(/\s+/)[0]]) return;
        if (out.indexOf(p) === -1) out.push(p);
      });
    }
    return out;
  }
  function placeKey(p) { return String(p || "").toLowerCase().replace(/\b(?:county|counties|city|area|region|metro|metropolitan)\b/g, "").replace(/[^a-z ]+/g, " ").replace(/\s+/g, " ").trim(); }
  function isState(p) { return M.statesIn(p).length > 0 && placeKey(p).split(" ").length <= 3 && M.statesIn(p).length === 1 && placeKey(p) === placeKey(M.US[M.statesIn(p)[0]]); }
  // texts: [{text, source}] from the listing, notes and Grant Factory sources.
  function practice(texts, org) {
    var area = String((org && org.service_areas) || "").trim();
    if (!area) return null;
    var orgParts = area.split(/\s*[,;]\s*|\s+and\s+/).map(function (p) { return p.trim(); }).filter(Boolean);
    var orgLocal = orgParts.filter(function (p) { return !isState(p); }).map(placeKey).filter(Boolean);
    var orgStates = M.statesIn(area);
    for (var i = 0; i < (texts || []).length; i++) {
      var src = texts[i] || {}, sentences = String(src.text || "").split(/(?<=[.!?])\s+|\n+/);
      for (var j = 0; j < sentences.length; j++) {
        var s = sentences[j].trim();
        if (!PRACTICE.test(s) || !GIVING.test(s)) continue;
        var places = placesIn(s);
        if (!places.length) continue;
        var local = places.filter(function (p) { return !isState(p); });
        var named = local.length ? local : places;
        // With cities or counties named, compare at that level: "Palm Beach,
        // Florida" is not Central Florida even though both are in Florida.
        var inside = local.length
          ? local.some(function (p) { var k = placeKey(p); return orgLocal.some(function (o) { return o && (o === k || o.indexOf(k) !== -1 || k.indexOf(o) !== -1); }); })
          : places.some(function (p) { return orgStates.indexOf(M.statesIn(p)[0]) !== -1; });
        return { places: named, quote: s.slice(0, 300), source: src.source || null, outside: !inside, service_area: area };
      }
    }
    return null;
  }
  function listOf(a) { return a.length < 2 ? a.join("") : a.slice(0, -1).join(", ") + " and " + a[a.length - 1]; }
  function practiceNote(p) {
    return p && p.outside ? "Gives mostly in " + listOf(p.places) + "; you serve " + p.service_area + ". Fit lowered, not excluded." : "";
  }
  // Lowers an AI score for a giving practice outside the service area: the
  // geography rating becomes Partial (at most 40) and the headline is
  // recalculated. An estimate keeps its number and gets the note.
  function adjust(fit, p) {
    if (!fit || !p || !p.outside || fit.ineligible) return fit;
    var out = Object.assign({}, fit, { practice: p, practice_note: practiceNote(p) });
    if (fit.estimate || fit.headline == null || !(fit.factors || []).length) return out;
    var factors = fit.factors.map(function (f) {
      if (f.id !== "geography") return f;
      return Object.assign({}, f, { state: "PARTIAL", val: Math.min(f.val == null ? 40 : f.val, 40), value: null, required: false, reason: "Giving practice: " + p.quote });
    });
    var r = M.computeHeadline(factors);
    out.headline = r.headline; out.factors = r.factors; out.confidence = r.confidence; out.adjusted_from = fit.headline;
    // A funder that mostly gives elsewhere is worth reviewing, not a strong pursue.
    out.holds = (r.holds || []).concat([{ factor: "geography", confirm: "Check the giving practice", why: practiceNote(p) }]);
    out.rec = r.recommendation === "Strongly pursue" ? "Worth reviewing" : r.recommendation;
    return out;
  }

  /* ---------- card checks (4.2, 4.4, 4.5) ---------- */
  function dateOnly(v) { var s = String(v || "").slice(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null; }
  function days(from, to) { return Math.floor((Date.parse(to + "T12:00:00Z") - Date.parse(from + "T12:00:00Z")) / DAY); }
  function showDate(d) { var p = d.split("-"); return MONTHS[+p[1] - 1] + " " + +p[2] + ", " + p[0]; }
  function amountProblem(o) {
    if (!o) return null;
    var n = o.funding_amount == null ? null : Number(o.funding_amount), label = String(o.funding_amount_label || "");
    var tiny = (n != null && n > 0 && n < 100) || /\$\s?\d{1,2}(?![\d,.]|\s*(?:k|m|b|thousand|million|billion)\b)/i.test(label);
    return tiny ? "The amount reads as " + (label || "$" + n) + ", which looks like a reading error. Check the source." : null;
  }
  function staleCycle(title, o, today) {
    var years = (String(title || "") + " " + String((o && o.funding_amount_label) || "")).match(/\b20\d{2}\b/g);
    if (!years) return null;
    var latest = Math.max.apply(null, years.map(Number)), year = +today.slice(0, 4);
    var deadline = dateOnly(o && o.deadline);
    if (latest >= year || (deadline && deadline >= today)) return null;
    return "Names " + latest + (deadline ? " and its deadline passed on " + showDate(deadline) : " with no current deadline on file") + ". Check for this year's cycle.";
  }
  var FUNDER_WORD = /\b(?:foundation|fund|trust|department|agency|administration|office|institute|bank|association|council|county|city|state|university|society|alliance|coalition|partners|corporation|company|credit union|endowment|ministries|commission|bureau|service|services|initiative)\b/i;
  var FUNDER_LEAD = /^([A-Z][\w.&'’-]*(?:\s+(?:[A-Z][\w.&'’-]*|of|for|and|the))*\s+(?:Foundation|Fund|Trust|Department|Agency|Administration|Office|Institute|Bank|Association|Council|Endowment|Ministries|Commission|Bureau|Service|Credit Union))\b/;
  // The funder named on the card itself, if any.
  function funderOf(title) {
    var t = String(title || "");
    if (t.indexOf(": ") > 0) return t.slice(0, t.indexOf(": "));
    return FUNDER_WORD.test(t) ? t : null;
  }
  function noFunder(title, o) {
    if (!o || !o.id) return "The opportunity record behind this card is missing.";
    if (funderOf(title)) return null;
    var summary = String(o.summary || "").trim();
    // Federal listings open with the agency ("National Park Service: ..."),
    // so the card's source already names the funder.
    if (/^[A-Z][^:.]{2,80}:\s/.test(summary)) return null;
    var lead = FUNDER_LEAD.exec(summary);
    return "No funder named on this card." + (lead ? " The listing points to " + lead[1].trim() + "." : " Open the source to find who is funding it.");
  }
  function hasReason(item) { return String((item && item.notes) || "").indexOf(REASON_MARK) !== -1; }
  function reasonNote(fit, reason, today) { return REASON_MARK + " (" + fit + "%, " + showDate(today) + "): " + String(reason).trim(); }
  // A Qualified card needs a reason when its AI fit is under 60%.
  function needsReason(fit) { return !!fit && !fit.estimate && !fit.pending && !fit.ineligible && fit.headline != null && fit.headline < LOW_FIT; }

  // ctx: {opp, fit, today 'YYYY-MM-DD', lastActivity 'YYYY-MM-DD...', duplicateOf {title, stage}}
  function flags(item, ctx) {
    ctx = ctx || {};
    var out = [], o = ctx.opp, fit = ctx.fit, today = ctx.today, stage = item.stage;
    var closed = ["Submitted", "Awarded", "Not Awarded"].indexOf(stage) !== -1;
    if (stage === "Qualified" && needsReason(fit) && !hasReason(item))
      out.push({ kind: "LOW_FIT", label: "Under 60% fit", detail: "Qualified at " + fit.headline + "% fit with no reason recorded. Add a reason, or archive it." });
    var last = dateOnly(ctx.lastActivity || item.updated_at || item.created_at);
    if (stage === "Qualified" && last && today && days(last, today) >= IDLE_DAYS)
      out.push({ kind: "IDLE", label: "No activity in " + days(last, today) + " days", detail: "Still pursuing it? If not, archive it to keep Qualified short." });
    if (!closed && o && today) { var stale = staleCycle(item.title, o, today); if (stale) out.push({ kind: "STALE", label: "Stale cycle?", detail: stale }); }
    var amount = amountProblem(o);
    if (amount && !closed) out.push({ kind: "AMOUNT", label: "Amount looks wrong", detail: amount });
    var funder = noFunder(item.title, o);
    if (funder) out.push({ kind: "NO_FUNDER", label: "No funder named", detail: funder });
    if (ctx.duplicateOf) out.push({ kind: "DUPLICATE", label: "Possible duplicate", detail: "Looks like “" + cleanTitle(ctx.duplicateOf.title) + "” in " + ctx.duplicateOf.stage + "." });
    if (fit && fit.practice && fit.practice.outside) out.push({ kind: "PRACTICE", label: "Giving practice", detail: fit.practice_note });
    return out;
  }
  // Cards that share an opportunity or a cleaned title. Returns id -> other card.
  function duplicates(items) {
    var seen = {}, out = {};
    (items || []).forEach(function (p) {
      [p.opportunity_id ? "o:" + p.opportunity_id : null, titleKey(p.title) ? "t:" + titleKey(p.title) : null].filter(Boolean).forEach(function (k) {
        if (seen[k] && seen[k].id !== p.id) { out[p.id] = out[p.id] || seen[k]; out[seen[k].id] = out[seen[k].id] || p; }
        else seen[k] = p;
      });
    });
    return out;
  }
  function board(items) {
    var qualified = (items || []).filter(function (p) { return p.stage === "Qualified"; }).length;
    return qualified > QUALIFIED_LIMIT
      ? [{ kind: "QUALIFIED_SIZE", detail: "Qualified has " + qualified + " cards. A short Qualified list keeps attention on the applications you will actually submit. Aim for " + QUALIFIED_LIMIT + " or fewer: archive what you will not pursue this season." }]
      : [];
  }

  return { IDLE_DAYS: IDLE_DAYS, QUALIFIED_LIMIT: QUALIFIED_LIMIT, LOW_FIT: LOW_FIT, REASON_MARK: REASON_MARK, cleanTitle: cleanTitle, titleKey: titleKey,
    placesIn: placesIn, practice: practice, practiceNote: practiceNote, adjust: adjust, amountProblem: amountProblem, staleCycle: staleCycle,
    noFunder: noFunder, hasReason: hasReason, reasonNote: reasonNote, needsReason: needsReason, flags: flags, duplicates: duplicates, board: board };
});
