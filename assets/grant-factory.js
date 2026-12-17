(function () {
  "use strict";
  const esc = (v) =>
    String(v == null ? "" : v).replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[c],
    );
  const label = (v) => String(v || "").replace(/_/g, " ");
  const pill = (v) =>
    '<span class="gf-pill ' +
    (/APPROVED|VERIFIED|AVAILABLE|COMPLETE|SUBMITTED/.test(v)
      ? "good"
      : /FAIL|CONFLICT|EXPIRED/.test(v)
        ? "bad"
        : "warn") +
    '">' +
    esc(label(v)) +
    "</span>";
  const btn = (action, text, id = "", primary = false) =>
    '<button type="button" class="btn ' +
    (primary ? "btn-primary" : "btn-ghost") +
    ' btn-sm" data-action="' +
    action +
    '" data-id="' +
    esc(id) +
    '">' +
    esc(text) +
    "</button>";
  const options = (rows, value) =>
    rows
      .map((r) => {
        const id = Array.isArray(r) ? r[0] : r;
        const text = Array.isArray(r) ? r[1] : label(r);
        return (
          '<option value="' +
          esc(id) +
          '" ' +
          (String(id) === String(value) ? "selected" : "") +
          ">" +
          esc(text) +
          "</option>"
        );
      })
      .join("");
  const field = (name, title, value = "", type = "text") =>
    "<label>" +
    esc(title) +
    '<input name="' +
    name +
    '" type="' +
    type +
    '" value="' +
    esc(value) +
    '"></label>';
  const area = (name, title, value = "") =>
    "<label>" +
    esc(title) +
    '<textarea name="' +
    name +
    '">' +
    esc(value) +
    "</textarea></label>";
  const check = (name, title, on = false) =>
    '<label class="gf-check"><input type="checkbox" name="' +
    name +
    '" ' +
    (on ? "checked" : "") +
    ">" +
    esc(title) +
    "</label>";
  const select = (name, title, rows, value) =>
    "<label>" +
    esc(title) +
    '<select name="' +
    name +
    '">' +
    options(rows, value) +
    "</select></label>";
  const statuses = [
    "VERIFIED",
    "APPROVED",
    "PROJECTED",
    "DERIVED",
    "DRAFT",
    "NEEDS_VERIFICATION",
    "CONFLICTED",
    "EXPIRED",
    "SUPERSEDED",
    "INTERNAL_ONLY",
  ];
  // Program status (fix plan 3.1). The words carry the meaning, not colors.
  const PROGRAM_STATUSES = [
    ["ACTIVE", "Active", "runs today"],
    ["PILOT", "Pilot", "runs today at a small scale or as a test"],
    ["COMPLETED", "Completed / Historical", "ran in the past"],
    ["PLANNING", "Planning", "not running yet"],
    ["PRE_LAUNCH", "Pre-launch", "about to start"],
    ["PAUSED", "Paused", "not running right now"],
    ["DISCONTINUED", "Discontinued", "stopped for good"],
  ];
  const programStatus = (k) => PROGRAM_STATUSES.find((x) => x[0] === k)?.[1] || label(k || "Not set");
  const programStatusOptions = PROGRAM_STATUSES.map(([k, name, meaning]) => [k, name + ": " + meaning]);
  // Result periods keep the precision people know: 2023, 2023-09 or 2023-09-15.
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const periodPart = (v) => { const [y, m, d] = String(v).split("-").map(Number); return d ? MONTHS[m - 1] + " " + d + ", " + y : m ? MONTHS[m - 1] + " " + y : String(y); };
  const periodText = (f) => {
    const a = f?.period_start, b = f?.period_end;
    const range = a && b ? (a === b ? periodPart(a) : periodPart(a) + " to " + periodPart(b)) : a ? "Since " + periodPart(a) : b ? "Through " + periodPart(b) : "";
    return f?.period_label ? f.period_label + (range ? " (" + range + ")" : "") : range;
  };
  const PERIOD_HINT = "2023, 2023-09 or 2023-09-15";
  const limitTypes = [
    "WORDS",
    "CHARACTERS",
    "CHARACTERS_WITH_SPACES",
    "CHARACTERS_WITHOUT_SPACES",
    "PAGES",
    "NONE",
    "ADVISORY",
  ];
  const questionTypes = [
    "NARRATIVE",
    "NUMBER",
    "DATE",
    "YES_NO",
    "MULTI_SELECT",
    "SINGLE_SELECT",
    "UPLOAD",
    "BUDGET",
    "CERTIFICATION",
    "SIGNATURE",
    "OTHER",
  ];
  let session = null;
  function mount(main, sb, opportunities = [], launchOptions = {}) {
    if (session && session.main === main && session.root?.isConnected &&
        (!launchOptions.orgId||launchOptions.orgId===session.orgId) && !launchOptions.pipelineItemId) return;
    if(session)document.querySelector('#gf-dialog')?.close();
    const s = {
      main,
      sb,
      data: null,
      tab: "start",
      app: null,
      appTab: "questions",
      snapshots: [],
      busy: false,
      query: "",
      unsaved: {},
      orgId: launchOptions.orgId || null,
      firstDraftProgress: null,
      researchQuery: "",
      researchPacket: "",
      researchBackground: null,
      // Research is loaded on demand and cached per organization.
      researchLib: null,
      researchPage: null,
      researchStats: null,
      researchRules: null,
      researchLoading: false,
      researchError: "",
      researchRefs: {},
      reviewDocument: null,
      // Background strategy job for the open application (status only).
      strategyJob: null,
      strategyWatch: 0,
    };
    session = s;
    main.innerHTML =
      '<section class="gf"><p>Loading Grant Factory…</p></section>';
    async function api(action, payload = {}) {
      const org = s.orgId, root = s.root;
      const current = () => {
        if(session!==s||s.orgId!==org||(root&&!root.isConnected))
          throw Error('The organization or page changed. Reopen this action in the current workspace.');
      };
      const auth = await sb.auth.getSession();
      current();
      const token = auth.data.session?.access_token;
      if (!token) throw Error("Sign in again to continue.");
      let r;
      try { r = await fetch("/.netlify/functions/grant-factory", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + token,
        },
        body: JSON.stringify({ action, ...payload, org_id: payload.org_id || org }),
      }); } catch {
        throw Object.assign(Error("The connection was interrupted. Check saved progress before trying again."), { responseLost: true });
      }
      let data;
      try {
        data = await r.json();
      } catch {
        throw Object.assign(Error(
          "The server returned an unreadable response. Check the deployment and try again.",
        ), { responseLost: true });
      }
      current();
      if (!r.ok) throw Error(data.error || "Request failed");
      return data;
    }
    function message(text, error = false) {
      const node = main.querySelector("#gf-message");
      if (node) {
        node.textContent = text;
        node.className = "gf-message" + (error ? " error" : "");
        if (error) node.scrollIntoView({ block: "center", behavior: "smooth" });
      }
    }
    async function refresh() {
      s.data = await api("bootstrap");
      s.orgId = s.data.org_id;
      if (s.app) {
        const r = await api("get_application", { application_id: s.app.id });
        s.app = r.app;
        s.data.brain = r.brain;
        s.snapshots = r.snapshots;
      }
      setRefs(s.data.brain);
      render();
    }
    async function mutate(action, payload = {}) {
      const result = await api(action, {
        ...(s.app
          ? { application_id: s.app.id, revision: s.app.revision }
          : {}),
        ...payload,
      });
      if (result.blocked) {
        s.app.content.qa = result.qa;
        s.appTab = "review";
        render();
        message("Resolve the review items before final approval.", true);
        return result;
      }
      if (result.id && result.questions) s.app = result;
      await refresh();
      return result;
    }
    function programs() {
      return [
        ["", "Select a program"],
        ...s.data.brain.programs.map((p) => [p.id, p.name]),
      ];
    }
    function docs() {
      return [
        ["", "Select a document"],
        ...s.data.brain.documents.map((d) => [
          d.id,
          d.title + " · " + label(d.status),
        ]),
      ];
    }
    function allowed(f) {
      if (typeof f.draft_ready === "boolean") return f.draft_ready;
      return (
        ["APPROVED", "VERIFIED", "PROJECTED", "DERIVED"].includes(
          f.verification_status,
        ) &&
        f.external_use_allowed &&
        f.grant_use_allowed &&
        !f.internal_only &&
        !f.review_required &&
        f.sensitivity_level !== "RESTRICTED" &&
        (!f.expiration_date ||
          new Date(f.expiration_date + "T23:59:59Z") >= new Date()) &&
        (!f.review_date ||
          new Date(f.review_date + "T23:59:59Z") >= new Date()) &&
        (!f.effective_date || new Date(f.effective_date) <= new Date()) &&
        (!f.conflict_ids?.length || f.conflict_resolution?.resolved) &&
        (!f.application_id || f.application_id === s.app?.id)
      );
    }
    function dialog(title, html, save) {
      const old = document.querySelector("#gf-dialog");
      if (old) old.remove();
      const d = document.createElement("dialog");
      d.id = "gf-dialog";
      d.className = "gf-dialog gf";
      d.innerHTML =
        '<form class="gf-form"><div class="gf-row"><h2>' +
        esc(title) +
        '</h2><button type="button" class="btn btn-ghost btn-sm" data-close>Close</button></div><div role="alert" class="gf-message error" hidden></div>' +
        html +
        (save
          ? '<button class="btn btn-primary" type="submit">Save</button>'
          : "") +
        "</form>";
      document.body.append(d);
      const dialogOrg=s.orgId;
      let saving=false;
      d.querySelector("[data-close]").onclick = () => {if(!saving)d.close();};
      d.addEventListener('cancel',e=>{if(saving)e.preventDefault();});
      d.addEventListener("close", () => d.remove());
      if (save)
        d.querySelector("form").onsubmit = async (e) => {
          e.preventDefault();
          if(saving||s.busy)return;
          const form = e.currentTarget;
          const submit = form.querySelector("[type=submit]");
          const values=new FormData(form);
          const error=d.querySelector('[role=alert]');
          if(session!==s||s.orgId!==dialogOrg||!s.root?.isConnected){error.hidden=false;error.textContent='The organization or page changed. Reopen this action in the current workspace.';return;}
          saving=true;s.busy=true;error.hidden=true;
          const submitLabel=submit.textContent;submit.textContent='Working…';
          submit.disabled = true;
          const controls=[...form.querySelectorAll('input,select,textarea,button')].filter(c=>!c.disabled);
          controls.forEach(c=>c.disabled=true);
          try {
            await save(values, form);
            d.close();
          } catch (e) {
            error.hidden = false;
            error.textContent = e.message;
          } finally {
            saving=false;s.busy=false;controls.forEach(c=>c.disabled=false);submit.disabled=false;submit.textContent=submitLabel;
          }
        };
      d.querySelectorAll('[data-action="history"]').forEach(
        (b) => (b.onclick = () => perform("history", b.dataset.id, b)),
      );
      d.showModal();
      return d;
    }
    function render() {
      if (session !== s || !main.isConnected) return;
      const d = s.data,
        b = d.brain;
      const pending = d.fact_review ? d.fact_review.queue.length : b.facts.filter(f => !f.research && !allowed(f) && !f.internal_only && !["INTERNAL_ONLY", "SUPERSEDED"].includes(f.verification_status)).length;
      main.innerHTML =
        '<section class="gf"><header class="gf-head"><div><div class="gf-eyebrow">Opportunity Assist / Grant applications</div><h1>Grant Factory</h1><p class="gf-sub">Build persuasive applications from the funder’s requirements and your organization’s documented strengths.</p></div><div>' +
        '<label>Organization<select id="gf-workspace" aria-label="Grant Factory organization">' +
        options(
          d.workspaces.map((w) => [w.org_id, w.name]),
          s.orgId,
        ) +
        "</select></label>" +
        pill(d.role) +
        '</div></header><nav class="gf-tabs" aria-label="Grant Factory">' +
        [
          ["start", "Start here"],
          ["applications", "Applications"],
          ["brain", "Organization Brain"],
          ["core", "Core Proposal"],
          ["portal", "Portal Profile"],
          ["truth", "Truth Review · " + pending],
          ["programs", "Programs"],
          ["research", "Research Library"],
          ["vault", "Document Vault"],
          ["input", "Needs My Input"],
        ]
          .map(
            ([id, title]) =>
              '<button type="button" data-tab="' +
              id +
              '" aria-current="' +
              (s.tab === id ? "page" : "false") +
              '">' +
              esc(title) +
              "</button>",
          )
          .join("") +
        '</nav><div id="gf-message" role="status" class="gf-message"></div><div id="gf-content"></div></section>';
      s.root = main.querySelector(".gf");
      main.querySelector("#gf-workspace").onchange = async (event) => {
        const target = event.target;
        if (
          s.busy ||
          Object.keys(s.unsaved).some(
            (id) =>
              s.unsaved[id] !==
              s.app?.answers.find((a) => a.question_id === id)?.draft_text,
          )
        ) {
          target.value = s.orgId;
          message(
            "Finish the current action and save your answers before switching organizations.",
            true,
          );
          return;
        }
        s.busy = true;
        target.disabled = true;
        document.querySelector('#gf-dialog')?.close();
        main.querySelector('#gf-content').innerHTML='<p role="status">Loading the selected organization…</p>';
        message('');
        try {
          const next = await api("bootstrap", { org_id: target.value });
          s.data = next;
          s.orgId = next.org_id;
          s.app = null;
          s.snapshots = [];
          s.unsaved = {};
          s.strategyJob = null;
          s.strategyWatch++;
          s.researchBackground = null;
          s.researchPacket = "";
          s.researchQuery = "";
          resetResearch();
          s.tab = "start";
          render();
        } catch (e) {
          target.value = s.orgId;
          render();
          message(e.message, true);
        } finally {
          s.busy = false;
          target.disabled = false;
        }
      };
      const content = main.querySelector("#gf-content");
      if (s.tab === "start") renderStart(content);
      else if (s.app && s.tab === "applications") renderApplication(content);
      else if (s.tab === "applications") renderApplications(content);
      else if (["brain", "truth"].includes(s.tab)) renderBrain(content);
      else if (s.tab === "portal") renderPortalProfile(content);
      else if (s.tab === "core") renderCoreProposal(content);
      else if (s.tab === "programs") renderPrograms(content);
      else if (s.tab === "research") renderResearch(content);
      else if (s.tab === "vault") renderVault(content);
      else renderInputs(content);
      if (!s.app || s.tab !== 'applications') content.insertAdjacentHTML('afterbegin', pageGuide('gf-' + s.tab));
      main.querySelectorAll("[data-tab]").forEach(
        (b) =>
          (b.onclick = () => {
            if (s.busy) return;
            s.tab = b.dataset.tab;
            if (s.tab === "core") s.core = null;
            s.app = null;
            s.reviewDocument = null;
            render();
          }),
      );
      main
        .querySelectorAll("[data-action]")
        .forEach(
          (b) => (b.onclick = () => perform(b.dataset.action, b.dataset.id, b)),
        );
      main.querySelectorAll("[data-apptab]").forEach(
        (b) =>
          (b.onclick = () => {
            if(s.busy)return;
            s.appTab = b.dataset.apptab;
            render();
          }),
      );
      const search = main.querySelector("#gf-search");
      if (search)
        search.oninput = () => {
          s.query = search.value;
          const value = s.query.toLowerCase();
          main
            .querySelectorAll("[data-search]")
            .forEach((r) => (r.hidden = !r.dataset.search.includes(value)));
        };
      main.querySelectorAll("[data-answer-text]").forEach(
        (t) =>
          (t.oninput = () => {
            const q = s.app.questions.find(
              (q) => q.id === t.dataset.answerText,
            );
            s.unsaved[q.id] = t.value;
            const c = window.OAGrantLimits.check(t.value, q);
            const n = main.querySelector('[data-count="' + q.id + '"]');
            n.className = "gf-count" + (c.over ? " over" : "");
            n.textContent = countLabel(c, q);
          }),
      );
    }
    function pageGuide(key) { return window.OAPageGuidance ? window.OAPageGuidance.render(key) : ''; }
    function renderStart(el) {
      const brain = s.data.brain;
      const uploaded = brain.documents.filter(d => d.storage_path);
      const failed = uploaded.filter(d => d.extraction_status === "FAILED");
      const ready = brain.facts.filter(f => !f.research && allowed(f));
      const pending = brain.facts.filter(f => !f.research && !allowed(f) && !f.internal_only && !["INTERNAL_ONLY", "SUPERSEDED"].includes(f.verification_status));
      const card = (number, title, text, action, button, detail) => '<article class="gf-card gf-start-card"><span class="gf-step-number">' + number + '</span><h3>' + title + '</h3><p>' + text + '</p><p class="gf-meta">' + detail + '</p>' + btn(action, button, "", true) + '</article>';
      el.innerHTML = '<section class="gf-welcome"><h2>Start with what you already have.</h2></section>' + programStatusCard("start") +
        (failed.length ? '<div class="gf-callout"><h3>' + failed.length + ' saved document' + (failed.length === 1 ? ' needs' : 's need') + ' another reading attempt</h3><p>Your original files are safe. Long documents are now supported up to 1,000,000 characters; there is no need to split a supported document yourself.</p>' + failed.map(d => '<p>' + esc(d.title) + ' ' + btn('prepare-document', 'Read saved document', d.id) + '</p>').join('') + '</div>' : '') +
        '<div class="gf-grid">' +
        card('1', 'Add your documents', 'Keep the originals in Document Vault. Choose Read & suggest facts to process a document. You can pause and resume without losing completed sections.', 'go-vault', 'Open Document Vault', uploaded.length + ' originals saved') +
        card('2', 'Review suggested facts', 'Compare each fact with its source. Approve accurate information for grants, keep it private, or leave it for later. Plans must stay labeled as plans.', 'go-truth', 'Review facts', ready.length + ' facts usable for drafting · ' + pending.length + ' need attention') +
        card('3', 'Start a grant application', 'Choose a captured opportunity or start a grant that is not in your pipeline. Add the funder’s actual questions now or save a named workspace and add them later.', 'new', 'Start an application', s.data.applications.filter(a=>!a.deleted_at).length + ' active applications') + '</div>' +
        '<section class="gf-card"><h3>What does each step mean?</h3><p><strong>Saved:</strong> the original file is in your private vault. <strong>Read:</strong> its text is available. <strong>Suggested:</strong> facts have been pulled out for you to check. <strong>Ready for drafting:</strong> both the fact and its source meet the grant-use rules.</p><p>Research Library contains community statistics and research. Organization Brain contains facts about your organization. Grant Factory can use relevant approved information from both.</p><p>It prepares drafts and downloads. You make the final decisions and submit through the funder’s process.</p><details><summary>Existing setup and advanced tools</summary><p>Your saved documents, facts, programs and writing voice remain in place. The seed import is only for an initial setup or missing seed records.</p>' + (s.data.role === 'OWNER' ? btn('seed', 'Import Institute seed data') + btn('voice', 'Writing voice') : '') + '</details></section>';
    }
    function renderApplications(el) {
      const apps = s.data.applications.filter(a=>!a.deleted_at),deleted=s.data.applications.filter(a=>a.deleted_at);
      el.innerHTML =
        '<div class="gf-row"><h2>Your applications</h2>' +
        btn("new", "New application", "", true) +
        '</div><div class="gf-steps"><span>1 Import application</span><span>2 Prepare first draft</span><span>3 Review & audit</span><span>4 Approve & export</span></div>' +
        (apps.length
          ? '<div class="gf-grid">' +
            apps
              .map(
                (a) =>
                  '<article class="gf-card"><div class="gf-statusline">' +
                  pill(a.status) +
                  '</div><h3 style="margin-top:16px">' +
                  esc(a.grant_program_name) +
                  '</h3><p class="gf-meta">' +
                  esc(a.funder_name || "Funder not entered") +
                  "<br>Deadline: " +
                  esc(a.deadline || "Not confirmed") +
                  "</p>" +
                  btn("open", "Open workspace", a.id) +
                  (s.data.role==='OWNER'&&!['SUBMITTED','ARCHIVED'].includes(a.status)?btn('delete-application','Delete application',a.id):'')+
                  "</article>",
              )
              .join("") +
            "</div>"
          : '<div class="gf-card gf-empty"><h3>Start with the funder’s application</h3><p>Upload a PDF, DOCX or text file, or paste the questions. Every extracted requirement stays reviewable.</p>' +
            btn("new", "Create your first application", "", true) +
            "</div>")+(deleted.length?'<details class="gf-card"><summary>Deleted applications ('+deleted.length+')</summary><p>These workspaces are hidden from active applications. Their answers, original documents and history are retained. Restoring keeps the same workspace.</p>'+deleted.map(a=>'<p><strong>'+esc(a.grant_program_name)+'</strong> · Deleted '+esc(a.deleted_at)+(s.data.role==='OWNER'?btn('restore-application','Restore application',a.id):'<span>Executive access is required to restore.</span>')+'</p>').join('')+'</details>':'');
    }
    // Fix plan 3.2: one decision card per conflict, the legal name history,
    // and a queue sorted by what blocks an application. Marks and words, not
    // colors, carry each state.
    const SUGGEST_MARK = { approve: "✓", planned: "◇", private: "◆" };
    const lowerLabel = (l) => (/^[A-Z0-9]{2,}\b/.test(l) ? l : l.charAt(0).toLowerCase() + l.slice(1));
    const ROLE_WORD = { CURRENT: "labeled current", PROPOSED: "labeled proposed", FORMER: "labeled former" };
    const statusWord = (f) => (f.internal_only ? "Internal Only" : label(f.status || f.verification_status).toLowerCase().replace(/^./, (c) => c.toUpperCase()));
    function factSource(f) {
      return [f.document_title || f.source_reference || "No source", f.source_locator].filter(Boolean).join(" · ");
    }
    function decisionCards() {
      const r = s.data.fact_review;
      if (!r?.conflicts?.length || s.reviewDocument) return "";
      const owner = s.data.role === "OWNER";
      return '<section class="gf-card gf-decisions" aria-labelledby="gf-decisions-title"><h3 id="gf-decisions-title">Decisions needed · ' + r.conflicts.length + '</h3><p class="gf-note">Each card holds facts that say different things about the same item. Pick what is true now. Nothing is deleted; replaced facts keep their history.</p>' +
        r.conflicts.map((g) => '<article class="gf-decision"><h4>' + esc(g.label) + ": which is right?</h4><ul>" +
          g.values.map((v) => '<li><strong>' + esc(v.value) + '</strong> <span class="gf-meta">' + esc(ROLE_WORD[v.role] || "") + "</span><ul>" +
            v.facts.map((f) => '<li class="gf-meta">' + esc(f.display_name) + " · " + esc(statusWord(f)) + " · " + esc(factSource(f)) + "</li>").join("") + "</ul></li>").join("") +
          "</ul>" + (owner ? btn("decide-subject", "Decide", g.subject, true) : '<p class="gf-note">An owner makes this decision.</p>') + "</article>").join("") +
        "</section>";
    }
    function nameHistoryCard() {
      const r = s.data.fact_review, h = r?.name_history;
      if (s.reviewDocument || (!h && s.data.role !== "OWNER")) return "";
      return '<section class="gf-card gf-name-history"><div class="gf-row"><h3>Legal name history</h3>' + (s.data.role === "OWNER" ? btn("name-history", h ? "Edit" : "Record legal name history") : "") + "</div>" +
        (h ? "<p>" + esc(h.value) + "</p>" : '<p class="gf-note">If the organization changed its legal name, record the current name, former names, the effective date and whether the IRS has accepted the change. Portals and drafts use it.</p>') + "</section>";
    }
    const queued = (title) => s.tab === "truth" && title === "Needs your attention" && !!s.data.fact_review;
    function queueItems(facts) { const ids = new Set(facts.map((f) => f.id)); return (s.data.fact_review?.queue || []).filter((x) => ids.has(x.id)); }
    function reviewQueue(facts) {
      const r = s.data.fact_review, byId = new Map(facts.map((f) => [f.id, f]));
      const items = queueItems(facts);
      if (!items.length) return "";
      const owner = s.data.role === "OWNER";
      let tier = 0;
      return '<div class="gf-queue-tools"><p class="gf-note">Sorted by what blocks an application: eligibility basics first. ' + (r.counts.ready_pending ? r.counts.ready_pending + " marked ✓ Ready pending your OK." : "") + "</p>" +
        (owner ? btn("bulk-review", "Review in bulk, with sources side by side", "", true) : "") + "</div>" +
        items.map((x) => {
          const f = byId.get(x.id);
          const head = x.tier !== tier ? ((tier = x.tier), '<h4 class="gf-queue-tier">' + esc(r.tiers[x.tier] || "") + "</h4>") : "";
          const tag = x.conflict ? '<p class="gf-queue-why"><strong>Needs a decision:</strong> ' + esc(x.conflict) + " has facts that disagree. Use the decision card above.</p>"
            : '<p class="gf-queue-why">' + esc(x.reason) + (x.suggestion ? ' <strong class="gf-suggest">' + SUGGEST_MARK[x.suggestion.decision] + " " + esc(x.suggestion.label) + "</strong> " + esc(x.suggestion.reason) : "") + "</p>";
          return head + factRow(f, tag);
        }).join("");
    }
    function factRow(f, extra = "") {
      return '<div class="gf-list-row" data-search="' + esc(JSON.stringify(f).toLowerCase()) + '"><div class="gf-row"><button type="button" class="link" data-action="fact" data-id="' + f.id + '">' + esc(f.display_name) + "</button>" +
        pill(f.verification_status) + (allowed(f) ? '<span class="gf-meta">Ready for drafting</span>' : '<span class="gf-meta">Not available to drafts yet</span>') +
        "</div><p>" + esc(f.value || "Information needed") + '</p><div class="gf-meta">' + esc(f.source_reference || "No source linked") + " · " + esc(f.source_locator || "No locator") +
        (f.application_id ? " · Application-specific" : "") +
        (f.program_id ? " · Program: " + esc(s.data.brain.programs.find((p) => p.id === f.program_id)?.name || "Unknown") : "") +
        (periodText(f) ? " · Period: " + esc(periodText(f)) : "") + "</div>" + extra +
        (!allowed(f) ? '<p class="gf-note">' + esc((f.draft_blockers || []).join(" ")) + "</p>" : "") + btn("review-fact", "Review this fact", f.id) + "</div>";
    }
    function renderBrain(el) {
      let facts = s.data.brain.facts.filter(f => !f.research);
      if (s.reviewDocument) facts = facts.filter(f => f.source_document_id === s.reviewDocument);
      const groups =
        s.tab === "truth"
          ? [
              ["Needs your attention", f => !allowed(f) && !f.internal_only && !["INTERNAL_ONLY", "SUPERSEDED"].includes(f.verification_status)],
              [
                "Ready for drafting",
                (f) => allowed(f) && f.verification_status !== "PROJECTED",
              ],
              ["Projected", (f) => f.verification_status === "PROJECTED"],
              [
                "Internal Only",
                (f) =>
                  f.internal_only || f.verification_status === "INTERNAL_ONLY",
              ],
              [
                "Needs Verification",
                (f) =>
                  (f.review_required ||
                    ["NEEDS_VERIFICATION", "DRAFT"].includes(
                      f.verification_status,
                    )) &&
                  f.value,
              ],
              [
                "Conflicted",
                (f) =>
                  f.verification_status === "CONFLICTED" ||
                  (f.conflict_ids?.length && !f.conflict_resolution?.resolved),
              ],
              ["Missing High-Priority Information", (f) => !f.value],
              [
                "Expired / Superseded",
                (f) =>
                  ["EXPIRED", "SUPERSEDED"].includes(f.verification_status) ||
                  (f.expiration_date &&
                    new Date(f.expiration_date + "T23:59:59Z") < new Date()),
              ],
            ]
          : [["Institutional facts", () => true]];
      const visibleGroups = groups.filter(([title]) => !["Needs Verification", "Conflicted", "Missing High-Priority Information"].includes(title));
      el.innerHTML =
        '<div class="gf-row"><div><h2>' +
        (s.tab === "truth" ? "Truth Review" : "Organization Brain") +
        '</h2></div>' +
        btn("fact", "Add fact", "", true) +
        (s.data.role === "OWNER" ? btn("voice", "Writing voice") + btn("ai-policy", "AI policy") + btn("search-profile", "Review search profile") : "") + btn("foundation-matches", "Find matching foundations") +
        '</div>' + (s.reviewDocument ? '<p>Showing facts from one document. ' + btn('go-truth', 'Show all facts') + '</p>' : '') + '<input id="gf-search" class="gf-search" aria-label="Search organization facts" placeholder="Search enrollment, John Doe, theater, board…" value="' +
        esc(s.query) +
        '">' + (s.tab === "truth" ? decisionCards() + nameHistoryCard() : "") +
        visibleGroups
          .map(
            ([title, test]) =>
              '<details class="gf-card" ' + (title === "Needs your attention" || s.tab === "brain" ? 'open' : '') + '><summary><strong>' +
              title +
              ' · ' + (queued(title) ? queueItems(facts).length : facts.filter(test).length) + "</strong></summary>" +
              (queued(title) ? reviewQueue(facts) : facts
                .filter(test)
                .map(
                  (f) =>
                    '<div class="gf-list-row" data-search="' +
                    esc(JSON.stringify(f).toLowerCase()) +
                    '"><div class="gf-row"><button type="button" class="link" data-action="fact" data-id="' +
                    f.id +
                    '">' +
                    esc(f.display_name) +
                    "</button>" +
                    pill(f.verification_status) +
                    (allowed(f) ? '<span class="gf-meta">Ready for drafting</span>' : '<span class="gf-meta">Not available to drafts yet</span>') +
                    "</div><p>" +
                    esc(f.value || "Information needed") +
                    '</p><div class="gf-meta">' +
                    esc(f.source_reference || "No source linked") +
                    " · " +
                    esc(f.source_locator || "No locator") +
                    (f.application_id ? " · Application-specific" : "") +
                    (f.program_id ? " · Program: " + esc(s.data.brain.programs.find((p) => p.id === f.program_id)?.name || "Unknown") : "") +
                    (periodText(f) ? " · Period: " + esc(periodText(f)) : "") +
                    '</div>' + (!allowed(f) ? '<p class="gf-note">' + esc((f.draft_blockers || []).join(' ')) + '</p>' : '') + btn('review-fact', 'Review this fact', f.id) + '</div>',
                )
                .join("")) +
              ((queued(title) ? queueItems(facts).length : facts.filter(test).length)
                ? ""
                : '<p class="gf-note">No items in this group.</p>') +
              "</details>",
          )
          .join("");
    }
    function researchDetail(r) {
      const list = (title, values) => '<p><strong>' + title + '</strong></p><ul>' + (values || []).map(v => '<li>' + esc(v) + '</li>').join('') + '</ul>';
      const url = /^https?:\/\//i.test(r.source_url || '') ? '<a href="' + esc(r.source_url) + '" target="_blank" rel="noopener noreferrer">' + esc(r.source_org) + '</a>' : esc(r.source_org);
      return '<p>' + esc(r.finding) + '</p><p><strong>Approved wording</strong><br>' + esc(r.approved_language) + '</p>' +
        '<p class="gf-meta">' + esc(r.geography) + ' · ' + esc(r.year) + ' · ' + esc(r.population) + '</p>' +
        '<p>' + url + '</p><p><strong>Method:</strong> ' + esc(r.methodology) + '</p>' +
        list('Supports',r.supports) + list('Limits',r.does_not_support) + list('Do not claim',r.prohibited_language) +
        (r.qa_flags?.length ? list('Source cautions',r.qa_flags.map(label)) : '') +
        '<p class="gf-note">Verification: ' + esc(label(r.verification_status)) + ' · ' + esc(r.last_verified || 'Not independently verified') + '. ' + esc(r.verification_scope || '') + '</p>';
    }
    // Methodology applies to every strategy, draft and audit. The organization
    // framework and quarantine list are planning and review material, never evidence.
    function methodologyCards() {
      const m = s.data.methodology;
      const fw = s.data.brain.framework;
      const bullets = values => '<ul>' + (values || []).map(v => '<li>' + esc(v) + '</li>').join('') + '</ul>';
      return (m ? '<details class="gf-card"><summary>Grant methodology · ' + m.rules.length + ' rules applied to every strategy, draft and audit</summary><p class="gf-note">These rules shape reasoning and wording. They are not evidence and cannot make a claim supportable.</p>' + m.rules.map(r => '<p><strong>' + esc(r.id + ' · ' + r.title) + '</strong><br>' + esc(r.rule) + '</p>').join('') + '<p class="gf-meta">' + esc(m.version) + '</p></details>' : '') +
        (fw ? '<details class="gf-card"><summary>Program funding alignment & logic model · planning framework</summary><p class="gf-note">Internal program design used to frame strategy. It is not evidence of need, effectiveness or results, and projected outcomes are not achieved outcomes.</p>' +
          (fw.program_alignment || []).map(p => '<div class="gf-list-row"><strong>' + esc(p.name) + '</strong>' + (p.program_name && p.program_name !== p.name ? ' <span class="gf-meta">· recorded under ' + esc(p.program_name) + '</span>' : '') + '<p><strong>Funding alignment:</strong> ' + esc((p.funding_alignment || []).join(', ')) + '</p><p><strong>Relevant evidence approaches:</strong> ' + esc((p.evidence_approaches || []).join(', ')) + '</p>' + (p.notes ? '<p class="gf-note">' + esc(p.notes) + '</p>' : '') + '</div>').join('') +
          (fw.logic_model ? '<h3>Logic model framework</h3>' + ['inputs', 'activities', 'outputs', 'short_term_outcomes', 'intermediate_outcomes', 'long_term_impact'].map(k => fw.logic_model[k] ? '<p><strong>' + esc(label(k)) + '</strong></p>' + bullets(fw.logic_model[k]) : '').join('') + (fw.logic_model.caution ? '<p class="gf-note">' + esc(fw.logic_model.caution) + '</p>' : '') : '') +
          '<p class="gf-meta">' + esc(fw.source || '') + '</p></details>' : '') +
        (fw?.quarantine?.length ? '<details class="gf-card"><summary>Quarantined claims · ' + fw.quarantine.length + ' not available for drafting</summary><p class="gf-note">Unverified statistics and research claims held for verification. Grant Factory never uses these as evidence. Use the verified records listed instead.</p>' + fw.quarantine.map(q => '<div class="gf-list-row"><strong>' + esc(q.id + ' · ' + q.topic) + '</strong> ' + pill(q.status) + '<p>' + esc(q.claim) + '</p><p class="gf-meta">Claimed source: ' + esc(q.claimed_source || 'Not specified') + '</p><p><strong>Finding:</strong> ' + esc(q.review_finding) + '</p>' + (q.use_instead?.length ? '<p><strong>Use instead:</strong> ' + esc(q.use_instead.join(', ')) + '</p>' : '') + '</div>').join('') + '</details>' : '');
    }
    // ---- Research, loaded on demand ---------------------------------------
    // Startup carries only a research summary. Records, statistics, rules and
    // research evidence are fetched in bounded pages when a view needs them,
    // and cached only for the organization that requested them.
    // Strategy generation runs as a background job. The page polls a small
    // status call (never the whole application) and loads the application
    // once, when the job completes. Leaving or refreshing the page does not
    // stop the job; opening the application again reconnects to it.
    const STRATEGY_POLL_MS = 4000;
    async function watchStrategy() {
      const token = ++s.strategyWatch;
      const appId = s.app?.id, org = s.orgId;
      if (!appId) return;
      const current = () => token === s.strategyWatch && s.app?.id === appId && s.orgId === org;
      while (current()) {
        let job;
        try {
          job = (await api("strategy_status", { application_id: appId })).job;
        } catch (e) {
          if (!current()) return;
          s.strategyJob = { ...(s.strategyJob || {}), poll_error: e.message };
          render();
          await new Promise((r) => setTimeout(r, STRATEGY_POLL_MS * 2));
          continue;
        }
        if (!current()) return;
        s.strategyJob = job;
        if (!job || !["QUEUED", "RUNNING"].includes(job.status)) {
          if (job?.status === "COMPLETED") {
            const r = await api("get_application", { application_id: appId });
            if (!current()) return;
            s.app = r.app;
            s.snapshots = r.snapshots;
            s.data.brain = r.brain;
            setRefs(r.brain);
            render();
            message("Strategy generated. Review it, then save it as reviewed before drafting.");
          } else {
            render();
            if (job?.status === "FAILED") message(job.error || "Strategy generation failed. Nothing was saved.", true);
          }
          return;
        }
        render();
        await new Promise((r) => setTimeout(r, STRATEGY_POLL_MS));
      }
    }
    async function checkStrategy() {
      if (!s.app) return;
      const appId = s.app.id;
      try {
        const { job } = await api("strategy_status", { application_id: appId });
        if (s.app?.id !== appId) return;
        s.strategyJob = job;
        if (job && ["QUEUED", "RUNNING"].includes(job.status)) watchStrategy();
        else render();
      } catch {}
    }

    function guidanceTraceView(q,ans){const r=s.app.guidance_reviews?.find(r=>r.question_id===q.id);if(!r?.packet.sources.length)return '';return '<details class="gf-card"><summary>How writing research was applied · '+esc(r.current&&r.trace?.reviewed?'Reviewed':'Needs review')+'</summary><p>Internal writing review; excluded from funder exports. Selecting a guide does not prove it was applied.</p>'+r.packet.sources.map(g=>{const a=r.trace?.assessments.find(a=>a.key===g.key);return '<h4>'+esc(g.record_id+' · '+g.title)+'</h4><p>'+esc(label(g.metadata.category))+' · '+esc(g.applicability)+'</p><blockquote>'+esc(g.guidance)+'</blockquote>'+((a?.compilation_passages||[]).map(p=>'<blockquote>'+esc(p.passage)+'</blockquote><p class="gf-meta">'+esc(p.locator)+(p.truncated?' · excerpt':'')+'</p>').join(''))+'<p>'+esc(g.locator)+' · '+esc(g.note)+'</p><p>'+esc(label(a?.status||'NEEDS_INPUT'))+': '+esc(a?.reason||'Assessment needed')+'</p>'+(a?.answer_quote?'<blockquote>'+esc(a.answer_quote)+'</blockquote>':'');}).join('')+btn('guide-review','Review guide application',q.id)+'</details>';}
    function showGuideReview(id){const strategy=id==='strategy',r=strategy?s.app.strategy_guidance_review:s.app.guidance_reviews.find(r=>r.question_id===id),a=strategy?{draft_text:s.app.content.strategy?.primary_case}:s.app.answers.find(a=>a.question_id===id);if(!a?.draft_text){message('Save an answer before reviewing guidance.');return;}dialog('Review guidance for this answer','<p>Explain the substantive change, not just a citation or stylistic improvement. An applied guide needs an exact passage from the saved answer. Use Needs input when its requirements are unmet, or explain why it does not apply.</p>'+r.packet.sources.map((g,i)=>{const old=r.trace?.assessments.find(a=>a.key===g.key);return '<details class="gf-card" open><summary>'+esc(g.record_id+' · '+g.title)+'</summary><blockquote>'+esc(g.guidance)+'</blockquote>'+((old?.compilation_passages||[]).map(p=>'<blockquote>'+esc(p.passage)+'</blockquote><p>'+esc(p.locator)+'</p>').join(''))+'<p>'+esc(g.note)+'</p>'+select('g'+i+'status','Assessment',['NEEDS_INPUT','APPLIED','NOT_APPLICABLE'],old?.status||'NEEDS_INPUT')+area('g'+i+'reason','Action or applicability reason',old?.reason)+area('g'+i+'quote','Exact answer passage showing the change',old?.answer_quote)+'</details>';}).join(''),async f=>mutate(strategy?'review_strategy_guidance':'review_guidance',{question_id:strategy?undefined:id,assessments:r.packet.sources.map((g,i)=>({key:g.key,status:f.get('g'+i+'status'),reason:f.get('g'+i+'reason'),answer_quote:f.get('g'+i+'quote')}))}));}
    // Fix plan 2.1: the Core Proposal. Each section at three lengths, every
    // sentence linked to the facts it uses, numbers no fact contains flagged.
    const CORE_STATE={CURRENT:['✓','Current'],STALE:['●','Out of date: its facts changed'],NEEDS_INPUT:['○','Needs input'],MISSING:['–','Not written yet']};
    const CORE_LENGTHS=[['short','About 100 words'],['medium','About 250 words'],['long','About 500 words']];
    function coreText(l){
      const num=new Map(l.evidence.map(e=>[e.id,e.n]));
      return l.sentences.map(x=>esc(x.text)+(x.fact_ids.length?'<sup class="gf-cite">'+x.fact_ids.map(id=>'['+num.get(id)+']').join('')+'</sup>':'')+(x.unmatched_numbers.length?' <span class="gf-cite-check">Check: no cited fact contains '+esc(x.unmatched_numbers.join(', '))+'</span>':'')).join(' ');
    }
    function coreSection(sec,length){
      const l=sec.lengths.find(x=>x.length===length)||{state:'MISSING'};const [mark,word]=CORE_STATE[l.state]||CORE_STATE.MISSING;
      s.copy=s.copy||[];
      const body=l.text?'<p class="gf-core-text">'+coreText(l)+'</p><div class="gf-portal-tools">'+copyBtn(l.text,sec.title)+'<span class="gf-count">'+(l.words??'')+' of about '+Math.round(l.limit/1.1)+' words</span>'+btn('core-section','Rewrite this length',l.question_id)+'</div>'+
        '<details><summary>Sources ('+l.evidence.length+')</summary><ol class="gf-core-sources">'+l.evidence.map(e=>'<li>'+(e.planned?'<strong>Planned:</strong> ':'')+(e.research?'<strong>Research:</strong> ':'')+'<strong>'+esc(e.label)+'</strong>: '+esc(e.value)+(e.source?' <span class="gf-note">('+esc(e.source)+')</span>':'')+'</li>').join('')+'</ol></details>'
        :(l.missing?.length?'<p class="gf-note">'+esc(l.missing.join(' '))+'</p>':'<p class="gf-note">Not written yet.</p>')+(l.question_id?btn('core-section','Write this length',l.question_id):'');
      return '<section class="gf-card"><div class="gf-portal-head"><h3>'+esc(sec.title)+'</h3><span class="gf-portal-status is-'+String(l.state).toLowerCase()+'"><span aria-hidden="true">'+mark+'</span> '+word+'</span></div>'+body+'</section>';
    }
    function renderCoreProposal(el){
      s.copy=[];
      if(!s.core){
        el.innerHTML='<div class="gf-card"><p>Opening the Core Proposal…</p></div>';
        if(!s.coreLoading){s.coreLoading=true;api('core_proposal').then(r=>{s.core=r;s.coreLoading=false;render();}).catch(e=>{s.coreLoading=false;message(e.message,true);});}
        return;
      }
      const c=s.core.core,length=s.coreLength||'medium',n=c.pending.length,p=s.coreProgress;
      const action=p?'<button type="button" class="btn btn-primary" disabled>Writing '+p.done+' of '+p.total+'…</button>'
        :n?btn('core-generate',c.counts.current||c.counts.stale?'Update '+n+' section'+(n===1?'':'s'):'Generate core proposal','',true):'';
      el.innerHTML='<section class="gf-card"><h2>Core Proposal</h2><p>The sections most funders ask for, written once from your approved facts and research at three lengths. New applications start from the matching section and tailor it to the funder. When a fact changes, only the sections built on it are marked out of date.</p>'+
        '<p><strong>'+c.counts.current+' of '+c.counts.total+'</strong> current'+(c.counts.stale?' · '+c.counts.stale+' out of date':'')+(c.counts.missing?' · '+c.counts.missing+' not written':'')+(c.counts.needs_input?' · '+c.counts.needs_input+' need input':'')+'.</p>'+
        '<div class="gf-ready-actions">'+action+'<span class="gf-note">Writing uses your workspace’s AI allowance, one section at a time.</span></div>'+
        '<div class="gf-core-lengths" role="group" aria-label="Length">'+CORE_LENGTHS.map(([id,label])=>'<button type="button" class="btn btn-sm'+(id===length?' btn-primary':' btn-ghost')+'" data-action="core-length" data-id="'+id+'" aria-pressed="'+(id===length)+'">'+label+'</button>').join('')+'</div></section>'+
        c.sections.map(sec=>coreSection(sec,length)).join('');
    }
    // Fix plan 2.2: the Portal Profile and the Portal pack. Values are copied
    // with one click; every value shows the fact it came from.
    function copyBtn(value,label){
      if(!String(value||'').trim())return '';
      s.copy=s.copy||[];const i=s.copy.push(String(value))-1;
      return '<button type="button" class="btn btn-ghost btn-sm" data-action="copy-value" data-id="'+i+'" aria-label="Copy '+esc(label||'value')+'">Copy</button>';
    }
    function countLine(r){
      const len=r.length??String(r.value||'').length,unit=r.unit||'characters';
      if(r.limit?.value)return '<span class="gf-count'+(r.over?' is-over':'')+'">'+(r.over?'Over the limit: ':'')+len.toLocaleString('en-US')+' of '+Number(r.limit.value).toLocaleString('en-US')+' '+unit+'</span>';
      return String(r.value||'').trim()?'<span class="gf-count">'+len.toLocaleString('en-US')+' characters</span>':'';
    }
    const PORTAL_STATUS={FILLED:['✓','Ready'],READY:['✓','Ready'],DRAFT:['●','Draft'],NEEDED:['○','Needed'],CONFLICT:['✕','Conflict: pick one'],OPTIONAL:['–','Optional']};
    function portalStatus(st){const [mark,word]=PORTAL_STATUS[st]||PORTAL_STATUS.NEEDED;return '<span class="gf-portal-status is-'+String(st).toLowerCase()+'"><span aria-hidden="true">'+mark+'</span> '+word+'</span>';}
    function sourceLine(sources){
      if(!sources?.length)return '';
      return '<span class="gf-note">From: '+sources.map(x=>esc(x.display_name)+(x.source_reference?' ('+esc(x.source_reference)+(x.source_locator?', '+esc(x.source_locator):'')+')':'')).join('; ')+'</span>';
    }
    function portalField(f){
      const owner=s.data.role==='OWNER';
      let body='';
      if(f.status==='FILLED')body='<div class="gf-portal-value">'+esc(f.value)+'</div>'+sourceLine(f.sources)+(f.chosen?'<span class="gf-note">Chosen for portals from '+f.options.length+' approved values.</span>':'');
      else if(f.status==='CONFLICT')body='<p class="gf-note">Approved facts disagree. Pick the one portals should use; no fact is changed.</p><ul class="gf-portal-options">'+f.options.map(o=>'<li><span>'+esc(o.value)+'</span> '+sourceLine([o.source])+(owner?btn('portal-pick','Use this',f.id+'|'+o.fact_id):'')+'</li>').join('')+'</ul>'+(owner?'':'<p class="gf-note">An executive owner picks between approved values.</p>');
      else body='<label class="gf-sr" for="gf-portal-'+f.id+'">'+esc(f.label)+'</label><div class="gf-portal-entry"><input id="gf-portal-'+f.id+'" name="portal-'+f.id+'" type="text" placeholder="'+(f.format==='date'?'For example 2021-01-05':'Enter the value')+'">'+btn('portal-save','Save',f.id)+'</div>'+(f.hints?.length?'<span class="gf-note">'+esc(f.hints.join('. '))+'.</span>':'')+'<span class="gf-note">'+(owner?'Saved as an approved fact labeled “Entered in Portal Profile.”':'Saved to Truth Review for an owner to approve.')+'</span>';
      return '<li class="gf-portal-field"><div class="gf-portal-head"><strong>'+esc(f.label)+'</strong>'+portalStatus(f.status)+'</div>'+body+'<div class="gf-portal-tools">'+(f.status==='FILLED'?copyBtn(f.value,f.label)+countLine({value:f.value,limit:f.limit?{value:f.limit}:null,over:f.limit&&f.value.length>f.limit}):'')+'</div></li>';
    }
    function renderPortalProfile(el){
      s.copy=[];
      const p=s.data.portal_profile;if(!p){el.innerHTML='<div class="gf-card"><p>Portal Profile is not available.</p></div>';return;}
      const groups=[...new Set(p.fields.map(f=>f.group))];
      el.innerHTML='<section class="gf-card"><h2>Portal Profile</h2><p>The fields funder portals ask for first, filled from your approved facts. Copy each value into the portal. '+(p.needed?p.needed+' field'+(p.needed===1?' is':'s are')+' Needed':'Nothing is Needed')+(p.conflicts?' and '+p.conflicts+' need'+(p.conflicts===1?'s':'')+' a pick':'')+'.</p></section>'+
        groups.map(g=>'<section class="gf-card"><h3>'+esc(g)+'</h3><ul class="gf-portal-list">'+p.fields.filter(f=>f.group===g).map(portalField).join('')+'</ul></section>').join('');
    }
    function portalPackView(){
      s.copy=[];
      const p=s.app.portal_pack;if(!p)return '<div class="gf-card"><p>The Portal pack is not available.</p></div>';
      const sections=[...new Set(p.rows.map(r=>r.section))];
      return '<section class="gf-card"><h3>Portal pack'+(p.template?': '+esc(p.template.name):'')+'</h3><p>Every value in the order the portal asks for it, ready to copy. '+(p.needed?p.needed+' still need'+(p.needed===1?'s':'')+' a value. ':'')+(p.over?p.over+' '+(p.over===1?'is':'are')+' over the portal’s limit. ':'')+'Fill profile values once in <button type="button" class="btn btn-ghost btn-sm" data-tab="portal">Portal Profile</button>; they apply to every application. OA never signs in to a portal or submits for you.</p></section>'+
        sections.map(sec=>'<section class="gf-card"><h4>'+esc(sec)+'</h4><ul class="gf-portal-list">'+p.rows.filter(r=>r.section===sec).map(r=>'<li class="gf-portal-field'+(r.over?' is-over':'')+'"><div class="gf-portal-head"><strong>'+esc(r.label)+'</strong>'+portalStatus(r.status)+'</div>'+(String(r.value||'').trim()?'<div class="gf-portal-value">'+esc(r.value)+'</div>':'')+(r.note?'<span class="gf-note">'+esc(r.note)+'</span>':'')+(String(r.value||'').trim()?sourceLine(r.sources):'')+'<div class="gf-portal-tools">'+copyBtn(r.value,r.label)+countLine(r)+'</div></li>').join('')+'</ul></section>').join('');
    }
    // Fix plan 1.1: one checklist of what stands between this application and a
    // draft. Each status is a word plus a symbol, so it reads without color.
    const READY_STATUS={DONE:['✓','Done','is-done'],SUGGESTED:['●','Check','is-check'],BLOCKER:['✕','Blocked','is-blocked']};
    // The funder's yearly giving from its IRS filings, with the source.
    function givingView(locked){
      const g=s.app.content.funder_giving,sel=s.app.content.amount_selection;let out='';
      if(g?.status==='FOUND'){const f=g.latest;out='<p class="gf-note">IRS filings: '+esc(g.name)+' (EIN '+esc(g.ein)+')'+(f?.grants_paid!=null?' paid $'+Number(f.grants_paid).toLocaleString('en-US')+' in grants in its '+esc(f.tax_year)+' filing year ('+esc(f.form)+')':'')+'. Source: <a href="'+esc(g.source_url)+'" target="_blank" rel="noopener">ProPublica Nonprofit Explorer</a>.</p>';}
      else if(g?.status==='AMBIGUOUS')out='<p class="gf-note">Several funders match “'+esc(g.query)+'” in IRS filings: '+g.candidates.map(c=>esc(c.name+' ('+[c.city,c.state].filter(Boolean).join(', ')+', EIN '+c.ein+')')).join('; ')+'. Add the right EIN under Edit details & strategy.</p>';
      else if(g?.status)out='<p class="gf-note">IRS giving: '+esc(g.reason||'no record found for this funder')+'</p>';
      if(sel?.math&&sel.status==='PROPOSED')out+='<p class="gf-note">How OA suggested the amount: '+esc(sel.math)+'</p>';
      return out+(!locked?btn('funder-giving',g?'Check IRS giving again':'Look up IRS giving'):'');
    }
    function readinessFix(i){
      const f=i.fix;if(!f)return '';
      if(f.tab)return '<button type="button" class="btn btn-ghost btn-sm" data-apptab="'+esc(f.tab)+'">'+esc(f.label||'Open')+'</button>';
      if(f.view)return '<button type="button" class="btn btn-ghost btn-sm" data-tab="'+esc(f.view)+'">'+esc(f.label||'Open')+'</button>';
      return '<button type="button" class="btn btn-ghost btn-sm" data-action="'+esc(f.action)+'" data-id=""'+(f.field?' data-focus="'+esc(f.field)+'"':'')+'>'+esc(f.label||'Fix')+'</button>';
    }
    function readinessPanel(locked){
      const r=s.app.readiness;if(locked||!r)return '';
      const blocked=r.items.filter(i=>i.status==='BLOCKER').length;
      const draft=s.firstDraftProgress?'<button type="button" class="btn btn-primary" disabled>Drafting '+s.firstDraftProgress.done+' of '+s.firstDraftProgress.total+'…</button>'
        :r.can_draft?btn('prepare-first-draft',s.app.content.first_draft?'Draft again':'Draft now','',true)
        :'<button type="button" class="btn btn-primary" disabled aria-describedby="gf-ready-stop">Draft now</button>';
      return '<section class="gf-card gf-readiness" aria-labelledby="gf-ready-title"><div class="gf-row"><h3 id="gf-ready-title">What’s between this application and a draft</h3>'+(r.ai_badge?'<span class="gf-ai-badge">'+esc(r.ai_badge)+'</span>':'')+'</div>'+
        '<ul class="gf-ready-list">'+r.items.map(i=>{const [mark,word,cls]=READY_STATUS[i.status]||READY_STATUS.SUGGESTED;
          return '<li class="gf-ready-item '+cls+'"><span class="gf-ready-status"><span aria-hidden="true">'+mark+'</span> '+word+'</span><span class="gf-ready-text"><strong>'+esc(i.label)+'</strong> '+esc(i.detail)+'</span><span class="gf-ready-fixes">'+(i.accept?btn('accept-suggestion','Accept',i.accept.item,true):'')+readinessFix(i)+'</span></li>';}).join('')+'</ul>'+
        '<div class="gf-ready-actions">'+draft+'<p class="gf-note" id="gf-ready-stop">'+(blocked?'Draft now is stopped by '+(blocked===1?'the item':'the '+blocked+' items')+' marked Blocked.':'Items marked Check become notes on the draft. Saved answers are kept. Draft now uses your workspace’s AI allowance; final approval still needs your review of the questions, strategy and claims.')+'</p></div></section>';
    }
    // Notes that travel with the draft, plus the kept standard-question draft.
    function draftNotes(){
      const fd=s.app.content.first_draft,archive=s.app.content.standard_draft_archive;let out='';
      const tpl=s.app.content.portal_template,std=s.app.questions.some(q=>q.standard_set);
      if(tpl||std)out+='<div class="gf-callout"><strong>'+(tpl?'Template questions:':'Standard questions:')+'</strong> '+(tpl?'these answers use likely questions from a portal template'+(std?' plus OA’s standard questions for the steps it hasn’t captured':'')+'. Confirm each one in the portal.':'these answers are written to OA’s standard grant questions, not the funder’s form.')+' Paste or upload the funder’s questions to replace them; this draft will be kept for reference. '+btn('paste-questions','Paste questions')+'</div>';
      if(fd?.flags?.length)out+='<section class="gf-card gf-draft-notes"><h3>Notes on this draft</h3><ul>'+fd.flags.map(f=>'<li><strong>'+esc(f.label)+':</strong> '+esc(f.detail)+'</li>').join('')+'</ul></section>';
      if(archive?.answers?.length)out+='<details class="gf-card"><summary>Earlier provisional draft (kept for reference)</summary>'+archive.answers.map(a=>'<h4>'+esc(a.question)+'</h4><p>'+esc(a.draft_text)+'</p>').join('')+'</details>';
      return out;
    }
    const SCAN_KINDS={PROHIBITION:'Prohibition',DISCLOSURE:'Disclosure rule',MENTION:'Mention',FUNDER_SIDE:'Funder’s own use (not a rule for you)'};
    function aiScanView(p){
      const scan=p.scan||{};const n=scan.sources?.length||0;
      return '<p>Checked '+esc(p.checked_date)+' · Responsible: '+esc(p.responsible_human)+' · '+n+' funder source'+(n===1?'':'s')+(scan.complete===false&&n?' (first '+Number(scan.scanned_characters||0).toLocaleString('en-US')+' of '+Number(scan.total_characters||0).toLocaleString('en-US')+' characters)':'')+'</p>'+
        (scan.matches?.length?'<p>What OA found:</p><ul>'+scan.matches.map(m=>'<li><strong>'+esc(SCAN_KINDS[m.kind]||m.kind)+':</strong> “'+esc(m.quote)+'” <span class="gf-note">'+esc([m.title,m.locator].filter(Boolean).join(', '))+'</span></li>').join('')+'</ul>':'<p>'+(n?'No AI language found in the funder sources.':'No funder source captured yet. OA checks again when one is added.')+'</p>')+
        (p.source_urls?.length?'<p class="gf-note">Funder pages on file: '+p.source_urls.map(esc).join(' · ')+'</p>':'');
    }
    function aiConditionsView(locked){const r=s.app.ai_condition_review,p=r?.conditions,auto=!!p?.automatic;return '<section class="gf-card"><h3>Application-specific AI conditions</h3>'+(r?.badge?'<p class="gf-ai-badge">'+esc(r.badge)+'</p>':'')+(auto?'<p>OA checks this funder’s captured sources for AI rules and records what it finds under your organization’s AI policy. Only a funder prohibition stops AI drafting. Edit the conditions yourself only if OA misread the source or you have the funder’s rules from somewhere else.</p>':'<p>Check the governing funder, program, cycle and application stage before preparation or drafting. A historical policy from the research library does not establish today’s rule. Applicant drafting and reviewer confidentiality rules are separate.</p><p>'+esc(r?.review_current?'Source review is current':'Source review required before AI generation')+'</p>')+(!locked&&s.data.role==='OWNER'?btn('ai-conditions',auto?'Edit conditions yourself':'Review governing AI conditions'):'')+(r?.generation_blocker?'<p class="gf-note">'+esc(r.generation_blocker)+'</p>':'')+(auto?aiScanView(p):p?'<p>Checked '+esc(p.checked_date)+' · Responsible human: '+esc(p.responsible_human)+'</p><p>Preparation: '+esc(label(p.preparation))+' · Editing: '+esc(label(p.editing))+' · Substantive generation: '+esc(label(p.substantive_generation))+'</p><blockquote>'+esc(p.source_quote)+'</blockquote><p>'+esc(p.source_url)+' · '+esc(p.source_locator)+'</p><p>Disclosure: '+esc(label(p.disclosure))+' · '+esc(p.disclosure_format)+'</p><p>'+esc(p.disclosure_text)+'</p><p>Confidentiality: '+esc(p.confidentiality)+' · Prohibited data: '+esc(p.prohibited_data)+'</p><p>Reviewer conditions (separate): '+esc(p.reviewer_conditions)+'</p><p>'+esc(p.unresolved)+'</p>':'<p>No reviewed policy recorded. Unknown permission stays unknown. You can record “Not stated” after checking the complete governing source.</p>')+'</section>';}
    function showAIConditions(){const r=s.app.content.ai_conditions||{},permissions=['UNKNOWN','ALLOWED','PROHIBITED','NOT_STATED'];const fields=['source_url','source_locator','policy_date','checked_date','responsible_human'];dialog('Governing AI conditions','<p>Scope: '+esc(s.app.content.funder_name)+' / '+esc(s.app.content.grant_program_name)+' / '+esc(s.app.content.application_cycle)+' / '+esc(s.app.content.revision_workflow?.stage||'FULL_APPLICATION')+'</p>'+select('source_document_id','Governing source document',docs(),r.source_document_id)+fields.map(k=>field(k,k==='source_url'?'Source URL (optional for an uploaded original)':label(k),r[k],k.endsWith('date')?'date':'text')).join('')+area('source_quote','Exact governing source quote',r.source_quote)+['preparation','editing','substantive_generation'].map(k=>select(k,label(k),permissions,r[k]||'UNKNOWN')).join('')+select('disclosure','Disclosure requirement',['UNKNOWN','REQUIRED','NOT_REQUIRED','NOT_STATED'],r.disclosure||'UNKNOWN')+select('disclosure_question_id','Application field containing the disclosure',[['','No answer field'],...s.app.questions.map(q=>[q.id,q.question_text])],r.disclosure_question_id)+select('disclosure_document_id','Reviewed disclosure attachment',docs(),r.disclosure_document_id)+['disclosure_format','disclosure_text','confidentiality','prohibited_data','reviewer_conditions','unresolved','review_note'].map(k=>area(k,label(k),r[k])).join('')+check('reviewed','I checked these conditions against the complete governing source'),async f=>mutate('save_ai_conditions',{conditions:Object.fromEntries(['source_document_id',...fields,'source_quote','preparation','editing','substantive_generation','disclosure','disclosure_question_id','disclosure_document_id','disclosure_format','disclosure_text','confidentiality','prohibited_data','reviewer_conditions','unresolved','review_note'].map(k=>[k,f.get(k)]).concat([['reviewed',f.has('reviewed')]]))}));}
    function reviewerView(locked){const w=s.app.content.revision_workflow;return '<section class="gf-card"><h3>Reviewer responses & application stage</h3><p>Keep exact comments, the actual criterion, needed evidence/decision and a substantive revision together. Funders’ decisions and stated reasons remain separate from internal interpretations; an internal score is not an award.</p>'+(!locked?btn('reviewer-register','Edit stage & reviewer responses'):'')+(w?'<p>Stage: '+esc(label(w.stage))+' · '+esc(w.stage_requirements)+'</p><p>Invitation: '+esc(label(w.invitation_status))+' · Contact restrictions: '+esc(w.contact_restrictions)+'</p>'+w.comments.map(r=>'<details class="gf-card"><summary>'+esc(r.criterion)+' · '+esc(label(r.issue_type))+' · '+esc(label(r.status))+'</summary><blockquote>'+esc(r.comment)+'</blockquote><p>'+esc(r.private_input?'Confidential: excluded from AI inputs and funder exports':'Source-traced reviewer comment')+'</p><p>Owner: '+esc(r.owner)+' · Needed: '+esc(r.needed_decision)+'</p><p>Response: '+esc(r.response)+'</p><blockquote>'+esc(r.revision_quote)+'</blockquote><p>'+esc(r.resolution_reason)+'</p></details>').join('')+'<p>Official decision: '+esc(w.decision_quote||'Not supplied')+'</p><p>Internal interpretation: '+esc(w.internal_interpretation||'None')+'</p>':'<p>No reviewer comments saved. Begin with the actual inquiry, full-application or resubmission requirements.</p>')+(s.app.reviewer_issues||[]).map(r=>'<p class="gf-note">'+esc(r.message)+'</p>').join('')+'</section>';}
    function showReviewerRegister(){const w=s.app.content.revision_workflow||{stage:'FULL_APPLICATION',comments:[]},rows=[...w.comments,{}],top=['source_locator','invitation','contact_restrictions','stage_requirements','decision_locator','decision_quote','internal_interpretation'];const cols=['comment','source_locator','criterion','owner','needed_decision','response','revised_locator','revision_quote','resolution_reason'];dialog('Stage & reviewer-response register','<p>Leave the new comment blank to skip it. Resolving a comment requires an exact revision location and a substantive response. Confidential comments are kept internal. Actual invitation and contact rules control this stage.</p>'+select('stage','Application stage',['INQUIRY','FULL_APPLICATION','RESUBMISSION'],w.stage)+select('source_document_id','Stage / decision source',docs(),w.source_document_id)+area('source_quote','Exact stage requirements quote',w.source_quote)+select('invitation_status','Source-stated invitation position',['UNKNOWN','NOT_STATED','OPEN','INVITED','PROHIBITED'],w.invitation_status||'UNKNOWN')+top.map(k=>area(k,label(k),w[k])).join('')+rows.map((r,i)=>'<details class="gf-card" open><summary>'+esc(r.criterion||'Add a reviewer comment')+'</summary>'+select('r'+i+'source_document_id','Comment source',docs(),r.source_document_id)+select('r'+i+'issue_type','Issue type',['CLARITY','EVIDENCE','DESIGN','CAPACITY','BUDGET','FIT','COMPLIANCE'],r.issue_type||'EVIDENCE')+select('r'+i+'status','Resolution state',['OPEN','RESOLVED'],r.status||'OPEN')+cols.map(k=>area('r'+i+k,label(k),r[k])).join('')+select('r'+i+'question_id','Revised answer',[['','Use a revised document instead'],...s.app.questions.map(q=>[q.id,q.question_text])],r.question_id)+select('r'+i+'document_id','Revised document',docs(),r.document_id)+'</details>').join(''),async f=>mutate('save_reviewer_register',{workflow:Object.fromEntries(['stage','source_document_id','source_quote','invitation_status',...top].map(k=>[k,f.get(k)]).concat([['comments',rows.map((r,i)=>Object.fromEntries([['id',r.id],...['source_document_id','issue_type','status','question_id','document_id',...cols].map(k=>[k,f.get('r'+i+k)])])).filter(r=>r.comment?.trim())]]))}));}

    function writingGuidance(q,ans) {
      const plan=s.app.writing_brief?.questions.find(p=>p.question_id===q.id);
      if(!plan)return '';
      return '<details><summary>How OA will strengthen this answer</summary><ul>'+plan.angles.map(t=>'<li>'+esc(t)+'</li>').join('')+'</ul><p class="gf-note">'+esc(plan.available_evidence)+' approved evidence items are available for this field.</p>'+plan.opening_candidates.map(p=>{const f=evidenceFact(p.evidence_id);return '<p><strong>Possible opening proof:</strong> '+esc((f?.value||'View the approved fact in Organization Brain.').slice(0,700))+'<br><span class="gf-meta">'+esc(p.scope==='RELATED_PROGRAM_HISTORY'?'Related-program history. Attribute it accurately; it is not the new solution result.':f?.source_locator||'Approved organizational evidence')+'</span></p>';}).join('')+(ans?.writing_review?.issues||[]).map(i=>'<p class="gf-note">'+esc(i.message)+'</p>').join('')+'<p class="gf-note">This prepares the writing case. Claim audit and your approval remain separate.</p></details>';
    }
    function historyOverview() {
      const h=s.app.content.funder_history;
      return '<section class="gf-card"><div class="gf-row"><h3>Past awards & grantee fit</h3>'+btn('funder-history','Research / add sources')+'</div>'+(!h?'<p>Look at the funder’s published grants, award amounts, funded work and grantee similarities before choosing a strategy.</p>':'<p class="gf-meta">'+esc(label(h.status))+'</p>'+(h.sources||[]).map(x=>'<p>'+btn('document','Read historical source',x.document_id)+' <a href="'+esc(x.url)+'" target="_blank" rel="noopener">Original source</a></p>').join('')+(h.awards||[]).map(a=>'<details><summary>'+esc(a.recipient)+' · '+esc(a.amount_text||'Individual amount not published')+(a.year?' · '+esc(a.year):'')+'</summary><p>'+esc(a.description)+'</p>'+(a.selection_reason?'<p><strong>Published selection reason:</strong> '+esc(a.selection_reason)+'</p>':'')+'<blockquote>'+esc(a.source_quote)+'</blockquote></details>').join('')+(h.rounds||[]).map(r=>'<p><strong>'+esc(r.round_name)+'</strong>: '+esc(r.total_amount_text)+' across '+esc(r.award_count)+' awards; derived mean '+esc(r.currency)+' '+esc(r.mean_award.toLocaleString())+'. This is a round average, not a disclosed individual grant.</p>').join('')+(h.ranges||[]).map(r=>'<p>Observed award range: '+esc(r.currency)+' '+esc(r.minimum.toLocaleString())+'–'+esc(r.maximum.toLocaleString())+' ('+r.sample_size+' traced awards).</p>').join('')+(h.patterns||[]).map(p=>'<p><strong>Observed pattern:</strong> '+esc(p.description)+'</p>').join('')+(h.similarities||[]).map(p=>'<p><strong>How your organization compares:</strong> '+esc(p.description)+'</p>').join('')+(h.missing_information||[]).map(p=>'<p class="gf-note">'+esc(p)+'</p>').join('')+(h.warnings||[]).map(p=>'<p class="gf-note">'+esc(p)+'</p>').join(''))+'</section>';
    }
    function savedWritingGuides() {
      const g=s.app.writing_brief?.writing_guidance;if(!g)return '';
      return (s.app.content.strategy?.primary_case?btn('guide-review','Review how guides shaped the strategy','strategy'):'')+'<details class="gf-card"><summary>Writing research used in preparation</summary><p>'+esc(g.note)+'</p>'+g.sources.map(r=>'<p><strong>'+esc(r.record_id+' · '+r.title)+'</strong><br>'+esc(r.guidance)+'</p>').join('')+(g.sources.length?'':'<p>No verified general writing guides were found in this workspace. The built-in methodology and saved organization voice still apply.</p>')+'</details>';
    }
    function writingOverview() {
      const b=s.app.writing_brief;if(!b)return '';
      return savedWritingGuides()+historyOverview()+'<section class="gf-card"><h3>The case this grant should make</h3><p>OA checks the original funder requirements, your strongest proven results, what the grant adds and whether delivery is properly resourced before writing.</p><details><summary>Questions OA asks itself</summary>'+b.self_questions.map(x=>'<p><strong>'+esc(x.question)+'</strong><br>'+esc(x.action)+'</p>').join('')+'</details><p class="gf-meta">'+(b.grant.complete?'Captured text fits in the reading packet. Check the Source checklist to establish complete requirements.':'The source packet needs a completeness check.')+'</p>'+b.grant.sources.map(d=>btn('document','Read '+d.title,d.id)).join(' ')+b.grant.warnings.map(w=>'<p class="gf-note">'+esc(w)+'</p>').join('')+'<details><summary>Funding uses to consider</summary>'+b.funding.options.map(o=>'<p><strong>'+esc(o.title)+'</strong><br>'+esc(o.next_action)+'</p>').join('')+(b.funding.excluded_options||[]).map(o=>'<p class="gf-note"><strong>Leave out unless clarified: '+esc(o.title)+'</strong><br>'+esc(o.next_action)+'</p>').join('')+(b.funding.cost_context?.prohibited_costs?.length?'<p class="gf-note"><strong>Funder cost exclusions:</strong> '+esc(b.funding.cost_context.prohibited_costs.join('; '))+'</p>':'')+'<p class="gf-note">'+esc(b.funding.warning)+'</p></details><details><summary>Original funder guidance used in preparation</summary>'+b.grant.source_quotes.map(q=>'<p><strong>'+esc(q.locator)+'</strong><br>'+esc(q.text)+'</p>').join('')+'</details></section>';
    }
    function strategyStatus() {
      const j = s.strategyJob;
      if (!j || j.application_id !== s.app?.id) return "";
      if (["QUEUED", "RUNNING"].includes(j.status)) {
        const since = Math.max(0, Math.round((Date.now() - new Date(j.started_at || j.created_at).getTime()) / 1000));
        return '<div class="gf-message" role="status"><strong>' + (j.status === "QUEUED" ? "Strategy generation is queued." : "Generating strategy…") +
          "</strong> This usually takes a minute or two (" + since + " seconds so far). You can leave this page; the strategy is saved when it finishes and appears here when you return." +
          (j.poll_error ? " Checking progress again after a connection problem." : "") + "</div>";
      }
      if (j.status === "FAILED" && !(s.app.content.strategy_evidence?.generated_at > (j.finished_at || ""))) {
        return '<div class="gf-message error" role="alert"><strong>Strategy generation did not finish.</strong> ' + esc(j.error || "Nothing was saved.") +
          " Your previous strategy, if any, is unchanged. Choose Generate strategy to try again.</div>";
      }
      return "";
    }
    function resetResearch() {
      s.researchLib = null; s.researchPage = null; s.researchStats = null; s.researchRules = null;
      s.researchLoading = false; s.researchError = ""; s.researchRefs = {};
    }
    function setRefs(brain) {
      for (const r of brain?.research_refs || []) s.researchRefs[r.id] = r;
    }
    function evidenceFact(id) {
      return s.data.brain.facts.find((f) => f.id === id) || s.researchRefs[id];
    }
    async function researchCall(action, payload = {}) {
      const org = s.orgId;
      const result = await api(action, payload);
      // Never let a response for the previous organization land in this one.
      if (org !== s.orgId) throw Error("The organization changed. Open the research again.");
      return result;
    }
    async function loadResearch() {
      if (s.researchLoading) return;
      s.researchLoading = true;
      s.researchError = "";
      try {
        const lib = await researchCall("research_library");
        const page = await researchCall("research_records", { query: s.researchQuery, packet: s.researchPacket, offset: 0 });
        s.researchLib = lib;
        s.researchPage = page;
      } catch (e) {
        s.researchError = e.message;
      } finally {
        s.researchLoading = false;
      }
      if (s.tab === "research") render();
    }
    function statisticRows(rows) {
      return rows.map(t=>'<div class="gf-list-row"><strong>' + esc(t.stat_id + ' · ' + t.finding) + '</strong> ' + pill(t.external_use_status) + '<p class="gf-meta">' + esc(t.geography + ' · ' + t.year + ' · ' + t.population) + '</p><p>' + esc(t.best_use) + '</p><ul>' + (t.cautions || []).map(c=>'<li>' + esc(c) + '</li>').join('') + '</ul><p>Source: ' + esc(t.source_org) + ' · Evidence ' + esc(t.record_id) + '</p></div>').join('') || '<p>No statistics for this selection.</p>';
    }
    function ruleRows(rows) {
      return rows.map(r=>'<p><strong>' + esc(r.rule_id + ' · ' + r.title) + '</strong><br>' + esc(r.rule) + '</p>').join('');
    }
    // Research evidence choices inside an evidence dialog: the facts already
    // cited, plus a server search that returns only draft-ready research.
    function researchCheck(r, checked) {
      return '<label class="gf-check"><input type="checkbox" name="evidence" value="' + esc(r.id) + '" ' + (checked ? 'checked' : '') + (r.draft_ready ? '' : ' disabled') + '><span><strong>' + esc(r.display_name) + '</strong><br>' + esc(r.value) + (r.draft_ready ? '' : '<br><span class="gf-note">' + esc((r.draft_blockers || []).join(' ')) + '</span>') + '</span></label>';
    }
    function researchPicker(selected) {
      const chosen = (selected || []).map((id) => s.researchRefs[id]).filter(Boolean);
      return '<fieldset class="gf-card"><legend>Research evidence</legend><p class="gf-note">Only verified research that is ready for drafting can be selected. Search to add more.</p>' +
        '<div class="gf-evidence" data-research-chosen>' + chosen.map((r) => researchCheck(r, true)).join('') + '</div>' +
        '<div class="gf-row"><input type="search" data-research-query placeholder="Search verified research" aria-label="Search verified research"><button type="button" class="btn btn-ghost btn-sm" data-research-search>Search research</button></div>' +
        '<div class="gf-evidence" data-research-results></div></fieldset>';
    }
    function wireResearchPicker(modal) {
      const input = modal.querySelector('[data-research-query]');
      const out = modal.querySelector('[data-research-results]');
      if (!input || !out) return;
      const run = async () => {
        out.innerHTML = '<p>Searching…</p>';
        try {
          const r = await researchCall("research_evidence", { query: input.value.slice(0, 300), application_id: s.app?.id });
          for (const e of r.evidence) s.researchRefs[e.id] = e;
          const taken = new Set([...modal.querySelectorAll('input[name="evidence"]')].filter((i) => i.checked).map((i) => i.value));
          out.innerHTML = '<p class="gf-meta">' + r.total + ' matching · showing ' + r.evidence.length + (r.total > r.evidence.length ? ' (refine the search to see others)' : '') + '</p>' +
            r.evidence.filter((e) => !taken.has(e.id)).map((e) => researchCheck(e, false)).join('');
        } catch (e) {
          out.innerHTML = '<p class="gf-note">' + esc(e.message) + '</p>';
        }
      };
      modal.querySelector('[data-research-search]').onclick = run;
      input.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); run(); } };
    }
    function renderResearch(el) {
      const summary = s.data.brain.research || { packages: [], counts: {} };
      const head = '<div class="gf-row"><div><h2>Research Library</h2></div></div>';
      if (!summary.packages.length) {
        el.innerHTML = head + '<p>No active research package is assigned to this workspace.</p>' + methodologyCards();
        return;
      }
      if (!s.researchLib || !s.researchPage) {
        el.innerHTML = head + (s.researchError ? '<p class="gf-message error">' + esc(s.researchError) + '</p>' + btn('research-reload', 'Try again') : '<p>Loading the research library… ' + (summary.counts.records || 0) + ' evidence records.</p>') + methodologyCards();
        if (!s.researchLoading && !s.researchError) loadResearch();
        return;
      }
      const lib = s.researchLib, pg = s.researchPage, c = lib.counts;
      const packet = pg.packet;
      el.innerHTML = head +
        '<p>' + c.records + ' evidence records · ' + c.verified + ' verified · ' + c.packets + ' funder packets</p>' +
        lib.packages.map(p => btn('research-document','Download master volume',p.package_version)).join('') +
        '<form id="gf-research-form" class="gf-card"><div class="two">' + field('query','Search evidence or background',s.researchQuery) + select('packet','Funder packet',[['','All packets'],...lib.packets.map(p=>[p.package_version + '/' + p.packet_id,p.name])],s.researchPacket) + '</div><button class="btn btn-primary" type="submit">Search</button></form>' +
        methodologyCards() +
        (packet ? '<section class="gf-card"><h3>' + esc(packet.name) + '</h3><p>' + esc(packet.approved_narrative) + '</p><p><strong>Limits:</strong> ' + esc(packet.prohibited_claims) + '</p><p class="gf-note">Packet language guides planning; only eligible evidence records support draft claims.</p></section>' : '') +
        '<h3>Evidence · ' + pg.total + (pg.total > pg.records.length ? ' · showing ' + (pg.offset + 1) + '–' + (pg.offset + pg.records.length) : '') + '</h3>' +
        pg.records.map(r=>'<details class="gf-card"><summary>' + esc(r.record_id + ' · ' + r.topic) + ' ' + pill(r.external_use_status) + ' · ' + esc((r.geography_scope || []).join(', ') + ' / ' + r.evidence_domain) + '</summary>' + researchDetail(r) + '</details>').join('') +
        (pg.offset > 0 ? btn('research-records','Previous records',String(Math.max(0,pg.offset-pg.limit))) : '') +
        (pg.offset + pg.limit < pg.total ? btn('research-records','More records',String(pg.offset+pg.limit)) : '') +
        '<details class="gf-card" data-load="stats"' + (s.researchStats ? ' open' : '') + '><summary>Strongest statistics</summary><div data-body>' + (s.researchStats ? statisticRows(s.researchStats) : '<p>Loading…</p>') + '</div></details>' +
        '<details class="gf-card" data-load="rules"' + (s.researchRules ? ' open' : '') + '><summary>Claim rules · ' + c.rules + '</summary><div data-body>' + (s.researchRules ? ruleRows(s.researchRules) : '<p>Loading…</p>') + '</div></details>' +
        '<section class="gf-card"><h3>Background research</h3><p class="gf-note">Background only. Historical prose may contain superseded wording; use the canonical records and rules for external claims.</p>' +
        (s.researchBackground ? '<p>' + s.researchBackground.total + ' matching sections</p>' + s.researchBackground.sections.map(r=>'<details><summary>' + esc(r.title || r.section_id) + '</summary><p class="gf-meta">' + esc(r.section_id + ' · ' + r.source_locator) + '</p><pre style="white-space:pre-wrap;overflow-wrap:anywhere">' + esc(r.content_markdown) + '</pre></details>').join('') + (s.researchBackground.offset > 0 ? btn('research-page','Previous sections',String(Math.max(0,s.researchBackground.offset-20))) : '') + (s.researchBackground.offset + 20 < s.researchBackground.total ? btn('research-page','More sections',String(s.researchBackground.offset+20)) : '') : '<p>Enter a search to find background sections.</p>') + '</section>';
      // Statistics and claim rules load only when opened.
      el.querySelectorAll('details[data-load]').forEach((d) => {
        d.ontoggle = async () => {
          if (!d.open) return;
          const body = d.querySelector('[data-body]');
          try {
            if (d.dataset.load === 'stats' && !s.researchStats) { s.researchStats = (await researchCall('research_statistics', { packet: s.researchPacket })).statistics; body.innerHTML = statisticRows(s.researchStats); }
            if (d.dataset.load === 'rules' && !s.researchRules) { s.researchRules = (await researchCall('research_rules')).rules; body.innerHTML = ruleRows(s.researchRules); }
          } catch (e) { body.innerHTML = '<p class="gf-note">' + esc(e.message) + '</p>'; }
        };
      });
      const form = el.querySelector('#gf-research-form');
      if (form) form.onsubmit = async event => {
        event.preventDefault();
        if (s.busy) return;
        const values = new FormData(form);
        s.researchQuery = String(values.get('query') || '').slice(0,300);
        s.researchPacket = String(values.get('packet') || '');
        s.researchStats = null;
        await perform('research-search','0');
      };
    }
    // The one-time question (fix plan 3.1): which programs run today, and
    // which ran in the past with results. Shown until it is answered.
    function programStatusHidden() { try { return localStorage.getItem("gf-program-check:" + s.orgId) === "later"; } catch { return false; } }
    function programStatusCard(where) {
      const c = s.data.program_check;
      if (!c?.ask || s.data.role !== "OWNER" || (where === "start" && programStatusHidden())) return "";
      const n = c.unconfirmed;
      return '<section class="gf-callout gf-program-check" aria-labelledby="gf-program-check-' + where + '"><h3 id="gf-program-check-' + where + '">Which of your programs run today, and which ran in the past with results?</h3><p>' +
        (c.all_planned ? 'Every program is marked as planned, so drafts can only describe your work as plans. ' : '') +
        'Tell OA once and drafts can lead with real results. ' + n + ' program' + (n === 1 ? ' has' : 's have') + ' not been checked.</p><p>' +
        btn("program-status", "Check program status", "", true) + (where === "start" ? btn("program-status-later", "Not now") : "") + "</p></section>";
    }
    function resultsLine(p) {
      if (!p) return "No results linked";
      const parts = [p.results_ready ? p.results_ready + " ready for drafting" : "", p.results_waiting ? p.results_waiting + " waiting for review" : ""].filter(Boolean);
      return parts.length ? "Results linked: " + parts.join(", ") : "No results linked";
    }
    function renderPrograms(el) {
      const c = s.data.program_check || { programs: [] };
      const owner = s.data.role === "OWNER";
      el.innerHTML =
        '<div class="gf-row"><h2>Program records</h2>' +
        (owner ? '<div class="gf-portal-tools">' + btn("program", "Add program", "", true) + (c.results ? btn("link-results", "Link results to programs") : "") + "</div>" : "") +
        "</div>" + programStatusCard("programs") +
        (owner && c.unlinked_results ? '<p class="gf-note">' + c.unlinked_results + ' result' + (c.unlinked_results === 1 ? ' is' : 's are') + ' not linked to a program. Linking tells OA which program produced each result and when. ' + btn("link-results", "Link results") + "</p>" : "") +
        '<div class="gf-grid">' +
        s.data.brain.programs
          .map((p) => {
            const info = c.programs.find((x) => x.id === p.id);
            return '<article class="gf-card"><span class="gf-pill">' + esc(programStatus(p.status)) + "</span>" +
              (info && !info.confirmed ? ' <span class="gf-meta">Status not checked yet</span>' : "") +
              '<h3 style="margin-top:16px">' + esc(p.name) + "</h3><p>" + esc(p.description) + '</p><p class="gf-meta">' +
              esc(p.primary_geography || "Geography not entered") + "<br>" + esc(resultsLine(info)) + "</p>" +
              btn("program", "View / edit", p.id) + "</article>";
          })
          .join("") +
        "</div>";
    }
    function renderVault(el) {
      const documents = s.data.brain.documents;
      const uploaded = documents.filter(d => d.storage_path);
      const checklist = documents.filter(d => !d.storage_path);
      el.innerHTML =
        '<div class="gf-row"><div><h2>Document Vault</h2></div>' +
        btn("upload", "Upload document", "", true) +
        '</div><p class="gf-note">PDF, Word (DOCX), or text · up to 3 MB per file · long documents up to 1,000,000 characters and 500 PDF pages. Large documents are read in small sections with saved progress.</p><input id="gf-search" class="gf-search" aria-label="Search documents" placeholder="Find a saved document…" value="' + esc(s.query) + '"><div class="gf-card gf-scroll"><table><thead><tr><th>Your saved documents</th><th>Reading progress</th><th>Suggested facts</th><th>Next step</th></tr></thead><tbody>' +
        uploaded
          .map(
            (d) =>
              '<tr data-search="' + esc((d.title + ' ' + d.filename).toLowerCase()) + '"><td>' +
              esc(d.title) +
              '<div class="gf-meta">' +
              esc(d.filename || "User can provide") +
              "</div></td><td>" +
              (d.extraction_status !== 'COMPLETE' ? '<strong>Needs another reading attempt</strong>' : d.document_type === 'GRANT_APPLICATION' ? 'Ready as an application source' : d.document_type === 'FUNDER_PAGE' ? 'Funder page (public copy), used as a funder source' : d.fact_extraction?.status === 'COMPLETE' ? 'All sections processed' : d.fact_extraction ? d.fact_extraction.next_batch + ' of ' + d.fact_extraction.total_batches + ' sections processed' : 'Text ready · no section progress recorded') +
              "</td><td>" + s.data.brain.facts.filter(f => f.source_document_id === d.id).length +
              "</td><td>" +
              (!['GRANT_APPLICATION', 'FUNDER_PAGE'].includes(d.document_type) && d.sensitivity_level !== 'RESTRICTED' && d.fact_extraction?.status !== 'COMPLETE' ? btn('prepare-document', d.fact_extraction ? 'Resume reading' : 'Read & suggest facts', d.id, true) : '') +
              btn('review-document', 'Review facts', d.id) + btn("document", "Details & original", d.id) +
              "</td></tr>",
          )
          .join("") +
        '</tbody></table></div><details class="gf-card"><summary>Suggested document checklist</summary><p class="gf-note">These are reminders, not additional uploads or errors. You can start a grant with the documents relevant to that application.</p>' + checklist.map(d => '<p><strong>' + esc(d.title) + '</strong> · ' + (uploaded.some(u => u.document_type === d.document_type) ? 'A document of this type is saved; check its details and date.' : 'Add when needed for an application.') + '</p>').join('') + '</details>';
    }
    function renderInputs(el) {
      const apps = s.data.applications.filter((a) =>
        (a.inputs || []).some((i) => i.status !== "RESOLVED"),
      );
      el.innerHTML =
        '<h2>Needs My Input</h2>' +
        apps
          .map(
            (a) =>
              '<article class="gf-card"><h3>' +
              esc(a.grant_program_name) +
              "</h3>" +
              (a.inputs || [])
                .filter((i) => i.status !== "RESOLVED")
                .map(
                  (i) => "<p>" + esc(i.prompt) + " " + pill(i.status) + "</p>",
                )
                .join("") +
              btn("open", "Resolve in application", a.id) +
              "</article>",
          )
          .join("") +
        (!apps.length
          ? '<div class="gf-card gf-empty">No open input requests.</div>'
          : "");
    }
    function countLabel(c, q) {
      return (
        c.words +
        " words · " +
        c.characters +
        " characters · " +
        c.characters_without_spaces +
        " without spaces" +
        (q.limit_type !== "NONE"
          ? " | Limit: " +
            (q.limit_value || "review") +
            " " +
            label(q.limit_type).toLowerCase()
          : "") +
        (c.over ? " · OVER LIMIT" : "")
      );
    }
    function requirementsView(locked){const c=s.app.requirements_checklist||{},p=s.app.content.reconciliation_preview;return '<section class="gf-card"><h3>Complete source checklist</h3><p>'+esc(c.review_current?'Requirements reconciled against the complete original.':'Source captured / requirements unresolved')+'</p><p class="gf-note">Text capture, reconciled requirements and final readiness are separate decisions. Original documents remain in the vault.</p>'+(!locked?btn('preview-reconciliation','Preview source repairs')+btn('reconciliation','Review proposed repairs')+btn('confirm-parser','Confirm source checklist'):'')+(p?'<p>A repair preview is waiting for review; saved answers are unchanged.</p>':'')+(c.issues||[]).map(i=>'<p class="gf-note">'+esc(i.message)+'</p>').join('')+(c.entries||[]).map(r=>'<details><summary>'+esc(r.kind+' · '+r.label.split('\n')[0])+'</summary><p>'+esc(r.question_type||'Source requirement')+' · '+esc(r.required===false?'Optional':'Required when applicable')+' · '+esc(r.limit_value||'No numeric limit captured')+' '+esc(r.limit_type||'')+'</p><p>Cycle: '+esc(r.application_cycle)+' · Owner: '+esc(r.owner||'Assign during review')+' · '+esc(r.status)+'</p><p>'+esc(r.conditional_trigger||'No conditional trigger captured')+'</p><blockquote>'+esc(r.source_quote||'Source quote needs review')+'</blockquote><p>'+esc(r.source_locator||'Locator needs review')+'</p>'+((r.options||[]).length?'<p>Choices: '+esc(r.options.join(' · '))+'</p>':'')+(!locked&&r.conditional_trigger&&['FIELD','ATTACHMENT'].includes(r.kind)?btn(r.kind==='FIELD'?'condition-field':'condition-attachment','Review applicability',r.id):'')+'</details>').join('')+'</section>';}
    function showReconciliation(){const p=s.app.content.reconciliation_preview;if(!p){message('Choose Preview source repairs first. This compares the source without using AI.');return;}dialog('Review proposed source repairs','<p>Matched fields retain their IDs and answers. Changed types/limits need fresh review. Fields missing from the new source are kept unless you explicitly archive them below. Original files and edit history remain.</p>'+p.changes.map(x=>'<div class="gf-list-row"><strong>'+esc(label(x.kind)+' · '+x.label)+'</strong><p>'+esc((x.fields||[]).join(', '))+(x.has_answer?' · Saved answer retained':'')+'</p>'+(x.kind==='NOT_FOUND'?check('archive','Archive this field; its old answer remains in history',false).replace('name="archive"','name="archive" value="'+esc(x.old_id)+'"'):'')+'</div>').join('')+(p.requirement_changes||[]).map(x=>'<div class="gf-list-row"><strong>'+esc(label(x.key)+' · '+label(x.kind)+' · '+x.label)+'</strong><p>'+esc((x.fields||[]).join(', '))+'</p>'+(x.kind==='NOT_FOUND'?check('archive_requirement','Archive this missing requirement after checking the complete original',false).replace('name="archive_requirement"','name="archive_requirement" value="'+esc(x.key+':'+x.id)+'"'):'')+'</div>').join('')+p.conflicts.map(x=>'<p class="gf-note">'+esc(x.message)+'. Correct ambiguous labels before applying repairs.</p>').join('')+check('reviewed','I compared these changes with the original application'),async f=>mutate('apply_reconciliation',{reviewed:f.has('reviewed'),archive_question_ids:f.getAll('archive'),archive_requirement_ids:f.getAll('archive_requirement')}));}
    function projectView(locked){const m=s.app.content.project_model,v=s.app.project_validation;return '<section class="gf-card"><h3>One project, one budget</h3><p>Reuse the same delivery scope, dates, counts, evaluation and costed request across every answer. Historical work, current solution delivery and future expansion remain distinct.</p>'+(!locked?btn('project-model','Edit project & costed budget'):'')+(!m?'<p>Shared project model is unresolved.</p>':'<h4>'+esc(m.title)+'</h4><p>'+esc(m.service)+'</p><p>'+esc(label(m.delivery_status))+' · '+esc(m.start_date)+' to '+esc(m.end_date)+'</p><p>Organization current unique: '+esc(m.organization_current_unique??'Unknown')+' · Solution current unique: '+esc(m.solution_current_unique??'Unknown')+' · Solution encounters: '+esc(m.solution_current_encounters??'Unknown')+' · Projected solution unique: '+esc(m.solution_projected_unique??'Unknown')+'</p>')+(v?.totals?'<p><strong>Allocated cost:</strong> '+esc(v.totals.currency+' '+v.totals.cost)+' · Request '+esc(v.totals.request)+' · Confirmed other funds '+esc(v.totals.confirmed_other)+' · Funding gap '+esc(v.totals.funding_gap)+'</p>':'<p>Budget totals remain unknown until all cost and allocation inputs are supplied.</p>')+(v?.issues||[]).map(i=>'<p class="gf-note">'+esc(i.message)+'</p>').join('')+'</section>';}
    function showProjectModel(){const m=s.app.content.project_model||{delivery_status:'UNRESOLVED',budget_lines:[],activities:[],outcomes:[],funder:{}},f=m.funder||{};
      const defs={budget_lines:[['label','Cost item'],['unit','Unit (hour, person, session...)'],['quantity','Quantity'],['unit_rate','Rate per unit'],['duration','Duration / repetitions'],['allocation_percent','Percent allocated to this project'],['requested','Amount requested from this grant'],['confirmed_other','Confirmed other funding (0 only if confirmed)'],['count_basis','Resource count basis',['NOT_APPLICABLE','UNIQUE','ENCOUNTERS']],['eligibility','Grant cost eligibility',['UNRESOLVED','ELIGIBLE','PROHIBITED']],['funding_source','Confirmed funding source'],['restriction','Funding restrictions'],['justification','Delivery justification']],activities:[['name','Activity'],['start_date','Start date'],['end_date','End date'],['phase','Activity phase',['PREPARATION','DELIVERY','FOLLOWUP']],['participants','Participants'],['count_basis','Count basis',['UNIQUE','ENCOUNTERS']],['sessions','Sessions'],['staff_hours','Staff hours'],['owner','Delivery owner'],['dependencies','Confirmed / planned capacity and dependencies']],outcomes:[['name','Output / outcome'],['temporal_context','Result status',['PLANNED','CURRENT','HISTORICAL']],['baseline','Baseline'],['target','Target / measured result'],['denominator','Population, period and denominator'],['measure','Measurement method'],['timing','Measurement timing'],['owner','Responsible staff'],['limitations','Missing data, causal limits and consent']]};
      defs.budget_lines.push(['cost_behavior','Cost behavior',['UNKNOWN','FIXED','VARIABLE']],['recurrence','Cost recurrence',['UNKNOWN','ONE_TIME','RECURRING']],['cost_basis','Rate / cost basis',['UNKNOWN','QUOTE','ACTUAL','NOT_APPLICABLE']],['cost_source_document_id','Cost source document',docs()],['cost_source_locator','Cost source locator'],['cost_source_quote','Exact cost source quote'],['funding_status','Other funding status',['UNKNOWN','CONFIRMED','PLANNED','UNSECURED','NOT_APPLICABLE']],['planned_other','Planned / unsecured other funding (excluded from confirmed gap)'],['cash_due_date','Cost payment due date'],['funding_source_document_id','Confirmed funding source document',docs()],['funding_source_locator','Confirmed funding locator'],['funding_source_quote','Exact confirmed funding quote']);
      defs.outcomes.push(['metric_type','Measure type',['UNKNOWN','OUTPUT','OUTCOME']],['baseline_status','Baseline status',['UNKNOWN','KNOWN','UNAVAILABLE','NOT_APPLICABLE']],['baseline_reason','Unavailable / non-applicable baseline reason'],['target_status','Target status',['UNKNOWN','KNOWN','UNAVAILABLE','NOT_APPLICABLE']],['target_reason','Unavailable / non-applicable target reason'],['target_rationale','Target rationale'],['instrument_population','Instrument population'],['instrument_age','Instrument age suitability'],['suitability_status','Instrument suitability review',['UNKNOWN','SUITABLE','NOT_APPLICABLE']],['suitability_reason','Suitability rationale / limits'],['burden','Collection burden'],['evaluator_capacity','Evaluator capacity'],['resource_status','Evaluation resources',['UNKNOWN','COSTED','NOT_APPLICABLE']],['resource_reason','Non-applicable resource reason'],['evidence_strength','Actual evidence strength and limits (never assign a tier by default)']);
      const linkRows={activities:[...(m.activities||[]),{id:crypto.randomUUID(),name:'New activity below'}],budget_lines:[...(m.budget_lines||[]),{id:crypto.randomUUID(),label:'New cost below'}]};
      const lists={};let rows='';for(const [key,fields]of Object.entries(defs)){lists[key]=[...(m[key]||[]),{id:linkRows[key]?.at(-1).id||crypto.randomUUID()}];rows+='<h3>'+esc(label(key))+'</h3>';lists[key].forEach((r,i)=>{rows+='<details class="gf-card" '+(i===lists[key].length-1?'open':'')+'><summary>'+esc(r.label||r.name||'Add a row (leave blank to skip)')+'</summary>'+fields.map(([k,l,opts])=>opts?select(key+i+k,l,opts,r[k]||opts[0]):field(key+i+k,l,r[k])).join('')+(key==='budget_lines'||key==='outcomes'?'<p>Link to '+esc(key==='budget_lines'?'delivery activities':'evaluation budget resources')+'</p>'+linkRows[key==='budget_lines'?'activities':'budget_lines'].map(link=>check(key+i+(key==='budget_lines'?'activity_ids':'budget_line_ids'),link.name||link.label,(r[key==='budget_lines'?'activity_ids':'budget_line_ids']||[]).includes(link.id)).replace('name="'+key+i+(key==='budget_lines'?'activity_ids':'budget_line_ids')+'"','name="'+key+i+(key==='budget_lines'?'activity_ids':'budget_line_ids')+'" value="'+esc(link.id)+'"')).join(''):'')+'</details>';});}
      dialog('Shared project & budget','<p>Enter supported values. Blank means unknown; do not invent rates, commitments, match or costs. Project information guides drafts and must be supported by approved evidence.</p>'+field('title','Funded project',m.title)+area('service','Who receives what, how often and for how long?',m.service)+select('delivery_status','Delivery status',['UNRESOLVED','EXISTING','EXPANSION','PLANNED'],m.delivery_status)+field('start_date','Project start',m.start_date,'date')+field('end_date','Project end',m.end_date,'date')+field('launch_date','Planned solution opening (if applicable)',m.launch_date,'date')+field('currency','Budget currency (e.g. USD)',m.currency)+['organization_current_unique','solution_current_unique','solution_current_encounters','solution_projected_unique'].map(k=>field(k,label(k),m[k],'number')).join('')+rows+['cashflow','contingency','sustainability','partial_award'].map(k=>select(k+'_status',label(k)+' review',['UNKNOWN','REVIEWED','NOT_APPLICABLE'],m[k+'_status']||'UNKNOWN')+area(k+'_notes',label(k)+' assumptions / reason',m[k+'_notes'])).join('')+'<h3>Source-stated funder constraints</h3><p>Use the exact original source. Blank amounts are unknown. “Not stated” means you checked the complete original, not that a page was missing.</p>'+select('source_document_id','Funder document',docs(),f.source_document_id)+field('source_locator','Exact source locator',f.source_locator)+area('source_quote','Exact source quote',f.source_quote)+['award_range_status','grant_period_status','deadline_status'].map(k=>select(k,label(k),['UNRESOLVED','STATED','NOT_STATED'],f[k]||'UNRESOLVED')).join('')+['award_min','award_max','grant_start','grant_end','deadline'].map(k=>field(k,label(k),f[k])).join('')+field('funder_currency','Source-stated award currency',f.currency)+check('funder_reviewed','I checked the stated constraints and unstated fields against the original',f.reviewed)+area('notes','Definitions, uncertainties and planning notes',m.notes),async form=>{
        const next={};for(const k of ['title','service','delivery_status','start_date','end_date','launch_date','currency','organization_current_unique','solution_current_unique','solution_current_encounters','solution_projected_unique','notes'])next[k]=form.get(k);
        for(const [key,fields]of Object.entries(defs))next[key]=lists[key].map((r,i)=>Object.fromEntries([['id',r.id],...fields.map(([k])=>[k,form.get(key+i+k)]),...(key==='budget_lines'?[['activity_ids',form.getAll(key+i+'activity_ids')]]:key==='outcomes'?[['budget_line_ids',form.getAll(key+i+'budget_line_ids')]]:[])])).filter(r=>r.label||r.name);
        for(const k of ['cashflow','contingency','sustainability','partial_award']){next[k+'_status']=form.get(k+'_status');next[k+'_notes']=form.get(k+'_notes');}
        next.funder=Object.fromEntries(['source_document_id','source_locator','source_quote','award_min','award_max','grant_start','grant_end','deadline','award_range_status','grant_period_status','deadline_status'].map(k=>[k,form.get(k)]));next.funder.currency=form.get('funder_currency');next.funder.reviewed=form.has('funder_reviewed');await mutate('save_project_model',{project_model:next});
      });
    }
    function proposalView(locked){const r=s.app.proposal_analysis||{},saved=s.app.content.proposal_review;return '<section class="gf-card"><h3>Review the whole proposal</h3><p>Check the funding case across all answers, the shared budget and actual funder criteria. This review does not calculate eligibility, a funder score or funding probability.</p>'+(!locked&&s.data.role==='OWNER'?btn('proposal-review','Review criteria & complete proposal'):'')+'<p>'+esc(saved?.reviewed&&saved.signature===r.signature?'Whole-proposal review is current.':'Whole-proposal review is unresolved or stale.')+'</p>'+[...(r.issues||[]),...(r.warnings||[])].map(i=>'<p class="gf-note">'+esc(i.message)+'</p>').join('')+'<h4>Supplied funder criteria</h4>'+(r.criteria||[]).map(c=>'<blockquote>'+esc(c.text)+'</blockquote><p>'+esc(c.source_locator||'Compare with original')+'</p>').join('')+(!(r.criteria||[]).length?'<p>No funder rubric supplied. The following is an editorial checklist, not invented funder scoring.</p>':'')+(r.editorial_checklist||[]).map(x=>'<p>'+esc(x)+'</p>').join('')+'</section>';}
    function showProposalReview(){const r=s.app.proposal_analysis||{};dialog('Whole-proposal review','<p>Read the complete proposal and original criteria. A suggested match is not proof that a criterion is answered.</p>'+(r.criteria||[]).map((c,i)=>'<section class="gf-card"><blockquote>'+esc(c.text)+'</blockquote><label>Answers addressing this criterion<select multiple name="criterion'+i+'">'+options(s.app.questions.map(q=>[q.id,q.question_text.split('\n')[0]]),'')+'</select></label>'+area('criterion_note'+i,'How the answers satisfy this criterion')+'</section>').join('')+(r.issues||[]).map(i=>'<p class="gf-note">'+esc(i.message)+'</p>').join('')+area('note','Whole-proposal finding, evidence applicability and remaining limitations')+check('reviewed','I reviewed the whole proposal, costed scope and applicable funder criteria'),async f=>mutate('review_proposal',{reviewed:f.has('reviewed'),note:f.get('note'),criteria:(r.criteria||[]).map((c,i)=>({id:c.id,status:'COVERED',question_ids:f.getAll('criterion'+i),note:f.get('criterion_note'+i)}))}));}
    // Fix plan 1.4: getting the questions in never dead-ends. Paste first,
    // upload second, draft without them third (with a portal template when
    // OA knows the funder's common form).
    function provisionalOnly(){const q=s.app.questions||[];return q.length>0&&q.every(x=>x.standard_set||x.template_id);}
    function questionIntakeView(locked){
      if(locked||((s.app.questions||[]).length&&!provisionalOnly()))return '';
      const k=s.app.question_intake||{},t=k.template,m=s.app.content.application_import;
      const said=k.message||(m?.diagnosis?.message)||'Load the funder’s questions to draft real answers.';
      const usingTemplate=!!s.app.content.portal_template;
      return '<section class="gf-card gf-intake" aria-labelledby="gf-intake-title"><h3 id="gf-intake-title">Get the funder’s questions in</h3><p class="gf-intake-message">'+esc(said)+'</p>'+
        (k.portal?.url?'<p class="gf-note">Portal: <a href="'+esc(k.portal.url)+'" target="_blank" rel="noopener">'+esc(k.portal.name)+'</a>. Sign in there yourself; OA never signs in or submits for you.</p>':'')+
        '<ol class="gf-intake-paths">'+
        '<li><h4>Paste the questions</h4><p>Copy them from the portal or the funder’s instructions, all at once. OA splits them into questions and reads character and word limits.</p><label class="gf-sr" for="gf-paste">Pasted questions</label><textarea id="gf-paste" rows="8" placeholder="Paste every question, with its limit if the portal shows one.">'+esc(s.pasteText||'')+'</textarea>'+btn('load-pasted','Load questions','',true)+
        '<p class="gf-note" style="margin-top:10px">Only have screenshots of the portal form? OA can read them into the box above for you to check. Up to six at a time; every two screenshots use one AI reading.</p>'+
        '<label class="gf-sr" for="gf-shots">Screenshots of the form</label><input type="file" id="gf-shots" accept="image/png,image/jpeg,image/webp,image/gif" multiple> '+btn('read-screenshots','Read screenshots')+
        (s.pasteNote?'<p class="gf-note" role="status">'+esc(s.pasteNote)+'</p>':'')+'</li>'+
        '<li><h4>Upload the application</h4><p>A PDF, Word (DOCX) or text file of the application, up to 3 MB.</p>'+btn('attach-application','Upload application')+'</li>'+
        '<li><h4>Draft without the funder’s questions</h4>'+(t?'<p>'+(usingTemplate?'Using likely questions from the '+esc(t.name)+' template. ':'Start from the '+esc(t.name)+' template: likely questions to confirm in the portal. ')+(t.missing_steps?.length?'It doesn’t have '+esc(t.missing_steps.length<2?t.missing_steps.join(''):t.missing_steps.slice(0,-1).join(', ')+' or '+t.missing_steps.at(-1))+' yet, so OA’s standard questions stand in for those. ':'')+esc(t.note||'')+'</p>'+(usingTemplate?'':btn('apply-template','Use the template',t.id)):'<p>Draft now (above) writes to OA’s standard grant questions. They are replaced, and the draft kept for reference, when the funder’s questions arrive.</p>')+'</li>'+
        ((k.saved_templates||[]).length?'<li><h4>Start from your saved template</h4>'+(k.saved_templates||[]).map(x=>'<p>'+esc(x.name)+' · '+x.question_count+' question'+(x.question_count===1?'':'s')+(x.source_funder?', saved from '+esc(x.source_funder):'')+(x.saved_at?' on '+esc(new Date(x.saved_at).toLocaleDateString()):'')+'. Likely questions to confirm in the portal. '+btn('apply-template','Use this template',x.id)+(s.data.role==='OWNER'?btn('remove-template','Remove',x.id):'')+'</p>').join('')+'</li>':'')+
        '</ol>'+(m?'<details><summary>What OA checked</summary>'+applicationImportView(false,true)+'</details>':'')+'</section>';
    }
    function applicationImportView(locked,embedded=false){
      const a=s.app.content,m=a.application_import;if(!m)return '';
      if(!embedded&&!locked&&(!(s.app.questions||[]).length||provisionalOnly()))return '';
      const publicLink=value=>{try{const u=new URL(value);if(!/^https?:$/.test(u.protocol)||u.username||u.password||[...u.searchParams.keys()].some(k=>/^(?:access_token|token|api_key|key|secret|session|authorization|auth|code|signature|sig)$/i.test(k)))return '';return '<a href="'+esc(u.href)+'" target="_blank" rel="noopener">Open captured source</a>';}catch{return '';}};
      const receipt=(r,retry=false)=>'<div><strong>'+esc(retry?'Latest retry: ':'')+esc(r.diagnosis?.title||label(r.status))+'</strong> '+publicLink(r.url)+(r.diagnosis?'<p>'+esc(r.diagnosis.message)+'</p>':(r.warnings||[]).map(w=>'<p class="gf-note">'+esc(w)+'</p>').join(''))+((r.attempts||[]).length?'<details open><summary>Sources checked</summary>'+r.attempts.map(x=>'<p>'+esc(x.url||'Source URL withheld')+'<br>'+esc(x.reason||label(x.code))+'</p>').join('')+'</details>':'')+'</div>';
      const source=a.source_metadata||{};
      const identity=a.entry_path==='STANDALONE'?'<p class="gf-note">Standalone grant: '+esc(a.grant_program_name)+' · Funder: '+esc(a.funder_name||'Not entered')+' · Cycle: '+esc(a.application_cycle||'Not entered')+'. Compare your entries with the actual funder requirements.</p>':'<p class="gf-note">Captured funder: '+esc(source.fields?.funder_name||'Unknown')+' · Program: '+esc(source.fields?.grant_program_name||'Unknown')+' · Cycle: '+esc(source.fields?.application_cycle||'Unknown')+' · Deadline: '+esc(source.fields?.deadline||'Unknown')+'</p><p class="gf-note">Source review: '+esc(label(source.review_status||'UNVERIFIED'))+' · Last verified: '+esc(source.verified_at||'Not recorded')+'</p>';
      const body=receipt(m)+(m.last_retry?receipt(m.last_retry,true):'')+identity+(source.warnings||[]).map(w=>'<p class="gf-note">'+esc(w)+'</p>').join('');
      if(embedded)return body+(!locked?btn('retry-application-import','Try a different public link'):'')+'<p class="gf-note">A different link is checked once, on at most three public pages, with no AI calls. Login portals are never fetched.</p>';
      return '<section class="gf-card"><h3>Application source</h3>'+body+(!locked?btn('retry-application-import','Retry with corrected source')+btn('attach-application','Upload complete application'):'')+'<p class="gf-note">Retry checks at most three public pages. It uses no AI calls, preserves saved answers, and asks you to review changes to existing questions.</p></section>';
    }
    function renderApplication(el) {
      const app = s.app,
        a = app.content;
      const locked = !!a.deleted_at || ["SUBMITTED", "ARCHIVED"].includes(a.status);
      el.innerHTML =
        '<div class="gf-row"><div>' +
        btn("back", "← All applications") +
        '<h2 style="margin-top:12px">' +
        esc(a.grant_program_name) +
        '</h2><p class="gf-meta">' +
        esc(a.funder_name || a.source_metadata?.fields?.funder_name || "Funder not entered") +
        " · Revision " +
        app.revision +
        " · " +
        pill(a.status) +
        '</p></div><div class="gf-toolbar">' +
        btn("export-docx", "Export DOCX") +
        btn("export-zip", "Funder package") +
        (s.data.role==="OWNER"?btn("export-internal_zip", "Internal review package") + btn("export-json", "Internal evidence JSON"):"") +
        '</div></div>' + readinessPanel(locked) + questionIntakeView(locked) + applicationImportView(locked) + '<div class="gf-tabs">' +
        [
          ["questions", "Questions & drafts"],
          ["requirements", "Source checklist"],
          ["project", "Project & budget"],
          ["proposal", "Whole proposal"],
          ["strategy", "Strategy & eligibility"],
          ["ai-conditions", "AI conditions"],
          ["reviewers", "Reviewer responses"],
          ["attachments", "Attachments"],
          ["input", "Needs My Input"],
          ["portal-pack", "Portal pack"],
          ["review", "QA & human review"],
          ["history", "History"],
        ]
          .map(
            ([id, t]) =>
              '<button data-apptab="' +
              id +
              '" aria-current="' +
              (s.appTab === id ? "page" : "false") +
              '">' +
              esc(t) +
              "</button>",
          )
          .join("") +
        '</div><div id="gf-appbody"></div>';
      const box = el.querySelector("#gf-appbody");
      if(s.appTab==="requirements")box.innerHTML=requirementsView(locked);
      else if(s.appTab==="project")box.innerHTML=projectView(locked);
      else if(s.appTab==="proposal")box.innerHTML=proposalView(locked);
      else if(s.appTab==="ai-conditions")box.innerHTML=aiConditionsView(locked);
      else if(s.appTab==="portal-pack")box.innerHTML=portalPackView();
      else if(s.appTab==="reviewers")box.innerHTML=reviewerView(locked);
      else if (s.appTab === "questions") {
        const intake = s.app.question_intake || {}, ownQs = (s.app.questions || []).filter((q) => !q.standard_set && !q.template_id);
        const saveTemplate = !locked && s.data.role === "OWNER" && intake.portal && ownQs.length
          ? '<div class="gf-card gf-template-save"><div class="gf-row"><p style="margin:0">Will you apply through ' + esc(intake.portal.name) + ' again? Save these ' + ownQs.length + " question" + (ownQs.length === 1 ? "" : "s") + " as a template, and the next application on " + esc(intake.portal.name) + " can start from them.</p>" + btn("save-template", "Save as a template") + "</div></div>"
          : "";
        box.innerHTML = draftNotes() + saveTemplate +
          '<div class="gf-card"><div class="gf-row"><h3>Application source</h3><div>' +
          (a.source_document_id?btn("document", "View original & extraction", a.source_document_id):"") + (!locked?btn("attach-application","Add complete application source"):"") +
          (s.app.writing_brief?.grant.sources||[]).filter(d=>d.id!==a.source_document_id).map(d=>btn("document", "Read "+d.title,d.id)).join(" ") +
          (!locked
            ? btn("preview-reconciliation", "Preview source repairs") + btn("reconciliation", "Review proposed repairs") + btn("parse", "AI extraction preview (uses allowance)") +
              btn("question", "Add question") +
              btn(
                "confirm-parser",
                a.parser_reviewed
                  ? "Extraction reviewed ✓"
                  : "Confirm extraction review",
                "",
                true,
              )
            : "") +
          '</div></div><p class="gf-note">Check every field, question, limit and attachment against the source. AI and basic extraction can miss material.</p>' +
          (a.warnings || [])
            .map((w) => '<p class="gf-note">' + esc(w) + "</p>")
            .join("") +
          "</div>" +
          app.questions
            .map((q) => {
              const ans = app.answers.find((a) => a.question_id === q.id);
              return (
                '<article class="gf-card"><div class="gf-row"><h3>' +
                esc(q.question_number || "") +
                " " +
                esc(q.question_text) +
                "</h3>" +
                (!locked
                  ? "<div>" +
                    btn("question", "Edit question", q.id) +
                    btn("remove-question", "Remove question", q.id) +
                    "</div>"
                  : "") +
                '</div><p class="gf-meta">' +
                esc(label(q.question_type)) +
                " · " +
                (q.required ? "Required" : "Optional") +
                " · " +
                esc(q.source_locator || "Manually entered") +
                '</p><div class="gf-source">' +
                esc(q.source_quote || "") +
                "</div><label>Answer<textarea " +
                (locked || s.firstDraftProgress ? "readonly" : "") +
                ' data-answer-text="' +
                q.id +
                '" style="min-height:150px">' +
                esc(s.unsaved[q.id] ?? ans?.draft_text ?? "") +
                '</textarea></label><p class="gf-count" data-count="' +
                q.id +
                '">' +
                esc(
                  countLabel(
                    window.OAGrantLimits.check(
                      s.unsaved[q.id] ?? ans?.draft_text ?? "",
                      q,
                    ),
                    q,
                  ),
                ) +
                '</p><div class="gf-toolbar">' +
                (!locked
                  ? (q.question_type === 'NARRATIVE' && a.strategy?.approved ? btn("draft", "Draft from evidence", q.id) : '<span class="gf-note">' + (ans?.draft_method==='APPROVED_FIELD_COPY'?'Copied from approved facts. Review this value.':q.question_type !== 'NARRATIVE'?'Enter this response yourself.':'Approve the strategy to enable individual redrafting.') + '</span>') +
                    btn("save-answer", "Save & select evidence", q.id, true) +
                    btn("audit", "Audit claims", q.id) +
                    btn("approve-answer", "Approve answer", q.id)
                  : "") +
                pill(ans?.status || "NOT_STARTED") +
                '</div>' + guidanceTraceView(q,ans) + writingGuidance(q,ans) + (ans?.status === 'NEEDS_INPUT' ? '<div class="gf-callout"><strong>Supported draft saved; these details still need your input.</strong>' + (a.inputs || []).filter(i => i.question_id === q.id && i.status !== 'RESOLVED').map(i => '<p>' + esc(i.prompt) + '</p>').join('') + '<button data-apptab="input" class="btn btn-ghost btn-sm">Answer these questions</button></div>' : '') + '<details><summary>Why did OA say this?</summary>' +
                (ans?.evidence_ids || [])
                  .map((id) => {
                    const f = evidenceFact(id);
                    return (
                      "<p><strong>" +
                      esc(f?.display_name || "Unavailable evidence") +
                      "</strong><br>" +
                      esc(f?.value || "") +
                      '<br><span class="gf-meta">' +
                      esc(f?.source_locator || "") +
                      "</span></p>"
                    );
                  })
                  .join("") +
                "</details>" +
                (ans?.audit
                  ? "<details open><summary>Claim audit</summary>" +
                    (!ans.audit.coverage_complete
                      ? '<p class="error">The auditor did not confirm complete coverage.</p>'
                      : "") +
                    ans.audit.claims
                      .map(
                        (c) =>
                          '<div class="gf-list-row">' +
                          pill(c.status) +
                          " " +
                          esc(c.claim) +
                          '<p class="gf-note">' +
                          esc(c.reason) +
                          "</p></div>",
                      )
                      .join("") +
                    "</details>"
                  : "") +
                "</article>"
              );
            })
            .join("");
      } else if (s.appTab === "strategy") {
        const p = s.data.brain.programs.find(
          (p) => p.id === a.primary_program_id,
        );
        box.innerHTML =
          writingOverview() + '<div class="gf-card"><div class="gf-row"><h3>Application strategy</h3>' +
          (!locked
            ? btn("application-details", "Edit details & strategy") +
              (["QUEUED", "RUNNING"].includes(s.strategyJob?.application_id === s.app.id && s.strategyJob?.status)
                ? '<button type="button" class="btn btn-ghost" disabled>Generating strategy…</button>'
                : btn("strategy", "Generate strategy"))
            : "") +
          "</div>" + strategyStatus() + "<p><strong>Selected program:</strong> " +
          esc(p?.name || "Not selected") + (a.program_selection?.status==='PROPOSED'?' (OA suggested)':'') +
          '</p><p class="gf-note">Request amount: ' +
          esc(a.request_amount!=null&&a.request_amount!==''?'$'+Number(a.request_amount).toLocaleString('en-US'):"Not set") + (a.amount_selection?.status==='PROPOSED'&&a.amount_selection.amount===Number(a.request_amount)?' (OA suggested)':'') +
          " · Deadline: " +
          esc(a.deadline || "Not confirmed") +
          "</p>" + givingView(locked) +
          (a.recommendation?.ranked || [])
            .slice(0, 3)
            .map(
              (r) =>
                '<p class="gf-note">Recommendation: ' +
                esc(r.name) +
                " — " +
                esc(r.reasons.join("; ") || "No clear keyword match") +
                "</p>",
            )
            .join("") +
          (a.strategy
            ? Object.entries(a.strategy)
                .filter(
                  ([k, v]) => typeof v === "string" && !["reviewed_by","reviewed_at","prepared_at"].includes(k),
                )
                .map(
                  ([k, v]) =>
                    "<h3>" + esc(label(k)) + "</h3><p>" + esc(v) + "</p>",
                )
                .join("") +
              pill(a.strategy.approved ? "APPROVED" : "NEEDS_REVIEW")
            : "<p>Choose the program and write or generate the strategy before drafting.</p>") +
          '</div><div class="gf-card"><div class="gf-row"><h3>Eligibility requirements</h3>' +
          (!locked ? btn("eligibility-edit", "Edit requirements") : "") +
          "</div>" +
          (a.eligibility || [])
            .map(
              (r) =>
                '<div class="gf-list-row">' +
                pill(r.status) +
                " <strong>" +
                esc(r.rule) +
                '</strong><p class="gf-note">' +
                esc(r.reason || "") +
                '</p><p class="gf-source">' +
                esc(r.source_quote || "") +
                "</p>" +
                (!locked && s.data.role === "OWNER"
                  ? btn("eligibility-review", "Executive review", r.id)
                  : "") +
                "</div>",
            )
            .join("") +
          (!(a.eligibility || []).length
            ? "<p>Eligibility is unresolved until checked against the original application. Program keyword matches describe strategic fit only; they are not eligibility or odds of funding.</p>"
            : "") +
          "</div>";
      } else if (s.appTab === "attachments") {
        box.innerHTML =
          '<div class="gf-card"><div class="gf-row"><h3>Attachment checklist</h3>' +
          (!locked ? btn("attachments-edit", "Edit checklist") : "") +
          "</div>" +
          (a.attachments || [])
            .map(
              (t) =>
                '<div class="gf-list-row"><strong>' +
                esc(t.title) +
                "</strong> " +
                pill(t.status || "MISSING") +
                '<p class="gf-note">' +
                esc(
                  s.data.brain.documents.find((d) => d.id === t.document_id)
                    ?.title || "No document selected",
                ) +
                " · " +
                (t.reviewed ? "Reviewed" : "Review needed") +
                "</p></div>",
            )
            .join("") +
          (!(a.attachments || []).length
            ? "<p>No attachments were extracted. Confirm the funder’s requirements.</p>"
            : "") +
          "</div>";
      } else if (s.appTab === "input") {
        box.innerHTML =
          "<h3>Information required for this application</h3>" +
          (!locked ? btn("refresh-inputs", "Refresh fact approvals") : "") +
          (a.inputs || [])
            .map(
              (i) =>
                '<div class="gf-card"><div class="gf-row"><h3>' +
                esc(i.prompt) +
                "</h3>" +
                pill(i.status) +
                "</div><p>" +
                esc(i.reason) +
                "</p><p>" +
                esc(i.response || "") +
                "</p>" +
                (!locked
                  ? btn("resolve-input", "Provide information", i.id)
                  : "") +
                "</div>",
            )
            .join("") +
          (!(a.inputs || []).length
            ? "<p>No missing-information requests yet. They appear when a draft cannot be supported.</p>"
            : "");
      } else if (s.appTab === "review") {
        const q = a.qa;
        box.innerHTML =
          '<div class="gf-card"><h3>QA & human review</h3><p>Final approval requires reviewed extraction and strategy, supported answers, current evidence, checked attachments and resolved input requests. Submission is recorded after a person submits through the funder’s process.</p><div class="gf-toolbar">' +
          (!locked
            ? btn("qa", "Run QA", "", true) +
              (s.data.role === "OWNER"
                ? btn("approve-application", "Executive approval") +
                  btn("submit", "Record completed submission")
                : "")
            : "") +
          "</div>" +
          (q
            ? '<div class="' +
              (q.passed ? "gf-qa-pass" : "gf-qa-fail") +
              '"><strong>' +
              (q.passed
                ? "Ready for human review"
                : "Review items to resolve") +
              '</strong><ul class="gf-error-list">' +
              q.issues.map((i) => "<li>" + esc(i.message) + "</li>").join("") +
              '</ul><div class="gf-meta">Checked ' +
              esc(q.checked_at) +
              " · Truth revision " +
              q.brain_revision +
              "</div></div>"
            : '<p class="gf-note">Run QA after reviewing the answers and attachments.</p>') +
          (a.approval
            ? "<p>Approved " +
              esc(a.approval.at) +
              "<br>" +
              esc(a.approval.note) +
              "</p>"
            : "") +
          "</div>";
      } else {
        box.innerHTML =
          '<div class="gf-card"><h3>Submission snapshots</h3><p class="gf-note">Snapshots preserve the submitted answers, facts, document versions, review results and confirmation details.</p>' +
          s.snapshots
            .map(
              (x) =>
                '<div class="gf-list-row">' +
                esc(x.created_at) +
                " · Revision " +
                x.revision +
                " " +
                btn("snapshot", "Download preserved package", x.id) +
                "</div>",
            )
            .join("") +
          (!s.snapshots.length ? "<p>No recorded submissions.</p>" : "") +
          btn("history", "View edit history", app.id) +
          "</div>";
      }
      box.insertAdjacentHTML('afterbegin', pageGuide('gf-app-' + s.appTab));
    }
    async function prepareDocument(id) {
      // Progress checks use the lightweight status, never the full extracted text.
      let doc = await api('document_progress', { id });
      let paused = false;
      const modal = dialog('Read document & suggest facts', '<h3>' + esc(doc.title) + '</h3><p>Each completed section is saved. Keep this window open while reading. Closing it pauses after the current section; you can resume from Document Vault.</p><p><strong>Suggestions still need your review before grant writing can use them.</strong></p><progress id="gf-reading-progress" max="1" value="0"></progress><p id="gf-reading-status" role="status">Preparing your document…</p><div id="gf-reading-result"></div><button type="button" class="btn btn-ghost" id="gf-pause-reading">Pause after this section</button>', null);
      const status = modal.querySelector('#gf-reading-status');
      const meter = modal.querySelector('#gf-reading-progress');
      modal.querySelector('#gf-pause-reading').onclick = () => { paused = true; status.textContent = 'Finishing this section, then pausing. Completed work is saved.'; };
      modal.addEventListener('close', () => { paused = true; });
      try {
        if (doc.extraction_status !== 'COMPLETE') {
          status.textContent = 'Reading text from your saved original…';
          const read = await api('retry_extraction', { id, revision: doc.revision });
          if (read.extraction_status !== 'COMPLETE') throw Error(read.extraction_error || 'Text could not be read. The original is still saved.');
          doc = await api('document_progress', { id });
        }
        let progress = doc.fact_extraction;
        let cursor = progress?.next_batch || 0;
        if (progress) { meter.max = progress.total_batches || 1; meter.value = cursor; }
        while (!paused && modal.isConnected && progress?.status !== 'COMPLETE') {
          status.textContent = progress ? 'Reading section ' + (progress.next_batch + 1) + ' of ' + progress.total_batches + '. ' + progress.proposals + ' suggestions saved so far.' : 'Reading the first section and suggesting facts…';
          const out = await window.OAGrantReading.nextSection({
            request: batch_index => api('propose_facts', { id, batch_index }),
            read: () => api('document_progress', { id }), cursor, source: progress?.source,
            onRecovery: () => { if (modal.isConnected) status.textContent = 'Checking saved progress after a slow connection. Please keep this window open…'; },
          });
          progress = out.progress;
          cursor = progress.next_batch;
          meter.max = progress.total_batches || 1; meter.value = progress.next_batch;
        }
        if (modal.isConnected) {
          status.textContent = (progress?.status === 'COMPLETE' ? 'All ' + progress.total_batches + ' sections processed. ' + progress.proposals + ' fact suggestions saved for review.' : 'Paused. Completed sections are saved. Choose Resume reading in Document Vault to continue.') + (progress?.omitted_proposals ? ' ' + progress.omitted_proposals + ' suggestions were omitted because their quotations could not be traced; review the original for missing facts.' : '');
          modal.querySelector('#gf-reading-result').innerHTML = (progress?.warnings || []).map(w => '<p class="gf-note">' + esc(w) + '</p>').join('') + btn('review-document', 'Review these facts', id, true);
          modal.querySelector('[data-action="review-document"]').onclick = () => { modal.close(); s.reviewDocument = id; s.tab = 'truth'; s.app = null; render(); };
        }
      } catch (error) {
        if (modal.isConnected) {
          status.textContent = 'Reading paused. Your original and completed sections are saved.';
          const alert = modal.querySelector('[role=alert]'); alert.hidden = false;
          alert.textContent = error.message + ' Close this window and restart reading from Document Vault.';
        }
      } finally {
        if (modal.isConnected) modal.querySelector('#gf-pause-reading').hidden = true;
        await refresh();
      }
    }
    async function reviewSearchProfile() {
      const initial=await api("search_profile_preview");
      const current=Object.entries(initial.fields).map(([key,title])=>'<details><summary>'+esc(title)+' — current profile</summary><pre style="white-space:pre-wrap">'+esc(Array.isArray(initial.before[key])?initial.before[key].join(', '):initial.before[key]||'Not entered')+'</pre></details>').join('');
      const choices=initial.candidates.map(c=>'<label class="gf-card" style="display:block"><input type="checkbox" name="source" value="'+esc(c.key)+'"> <strong>'+esc(c.label)+'</strong> → '+esc(initial.fields[c.field])+'<p>'+esc(c.value)+'</p><small>'+esc(c.source_reference|| (c.source_document_id?'Saved document '+c.source_document_id:'Executive-approved program record'))+' · '+esc(c.source_locator)+' · revision '+esc(c.revision)+'</small></label>').join('');
      const modes=Object.entries(initial.fields).map(([key,title])=>select('mode_'+key,title+' — how to update',[['APPEND','Keep existing text and add selected facts'],['REPLACE','Replace with selected facts']], 'APPEND')).join('');
      const first=dialog('Review your search profile','<p>Only approved, public organization facts and programs appear here. Choose what to add to Organization for grant matching. Existing edits stay in place unless you choose Replace. Search keywords may later be used by external grant search services.</p>'+current+(choices?'<h3>Choose reviewed items</h3>'+choices+modes:'<p>No eligible items yet. Review and approve public facts with their sources first. Private, expired, projected and application-only facts are excluded.</p>')+(initial.truncated?'<p>Showing the first 200 eligible items. Narrow the organization facts before transferring more.</p>':''), choices?async f=>{
        const selections=f.getAll('source');if(!selections.length)throw Error('Choose at least one reviewed item.');
        const modes=Object.fromEntries(Object.keys(initial.fields).map(k=>[k,f.get('mode_'+k)]));
        const reviewed=await api('search_profile_preview',{selections,modes});
        const changes=Object.entries(reviewed.patch).map(([key,value])=>'<section class="gf-card"><h3>'+esc(reviewed.fields[key])+'</h3><p class="gf-meta">Current</p><pre style="white-space:pre-wrap">'+esc(Array.isArray(reviewed.before[key])?reviewed.before[key].join(', '):reviewed.before[key]||'Not entered')+'</pre><p class="gf-meta">After saving</p><pre style="white-space:pre-wrap">'+esc(Array.isArray(value)?value.join(', '):value)+'</pre></section>').join('');
        const final=dialog('Confirm search profile changes',changes||'<p>The profile already contains the selected facts. No changes are needed.</p>',Object.keys(reviewed.patch).length?async()=>{
          const result=await api('search_profile_transfer',{selections,modes,preview_hash:reviewed.preview_hash,confirmation:'USE_REVIEWED_PUBLIC_FACTS_FOR_SEARCH'});
          window.dispatchEvent(new CustomEvent('oa:search-profile-updated',{detail:{orgId:s.orgId}}));
          message(result.saved?'Search profile updated with reviewed facts and source history. No research was started.':'Search profile already up to date.');
        }:null);
        const submit=final.querySelector('[type="submit"]');if(submit)submit.textContent='Approve these public profile changes';
      }:null);
      const submit=first.querySelector('[type="submit"]');if(submit)submit.textContent='Preview profile changes';
    }
    async function foundationMatches(){
      const result=await api('foundation_profile_matches'),orgId=s.orgId;
      const modal=dialog('Foundations matching your search profile',window.OASourceMatches.render(result,result.can_collect_sources));
      window.OASourceMatches.bind(modal,{orgId,currentOrg:()=>s.orgId,session:()=>sb.auth.getSession(),openOpportunity:id=>{
        if(Object.keys(s.unsaved).some(key=>s.unsaved[key]!==s.app?.answers.find(a=>a.question_id===key)?.draft_text)){message('Save your changed answers before opening another opportunity.',true);return;}
        modal.close();window.dispatchEvent(new CustomEvent('oa:open-opportunity',{detail:{orgId,opportunityId:id}}));
      }});
    }
    async function perform(action, id, button) {
      if (s.busy) return;
      s.busy = true;
      if (button) button.disabled = true;
      message("");
      try {
        if (
          (action === "audit" || action === "approve-answer") &&
          id &&
          s.unsaved[id] != null &&
          s.unsaved[id] !==
            s.app.answers.find((a) => a.question_id === id)?.draft_text
        )
          throw Error(
            "Save the changed answer before auditing or approving it.",
          );
        if (
          (action.startsWith("export-") ||
            ["qa", "approve-application", "submit"].includes(action)) &&
          s.app &&
          Object.keys(s.unsaved).some(
            (id) =>
              s.app.questions.some((q) => q.id === id) &&
              s.unsaved[id] !==
                s.app.answers.find((a) => a.question_id === id)?.draft_text,
          )
        )
          throw Error("Save your changed answers before continuing.");
        if(action==='search-profile')await reviewSearchProfile();
        else if(action==='foundation-matches')await foundationMatches();
        else if(action==='delete-application'||action==='restore-application'){
          const target=s.data.applications.find(a=>a.id===id);if(!target)throw Error('Application not found. Refresh the list.');
          if(action==='delete-application'){const deletion=dialog('Delete application workspace','<p>Delete <strong>'+esc(target.grant_program_name)+'</strong> from active applications? Its answers, documents and history remain recoverable under Deleted applications. Your Capture Pipeline is unchanged.</p>',async()=>{
            await api('delete_application',{application_id:id,revision:target.revision,confirmation:'DELETE_APPLICATION_WORKSPACE'});if(s.app?.id===id){s.app=null;s.unsaved={};}s.tab='applications';await refresh();message('Application deleted. You can restore it under Deleted applications.');
          });deletion.querySelector('[type="submit"]').textContent='Delete application';}
          else{await api('restore_application',{application_id:id,revision:target.revision});await refresh();message('Application restored with its saved answers and sources.');}
        }
        else if(action==='pipeline-picker'){
          await pipelinePicker();
        }else if(action==='funder-history'){
          dialog('Research past grants and funded organizations',field('url','Official funder / past awards page',s.app.content.application_import?.url||'')+'<label>Or upload an award list / annual-report excerpt (PDF, DOCX or text)<input type="file" name="file" accept=".pdf,.docx,.txt"></label><p class="gf-note">OA uses public pages and your uploaded source. Analysis uses the existing workspace AI allowance. Historical amounts help assess scope; the actual request still needs a costed delivery plan.</p>',async f=>{
            const file=f.get('file');
            if(file?.size)await mutate('attach_funder_history',{...await filePayload(file),url:f.get('url')});
            else await mutate('find_funder_history',{url:f.get('url'),refresh_confirmed:true});
            if(s.data.ai_enabled&&s.app.content.funder_history?.status==='SOURCES_READY')await mutate('analyze_funder_history');
          });
        }else if(action==='prepare-first-draft'){
          await prepareFirstDraft();
        }else if(action==='retry-application-import'){
          const a=s.app.content,selection=a.application_import?.last_retry?.source_selection||a.application_import?.source_selection||{};
          const program=selection.grant_program_name||a.source_identity_review?.grant_program_name||(a.source_metadata?.program_identity_unresolved?'':a.grant_program_name);
          const retryDialog=dialog('Retry the application source','<p>Choose the specific funder program and current cycle. A general grants directory may contain several different applications. Saved answers remain unchanged; replacement questions require a repair review.</p>'+field('url','Correct official application / program link',selection.url||'','url')+field('grant_program_name','Specific funder grant program',program)+field('application_cycle','Application cycle (leave blank if unknown)',selection.application_cycle||a.application_cycle||'')+check('source_reviewed','I checked that this source belongs to the intended grant program and cycle.')+'<p class="gf-note">Use a public link without credentials. For a protected portal, upload the complete application instead. No AI allowance is used by this retry.</p>',async f=>{
            if(Object.keys(s.unsaved).some(id=>s.unsaved[id]!==s.app.answers.find(x=>x.question_id===id)?.draft_text))throw Error('Save your changed answers before retrying the source.');
            await mutate('retry_application_import',{url:f.get('url'),grant_program_name:f.get('grant_program_name'),application_cycle:f.get('application_cycle'),source_reviewed:f.has('source_reviewed')});
            message(s.app.content.reconciliation_preview?'Source imported. Review the proposed repairs before applying them.':'Source check completed. Review the application source result.');
          });
          retryDialog.querySelector('[type="submit"]').textContent='Check source';
        }else if(action==='core-length'){
          s.coreLength=id;render();
        }else if(action==='core-generate'||action==='core-section'){
          const ids=action==='core-section'?[id]:[...s.core.core.pending];let failed=0;
          s.coreProgress={done:0,total:ids.length};render();
          try{
            for(const qid of ids){
              try{s.core=await api('core_proposal_section',{question_id:qid,revision:s.core.app.revision});}
              catch(e){failed++;if(e.status===409)s.core=await api('core_proposal');}
              s.coreProgress={done:s.coreProgress.done+1,total:ids.length};render();
            }
          }finally{s.coreProgress=null;}
          render();
          const c=s.core.core;
          message(failed?failed+' section'+(failed===1?'':'s')+' could not be written. Try again.':c.counts.needs_input?'Done. '+c.counts.needs_input+' section'+(c.counts.needs_input===1?' needs':'s need')+' more approved facts.':'Core Proposal is up to date.',!!failed);
        }else if(action==='copy-value'){
          const value=(s.copy||[])[Number(id)];
          if(value==null)throw Error('Nothing to copy.');
          await navigator.clipboard.writeText(value);
          message('Copied.');
        }else if(action==='portal-save'){
          const value=main.querySelector('[name="portal-'+id+'"]')?.value||'';
          if(!value.trim())throw Error('Enter a value first.');
          const r=await api('save_portal_field',{brain_revision:s.data.brain.revision,field:id,value});
          await refresh();
          message(r.approved?'Saved. It now fills this field in every portal pack.':'Saved to Truth Review. It fills the field once an owner approves it.');
        }else if(action==='portal-pick'){
          const [field,fact]=String(id).split('|');
          await api('save_portal_selection',{brain_revision:s.data.brain.revision,field,fact_id:fact});
          await refresh();
          message('Choice saved. Portals will use this value.');
        }else if(action==='accept-suggestion'){
          await mutate('accept_suggestion',{item:id});
          message(id==='program'?'Program accepted.':'Request amount accepted.');
        }else if(action==='funder-giving'){
          await mutate('funder_giving');
          const g=s.app.content.funder_giving;
          message(g?.status==='FOUND'?'IRS giving found for '+g.name+'.':g?.status==='AMBIGUOUS'?'Several funders match this name. Add the funder’s EIN under Edit details & strategy.':(g?.reason||'No IRS giving record was found for this funder.'),g?.status!=='FOUND');
        }else if(action==='paste-questions'){
          const box=main.querySelector('#gf-paste');
          if(box){box.scrollIntoView({block:'center',behavior:'smooth'});box.focus();}
          else message('Use Add complete application source under Questions & drafts to paste or upload the funder’s questions.');
        }else if(action==='load-pasted'){
          const text=main.querySelector('#gf-paste')?.value||'';
          if(!text.trim())throw Error('Paste the funder’s questions first.');
          if(Object.keys(s.unsaved).some(id=>s.unsaved[id]!==s.app.answers.find(x=>x.question_id===id)?.draft_text))throw Error('Save your changed answers before loading new questions.');
          await mutate('attach_application',{text,transcribed:!!s.pasteTranscribed});
          s.pasteText='';s.pasteNote='';s.pasteTranscribed=false;
          const n=s.app.questions.length;
          message(n?'Loaded '+n+' question'+(n===1?'':'s')+'. Check them against the funder’s form, then use Draft now.':'OA could not find questions in that text. Paste each question on its own line, with its limit if the portal shows one.',!n);
        }else if(action==='read-screenshots'){
          const input=main.querySelector('#gf-shots'),files=[...(input?.files||[])];
          if(!files.length)throw Error('Choose one or more screenshots of the form first.');
          if(files.length>6)throw Error('Read at most six screenshots at a time.');
          s.pasteText=main.querySelector('#gf-paste')?.value||'';
          // Large screenshots are scaled down in the browser and sent two at a time.
          const images=await Promise.all(files.map(f=>shrinkImage(f)));
          let lines=0;const unreadable=[],texts=[];
          for(let i=0;i<images.length;i+=2){
            message('Reading screenshot'+(images.length===1?'':'s')+' '+(i+1)+(i+1<images.length?' and '+(i+2):'')+' of '+images.length+'…');
            const r=await api('transcribe_screenshots',{application_id:s.app.id,images:images.slice(i,i+2)});
            if(r.text)texts.push(r.text);lines+=r.lines;unreadable.push(...r.unreadable.map(u=>u.replace(/^Screenshot (\d+)/,(m,n)=>'Screenshot '+(i+Number(n)))));
          }
          s.pasteText=[s.pasteText.trim(),...texts].filter(Boolean).join('\n\n');s.pasteTranscribed=true;
          s.pasteNote='Read '+lines+' line'+(lines===1?'':'s')+' from '+images.length+' screenshot'+(images.length===1?'':'s')+'. Check every line against the portal, fix anything misread, then choose Load questions.'+(unreadable.length?' Could not read: '+unreadable.join('; ')+'.':'');
          render();message('Screenshots read. Check the text in the box, then load the questions.');
        }else if(action==='save-template'){
          const intake=s.app.question_intake||{};
          dialog('Save as a '+esc(intake.portal?.name||'portal')+' template','<p>The next application on '+esc(intake.portal?.name||'this portal')+' can start from these questions. They will be marked as likely questions to confirm against the portal, because forms change.</p>'+field('name','Template name',intake.template?.name||((intake.portal?.name||'Portal')+' questions')),async v=>{
            const r=await api('save_portal_template',{application_id:s.app.id,name:v.get('name')});
            await refresh();message('Saved “'+r.template.name+'” (version '+r.template.version+', '+r.template.question_count+' questions).');
          });
        }else if(action==='remove-template'){
          if(!confirm('Remove this saved template? Applications that already used it keep their questions.'))return;
          await api('delete_portal_template',{template_id:id});await refresh();message('Template removed.');
        }else if(action==='apply-template'){
          await mutate('apply_portal_template',{template_id:id});
          message('Loaded likely questions from the template. Confirm them in the portal, then use Draft now.');
        }else if(action==='attach-application'){
          dialog('Upload the complete application', '<p>Use the full application, including portal fields, instructions and attachments.</p><label>Application file (PDF, DOCX or text; maximum 3 MB)<input type="file" name="file" accept=".pdf,.docx,.txt"></label>'+area('text','Or paste all application questions')+'<p>Saved answers remain in place. If fields change, review the repair preview before applying it.</p>' ,async f=>{
            const file=f.get('file');const payload=file?.size?await filePayload(file):{text:f.get('text')};
            await mutate('attach_application',{...payload,replace_confirmed:f.has('replace')});
          });
        }else if (action === 'prepare-document') {
          await prepareDocument(id);
        } else if (action === 'go-vault' || action === 'go-truth' || action === 'review-document') {
          s.tab = action === 'go-vault' ? 'vault' : 'truth'; s.app = null;
          s.reviewDocument = action === 'review-document' ? id : null; s.query = ''; render();
        } else if (action === 'review-fact') {
          const fact = s.data.brain.facts.find(f => f.id === id);
          const source = s.data.brain.documents.find(d => d.id === fact.source_document_id);
          // OA's suggested decision is the default (fix plan 3.2); a suggestion never approves anything by itself.
          const waiting = s.data.fact_review?.queue?.find((x) => x.id === fact.id);
          const suggestion = waiting && !waiting.conflict ? waiting.suggestion : null;
          // A result can name its program and period here (fix plan 3.1).
          const isResultFact = (s.data.program_check?.result_ids || []).includes(fact.id);
          const linkFields = isResultFact ? select('program', 'Program that produced this result', programs(), fact.program_id || '') + '<div class="two">' + field('period_start', 'Period start (' + PERIOD_HINT + ')', fact.period_start || '') + field('period_end', 'Period end', fact.period_end || '') + '</div>' : '';
          const modal = dialog('Review a fact for grant writing', '<h3>' + esc(fact.display_name) + '</h3><p class="gf-note">Check the meaning, dates and source. Only approve what you can stand behind. A planned program is not an achieved outcome.</p>' + area('value', 'Fact to use', fact.value) + linkFields + '<div class="gf-source"><strong>' + esc(fact.source_reference || 'Source not provided') + ' · ' + esc(fact.source_locator || '') + '</strong><p>' + esc(fact.source_quote || 'No document quote is attached. Use the full fact editor if this needs a document source.') + '</p></div>' + (fact.draft_blockers || []).map(r => '<p class="gf-note">' + esc(r) + '</p>').join('') + (suggestion ? '<p class="gf-queue-why"><strong class="gf-suggest">' + SUGGEST_MARK[suggestion.decision] + ' ' + esc(suggestion.label) + '</strong> ' + esc(suggestion.reason) + ' Change the choice below if it is not right.</p>' : '') + select('decision', 'What should happen to this fact?', [['later', 'Leave for later'], ['approve', 'Approve for grant writing'], ['planned', 'Approve as a plan / projection'], ['private', 'Keep internal only']], suggestion?.decision || 'later') + (source && !source.external_use_allowed && source.sensitivity_level !== 'RESTRICTED' ? check('approve_source', 'I reviewed this source and approve it for grant use and attachments. The vault file stays private.') : '') + (fact.conflict_ids?.length ? check('resolve_conflict', 'I checked the conflicting facts and explained the resolution below.', fact.conflict_resolution?.resolved) : '') + area('notes', 'Review notes (optional unless resolving a conflict)', fact.notes) + check('reviewed', 'I checked this fact and its source.') + '<p>' + btn('advanced-fact', 'Open full fact editor', id) + '</p>', async values => {
            const decision = values.get('decision');
            if (decision === 'later') {
              // Leaving the decision for later still keeps a program or period
              // the owner just linked (fix plan 3.1).
              const same = (a, b) => String(a || '') === String(b || '');
              const link = isResultFact ? { program_id: values.get('program') || null, period_start: String(values.get('period_start') || '').trim(), period_end: String(values.get('period_end') || '').trim(), period_label: fact.period_label || '' } : null;
              if (link && s.data.role === 'OWNER' && (!same(link.program_id, fact.program_id) || !same(link.period_start, fact.period_start) || !same(link.period_end, fact.period_end))) {
                await mutate('link_results', { brain_revision: s.data.brain.revision, links: [{ id: fact.id, revision: fact.revision, ...link }] });
                message('Program and period saved. The fact itself is still waiting for your decision.');
              }
              return;
            }
            if (s.data.role !== 'OWNER') throw Error('An organization owner must approve facts for grant use. You can propose changes in the full fact editor.');
            if (!values.has('reviewed')) throw Error('Confirm that you checked this fact and its source.');
            const {draft_ready, draft_blockers, ...saved} = fact;
            const permit = decision === 'approve' || decision === 'planned';
            await mutate('save_fact', { id, revision: fact.revision, brain_revision:s.data.brain.revision, approve_source: values.has('approve_source'), fact: {...saved, value:values.get('value'), ...(isResultFact ? { program_id: values.get('program') || null, period_start: values.get('period_start'), period_end: values.get('period_end') } : {}), verification_status:decision === 'private' ? 'INTERNAL_ONLY' : decision === 'planned' ? 'PROJECTED' : fact.source_document_id && fact.source_quote ? 'VERIFIED' : 'APPROVED', external_use_allowed:permit, grant_use_allowed:permit, internal_only:!permit, review_required:false, notes:values.get('notes'), resolve_conflict:values.has('resolve_conflict') } });
            message('Your review is saved. The readiness label shows whether anything still needs attention.');
          });
          modal.querySelector('[data-action="advanced-fact"]').onclick = () => { modal.close(); perform('fact', id); };
        } else if (action === "research-page") {
          s.researchBackground = await researchCall("research_search", { query: s.researchQuery, offset: Number(id) });
          render();
        } else if (action === "research-search") {
          s.researchPage = await researchCall("research_records", { query: s.researchQuery, packet: s.researchPacket, offset: 0 });
          s.researchBackground = s.researchQuery.trim() ? await researchCall("research_search", { query: s.researchQuery, offset: 0 }) : null;
          render();
        } else if (action === "research-records") {
          s.researchPage = await researchCall("research_records", { query: s.researchQuery, packet: s.researchPacket, offset: Number(id) });
          render();
        } else if (action === "research-reload") {
          s.researchError = "";
          render();
        } else if (action === "research-document") {
          download(await api("research_document", { package_version: id }));
        } else if (action === "seed")
          dialog(
            "Import private Institute seed data",
            '<p>This file contains the approved seed facts and original impact report. It is imported into your private workspace; it is not a public website asset. Re-importing adds missing items and preserves your edits.</p><label>Private seed file<input type="file" name="pack" accept=".json" required></label>',
            async (f) => {
              const file = f.get("pack");
              if (file.size > 4000000) throw Error("Seed file exceeds 4 MB.");
              await mutate("seed", { pack: JSON.parse(await file.text()) });
              message(
                "Institute seed data loaded. Review missing documents and restricted facts in Truth Review.",
              );
            },
          );
        else if (action === "back") {
          s.app = null;
          render();
        } else if (action === "open") {
          const r = await api("get_application", { application_id: id });
          s.app = r.app;
          s.snapshots = r.snapshots;
          s.data.brain = r.brain;
          setRefs(r.brain);
          s.tab = "applications";
          s.appTab = "questions";
          s.strategyJob = null;
          s.strategyWatch++;
          render();
          checkStrategy();
        } else if (action === "new") startApplication();
        else if (action === "standalone-new") standaloneApplication();
        else if (action === "ai-policy") {
          const p = s.data.brain.ai_policy || {};
          dialog(
            "Organization AI policy",
            "<p>Set this once. OA applies it to every application and records each funder’s AI rules automatically.</p>" +
              select("stance", "How AI may be used on applications", [
                ["ALLOWED_UNLESS_PROHIBITED", "For preparation, editing and drafting, unless the funder prohibits it"],
                ["REQUIRE_SOURCE_REVIEW", "Only after a person reviews each funder’s AI rules"],
              ], p.stance || "ALLOWED_UNLESS_PROHIBITED") +
              field("responsible_human", "Person responsible for AI use on applications", p.responsible_human || "") +
              "<p class=\"gf-note\">OA always follows a funder’s disclosure rule and never drafts with AI when a funder prohibits it.</p>",
            async (f) => {
              await mutate("save_ai_policy", {
                brain_revision: s.data.brain.revision,
                policy: { stance: f.get("stance"), responsible_human: f.get("responsible_human") },
              });
              message("AI policy saved. It applies to every application.");
            },
          );
        }
        else if (action === "voice")
          dialog(
            "Organization writing voice",
            area("voice", "Writing guidance", s.data.brain.voice),
            async (f) => {
              await mutate("save_voice", {
                brain_revision: s.data.brain.revision,
                voice: f.get("voice"),
              });
            },
          );
        else if (action === "fact") {
          const f = s.data.brain.facts.find((f) => f.id === id) || {
            verification_status: "NEEDS_VERIFICATION",
            sensitivity_level: "INTERNAL",
          };
          const ref = f.research ? f : s.researchRefs[id];
          if (ref?.research) {
            // Research facts carry a reference; the full record is fetched when opened.
            const { records } = await researchCall("research_records", { records: [ref.research] });
            dialog("Research evidence · read only", records[0] ? researchDetail(records[0]) : '<p>This research record is not available to this workspace. Refresh and try again.</p>');
            return;
          }
          dialog(
            id ? "Fact detail & review" : "Add institutional fact",
            (id ? btn("history", "View fact history", id) : "") +
              field("key", "Fact key", f.fact_key) +
              field("name", "Display name", f.display_name) +
              area("value", "Value", f.value) +
              '<div class="two">' +
              select(
                "status",
                "Verification status",
                statuses,
                f.verification_status,
              ) +
              select("program", "Program", programs(), f.program_id) +
              "</div>" +
              '<div class="two">' +
              field("period_start", "Period start (" + PERIOD_HINT + ")", f.period_start || "") +
              field("period_end", "Period end", f.period_end || "") +
              "</div>" +
              field("period_label", "Period label (optional, like Fall 2024 cohort)", f.period_label || "") +
              select(
                "document",
                "Source document",
                docs(),
                f.source_document_id,
              ) +
              field("reference", "Source reference", f.source_reference) +
              field("locator", "Source locator", f.source_locator) +
              area("quote", "Exact source excerpt", f.source_quote) +
              '<div class="two">' +
              field("effective", "Effective date", f.effective_date, "date") +
              field("expiry", "Expiration date", f.expiration_date, "date") +
              "</div>" +
              field("review", "Review date", f.review_date, "date") +
              select(
                "sensitivity",
                "Sensitivity",
                ["PUBLIC", "INTERNAL", "RESTRICTED"],
                f.sensitivity_level,
              ) +
              check(
                "external",
                "Allowed for external use",
                f.external_use_allowed,
              ) +
              check("grant", "Allowed for grant use", f.grant_use_allowed) +
              check("internal", "Internal only", f.internal_only) +
              check(
                "required_review",
                "Application-specific review required",
                f.review_required,
              ) +
              area("language", "Language rule", f.language_rule) +
              area("notes", "Notes", f.notes) +
              (f.conflict_ids?.length
                ? check(
                    "resolve_conflict",
                    "I reviewed and resolved the conflicting evidence",
                    f.conflict_resolution?.resolved,
                  )
                : "") +
              (id
                ? '<p class="gf-note">History is retained on every save. Revision ' +
                  f.revision +
                  ". " +
                  esc(
                    f.conflict_ids?.length
                      ? "Conflicting evidence must be reconciled explicitly."
                      : "",
                  ) +
                  "</p>"
                : "") +
              (s.data.role !== "OWNER"
                ? '<p class="gf-note">Your changes will be proposed for executive approval.</p>'
                : ""),
            async (v) => {
              await mutate("save_fact", {
                id: id || null,
                revision: f.revision,
                brain_revision: s.data.brain.revision,
                fact: {
                  fact_key: v.get("key"),
                  display_name: v.get("name"),
                  value: v.get("value"),
                  verification_status: v.get("status"),
                  program_id: v.get("program") || null,
                  period_start: v.get("period_start"),
                  period_end: v.get("period_end"),
                  period_label: v.get("period_label"),
                  source_document_id: v.get("document") || null,
                  source_reference: v.get("reference"),
                  source_locator: v.get("locator"),
                  source_quote: v.get("quote"),
                  effective_date: v.get("effective") || null,
                  expiration_date: v.get("expiry") || null,
                  review_date: v.get("review") || null,
                  sensitivity_level: v.get("sensitivity"),
                  external_use_allowed: v.has("external"),
                  grant_use_allowed: v.has("grant"),
                  internal_only: v.has("internal"),
                  review_required: v.has("required_review"),
                  language_rule: v.get("language"),
                  notes: v.get("notes"),
                  resolve_conflict: v.has("resolve_conflict"),
                },
              });
            },
          );
        } else if (action === "decide-subject" || action === "name-history") {
          const r = s.data.fact_review;
          const g = action === "name-history" ? r?.legal_name : r?.conflicts.find((x) => x.subject === id);
          if (!g) { message("This decision is no longer needed. The facts may have changed; the page has the latest.", true); return; }
          const name = g.subject === "legal_name", h = r.name_history || {};
          const roles = (v) => (name ? [["FORMER", "A former name"]] : []).concat([["PROPOSED", "Proposed, not in effect yet"], ["WRONG", "Wrong or outdated"]]);
          const guess = (v) => (v.role === "FORMER" ? "FORMER" : v.role === "PROPOSED" ? "PROPOSED" : name ? "FORMER" : "WRONG");
          const current = g.suggested_current || g.values.find((v) => v.role === "CURRENT" && name && h.current_legal_name && v.value === h.current_legal_name)?.key || "";
          const key = (v) => String(v || "").toLowerCase().replace(/[.,;:'’"()]/g, "").replace(/\s+/g, " ").trim();
          dialog(
            name ? "Legal name: what is true now?" : g.label + ": which is right?",
            '<p>Choose the current ' + esc(lowerLabel(g.label)) + ', then say what each other value is. Nothing is deleted; replaced facts keep their history.</p>' +
              g.values.map((v) => '<fieldset class="gf-status-row"><legend>' + esc(v.value) + '</legend><label class="gf-check"><input type="radio" name="current" value="' + esc(v.key) + '"' + (v.key === current ? " checked" : "") + '>This is the current ' + esc(lowerLabel(g.label)) + "</label>" +
                select("role:" + v.key, "If not, it is", roles(v), guess(v)) +
                "<ul>" + v.facts.map((f) => '<li class="gf-meta">' + esc(f.display_name) + " · " + esc(statusWord(f)) + " · " + esc(factSource(f)) + (f.source_quote ? ": “" + esc(f.source_quote.slice(0, 220)) + "”" : "") + "</li>").join("") + "</ul></fieldset>").join("") +
              (name ? field("current_new", g.values.length ? "Or type the current legal name if it is not listed" : "Current legal name", "") +
                area("former_new", "Former legal names not listed above (one per line)", "") +
                '<div class="two">' + field("effective_date", "Date the current name took effect", h.effective_date || "", "date") +
                select("irs_accepted", "Has the IRS accepted the name change?", [["UNKNOWN", "Not sure"], ["YES", "Yes"], ["NO", "Not yet"]], h.irs_accepted || "UNKNOWN") + "</div>" +
                field("irs_accepted_date", "Date the IRS accepted it (optional)", h.irs_accepted_date || "", "date") +
                check("share_former", "Share former names in applications that ask for them", true) : "") +
              area("notes", "Notes (optional)", ""),
            async (v) => {
              const typed = name ? String(v.get("current_new") || "").trim() : "";
              const picked = g.values.find((x) => x.key === v.get("current"));
              const chosen = typed || picked?.value;
              if (!chosen) throw Error("Choose the current " + lowerLabel(g.label) + (name ? " or type it." : "."));
              const chosenKey = typed ? key(typed) : picked.key;
              const others = g.values.filter((x) => x.key !== chosenKey).map((x) => ({ value: x.value, role: v.get("role:" + x.key) }));
              if (name) for (const line of String(v.get("former_new") || "").split(/\n+/).map((x) => x.trim()).filter(Boolean))
                if (key(line) !== chosenKey && !others.some((o) => key(o.value) === key(line))) others.push({ value: line, role: "FORMER" });
              await mutate("resolve_fact_subject", {
                brain_revision: s.data.brain.revision, subject: g.subject, facts: g.values.flatMap((x) => x.facts.map((f) => ({ id: f.id, revision: f.revision }))),
                current: chosen, others, notes: v.get("notes"), share_former: name ? v.has("share_former") : undefined,
                name_change: name ? { effective_date: v.get("effective_date") || null, irs_accepted: v.get("irs_accepted"), irs_accepted_date: v.get("irs_accepted_date") || null } : undefined,
              });
              message(g.label + " saved. " + (name ? "The Portal Profile and drafts now use the current legal name, with former names where a form asks." : "The other values are kept in history."));
            },
          );
        } else if (action === "bulk-review") {
          const r = s.data.fact_review, facts = new Map(s.data.brain.facts.map((f) => [f.id, f]));
          const items = (r?.queue || []).filter((x) => !x.conflict && facts.has(x.id)).slice(0, 60);
          if (!items.length) { message("Nothing is waiting for a bulk decision. Facts in a decision card are decided there."); return; }
          const docs = new Map(s.data.brain.documents.map((d) => [d.id, d]));
          const sources = [...new Set(items.map((x) => facts.get(x.id).source_document_id).filter(Boolean))].map((id) => docs.get(id))
            .filter((d) => d && !d.external_use_allowed && d.sensitivity_level !== "RESTRICTED" && d.extraction_status === "COMPLETE" && d.status === "AVAILABLE");
          const decisionRows = [["approve", "Approve for grant writing"], ["planned", "Approve as a plan"], ["private", "Keep internal only"]];
          const modal = dialog(
            "Review in bulk",
            '<p>Check each fact against its source on the right, then approve the ones you can stand behind. Facts marked ✓ are ready pending your OK and are selected for you. Nothing is approved until you save.</p>' +
              '<div class="gf-bulk"><div class="gf-bulk-list">' +
              items.map((x) => {
                const f = facts.get(x.id), pre = x.suggestion?.decision === "approve";
                return '<div class="gf-bulk-row" data-fact="' + esc(f.id) + '"><label class="gf-check"><input type="checkbox" name="pick:' + esc(f.id) + '"' + (pre ? " checked" : "") + ">" + esc(f.display_name) + "</label>" +
                  "<p>" + esc(String(f.value || "").slice(0, 400)) + '</p><p class="gf-meta">' + esc(x.reason) + (x.suggestion ? " " + SUGGEST_MARK[x.suggestion.decision] + " " + esc(x.suggestion.label) : "") + "</p>" +
                  '<div class="gf-bulk-controls">' + select("decision:" + f.id, "Decision", decisionRows, x.suggestion?.decision || "approve") +
                  '<button type="button" class="btn btn-ghost btn-sm" data-source="' + esc(f.id) + '">Show source</button></div></div>';
              }).join("") +
              '</div><aside class="gf-bulk-source" aria-live="polite" aria-label="Source preview"><p class="gf-note">Choose Show source to see where a fact came from.</p></aside></div>' +
              (sources.length ? '<p><strong>Sources not yet approved for grant use</strong></p>' + sources.map((d) => check("approve_source:" + d.id, "I reviewed “" + d.title + "” and approve it for grant use. The file stays private.")).join("") : "") +
              (r.queue.length > items.length ? '<p class="gf-note">Showing ' + items.length + " of " + r.queue.length + " waiting facts. Facts in a decision card are decided there.</p>" : "") +
              check("reviewed", "I checked these facts against their sources."),
            async (v) => {
              const decisions = items.filter((x) => v.has("pick:" + x.id)).map((x) => ({ id: x.id, revision: facts.get(x.id).revision, decision: v.get("decision:" + x.id) }));
              if (!decisions.length) throw Error("Select at least one fact.");
              if (!v.has("reviewed")) throw Error("Confirm that you checked these facts against their sources.");
              // A source is approved only together with a fact from it that is being approved.
              const used = new Set(decisions.filter((d) => d.decision !== "private").map((d) => facts.get(d.id).source_document_id));
              await mutate("bulk_review", { brain_revision: s.data.brain.revision, decisions, approve_sources: sources.filter((d) => used.has(d.id) && v.has("approve_source:" + d.id)).map((d) => d.id), reviewed: true });
              const n = decisions.length;
              message("Saved " + n + " decision" + (n === 1 ? "" : "s") + ". The readiness labels show anything that still needs attention.");
            },
          );
          modal.classList.add("gf-dialog-wide");
          const pane = modal.querySelector(".gf-bulk-source");
          const show = async (factId) => {
            const f = facts.get(factId);
            modal.querySelectorAll(".gf-bulk-row").forEach((row) => row.classList.toggle("is-current", row.dataset.fact === factId));
            const head = "<h4>" + esc(f.display_name) + '</h4><p class="gf-meta">' + esc([docs.get(f.source_document_id)?.title || f.source_reference || "No source", f.source_locator].filter(Boolean).join(" · ")) + "</p>";
            pane.innerHTML = head + (f.source_quote ? "<blockquote>" + esc(f.source_quote) + "</blockquote>" : '<p class="gf-note">No exact excerpt is attached to this fact.</p>');
            if (!f.source_document_id) return;
            try {
              s.sourceCache = s.sourceCache || {};
              const doc = s.sourceCache[f.source_document_id] || (s.sourceCache[f.source_document_id] = await api("document", { id: f.source_document_id }));
              const block = (doc.blocks || []).find((b) => b.locator === f.source_locator) || (doc.blocks || []).find((b) => f.source_quote && b.text.includes(f.source_quote));
              if (!block || !pane.isConnected) return;
              const text = block.text, at = f.source_quote ? text.indexOf(f.source_quote) : -1;
              const start = Math.max(0, (at < 0 ? 0 : at) - 600), end = Math.min(text.length, (at < 0 ? 0 : at + f.source_quote.length) + 600);
              const body = at < 0 ? esc(text.slice(start, end)) : esc(text.slice(start, at)) + "<mark>" + esc(f.source_quote) + "</mark>" + esc(text.slice(at + f.source_quote.length, end));
              pane.innerHTML = head + '<p class="gf-meta">The excerpt in its place in the document:</p><div class="gf-bulk-text">' + (start ? "… " : "") + body + (end < text.length ? " …" : "") + "</div>";
            } catch (e) {
              pane.insertAdjacentHTML("beforeend", '<p class="gf-note">The full document could not be opened here: ' + esc(e.message) + "</p>");
            }
          };
          modal.querySelectorAll("[data-source]").forEach((b) => (b.onclick = () => show(b.dataset.source)));
          show(items[0].id);
        } else if (action === "program-status") {
          const c = s.data.program_check;
          if (!c?.programs?.length) { message("Add a program first. Then OA can ask which ones run today."); return; }
          dialog(
            "Program status",
            '<p>Which of these programs run today, and which ran in the past with results? Drafts describe a planned program only as a plan, a pilot as a pilot, and a completed program as track record, in the past tense.</p>' +
              c.programs.map((p) => '<fieldset class="gf-status-row"><legend>' + esc(p.name) + "</legend>" + select("status:" + p.id, "Status", programStatusOptions, p.status) + '<p class="gf-meta">' + esc(resultsLine(p)) + (p.confirmed ? "" : " · not checked yet") + "</p></fieldset>").join("") +
              (c.unlinked_results ? '<p class="gf-note">' + c.unlinked_results + " result" + (c.unlinked_results === 1 ? " is" : "s are") + " not linked to a program yet. After saving, use Link results so OA knows which program produced each one and when.</p>" : ""),
            async (v) => {
              await mutate("confirm_program_statuses", { brain_revision: s.data.brain.revision, programs: c.programs.map((p) => ({ id: p.id, revision: p.revision, status: v.get("status:" + p.id) })) });
              try { localStorage.removeItem("gf-program-check:" + s.orgId); } catch {}
              message("Program status saved." + (s.data.program_check?.unlinked_results ? " Next, link results to the programs that produced them: Programs, then Link results to programs." : ""));
            },
          );
        } else if (action === "program-status-later") {
          try { localStorage.setItem("gf-program-check:" + s.orgId, "later"); } catch {}
          render();
          message("OK. You can check program status any time from the Programs tab.");
        } else if (action === "link-results") {
          const ids = new Set(s.data.program_check?.result_ids || []);
          const facts = s.data.brain.facts.filter((f) => ids.has(f.id)).sort((a, b) => (a.program_id ? 1 : 0) - (b.program_id ? 1 : 0) || (periodText(a) ? 1 : 0) - (periodText(b) ? 1 : 0) || String(a.display_name).localeCompare(String(b.display_name)));
          if (!facts.length) { message("No results to link yet. OA finds results in the documents you read into Truth Review."); return; }
          const shown = facts.slice(0, 80);
          const choices = [["", "Not linked to a program"], ...s.data.brain.programs.map((p) => [p.id, p.name + " (" + programStatus(p.status) + ")"])];
          dialog(
            "Link results to programs and periods",
            '<p>For each result, choose the program that produced it and the period it covers. Approval, wording and sources stay as they are.</p><p class="gf-note">A period can be a year, a month or a date: ' + PERIOD_HINT + '. Add a label such as “Fall 2024 cohort” if that is how you describe it.</p>' +
              shown.map((f) => '<fieldset class="gf-link-row"><legend>' + esc(f.display_name) + "</legend><p>" + esc(String(f.value || "").slice(0, 280)) + '</p><p class="gf-meta">' + esc(label(f.verification_status)) + " · " + esc(f.source_reference || "No source") + "</p>" +
                select("program:" + f.id, "Program", choices, f.program_id || "") + '<div class="two">' + field("start:" + f.id, "Period start", f.period_start || "") + field("end:" + f.id, "Period end", f.period_end || "") + "</div>" +
                field("label:" + f.id, "Period label (optional)", f.period_label || "") + "</fieldset>").join("") +
              (facts.length > shown.length ? '<p class="gf-note">Showing the first ' + shown.length + " of " + facts.length + ". Save, then open this again for the rest.</p>" : ""),
            async (v) => {
              const same = (a, b) => String(a || "") === String(b || "");
              const links = shown
                .map((f) => ({ f, l: { id: f.id, revision: f.revision, program_id: v.get("program:" + f.id) || null, period_start: v.get("start:" + f.id).trim(), period_end: v.get("end:" + f.id).trim(), period_label: v.get("label:" + f.id).trim() } }))
                .filter(({ f, l }) => !same(l.program_id, f.program_id) || !same(l.period_start, f.period_start) || !same(l.period_end, f.period_end) || !same(l.period_label, f.period_label))
                .map(({ l }) => l);
              if (!links.length) return;
              await mutate("link_results", { brain_revision: s.data.brain.revision, links });
              message("Linked " + links.length + " result" + (links.length === 1 ? "" : "s") + ". Drafts now attribute each one to its program and period.");
            },
          );
        } else if (action === "program") {
          const p = s.data.brain.programs.find((p) => p.id === id) || {};
          dialog(
            "Program record",
            field("name", "Name", p.name) +
              area("description", "Description", p.description) +
              select(
                "status",
                "Operating status",
                programStatusOptions,
                p.status || "PLANNING",
              ) +
              field(
                "start",
                "Projected start (retain known precision)",
                p.projected_start_date,
              ) +
              field("geo", "Geography", p.primary_geography) +
              field(
                "population",
                "Target population",
                p.target_population_summary,
              ) +
              field(
                "tags",
                "Matching terms (comma separated)",
                (p.tags || []).join(", "),
              ) +
              select(
                "parent",
                "Parent program",
                programs().filter((x) => x[0] !== id),
                p.parent_program_id,
              ),
            s.data.role === "OWNER"
              ? async (f) => {
                  await mutate("save_program", {
                    id: id || null,
                    revision: p.revision,
                    brain_revision: s.data.brain.revision,
                    program: {
                      name: f.get("name"),
                      public_name: f.get("name"),
                      description: f.get("description"),
                      status: f.get("status"),
                      projected_start_date: f.get("start"),
                      primary_geography: f.get("geo"),
                      target_population_summary: f.get("population"),
                      tags: f
                        .get("tags")
                        .split(",")
                        .map((x) => x.trim())
                        .filter(Boolean),
                      parent_program_id: f.get("parent") || null,
                    },
                  });
                }
              : null,
          );
        } else if (action === "upload")
          dialog(
            "Upload a private document",
            field("title", "Document title") +
              select("type", "Document type", s.data.document_types, "OTHER") +
              '<label>File (PDF, DOCX or UTF-8 text; maximum 3 MB)<input type="file" name="file" accept=".pdf,.docx,.txt" required></label><p class="gf-note">The original is retained even if text extraction fails. Uploading a file does not approve its facts.</p>',
            async (f) => {
              const file = f.get("file");
              if (file.size > 3145728) throw Error("File exceeds 3 MB.");
              const bytes = new Uint8Array(await file.arrayBuffer());
              let binary = "";
              for (let i = 0; i < bytes.length; i += 8192)
                binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
              const r = await mutate("upload_document", {
                filename: file.name,
                title: f.get("title") || file.name,
                document_type: f.get("type"),
                base64: btoa(binary),
              });
              s.tab = 'vault'; s.app = null; s.query = ''; render();
              message(
                r.extraction_status === "FAILED"
                  ? "Original saved. Extraction failed: " + r.extraction_error
                  : "Original saved and text ready. Next, choose Read & suggest facts beside this document.",
                r.extraction_status === "FAILED",
              );
            },
          );
        else if (action === "document") {
          const d = await api("document", { id });
          const modal = dialog(
            d.title,
            '<div class="gf-toolbar">' +
              (d.storage_path
                ? btn("download-document", "Download original", id) +
                  btn("propose-facts", "Read & suggest facts", id) +
                  btn("retry-extraction", "Retry text extraction", id)
                : "") +
              "</div>" +
              pill(d.status) +
              " " +
              pill(d.extraction_status) +
              (d.extraction_error
                ? '<p class="error">' + esc(d.extraction_error) + "</p>"
                : "") +
              field("title", "Title", d.title) +
              select(
                "type",
                "Document type",
                s.data.document_types,
                d.document_type,
              ) +
              select(
                "status",
                "Availability",
                [
                  "AVAILABLE",
                  "MISSING",
                  "EXPIRED",
                  "NEEDS_UPDATE",
                  "NOT_APPLICABLE",
                  "EXPECTED_DOCUMENT",
                ],
                d.status,
              ) +
              field("date", "Document date", d.document_date) +
              field("expiry", "Expiration", d.expiration_date, "date") +
              select(
                "sensitivity",
                "Sensitivity",
                ["PUBLIC", "INTERNAL", "RESTRICTED"],
                d.sensitivity_level,
              ) +
              check(
                "external",
                "Approved for external use / attachment",
                d.external_use_allowed,
              ) +
              area("notes", "Notes", d.notes) +
              "<details><summary>Extracted source text</summary>" +
              (d.blocks || [])
                .map(
                  (b) =>
                    '<p class="gf-source"><strong>' +
                    esc(b.locator) +
                    "</strong><br>" +
                    esc(b.text) +
                    "</p>",
                )
                .join("") +
              "</details>",
            s.data.role === "OWNER"
              ? async (f) => {
                  await mutate("save_document", {
                    id,
                    revision: d.revision,
                    document: {
                      title: f.get("title"),
                      document_type: f.get("type"),
                      status: f.get("status"),
                      document_date: f.get("date"),
                      expiration_date: f.get("expiry") || null,
                      sensitivity_level: f.get("sensitivity"),
                      external_use_allowed: f.has("external"),
                      notes: f.get("notes"),
                    },
                  });
                }
              : null,
          );
          modal.querySelectorAll("[data-action]").forEach(
            (b) =>
              (b.onclick = async () => {
                try {
                  b.disabled = true;
                  if (b.dataset.action === "download-document")
                    download(await api("download_document", { id }));
                  else if (b.dataset.action === 'propose-facts') {
                    modal.close();
                    await perform('prepare-document', id);
                  }
                  else {
                    const result = await api(
                      "retry_extraction",
                      { id, revision: d.revision },
                    );
                    modal.close();
                    await refresh();
                    message(
                      result.extraction_status === 'COMPLETE' ? 'Text is ready. Next, choose Read & suggest facts.' : 'The original is saved, but text could not be read: ' + result.extraction_error,
                      result.extraction_status !== 'COMPLETE',
                    );
                  }
                } catch (e) {
                  const n = modal.querySelector("[role=alert]");
                  n.hidden = false;
                  n.textContent = e.message;
                } finally {
                  b.disabled = false;
                }
              }),
          );
        } else if (action === "remove-question") {
          const q = s.app.questions.find((q) => q.id === id);
          dialog(
            "Remove extracted question",
            "<p>Remove this question only after checking the original application. Its current answer will also be removed. The original document and edit history remain available.</p><p><strong>" +
              esc(q.question_text) +
              "</strong></p>" +
              check(
                "reviewed",
                "I checked the original and this field should be removed",
              ),
            async (f) => {
              if (!f.has("reviewed"))
                throw Error(
                  "Check the original application before removing this field.",
                );
              await mutate("save_questions", {
                questions: s.app.questions.filter((q) => q.id !== id),
              });
              delete s.unsaved[id];
            },
          );
        } else if (action === "question") {
          const q = s.app.questions.find((q) => q.id === id) || {
            question_type: "NARRATIVE",
            limit_type: "NONE",
            required: true,
          };
          dialog(
            "Application question",
            field("number", "Question number", q.question_number) +
              field("section", "Section", q.section) +
              area("text", "Exact question", q.question_text) +
              select("type", "Field type", questionTypes, q.question_type) +
              select("limit", "Limit type", limitTypes, q.limit_type) +
              field("max", "Limit value", q.limit_value, "number") +
              check("required", "Required when applicable", q.required) +
              area("condition", "Conditional trigger (exact source wording)", q.conditional_trigger) +
              area("choices", "Original choices (one per line)",(q.options||[]).join("\n")) +
              field("locator", "Source locator", q.source_locator) +
              area("quote", "Exact source quote", q.source_quote) +
              field(
                "category",
                "Question category / retrieval terms",
                q.question_category,
              ),
            async (f) => {
              const next = {
                ...q,
                id: id || crypto.randomUUID(),
                question_number: f.get("number"),
                section: f.get("section"),
                question_text: f.get("text"),
                question_type: f.get("type"),
                limit_type: f.get("limit"),
                limit_value: f.get("max") ? Number(f.get("max")) : null,
                required: f.has("required"),
                conditional_trigger:f.get("condition")||null,options:f.get("choices").split("\n").map(x=>x.trim()).filter(Boolean),
                source_locator: f.get("locator"),
                source_quote: f.get("quote"),
                question_category: f.get("category"),
              };
              await mutate("save_questions", {
                questions: id
                  ? s.app.questions.map((q) => (q.id === id ? next : q))
                  : s.app.questions.concat(next),
              });
            },
          );
        } else if (action === "application-details") {
          const a = s.app.content;
          dialog(
            "Application details & strategy",
            field("funder", "Funder", a.funder_name) +
              field("funder_ein", "Funder EIN (optional; finds its IRS giving history)", a.funder_ein) +
              field("title", "Grant name", a.grant_program_name) +
              field("cycle", "Application cycle", a.application_cycle) +
              field(
                "deadline",
                "Deadline as stated (include time zone)",
                a.deadline,
              ) +
              field("amount", "Request amount", a.request_amount, "number") +
              '<label>Additional RFP, worksheet or portal documents (up to four)<select name="funder_sources" multiple>'+s.data.brain.documents.filter(d=>d.id!==a.source_document_id&&d.status==='AVAILABLE'&&d.extraction_status==='COMPLETE'&&d.sensitivity_level!=='RESTRICTED'&&!d.internal_only&&(d.document_type==='GRANT_APPLICATION'||d.external_use_allowed)).map(d=>'<option value="'+esc(d.id)+'"'+((a.additional_source_document_ids||[]).includes(d.id)?' selected':'')+'>'+esc(d.title)+'</option>').join('')+'</select></label>' +
              area('funding_purpose','What this grant funds (from the source)',a.funding_purpose) +
              area('funder_priorities','Funder priorities (from the source)',a.funder_priorities) +
              area('rubric_or_scoring','Reviewer criteria or scoring rubric',a.rubric_or_scoring) +
              area('allowable_costs','Allowed costs (one source-stated rule per line)',(a.allowable_costs||[]).join('\n')) +
              area('prohibited_costs','Excluded costs (one source-stated rule per line)',(a.prohibited_costs||[]).join('\n')) +
              field('grant_period','Grant period as stated',a.grant_period) +
              area('match_requirement','Matching funds requirement as stated',a.match_requirement) +
              select(
                "program",
                "Primary program",
                programs(),
                a.primary_program_id,
              ) +
              '<label>Supporting programs (optional)<select name="secondary" multiple>' +
              options(
                s.data.brain.programs.map((p) => [p.id, p.name]),
                null,
              ).replace(/<option value="([^"]+)"/g, (match, id) =>
                (a.secondary_program_ids || []).includes(id)
                  ? match + " selected"
                  : match,
              ) +
              "</select></label>" +
              [
                "primary_case",
                "funder_priorities",
                "alignment_points",
                "themes_to_emphasize",
                "themes_to_deemphasize",
                "likely_funding_use",
                "evidence_gaps",
                "evidence_chain",
                "budget_consistency",
              ]
                .map((k) => area(k, label(k), a.strategy?.[k]))
                .join("") +
              check(
                "approve",
                "I have reviewed this strategy",
                a.strategy?.approved,
              ),
            async (f) => {
              const strategy = {};
              for (const k of [
                "primary_case",
                "funder_priorities",
                "alignment_points",
                "themes_to_emphasize",
                "themes_to_deemphasize",
                "likely_funding_use",
                "evidence_gaps",
                "evidence_chain",
                "budget_consistency",
              ])
                strategy[k] = f.get(k);
              await mutate("save_application", {
                application: {
                  funder_name: f.get("funder"),
                  funder_ein: f.get("funder_ein") || null,
                  grant_program_name: f.get("title"),
                  application_cycle: f.get("cycle"),
                  deadline: f.get("deadline"),
                  request_amount: f.get("amount")
                    ? Number(f.get("amount"))
                    : null,
                  primary_program_id: f.get("program") || null,
                  secondary_program_ids: f.getAll("secondary"),
                  additional_source_document_ids:f.getAll("funder_sources"),
                  funding_purpose:f.get("funding_purpose"),funder_priorities:f.get("funder_priorities"),rubric_or_scoring:f.get("rubric_or_scoring"),grant_period:f.get("grant_period"),match_requirement:f.get("match_requirement"),
                  allowable_costs:String(f.get("allowable_costs")||"").split(/\n/).map(v=>v.trim()).filter(Boolean),
                  prohibited_costs:String(f.get("prohibited_costs")||"").split(/\n/).map(v=>v.trim()).filter(Boolean),
                  strategy,
                  strategy_approved: f.has("approve"),
                },
              });
            },
          );
        } else if(action==='preview-reconciliation'||action==='parse'){
          await mutate(action==='parse'?'parse':'preview_reconciliation');showReconciliation();
        }else if(action==='reconciliation')showReconciliation();
        else if(action==='project-model')showProjectModel();
        else if(action==='guide-review')showGuideReview(id);
        else if(action==='ai-conditions')showAIConditions();
        else if(action==='reviewer-register')showReviewerRegister();
        else if(action==='proposal-review')showProposalReview();
        else if(action==='condition-field'||action==='condition-attachment'){
          dialog('Review conditional requirement',select('applies','Does the exact source condition apply?',[['','Choose'],['yes','Yes'],['no','No']],'')+area('reason','Source-based explanation'),async f=>{if(!f.get('applies'))throw Error('Choose an applicability decision.');await mutate('review_condition',{kind:action==='condition-field'?'field':'attachment',id,applies:f.get('applies')==='yes',reason:f.get('reason')});});
        }else if(action==='draft'){
          const has=s.app.answers.some(a=>a.question_id===id&&a.draft_text);
          if(has)dialog('Replace this answer?','<p>The previous answer remains in edit history.</p>',async()=>mutate('draft',{question_id:id,replace_confirmed:true}));
          else await mutate('draft',{question_id:id});
        } else if (action === "save-answer") {
          const text = main.querySelector(
            '[data-answer-text="' + id + '"]',
          ).value;
          const a = s.app.answers.find((a) => a.question_id === id);
          const facts = s.data.brain.facts.filter(allowed);
          const picker = dialog(
            "Evidence for this answer",
            '<p>Select the facts that support this answer. A separate claim audit checks whether they support what it actually says.</p><div class="gf-evidence">' +
              facts
                .map(
                  (f) =>
                    '<label class="gf-check"><input type="checkbox" name="evidence" value="' +
                    f.id +
                    '" ' +
                    (a?.evidence_ids?.includes(f.id) ? "checked" : "") +
                    "><span><strong>" +
                    esc(f.display_name) +
                    "</strong><br>" +
                    esc(f.value) +
                    "</span></label>",
                )
                .join("") +
              "</div>" +
              researchPicker((a?.evidence_ids || []).filter((e) => !facts.some((f) => f.id === e))) +
              check(
                "layout",
                "I checked page / ambiguous character limits in the funder format",
                a?.layout_reviewed,
              ) + check("human_authored","This is a complete new human-authored replacement, not an edit of an AI draft") + area("authorship_note","How this replacement was authored (required when checked)"),
            async (f) => {
              await mutate("save_answer", {
                question_id: id,
                text,
                evidence_ids: f.getAll("evidence"),
                layout_reviewed: f.has("layout"),
                human_authored_replacement:f.has("human_authored"),authorship_note:f.get("authorship_note"),
              });
              delete s.unsaved[id];
            },
          );
          wireResearchPicker(picker);
        } else if (action === "audit")
          await mutate("audit_answer", { question_id: id });
        else if (action === "approve-answer")
          dialog(
            "Review this answer",
            area(
              "note",
              "Executive commitment review (required for budget, certification or signature fields)",
            ) + check("layout", "Page / ambiguous character limits checked"),
            async (f) => {
              await mutate("approve_answer", {
                question_id: id,
                commitment_note: f.get("note"),
                layout_reviewed: f.has("layout"),
              });
            },
          );
        else if(action==='confirm-parser'){
          dialog('Confirm full application requirements','<p>Compare the original portal, application, RFP and supplemental instructions. Captured text alone does not establish completeness.</p>'+['fields','conditions','types_choices','limits','eligibility','deadlines_cycle','criteria','attachments'].map(k=>check('category',label(k)+' checked against the complete source',false).replace('name="category"','name="category" value="'+k+'"')).join('')+check('portal','All portal fields and instructions are supplied')+area('note','Cycle, source conflicts and completeness findings'),async f=>mutate('confirm_parser',{portal_complete:f.has('portal'),reviewed_categories:f.getAll('category'),note:f.get('note')}));
        }
        else if (action === "strategy") {
          const r = await api("strategy", { application_id: s.app.id, revision: s.app.revision });
          s.strategyJob = r.job;
          // OA may have suggested the program and recorded the funder's AI rules.
          if (r.app) await refresh();
          else render();
          if (["QUEUED", "RUNNING"].includes(r.job?.status)) {
            message(r.created ? "Strategy generation started. This usually takes a minute or two." : "Strategy generation is already running for this application.");
            watchStrategy();
          } else if (r.job?.status === "COMPLETED") watchStrategy();
          else if (r.job?.status === "FAILED") message(r.job.error || "Strategy generation failed. Nothing was saved.", true);
        }
        else if (action === "refresh-inputs") await mutate("refresh_inputs");
        else if (action === "resolve-input") {
          const i = s.app.content.inputs.find((i) => i.id === id);
          dialog(
            "Provide missing information",
            "<p>" +
              esc(i.prompt) +
              "</p>" +
              area("value", "Your response", i.response) +
              select("document", "Supporting document (optional)", docs(), "") +
              area("notes", "Source / qualification notes") +
              check(
                "brain",
                "Save for reuse in Organization Brain (otherwise this application only)",
              ) +
              (s.data.role === "OWNER"
                ? check(
                    "approve",
                    "I approve this information for this grant",
                  ) +
                  check(
                    "commitment",
                    "I have authority to confirm this institutional commitment",
                  )
                : ""),
            async (f) => {
              await mutate("resolve_input", {
                input_id: id,
                value: f.get("value"),
                source_document_id: f.get("document") || null,
                notes: f.get("notes"),
                save_to_brain: f.has("brain"),
                approve: f.has("approve"),
                commitment_verified: f.has("commitment"),
              });
            },
          );
        } else if(action==='eligibility-edit'){
          const rules=[...(s.app.content.eligibility||[]),{}];dialog('Eligibility requirements & source corrections','<p>Use actual funder rules. Hard failures require an explicit source/evidence correction. Strategic match is separate.</p>'+rules.map((r,i)=>'<details class="gf-card" open><summary>'+esc(r.rule||'Add a rule (leave blank to skip)')+'</summary>'+area('rule'+i,'Exact requirement',r.rule)+field('key'+i,'Approved fact key (or CURRENT_DATE)',r.fact_key)+select('operator'+i,'Comparison',['REVIEW','EXACT','IN','GTE','LTE','DATE_BEFORE','DATE_AFTER'],r.operator||'REVIEW')+field('expected'+i,'Expected value (IN choices separated by |)',Array.isArray(r.expected_value)?r.expected_value.join('|'):r.expected_value)+check('commitment'+i,'Requires authorized institutional commitment',r.commitment)+field('conditionkey'+i,'Conditional trigger fact key',r.condition?.fact_key)+field('conditionvalue'+i,'Conditional trigger expected value',r.condition?.expected_value)+field('locator'+i,'Source locator',r.source_locator)+area('quote'+i,'Exact source quote',r.source_quote)+area('correction'+i,'Explain changes to a previous requirement',r.correction_note)+'</details>').join(''),async f=>mutate('save_eligibility',{eligibility:rules.map((r,i)=>({...r,id:r.id||crypto.randomUUID(),rule:f.get('rule'+i),fact_key:f.get('key'+i)||null,operator:f.get('operator'+i),expected_value:f.get('operator'+i)==='IN'?f.get('expected'+i).split('|').filter(Boolean):f.get('expected'+i)||null,commitment:f.has('commitment'+i),condition:f.get('conditionkey'+i)?{fact_key:f.get('conditionkey'+i),expected_value:f.get('conditionvalue'+i)}:null,source_locator:f.get('locator'+i),source_quote:f.get('quote'+i),correction_note:f.get('correction'+i)})).filter(r=>r.rule.trim())}));
        }
        else if (action === "eligibility-review") {
          const review = dialog(
            "Executive eligibility review",
            select("outcome","Eligibility decision",["UNRESOLVED","PASS","FAIL"],"UNRESOLVED")+area("note", "Evidence-based eligibility finding; correct mistaken rules explicitly, never override a hard failure") +
              '<div class="gf-evidence">' +
              s.data.brain.facts
                .filter(allowed)
                .map(
                  (f) =>
                    '<label class="gf-check"><input type="checkbox" name="evidence" value="' +
                    f.id +
                    '">' +
                    esc(f.display_name + " — " + f.value) +
                    "</label>",
                )
                .join("") +
              "</div>" +
              researchPicker([]),
            async (f) => {
              await mutate("review_eligibility", {
                rule_id: id,
                outcome:f.get("outcome"),
                note: f.get("note"),
                evidence_ids: f.getAll("evidence"),
              });
            },
          );
          wireResearchPicker(review);
        }
        else if (action === "attachments-edit") {
          const attachments = s.app.content.attachments || [];
          dialog(
            "Attachment checklist",
            attachments
              .map(
                (a, i) =>
                  '<div class="gf-card">' +
                  field("title" + i, "Requirement", a.title) +
                  select("doc" + i, "Vault document", docs(), a.document_id) +
                  select(
                    "status" + i,
                    "Status",
                    ["MISSING", "AVAILABLE", "NOT_APPLICABLE"],
                    a.status,
                  ) +
                  check("required" + i, "Required", a.required !== false) +
                  check(
                    "reviewed" + i,
                    "I checked this document/version",
                    a.reviewed,
                  ) +
                  field('condition'+i,'Exact conditional trigger',a.conditional_trigger)+
                  field('link'+i,'Public external link',a.external_link)+
                  check('upload'+i,'Funder requires upload',a.upload_required)+check('linkrequired'+i,'Funder requires accessible link',a.link_required)+
                  field('formats'+i,'Allowed file formats (comma separated)',(a.allowed_formats||[]).join(','))+
                  field('maxbytes'+i,'Funder maximum bytes',a.max_bytes,'number')+field('maxduration'+i,'Funder maximum video seconds',a.max_duration_seconds,'number')+field('maxpages'+i,'Funder maximum pages',a.max_pages,'number')+
                  check('formatconfirmed'+i,'I checked final format against portal rules',a.validation_review?.format_confirmed)+check('externalconfirmed'+i,'I checked permissions and confidentiality for funder use',a.validation_review?.external_use_confirmed)+check('accessconfirmed'+i,'I checked link accessibility from the funder perspective',a.validation_review?.accessibility_confirmed)+
                  field('pages'+i,'Final rendered / inspected page count',a.validation_review?.page_count,'number')+field('duration'+i,'Final inspected video duration (seconds)',a.validation_review?.duration_seconds,'number')+field('bytes'+i,'Final file size (bytes)',a.validation_review?.size_bytes,'number')+
                  field("reason" + i, "Not-applicable explanation", a.reason) +
                  "</div>",
              )
              .join("") +
              field("new", "Add an attachment requirement (optional)"),
            async (f) => {
              const rows = attachments.map((a, i) => ({
                ...a,
                title: f.get("title" + i),
                document_id: f.get("doc" + i) || null,
                status: f.get("status" + i),
                required: f.has("required" + i),
                reviewed: f.has("reviewed" + i),
                reason: f.get("reason" + i),conditional_trigger:f.get('condition'+i)||null,external_link:f.get('link'+i)||null,upload_required:f.has('upload'+i),link_required:f.has('linkrequired'+i),allowed_formats:f.get('formats'+i).split(',').map(x=>x.trim()).filter(Boolean),max_bytes:f.get('maxbytes'+i)||null,max_duration_seconds:f.get('maxduration'+i)||null,max_pages:f.get('maxpages'+i)||null,
                validation_review:{format_confirmed:f.has('formatconfirmed'+i),external_use_confirmed:f.has('externalconfirmed'+i),accessibility_confirmed:f.has('accessconfirmed'+i),page_count:f.get('pages'+i)||null,duration_seconds:f.get('duration'+i)||null,size_bytes:f.get('bytes'+i)||null},
              }));
              if (f.get("new").trim())
                rows.push({
                  id: crypto.randomUUID(),
                  title: f.get("new"),
                  required: true,
                  status: "MISSING",
                  reviewed: false,
                });
              await mutate("save_attachments", { attachments: rows });
            },
          );
        } else if (action === "qa") await mutate("qa");
        else if (action === "approve-application")
          dialog(
            "Final executive approval",
            "<p>Confirm the complete application, evidence, budget, institutional statements and attachments. QA must pass before this approval is saved.</p>" +
              area("note", "Final review note"),
            async (f) => {
              await mutate("approve_application", {
                review_note: f.get("note"),
              });
            },
          );
        else if (action === "submit")
          dialog(
            "Record a completed submission",
            "<p>Use this after you have submitted through the funder’s process. This creates a permanent snapshot and locks the application.</p>" +
              area("confirmation", "Submission confirmation / receipt details"),
            async (f) => {
              await mutate("record_submission", {
                confirmation: f.get("confirmation"),
              });
            },
          );
        else if (action.startsWith("export-") || action === "snapshot")
          download(
            await api("export", {
              application_id: s.app.id,
              format:
                action === "snapshot" ? "zip" : action.replace("export-", ""),
              snapshot_id: action === "snapshot" ? id : null,
            }),
          );
        else if (action === "history") {
          const h = await api("history", { id, kind: "application" });
          dialog(
            "Record edit history",
            h
              .map(
                (r) =>
                  "<details><summary>" +
                  esc(r.created_at) +
                  " · " +
                  esc(label(r.event_type)) +
                  " · Revision " +
                  r.revision +
                  "</summary>" +
                  (r.content
                    ? '<pre class="gf-pre">' +
                      esc(JSON.stringify(r.content, null, 2)) +
                      "</pre>"
                    : "<p>Detailed history requires executive access.</p>") +
                  "</details>",
              )
              .join(""),
            null,
          );
        }
      } catch (e) {
        message(e.message, true);
      } finally {
        s.busy = false;
        if (button?.isConnected) button.disabled = false;
        const focus=button?.dataset?.focus;
        if(focus)document.querySelector('#gf-dialog [name="'+focus+'"]')?.focus();
      }
    }
    function startApplication() {
      const d=dialog('New application','<p>How would you like to start?</p><div class="gf-entry-choices"><section class="gf-card"><h3>From Capture Pipeline</h3><p>Use a grant your organization already tracks. See its stage, check its source, or reopen its saved application.</p>'+btn('choose-capture','From Capture Pipeline','',true)+'</section><section class="gf-card"><h3>Grant not in pipeline</h3><p>Name a grant you found elsewhere. Upload, paste or link its application now, or add the source later.</p>'+btn('choose-standalone','Start a standalone grant')+'</section></div><p class="gf-note">Choosing a starting path does not draft answers or use your AI allowance.</p>',null);
      d.querySelector('[data-action="choose-capture"]').onclick=()=>{d.close();perform('pipeline-picker');};
      d.querySelector('[data-action="choose-standalone"]').onclick=()=>{d.close();perform('standalone-new');};
    }
    function standaloneApplication() {
      const request=crypto.randomUUID();let uploadedSource=null;
      const d=dialog('Start a standalone grant','<p>This grant will not be linked to Capture Pipeline. You can save its name now and add the complete application later.</p>'+field('funder','Funder name (if known)')+field('title','Grant / application name')+select('source_kind','Application source',[['later','Add the application later'],['link','Official program / application link'],['upload','Upload a new application file'],['saved','Use an application in Document Vault'],['paste','Paste the complete application']],'later')+'<div data-source-kind="link">'+field('url','Official application / specific program link','','url')+field('cycle','Application cycle (leave blank if unknown)')+check('source_reviewed','I checked that this link belongs to the intended grant program and cycle.')+'</div><div data-source-kind="upload"><label>Application file (PDF, DOCX or text; maximum 3 MB)<input type="file" name="file" accept=".pdf,.docx,.txt"></label></div><div data-source-kind="saved">'+select('source','Saved application',[['','Select an application document'],...s.data.brain.documents.filter(d=>d.document_type==='GRANT_APPLICATION'&&d.extraction_status==='COMPLETE'&&d.sensitivity_level!=='RESTRICTED'&&!d.internal_only).map(d=>[d.id,d.title])],'')+'</div><div data-source-kind="paste">'+area('text','Complete application questions, instructions and attachments')+'</div><p class="gf-note" data-source-help>No questions or answers will be invented. Your workspace will ask you to add the actual application before drafting.</p>'+btn('entry-back','Back to starting choices'),async f=>{
        const title=String(f.get('title')||'').trim();if(!title)throw Error('Enter a grant / application name.');
        const kind=f.get('source_kind'),payload={creation_request_id:request,funder_name:f.get('funder'),grant_program_name:title};
        if(kind==='upload'){
          const file=f.get('file');if(!file?.size)throw Error('Choose an application file, or select Add the application later.');
          if(!uploadedSource){uploadedSource=await api('upload_document',{...await filePayload(file),title,document_type:'GRANT_APPLICATION'});}
          if(uploadedSource.extraction_status!=='COMPLETE')throw Error('Original saved in Document Vault, but it cannot yet be read. Retry reading it there or choose Add the application later.');
          payload.source_document_id=uploadedSource.id;
        }else if(kind==='saved'){payload.source_document_id=f.get('source');if(!payload.source_document_id)throw Error('Select an application document.');}
        else if(kind==='paste'){payload.text=f.get('text');if(!payload.text?.trim())throw Error('Paste the complete application, or select Add the application later.');}
        else if(kind==='link'){payload.url=f.get('url');payload.source_reviewed=f.has('source_reviewed');payload.application_cycle=f.get('cycle');if(!payload.url)throw Error('Enter the official application link.');}
        try{
          s.app=await api('new_application',payload);s.strategyJob=null;s.strategyWatch++;s.tab='applications';s.appTab='questions';s.unsaved={};await refresh();
        }catch(e){if(e.responseLost)e.message='The response was interrupted. Your workspace may already be saved. Retry here to reopen it safely, or close and check Applications before starting again.';throw e;}
        message(s.app.questions.length?'Application saved. Compare its questions with the complete original before drafting.':'Workspace saved. Add the complete application using Application source.');
      });
      d.querySelector('[name="title"]').required=true;
      const choose=d.querySelector('[name="source_kind"]');
      const update=()=>{d.querySelectorAll('[data-source-kind]').forEach(p=>{p.hidden=p.dataset.sourceKind!==choose.value;p.querySelectorAll('input,select,textarea').forEach(c=>c.disabled=p.hidden);});};
      choose.onchange=()=>{uploadedSource=null;update();};update();
      d.querySelector('[name="file"]').onchange=()=>{uploadedSource=null;};
      d.querySelector('[data-action="entry-back"]').onclick=()=>{d.close();startApplication();};
      d.querySelector('[type="submit"]').textContent='Save and open workspace';
    }
    // note: the pipeline card's readiness in words (fix plan 4.1), so the
    // workspace opens with the same state the card showed.
    async function openPipeline(itemId, draft=false, note='') {
      message('Finding the public application and its questions…');
      s.app=await api('import_pipeline',{pipeline_item_id:itemId});
      s.strategyJob=null;s.strategyWatch++;
      s.tab='applications';s.appTab='questions';s.unsaved={};await refresh();
      if(draft&&s.app.questions.length&&!s.app.answers.some(a=>a.draft_text?.trim()))await prepareFirstDraft();
      else message((note?'From Capture Pipeline: '+note+'. ':'')+(!s.app.questions.length?'Application workspace opened. Paste the questions, upload the application, or choose Draft now in the readiness panel.':'Application workspace opened. Your saved answers are preserved.'));
    }
    async function pipelinePicker() {
      let items=[],pageOffset=0,request=0,loading=false;
      const name=s.data.workspaces.find(w=>w.org_id===s.orgId)?.name||'this organization';
      const d=dialog('Choose from Capture Pipeline','<p>Only opportunities tracked by <strong>'+esc(name)+'</strong> appear here. Every Capture stage is available to review. An existing application reopens with its saved work.</p>'+field('search','Search captured grant names')+select('stage','Capture stage',[['','All stages'],...['Ideas','Reviewing','Qualified','Planning','Writing','Submitted','Awarded','Not Awarded']],'')+'<div class="gf-row">'+btn('pipeline-search','Search')+'</div><p class="gf-note" data-pipeline-status role="status">Loading your Capture Pipeline…</p><div data-pipeline-results></div><div class="gf-row">'+btn('pipeline-prev','Previous page')+btn('pipeline-next','Next page')+'</div><p class="gf-note">Opening a workspace does not change the Capture stage or prepare an AI draft. If the public source is incomplete, you can correct its link or upload the full application.</p>'+btn('entry-back','Back to starting choices'),async f=>{
        if(loading)throw Error('Wait for the Capture list to finish loading.');
        const item=items.find(p=>p.id===f.get('pipeline'));
        if(!item)throw Error('Select a captured opportunity first.');
        if(item.action==='open'){
          const r=await api('get_application',{application_id:item.application_id});s.app=r.app;s.strategyJob=null;s.strategyWatch++;s.data.brain=r.brain;s.snapshots=r.snapshots;setRefs(r.brain);s.tab='applications';s.appTab='questions';s.unsaved={};render();message('Your existing application is open. Saved work is preserved.');
        }else if(item.action==='import')await openPipeline(item.id,false);
        else throw Error(item.explanation);
      });
      const submit=d.querySelector('[type="submit"]');submit.textContent='Open application';submit.disabled=true;
      const status=d.querySelector('[data-pipeline-status]'),results=d.querySelector('[data-pipeline-results]');
      const prev=d.querySelector('[data-action="pipeline-prev"]'),next=d.querySelector('[data-action="pipeline-next"]');prev.disabled=next.disabled=true;
      const load=async(offset=0)=>{
        const version=++request;loading=true;submit.disabled=true;status.textContent='Loading your Capture Pipeline…';
        try{
          const page=await api('pipeline_candidates',{offset,query:d.querySelector('[name="search"]').value.trim(),stage:d.querySelector('[name="stage"]').value});
          if(!d.isConnected||version!==request)return;
          items=page.items;pageOffset=offset;
          status.textContent=items.length?'Showing '+(offset+1)+'–'+(offset+items.length)+' captured opportunities.':'No captured opportunities match. Change the search or stage, add a lead to Capture Pipeline, or start a standalone grant.';
          results.innerHTML=items.map(p=>'<section class="gf-card gf-pipeline-choice"><label class="gf-check"><input type="radio" name="pipeline" value="'+esc(p.id)+'" '+(!['open','import'].includes(p.action)?'disabled':'')+'><strong>'+esc(p.title)+'</strong></label><p>'+pill(p.stage)+(p.application_status?' '+pill(p.application_status):'')+'</p><p class="gf-meta">'+esc(p.funder_name||'Funder unknown')+' · Deadline: '+esc(p.deadline||'Not recorded')+'</p><p class="gf-note">'+esc(p.explanation)+'</p>'+(p.action==='deleted'?btn('view-deleted','View deleted applications'):'')+'</section>').join('');
          results.querySelectorAll('[name="pipeline"]').forEach(c=>c.onchange=()=>{submit.disabled=false;submit.textContent=items.find(p=>p.id===c.value)?.action==='open'?'Open existing application':'Open linked application';});
          results.querySelectorAll('[data-action="view-deleted"]').forEach(c=>c.onclick=()=>{d.close();s.app=null;s.tab='applications';render();message('Open Deleted applications below to restore your saved workspace.');});
          prev.disabled=offset===0;next.disabled=!page.has_more;
        }catch(e){if(d.isConnected&&version===request){items=[];results.innerHTML='';status.textContent=e.message;prev.disabled=next.disabled=true;}}
        finally{if(version===request)loading=false;}
      };
      d.querySelector('[data-action="pipeline-search"]').onclick=()=>load(0);
      d.querySelector('[name="search"]').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();load(0);}};
      d.querySelector('[name="stage"]').onchange=()=>load(0);
      prev.onclick=()=>load(Math.max(0,pageOffset-100));next.onclick=()=>load(pageOffset+100);
      d.querySelector('[data-action="entry-back"]').onclick=()=>{d.close();startApplication();};
      // Navigation remains available while this read-only list is loading.
      // A closed picker ignores late responses without holding the action lock.
      void load();
    }
    async function prepareFirstDraft() {
      try {
      const preparationWarnings=[];
      if(Object.keys(s.unsaved).some(id=>s.unsaved[id]!==s.app.answers.find(a=>a.question_id===id)?.draft_text))throw Error('Save your edited answers before preparing the rest of the draft.');
      s.app=await api('prepare_first_draft',{application_id:s.app.id,revision:s.app.revision,source_warning:preparationWarnings.join(' ')});
      if(!s.app.content.funder_history){
        message('Looking for the funder’s past awards and grantees…');
        s.app=await api('find_funder_history',{application_id:s.app.id,revision:s.app.revision});
      }
      let historyWarning='';
      if(s.data.ai_enabled&&s.app.content.funder_history?.status==='SOURCES_READY'){
        message('Comparing published awards and grantees with your approved program evidence…');
        try{s.app=await api('analyze_funder_history',{application_id:s.app.id,revision:s.app.revision});}
        catch(e){if(e.responseLost||/allowance|quota|daily.*limit|rate limit/i.test(e.message))throw e;historyWarning='Historical comparison needs review: '+e.message;}
      }
      const plan=await api('first_draft_status',{application_id:s.app.id});
      const pending=plan.pending;let failures=0;
      for(let i=0;i<pending.length;i++){
        if(!s.root?.isConnected){s.firstDraftProgress=null;return;}
        s.firstDraftProgress={done:i,total:pending.length};render();message('Preparing answer '+(i+1)+' of '+pending.length+'. Each answer is saved before continuing.');
        try{s.app=await api('first_draft_question',{application_id:s.app.id,revision:s.app.revision,question_id:pending[i]});}
        catch(e){
          if(e.responseLost||/allowance|quota|not configured|disabled|rate limit|daily.*limit/i.test(e.message)){await refresh();throw Error(e.message+' Saved answers are preserved. Use Prepare first draft to resume.');}
          failures++;s.app=await api('first_draft_failure',{application_id:s.app.id,revision:s.app.revision,question_id:pending[i],message:e.message});
        }
      }
      s.firstDraftProgress=null;await refresh();
      message('First draft prepared. Review the proposed program, answers, attachments and Needs My Input. '+(failures?'Some answers need review or another drafting attempt. ':'')+'Extraction, strategy and final approvals are still yours. '+preparationWarnings.join(' ')+' '+historyWarning);
      } finally {
        if(s.firstDraftProgress){s.firstDraftProgress=null;render();}
      }
    }
    // A screenshot scaled to at most 1,800 pixels on its longest side, as
    // JPEG, so several fit in one request (fix plan 1.4).
    async function shrinkImage(file) {
      if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) throw Error(file.name + ' is not a PNG, JPEG, WebP or GIF image.');
      const url = URL.createObjectURL(file);
      try {
        const img = await new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => bad(Error(file.name + ' could not be opened as an image.')); i.src = url; });
        const scale = Math.min(1, 1800 / Math.max(img.naturalWidth, img.naturalHeight));
        const c = document.createElement('canvas');
        c.width = Math.round(img.naturalWidth * scale); c.height = Math.round(img.naturalHeight * scale);
        const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
        const data = c.toDataURL('image/jpeg', 0.88);
        return { name: file.name, media_type: 'image/jpeg', base64: data.slice(data.indexOf(',') + 1) };
      } finally { URL.revokeObjectURL(url); }
    }
    async function filePayload(file) {
      if (file.size > 3145728) throw Error("File exceeds 3 MB.");
      const bytes = new Uint8Array(await file.arrayBuffer());
      let binary = "";
      for (let i = 0; i < bytes.length; i += 8192)
        binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
      return { filename: file.name, base64: btoa(binary) };
    }
    function download(r) {
      const bytes = Uint8Array.from(atob(r.base64), (c) => c.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: r.mime }));
      const a = document.createElement("a");
      a.href = url;
      a.download = r.filename;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
    }
    refresh().then(async()=>{
      if(launchOptions.pipelineItemId){s.busy=true;try{await openPipeline(launchOptions.pipelineItemId,launchOptions.prepareDraft===true,String(launchOptions.readiness||'').slice(0,300));}finally{s.busy=false;}}
    }).catch((e) => {
      if(s.data){s.firstDraftProgress=null;render();message(e.message,true);return;}
      main.innerHTML =
        '<section class="gf"><h1>Grant Factory</h1><div class="gf-message error" role="alert">' +
        esc(e.message) +
        '</div><p>Grant Factory uses an explicitly enabled private workspace for the Institute. An administrator provisions executive and grant-manager access during deployment.</p><button class="btn btn-ghost" id="gf-retry">Retry</button></section>';
      main.querySelector("#gf-retry").onclick = () => {
        session = null;
        mount(main, sb, opportunities, launchOptions);
      };
    });
  }
  window.OAGrantFactory = { mount };
})();
