# Organizations and opportunity matching

## Organization switching

A person can belong to more than one organization and switch between them without a second login.

- `org_memberships (org_id, user_id, role)` is the explicit authorization list. Signed-in users can read only their own rows and cannot write any. Rows are created by the onboarding claim (below) or by service-role SQL, which is how an administrator grants access to an existing organization.
- `profiles.org_id` remains the **active** organization. Every existing policy built on `current_org_id()` (fit scores, pipeline, requirements, contracts, alerts, pursue decisions, activity, organization profile, subscription) keeps scoping reads and writes to exactly one organization at a time. Switching does not widen any policy.
- The `profiles_guard_active_org` trigger allows `org_id` to change only to an organization the user is a member of. The one exception: a user may claim an organization they created within the last day that has no members yet, which is how the onboarding and guest flows work, and which records them as `OWNER`. This also closes an older gap where `profiles_update_own` allowed setting `org_id` to any organization id.
- `my_organizations()` lists the caller's organizations for the switcher, and `set_active_org(p_org)` switches (RLS plus the trigger enforce authorization).
- The app shows the active organization in the sidebar and a switcher when the user has more than one. Switching clears all state loaded for the previous organization and reloads.
- `score-opportunities` scores the active organization and also requires a membership row for it.
- Grant Factory keeps its own `gf_members` roles. It opens in the active organization when the user is a Grant Factory member there, otherwise in a workspace they are a member of; it never opens an organization without a `gf_members` row.

Migrations: `supabase/opportunity-assist/`. Organization-specific grants (for example, a user's access to a particular organization) are data changes made with service-role SQL and are not stored in this repository.

## Matching

Shared logic lives in `assets/matching.js` (used by the browser and by `netlify/functions/score-opportunities.js`).

1. **Eligibility screen** (`eligibility()`), run before any paid scoring. An opportunity is `INELIGIBLE` only for a known barrier: a passed deadline, an inactive source, a named geography with no state in the organization's service area, or a single-source competition. Missing deadline, geography or requirements makes it `UNKNOWN`, not ineligible. Ineligible opportunities are recorded with reasons and never sent to the model, and the radar hides them by default.
2. **Rubric**. The model rates ten defined factors (organizational, programmatic and population fit, geography, applicant eligibility, capacity, funding fit, timing, past performance, risk) as `MATCH`, `PARTIAL`, `MISMATCH` or `UNKNOWN`, with a one-sentence reason. It does not supply an overall score.
3. **Headline** (`computeHeadline()`): the weighted average of the known factors. Unknown factors are left out instead of counted as zero; `confidence` is the share of rubric weight that was known. An eligibility or geography requirement the opportunity states (for example 501(c)(3) status, a UEI or SAM registration, or a required service area) that the organization profile does not show is a hold: the score is shown as calculated, with a plain "Confirm 501(c)(3) status" note, and the recommendation waits at Worth reviewing until the profile shows it. (Until December 2026 this capped the score at 74, which piled 793 of one organization's 1,723 scores at or below 74; a missing deadline or unlisted requirement never holds a score.) A known geography or eligibility mismatch caps it at 25. Recommendation: Strongly pursue (75 or higher with confidence of at least 0.6), Worth reviewing (55 or higher), Probably pass, or Needs more information (confidence below 0.5).
4. **Strong matches** count only current-rubric AI scores that are eligible, confident, current and free of holds. Local keyword estimates are labeled "Estimate" and never count.
5. **Recalculated, not re-bought** (`fromStored()`): the app, the daily digest and the AI Assistant recalculate every saved score from its stored factor ratings with the current arithmetic, so a scoring rule change reaches every saved score with no AI call.
6. **Giving practice** (`assets/pipeline-health.js`, `practice()` and `adjust()`): when a funder's own words say it mostly gives somewhere else ("a practice of primarily supporting charitable organizations in Milwaukee, Wisconsin, and Palm Beach, Florida"), cities and counties are compared with the organization's service area. Outside it, the geography rating becomes Partial (at most 40), the score is recalculated, Strongly pursue waits, and a warning quotes the funder. The funder is never excluded. Text comes from the listing, the card's notes and the funder pages Grant Factory holds.

## Score freshness

`fit_scores.source_stale` is set automatically by triggers when an organization's scoring fields (name, programs, service areas, NAICS, UEI, SAM, certifications, past performance, target populations, keywords) or an opportunity's scoring fields (title, summary, requirements, geography, deadline, category, amount, source active) change. A stale score, or one from another `rubric_version`, stays visible and is marked outdated. Capture Pipeline cards in active stages are re-scored when the board opens; any other opportunity is re-scored when it is opened, once per session. Saving the profile no longer re-buys every score at once. Deadlines that pass are re-screened on every load.

## Capture Pipeline health (fix plan Phase 4)

`assets/pipeline-health.js` is shared by the app and Grant Factory. Each card shows what Grant Factory knows (`pipeline_readiness`: application link found, login portal, questions loaded; read only) and flags what needs a look: Qualified at under 60% fit with no recorded reason, no activity in 60 days (card edits, activity log or Grant Factory work), a cycle that names a past year with no current deadline, an amount that reads like a parsing error ("Up to $1"), no funder named, a likely duplicate, or a giving practice outside the service area. Titles shaped like "Funder: Funder Grants" display as one name; nothing is renamed. Moving a card under 60% fit into Qualified asks for a reason, saved in its notes. Qualified cards that are idle or under 60% can be archived together after one confirmation (each is recorded as a pass and can be added back from Funding Radar), and the board notes when Qualified holds more than 15 cards.
