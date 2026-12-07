# Opportunity Assist: Grant Factory Fix Plan

Prepared December 7, 2026, from a live walkthrough of OA (Institute of Bright Minds workspace), using the Frank L. Weyenberg Charitable Trust as the test case.

## How to use this with Claude Code

1. Save this file in the OA repo as `docs/grant-factory-fix-plan.md`.
2. Work one phase at a time, in order. Start a fresh Claude Code session for each fix and paste its **Prompt for Claude Code**.
3. Ask Claude Code to find the relevant code and propose a plan before it edits anything.
4. Don't move on until the **Acceptance checks** pass. Use the Weyenberg test case at the end of this file.

## The goal

Grant Factory should take a funder from the pipeline to a reviewable first draft while asking Bill as few questions as possible. **OA decides, Bill reviews.**

Keep the truth safeguards: no invented facts, plans labeled as plans, every claim traced to a source. But they should **flag problems on the draft, not block the draft.**

## What happened in the test

| Step | What OA did | Why it stopped us |
|---|---|---|
| Pipeline | 64 cards in Qualified, 0 in Planning or Writing. 9 applications, 0 with questions loaded, 0 drafts ever produced. | Nothing ever reached drafting. |
| Application source | Captured the Wells Fargo overview page for Weyenberg. The real application is in CyberGrants behind a login. | "This source is an unresolved funding overview..." No way forward except a manual upload. |
| Strategy | "Generate strategy" refused. | "Choose a primary program first." OA did not propose one. |
| AI conditions | After a program and amount were entered by hand, strategy refused again. | "Unknown or stale permissions do not authorize AI use." The form has about 12 fields and a sign-off checkbox, required for every grant, even when the funder says nothing about AI. |
| Funder portal | CyberGrants asked for org name, other names, address, website, organization type and tax exemption date. | OA has no place that produces these. Street address was missing and the legal name was wrong. |
| Org data | All 7 programs are Planning or Pre-launch. Key outcome facts are Internal Only. | Even with questions, drafts would have no proven results to lead with. |

## Design rules for every fix

1. **OA proposes, Bill approves.** Any field OA can reasonably infer, it fills and labels "OA suggested." Never stop with "choose X first" when OA can make a recommendation.
2. **Warn, don't block.** Missing or unverified items become flags on the draft and lines in a readiness checklist. Only real stoppers block drafting:
   - the funder prohibits AI
   - the applicant is clearly ineligible
   - the deadline has passed
3. **Ask once, reuse everywhere.** Org-level answers (address, legal name, AI stance, responsible person) are captured once and reused in every application.
4. **Keep the truth safeguards.** Never invent facts, numbers or results. Plans stay labeled as plans. Every claim links to its source.
5. **One clear next action per screen.**

---

## Phase 1: Get to a first draft (do this first)

### 1.1 Readiness panel: "What's between this application and a draft"

**Problem:** Each workspace has 11 tabs, and the blockers are spread across them. Bill can't tell what to do next.

**Build:**
- Show a checklist at the top of every application workspace:
  - questions loaded
  - program chosen
  - request amount set
  - AI policy recorded
  - key facts approved
  - portal profile complete
  - deadline confirmed
- Mark each item ✅ done, 🟡 OA suggested (needs a glance), or ⛔ true blocker.
- Give each item a one-click fix button that opens the exact field.
- Add a primary button, **Draft now**, that is enabled whenever there is no ⛔ item. 🟡 items become comments on the draft.

**Acceptance checks:**
- On a workspace with no questions and no program, the panel shows what is missing, and **Draft now** still produces a core-proposal-based draft (see 2.1).

**Prompt for Claude Code:**
> Read docs/grant-factory-fix-plan.md, section 1.1. Find the Grant Factory application workspace component and every check that currently stops drafting or strategy generation (for example "Choose a primary program first" and the AI conditions check). Propose a single readiness model that classifies each check as done, suggested, or blocker, then build the readiness panel and the "Draft now" button. Do not remove any truth safeguards; convert non-critical blocks into warnings. Show me the plan before editing.

### 1.2 AI conditions: set once for the organization, record automatically per grant

**Problem:** Every grant needs a hand-filled AI policy form (preparation, editing and substantive generation, each UNKNOWN / ALLOWED / PROHIBITED / NOT STATED; disclosure; responsible human; dates; source quote; and a sign-off checkbox). Until it's filled, strategy and drafting refuse to run. Most funders, Weyenberg included, say nothing about AI.

**Build:**
- **Organization settings → AI policy**, set once:
  - Default stance: AI may be used for preparation, editing and drafting unless the funder prohibits it. Follow any disclosure rule the funder states.
  - Responsible person: defaults to the organization owner (Bill Mills).
- **Automatic scan per application:** search every captured funder source (pages, uploaded application, pasted questions) for AI language: "artificial intelligence", "AI", "ChatGPT", "generative", "machine-generated", "automated tools", "disclosure of AI".
  - **Nothing found:** record each condition as NOT STATED, with the source URLs and checked date, under the organization default. No form, no checkbox.
  - **Found:** quote the text, set the conditions, and show them. Block drafting only on PROHIBITED.
- Show a badge on the workspace, for example: "Funder AI policy: not stated (checked Dec 7, 2026)."
- When a source or cycle changes, re-scan automatically. "Stale" should trigger a re-scan, not a block.
- Keep the full manual form as an "Edit" option for unusual cases.

**Acceptance checks:**
- Weyenberg, whose sources have no AI language: Generate strategy runs without opening the AI conditions form, and the badge shows "not stated."
- A test source containing "Applications prepared with generative AI will not be considered": drafting is blocked and the quote is shown.

**Prompt for Claude Code:**
> Read docs/grant-factory-fix-plan.md, section 1.2. Find where governing AI conditions are stored and enforced (the "Governing AI conditions" dialog and the check behind "Unknown or stale permissions do not authorize AI use"). Add an organization-level AI policy with a default stance and a responsible person, add an automatic per-application scan of funder sources that records NOT STATED with sources and date when no AI language is found, and change enforcement so only PROHIBITED blocks drafting. Keep the manual dialog as an override. Add tests for both acceptance cases. Plan first, then build.

### 1.3 OA recommends the program, supporting programs and request amount

**Problem:** OA refused to generate a strategy until a human chose a program. It never suggests a request amount.

**Build:**
- **Program:** When no program is selected, rank programs on:
  - match to the funder's stated purposes and program areas
  - population and geography
  - number of approved facts and results linked to each program (prefer programs with documented results over planned ones)

  Pick the top program and one or two supporting programs. Show the reasons and the runner-up.
- **Request amount:** Base it on the funder's giving history (typical award, median and range from 990-PF data or captured award data), the program budget, and whether this is a first request. For a first-time applicant, default near the funder's median. Show the math, for example: "Weyenberg made 34 grants totaling $328,755 in 2025 (about $9,700 average). Recommending $10,000 as a first request."
- If giving data is missing, fetch filing totals by EIN, for example from the ProPublica Nonprofit Explorer API, and say where the numbers came from.
- Label all of these "OA suggested," with one click to accept or change.

**Acceptance checks:**
- A new Weyenberg workspace with no program selected: Generate strategy picks a program and an amount, explains both, and continues.

**Prompt for Claude Code:**
> Read docs/grant-factory-fix-plan.md, section 1.3. Find the strategy generation flow and the "Choose a primary program first" check. Replace the hard stop with an OA recommendation step that ranks programs against funder priorities and linked approved facts, and recommends a request amount from funder giving history (fetch 990 totals by EIN if we don't have them). Store these as suggested values the user can accept or change. Plan first.

### 1.4 Getting the questions in should never dead-end

**Problem:** The captured link was a funder overview page. The real form was behind a CyberGrants login. OA flagged it, offered "retry" (at most three public pages) and "upload," and stopped. Six of nine applications are stuck here.

**Build:**
- When the source is an overview page, a login portal, or a failed fetch, stop retrying and offer three paths, in this order:
  1. **Paste the questions.** One large text box. OA splits it into questions and detects character and word limits.
  2. **Upload the application.** PDF, DOCX or screenshots.
  3. **Draft without questions.** Use the Core Proposal (2.1) plus the portal's known common form, if one exists.
- **Recognize login portals by URL.** Examples: cybergrants.com, fluxx.io, submittable.com, smapply.io, grantinterface.com (Foundant), blackbaud grantmaking. Say it plainly, for example: "This funder's application is behind a login at CyberGrants. Paste the questions or start with your core proposal."
- **Keep a library of portal templates.** Common forms that many funders share, such as the Wells Fargo Philanthropic Services Common Grant Application on CyberGrants. Capture each once and reuse it.
  - When a funder's apply link points to a known portal, load that template as "likely questions, confirm against the portal."
  - The Wells Fargo form branches based on earlier answers, so mark branch questions as conditional.
- "Confirm extraction review" becomes a readiness item, not a gate.

**Acceptance checks:**
- Weyenberg (wellsfargo.com page linking to cybergrants.com/wfps): OA recognizes CyberGrants, offers the paste box and the Wells Fargo template, and allows drafting.

**Prompt for Claude Code:**
> Read docs/grant-factory-fix-plan.md, section 1.4. Find the application source intake (the "Application source" panel, "Retry with corrected source", "Upload complete application", "Confirm extraction review"). Add a paste-questions path that parses questions and limits, login-portal detection by URL with a plain-language message, and a portal template library that can be attached to applications. Make extraction review a readiness item instead of a gate. Plan first.

---

## Phase 2: Be useful before the funder's questions arrive

### 2.1 Core Proposal: a reusable master application

**Why:** Most small and mid-size funders ask for the same handful of things. A strong, approved core proposal means every new application starts most of the way done.

**Build:**
- Add a **Core Proposal** tab in Grant Factory, generated from approved facts and the Research Library. Sections:
  - organization overview and history
  - mission and vision
  - need statement
  - program description (one per program)
  - population and geography served
  - results and evidence
  - evaluation plan
  - organizational capacity, leadership and board
  - budget summary and narrative
  - sustainability
- Write each section at three lengths (about 100, 250 and 500 words), because portals have different limits.
- Every claim links to its fact. Planned work is labeled as planned.
- Use it everywhere:
  - When drafting answers to a funder's questions, start from the matching core section, then tailor it to the funder.
  - Rebuild the affected sections when approved facts change.

**Acceptance checks:**
- With no application loaded, "Generate core proposal" produces every section at three lengths, with citations, and with plans labeled as plans.

**Prompt for Claude Code:**
> Read docs/grant-factory-fix-plan.md, section 2.1. Add a Core Proposal feature to Grant Factory that generates the listed sections at three lengths from approved Organization Brain facts and Research Library items, with per-claim citations and plan labeling. Make the application drafting flow use core sections as the starting point for matching questions. Plan first.

### 2.2 Portal Profile: the fields every funder portal asks for

**Why:** CyberGrants' first pages were all standard organization fields. OA should have them ready, so filling a portal takes minutes, not a scavenger hunt.

**Build:**
- Add a **Portal Profile** page with the fields below. Fill each one from approved facts and show its source. Mark missing fields "Needed" and conflicting fields "Conflict: pick one."
  - Legal name, other names (DBA and former names), EIN
  - Mailing address, physical address
  - Phone, website, organization email
  - Organization type (NTEE major group), 501(c)(3) status, public charity status
  - Tax exemption effective date, IRS determination letter date
  - Year founded, fiscal year end
  - Annual operating budget, full-time and part-time staff, volunteers
  - Board chair, executive director or CEO, primary grant contact
  - Mission (short and long), service area (counties), populations served
  - UEI and SAM status (for federal grants)
- Put a copy button and a character count on every field.
- Add a **Portal pack** view in each application: the Portal Profile plus that application's answers, in the order the portal asks for them.
- Character-limit check: warn when an answer is longer than the portal's limit. For example, CyberGrants allows 100 characters for "Also Known As" and 1,000 for "Tax Exemption Comments."
- Field mapping seen on the CyberGrants Organization Information page:
  - Tax Exemption Date
  - Tax Exemption Comments
  - Organization Name
  - Also Known As / Doing Business As
  - Country, Address 1 to 3, City, State, Zip
  - Physical Address
  - Website Address
  - Organization Type (Arts, Culture and Humanities; Education; Environment/Animals; Health; Human Services; International; Mutual/Membership Benefit; Public/Society Benefit; Religion)

**Acceptance checks:**
- Portal Profile shows:
  - Legal name: Institute of Bright Minds, Inc.
  - Former name: Bank Roll'd Inc.
  - Tax exemption effective date: January 5, 2021
- Missing fields, such as the current street address, are listed as "Needed" with an input box.

**Prompt for Claude Code:**
> Read docs/grant-factory-fix-plan.md, section 2.2. Add a Portal Profile page and data model with the listed fields, populated from approved facts with source links, conflict detection and "Needed" states, plus copy buttons and character counts. Add a Portal pack view per application. Plan first.

### 2.3 (Later) Portal autofill

Once the Portal Profile exists, a small Chrome extension or bookmarklet could fill common portal fields (starting with CyberGrants) from the Portal Profile. It should never click Submit. Build this only after 2.2 is in daily use.

---

## Phase 3: Fix the data model and the data

### 3.1 Program status

**Problem:** All 7 programs are Planning or Pre-launch. Because planned work can only be described as a plan, the app can't lead with results.

**Build:**
- Add the statuses **Active**, **Pilot** and **Completed / Historical** alongside Planning and Pre-launch.
- Let outcome facts link to a program and a time period.
- During setup, ask once: "Which of these programs run today, and which ran in the past with results?"

**Prompt for Claude Code:**
> Read docs/grant-factory-fix-plan.md, section 3.1. Extend the program status model with Active, Pilot, and Completed/Historical, allow outcome facts to link to programs and periods, and make drafting prefer programs with linked results. Plan first.

### 3.2 Facts: conflicts, sensible defaults, faster review

**Problems seen:**
- "Current legal name: BANK ROLL'D INC." is marked Internal Only. In fact, the legal name change to Institute of Bright Minds, Inc. is complete and accepted by the IRS.
- "123+ alumni with documented outcomes, 30+ colleges" is Internal Only.
- 21 basic eligibility facts (501(c)(3) status, exemption date, SAM, UEI) are waiting in Truth Review.

**Build:**
- **Conflict detection.** When two facts describe the same thing with different values (for example "current legal name" and "proposed new legal name"), show one decision card, not two separate facts.
- **A name history fact type:** current legal name, former names, effective date, IRS acceptance.
- **Smarter defaults.** Results taken from the organization's own impact reports should default to "Ready pending your OK," not Internal Only. Reserve Internal Only for internal notes, meeting summaries and budget targets.
- **Faster Truth Review:**
  - Sort the queue by "blocks an application," with eligibility basics first: legal name, EIN, 501(c)(3), exemption date, address.
  - Add bulk approve with a side-by-side source preview.

**Prompt for Claude Code:**
> Read docs/grant-factory-fix-plan.md, section 3.2. Add fact conflict detection with a single decision card, a name history fact type, revised default visibility for outcome facts from the organization's own reports, and Truth Review sorting by application impact with bulk approve. Plan first.

### 3.3 Data cleanup Bill can do now (no code)

- [ ] Update the legal name facts: Institute of Bright Minds, Inc. is the legal name; Bank Roll'd Inc. is the former name; the IRS has accepted the change.
- [ ] Confirm that the tax exemption effective date is January 5, 2021.
- [ ] Add the current mailing address.
- [ ] Mark programs that run today as Active, and link their results.
- [ ] Approve the alumni outcomes fact and the other results you're comfortable sharing.
- [ ] Clear the 21 items in Truth Review, starting with the eligibility basics.

---

## Phase 4: Clean up the pipeline

### 4.1 Application readiness on pipeline cards
Show a small readiness badge on each Qualified card: application link found, login portal, questions loaded. "Open in Grant Factory" should carry the readiness state with it.

### 4.2 Fit score audit
- 17 of the 81 cards in Ideas and Qualified sit at exactly 74%. Check for a default or fallback value that's leaking through.
- Federal opportunities at 25% to 45% fit are sitting in Qualified (CyberAI SFS, Advanced Technological Education, LEAH, Dislocated Worker Grants). Require a reason to move anything under 60% into Qualified.

### 4.3 Geography and giving practice
Use each funder's stated practice, not just its formal rules. For example, Weyenberg has no formal geographic limit but mostly funds Milwaukee and Palm Beach. When that's the case, lower the fit and show a warning; don't exclude the funder.

### 4.4 Junk, stale and duplicate cards
- Normalize titles shaped like "Funder: Funder Grants."
- Flag parse errors such as "Up to $1."
- Flag stale cycles, such as "MetLife Foundation: 2024 Community Impact Grant Program."
- Flag cards with no funder ("Total Force eLearning," "Device Application" under Submitted).

### 4.5 Keep Qualified short
Prompt to archive Qualified cards with no activity in 60 days. Show a gentle warning when Qualified has more than 15 cards.

**Prompt for Claude Code (all of Phase 4):**
> Read docs/grant-factory-fix-plan.md, Phase 4. Add readiness badges to Capture Pipeline cards, audit the fit score calculation for a default or fallback value (17 of 81 scores are exactly 74%), add a giving-practice geography warning, add junk and stale detection, and add Qualified aging and size warnings. Plan first and show me the fit score findings before changing scoring.

---

## Test case: Frank L. Weyenberg Charitable Trust

Use this to check the acceptance criteria above.

- **Funder page:** https://www.wellsfargo.com/private-foundations/weyenberg-charitable-trust/
- **Application:** Wells Fargo Philanthropic Services Common Grant Application on CyberGrants (https://www.cybergrants.com/wfps/common_grant_application). Requires a login. The form branches based on earlier answers. Steps: Welcome, Foundation Selection, Organization Information, Organization Details, Request Summary, Request Details.
- **Rules from the funder page:**
  - States served: Florida and Wisconsin. No formal geographic limit, but in practice the trust mostly funds Milwaukee and Palm Beach.
  - Applicant must be a 501(c)(3). No grants for political purposes.
  - Deadline: April 1, for the May grant meeting. Decisions are generally sent by June.
- **Giving (990 data):** 34 grants totaling $328,755 in 2025, typical awards of $5,000 to $21,000.
- **AI language on public pages:** none found (checked December 7, 2026).
- **Chosen today:** primary program Bright Minds Professional Academy, supporting program Financial Capability / Community Programming, request $10,000.

**Definition of done for this plan:**
- Starting from the Weyenberg pipeline card, Bill can reach a reviewable first draft and a filled Portal pack.
- Bill makes no more than three decisions along the way, each one a review of an OA suggestion.