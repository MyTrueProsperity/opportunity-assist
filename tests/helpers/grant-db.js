"use strict";
const { PGlite } = require("@electric-sql/pglite");
const fs = require("node:fs");
const path = require("node:path");
const OWNER = "11111111-1111-4111-8111-111111111111",
  MANAGER = "22222222-2222-4222-8222-222222222222",
  OUTSIDER = "33333333-3333-4333-8333-333333333333",
  ORG = "44444444-4444-4444-8444-444444444444",
  OTHER = "55555555-5555-4555-8555-555555555555";
async function createTestRepo() {
  const pg = new PGlite();
  await pg.exec(
    `create role anon;create role authenticated;create role service_role bypassrls;create schema auth;create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;grant usage on schema auth to authenticated,service_role;grant execute on function auth.uid() to authenticated,service_role;create table organizations(id uuid primary key);create table profiles(id uuid primary key,org_id uuid references organizations);create table opportunities(id uuid primary key,title text);insert into organizations values('${ORG}'),('${OTHER}');insert into profiles values('${OWNER}','${ORG}'),('${MANAGER}','${ORG}'),('${OUTSIDER}','${OTHER}');`,
  );
  const migration = fs.readFileSync(
    path.join(
      __dirname,
      "../../supabase/grant-factory/202609170001_grant_factory.sql",
    ),
    "utf8",
  );
  await pg.exec(migration);
  await pg.exec(migration);
  await pg.exec(
    fs.readFileSync(
      path.join(
        __dirname,
        "../../supabase/grant-factory/202609170003_voice.sql",
      ),
      "utf8",
    ),
  );
  // Reproduce Supabase's explicit default function grants before hardening.
  await pg.exec("grant execute on function public.gf_role(uuid) to anon;");
  const hardening = fs.readFileSync(
    path.join(
      __dirname,
      "../../supabase/grant-factory/20260917194455_grant_factory_security_hardening.sql",
    ),
    "utf8",
  );
  await pg.exec(hardening);
  await pg.exec(hardening);
  const summaries = fs.readFileSync(
    path.join(__dirname, "../../supabase/grant-factory/20260924000001_document_summaries.sql"),
    "utf8",
  );
  await pg.exec(summaries);
  await pg.exec(summaries);
  const framework = fs.readFileSync(
    path.join(__dirname, "../../supabase/grant-factory/20260924000002_workspace_framework.sql"),
    "utf8",
  );
  await pg.exec(framework);
  await pg.exec(framework);
  const strategyJobs = fs.readFileSync(
    path.join(__dirname, "../../supabase/grant-factory/20260926004842_strategy_jobs.sql"),
    "utf8",
  );
  await pg.exec(strategyJobs);
  await pg.exec(strategyJobs);
  const rejections = fs.readFileSync(
    path.join(__dirname, "../../supabase/grant-factory/20260927000001_strategy_rejections.sql"),
    "utf8",
  );
  await pg.exec(rejections);
  await pg.exec(rejections);
  const retryRejections = fs.readFileSync(
    path.join(__dirname, "../../supabase/grant-factory/20260927000002_strategy_retry_rejections.sql"),
    "utf8",
  );
  await pg.exec(retryRejections);
  await pg.exec(retryRejections);
  const aiPolicy = fs.readFileSync(
    path.join(__dirname, "../../supabase/grant-factory/20261207000001_workspace_ai_policy.sql"),
    "utf8",
  );
  await pg.exec(aiPolicy);
  await pg.exec(aiPolicy);
  const portalProfile = fs.readFileSync(
    path.join(__dirname, "../../supabase/grant-factory/20261208000001_workspace_portal_profile.sql"),
    "utf8",
  );
  await pg.exec(portalProfile);
  await pg.exec(portalProfile);
  await pg.exec(
    `insert into gf_workspaces(org_id) values('${ORG}'),('${OTHER}');insert into gf_members values('${ORG}','${OWNER}','OWNER'),('${ORG}','${MANAGER}','GRANT_MANAGER'),('${OTHER}','${OUTSIDER}','OWNER');`,
  );
  const safe = (k) => {
    if (!/^[a-z_]+$/.test(k)) throw Error("Unsafe identifier");
    return '"' + k + '"';
  };
  function where(params, args) {
    return Object.entries(params)
      .filter(([k]) => !["select", "order", "limit", "offset"].includes(k))
      .map(([k, v]) => {
        const [op, ...rest] = String(v).split(".");
        if(op==='in'){
          const values=rest.join('.').slice(1,-1).split(',');
          const positions=values.map(v=>{args.push(v);return '$'+args.length;});
          return safe(k)+' in ('+positions.join(',')+')';
        }
        if(op==='ilike'){args.push(rest.join('.'));return safe(k)+' ilike $'+args.length;}
        if (op !== "eq") throw Error("Unsupported test filter");
        args.push(rest.join("."));
        return safe(k) + "=$" + args.length;
      })
      .join(" and ");
  }
  const db = {
    async select(table, p = {}) {
      const args = [];
      const condition = where(p, args);
      const fields = p.select ? p.select.split(",").map(safe).join(",") : "*";
      let sql =
        "select " +
        fields +
        " from " +
        safe(table) +
        (condition ? " where " + condition : "");
      if (p.order) {
        sql += ' order by '+p.order.split(',').map(order=>{const [key,dir]=order.split('.');return safe(key)+(dir==='desc'?' desc':' asc');}).join(',');
      }
      if (p.limit) sql += " limit " + Number(p.limit);
      if(p.offset)sql+=' offset '+Number(p.offset);
      return (await pg.query(sql, args)).rows;
    },
    async all(table, p = {}) {
      return this.select(table, p);
    },
    async patch(table, p, values) {
      const keys = Object.keys(values);
      const args = Object.values(values);
      const condition = where(p, args);
      return (
        await pg.query(
          "update " +
            safe(table) +
            " set " +
            keys.map((k, i) => safe(k) + "=$" + (i + 1)).join(",") +
            " where " +
            condition +
            " returning *",
          args,
        )
      ).rows;
    },
    async rpc(name, args) {
      // Set-returning functions come back as rows, like PostgREST.
      const rowsResult = name === "gf_document_summaries";
      const r = await pg.query(
        (rowsResult ? "select * from " : "select ") +
          safe(name) +
          "(" +
          Object.keys(args)
            .map((k, i) => safe(k) + "=> $" + (i + 1))
            .join(",") +
          ")" + (rowsResult ? "" : " result"),
        Object.values(args).map((v) =>
          v && typeof v === "object" ? JSON.stringify(v) : v,
        ),
      );
      return rowsResult ? r.rows : r.rows[0].result;
    },
  };
  const { repository, requireDocumentText } = require("../../netlify/lib/grant-factory/repository");
  const storage = new Map();
  const repo = repository(
    {
      SUPABASE_URL: "https://test.invalid",
      SUPABASE_SERVICE_ROLE_KEY: "test",
      SUPABASE_PUBLISHABLE_KEY: "public",
    },
    async () => {
      throw Error("Unexpected network");
    },
    db,
  );
  repo.db = db;
  // Bind the same repository semantics to the in-process PostgreSQL test adapter.
  const flatten = (r) => ({
    ...r.content,
    id: r.id,
    revision: r.revision,
    updated_at: r.updated_at,
  });
  repo.brain = async (ctx) => {
    const [w] = await db.select("gf_workspaces", {
      org_id: "eq." + ctx.org_id,
    });
    return {
      revision: w.brain_revision,
      voice: w.voice,
      framework: w.framework || null,
      ai_policy: w.ai_policy || null,
      portal_profile: w.portal_profile || null,
      facts: (await db.all("gf_facts", { org_id: "eq." + ctx.org_id })).map(
        flatten,
      ),
      programs: (
        await db.all("gf_programs", { org_id: "eq." + ctx.org_id })
      ).map(flatten),
      // Mirror production: brain documents are summaries without text.
      documents: (await repo.documentSummaries(ctx)).map(flatten),
    };
  };
  repo.writeBrain = async (ctx, b, changes) => (requireDocumentText(changes),
    db.rpc("gf_write_brain", {
      p_org: ctx.org_id,
      p_actor: ctx.user_id,
      p_expected: b.revision,
      p_changes: changes,
    }));
  repo.app = async (ctx, id) => {
    const [row] = await db.select("gf_applications", {
      org_id: "eq." + ctx.org_id,
      id: "eq." + id,
    });
    if (!row)
      throw Object.assign(Error("Application not found"), { status: 404 });
    return {
      ...row,
      questions: (
        await db.select("gf_questions", {
          org_id: "eq." + ctx.org_id,
          application_id: "eq." + id,
        })
      )
        .sort((a, b) => a.position - b.position)
        .map((r) => r.content),
      answers: (
        await db.select("gf_answers", {
          org_id: "eq." + ctx.org_id,
          application_id: "eq." + id,
        })
      ).map((r) => r.content),
    };
  };
  repo.save = async (ctx, app, b, event, snapshot = null) => {
    app.revision = await db.rpc("gf_save_application", {
      p_org: ctx.org_id,
      p_actor: ctx.user_id,
      p_id: app.id,
      p_expected: app.revision,
      p_brain_revision: b.revision,
      p_record: app.content,
      p_questions: app.questions,
      p_answers: app.answers,
      p_event: event,
      p_snapshot: snapshot,
    });
    return app;
  };
  repo.storage = async (p, { method = "GET", bytes } = {}) => {
    if (method === "POST") {
      if (storage.has(p)) throw Error("Duplicate file");
      storage.set(p, Buffer.from(bytes));
      return true;
    }
    if (!storage.has(p)) throw Error("No file");
    return storage.get(p);
  };
  repo.run = async (ctx, task, fn) => {
    const run = await db.rpc("gf_begin_ai_run", {
      p_org: ctx.org_id,
      p_actor: ctx.user_id,
      p_task: task,
    });
    const result = await fn();
    await db.patch("gf_ai_runs", { id: "eq." + run }, { status: "COMPLETE" });
    return result.data;
  };
  repo.listApps = async (ctx, { includeCore = false, includeTemplates = false } = {}) =>
    (await db.select("gf_applications", { org_id: "eq." + ctx.org_id }))
      .map(flatten)
      .filter((a) => (includeCore || a.kind !== "CORE_PROPOSAL") && (includeTemplates || a.kind !== "PORTAL_TEMPLATE"));
  repo.context = async (event, requestedOrg) => {
    if (event.headers?.authorization !== "Bearer test")
      throw Object.assign(Error("Sign in"), { status: 401 });
    const memberships = await db.select("gf_members", {
      user_id: "eq." + OWNER,
    });
    const member = memberships.find((m) => m.org_id === (requestedOrg || ORG));
    if (!member)
      throw Object.assign(Error("No Grant Factory access"), { status: 403 });
    return {
      org_id: member.org_id,
      user_id: OWNER,
      role: member.role,
      workspaces: memberships.map((m) => ({
        org_id: m.org_id,
        role: m.role,
        name:
          m.org_id === ORG ? "Institute preview" : "Second workspace preview",
      })),
    };
  };
  return {
    pg,
    repo,
    storage,
    owner: { org_id: ORG, user_id: OWNER, role: "OWNER" },
    manager: { org_id: ORG, user_id: MANAGER, role: "GRANT_MANAGER" },
    outsider: { org_id: OTHER, user_id: OUTSIDER, role: "OWNER" },
  };
}
module.exports = { createTestRepo, OWNER, MANAGER, OUTSIDER, ORG, OTHER };
