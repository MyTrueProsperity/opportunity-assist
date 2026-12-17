-- Organization AI policy for Grant Factory (fix plan 1.2).
--
-- Additive and nullable; no existing row or column is changed. NULL means the
-- built-in default: AI may be used for preparation, editing and drafting
-- unless the funder prohibits it, and OA records each funder's AI rules
-- automatically. An owner can switch to REQUIRE_SOURCE_REVIEW, which restores
-- the earlier per-application sourced review before any AI use.
alter table public.gf_workspaces add column if not exists ai_policy jsonb;
comment on column public.gf_workspaces.ai_policy is
  'Organization AI policy: {stance, responsible_human, disclosure}. NULL uses the built-in default (ALLOWED_UNLESS_PROHIBITED).';

create or replace function public.gf_set_ai_policy(p_org uuid,p_actor uuid,p_expected integer,p_policy jsonb) returns integer
language plpgsql security definer set search_path=public,pg_temp as $$
declare ver integer; old_policy jsonb; begin
 if not exists(select 1 from gf_members where org_id=p_org and user_id=p_actor and role='OWNER') then raise exception 'Owner approval required'; end if;
 if jsonb_typeof(p_policy) is distinct from 'object'
   or coalesce(p_policy->>'stance','') not in ('ALLOWED_UNLESS_PROHIBITED','REQUIRE_SOURCE_REVIEW')
   or coalesce(length(trim(p_policy->>'responsible_human')),0) not between 1 and 200
 then raise exception 'Invalid AI policy'; end if;
 select brain_revision,ai_policy into ver,old_policy from gf_workspaces where org_id=p_org for update;
 if ver is distinct from p_expected then raise exception 'Revision conflict'; end if;
 update gf_workspaces set ai_policy=p_policy,brain_revision=brain_revision+1 where org_id=p_org returning brain_revision into ver;
 insert into gf_history(org_id,entity_id,entity_type,actor_id,event_type,revision,content)
 values(p_org,p_org,'workspace',p_actor,'AI_POLICY_EDIT',ver,jsonb_build_object('before',old_policy,'after',p_policy));
 return ver;
end $$;
revoke all on function public.gf_set_ai_policy(uuid,uuid,integer,jsonb) from public,anon,authenticated;
grant execute on function public.gf_set_ai_policy(uuid,uuid,integer,jsonb) to service_role;
