-- Portal Profile choices for Grant Factory (fix plan 2.2).
--
-- Additive and nullable. When two approved facts disagree about a portal field
-- (two legal names, two phone numbers), an owner picks which one portals use.
-- The pick is stored here as {"selections": {"<field>": "<fact id>"}}; facts
-- themselves are never changed or hidden by it.
alter table public.gf_workspaces add column if not exists portal_profile jsonb;
comment on column public.gf_workspaces.portal_profile is
  'Portal Profile preferences: {selections: {field_id: fact_id}}. Facts are unchanged.';

create or replace function public.gf_set_portal_selection(p_org uuid,p_actor uuid,p_expected integer,p_field text,p_fact uuid) returns integer
language plpgsql security definer set search_path=public,pg_temp as $$
declare ver integer; old_profile jsonb; next_profile jsonb; begin
 if not exists(select 1 from gf_members where org_id=p_org and user_id=p_actor and role='OWNER') then raise exception 'Owner approval required'; end if;
 if p_field is null or p_field !~ '^[a-z][a-z0-9_]{1,59}$' then raise exception 'Invalid portal field'; end if;
 if not exists(select 1 from gf_facts where org_id=p_org and id=p_fact) then raise exception 'Fact not found'; end if;
 select brain_revision,portal_profile into ver,old_profile from gf_workspaces where org_id=p_org for update;
 if ver is distinct from p_expected then raise exception 'Revision conflict'; end if;
 next_profile:=coalesce(old_profile,'{}'::jsonb)||jsonb_build_object('selections',coalesce(old_profile->'selections','{}'::jsonb)||jsonb_build_object(p_field,p_fact::text));
 update gf_workspaces set portal_profile=next_profile,brain_revision=brain_revision+1 where org_id=p_org returning brain_revision into ver;
 insert into gf_history(org_id,entity_id,entity_type,actor_id,event_type,revision,content)
 values(p_org,p_org,'workspace',p_actor,'PORTAL_PROFILE_SELECTION',ver,jsonb_build_object('field',p_field,'fact_id',p_fact,'before',old_profile->'selections'->p_field));
 return ver;
end $$;
revoke all on function public.gf_set_portal_selection(uuid,uuid,integer,text,uuid) from public,anon,authenticated;
grant execute on function public.gf_set_portal_selection(uuid,uuid,integer,text,uuid) to service_role;
