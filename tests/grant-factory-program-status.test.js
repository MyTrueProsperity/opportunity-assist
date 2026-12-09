"use strict";
// Fix plan 3.1: program status (Active, Pilot, Completed / Historical
// alongside Planning and Pre-launch), results linked to a program and a
// period, the one-time status check, and drafting that prefers programs with
// linked results. Synthetic organization; stand-in AI.
const test=require('node:test'),assert=require('node:assert/strict');
const C=require('../netlify/lib/grant-factory/core');
const Programs=require('../netlify/lib/grant-factory/program-status');
const W=require('../netlify/lib/grant-factory/writing');
const {service}=require('../netlify/lib/grant-factory/service');
const {createTestRepo,ORG}=require('./helpers/grant-db');

// Insertion order puts the planned program first, so a tie on the funder's
// wording would go to it unless linked results break the tie.
const PLANNED='11111111-1111-4111-8111-111111111111',RUNNING='22222222-2222-4222-8222-222222222222',PAST='33333333-3333-4333-8333-333333333333';
const ALUMNI='44444444-4444-4444-8444-444444444444',HISTORY='55555555-5555-4555-8555-555555555555',NAME='66666666-6666-4666-8666-666666666666';
const fact=(id,extra)=>({table:'gf_facts',id,content:{org_id:ORG,verification_status:'APPROVED',external_use_allowed:true,grant_use_allowed:true,sensitivity_level:'PUBLIC',
  source_reference:'Synthetic impact report',source_locator:'Results',approved_by:'synthetic-approver',approved_at:'2026-01-02T00:00:00.000Z',...extra}});
const DESCRIPTION='A youth workforce program that prepares young adults and their families for careers.';
async function setup(){
  const f=await createTestRepo();
  await f.repo.writeBrain(f.owner,await f.repo.brain(f.owner),[
    {table:'gf_programs',id:PLANNED,content:{name:'Synthetic Career Academy',status:'PLANNING',description:DESCRIPTION,tags:[]}},
    {table:'gf_programs',id:RUNNING,content:{name:'Synthetic Career Lab',status:'PLANNING',description:DESCRIPTION,tags:[]}},
    {table:'gf_programs',id:PAST,content:{name:'Synthetic Summer Jobs',status:'PLANNING',description:'A summer jobs effort.',tags:[]}},
    fact(NAME,{program_id:null,fact_key:'organization_name',display_name:'Organization name',value:'Synthetic Learning Institute, Inc.'}),
    fact(ALUMNI,{program_id:null,fact_key:'alumni_outcomes',display_name:'Alumni outcomes',category:'Results',value:'Participants earned 48 industry credentials.'}),
    fact(HISTORY,{program_id:null,fact_key:'summer_jobs_placements',display_name:'Summer jobs placements',category:'Results',value:'The summer jobs effort placed 60 young adults in paid jobs.'}),
  ]);
  const calls=[];
  const ai={enabled:true,calls,async call(task,data){calls.push({task,data});
    if(task!=='write')throw Error('Unexpected '+task);
    const e=data.evidence[0];
    return {data:{status:'DRAFTED',answer:e.value,evidence_ids:[e.id],warnings:[],missing_information:[]},usage:{input_tokens:0,output_tokens:0},model:'synthetic'};}};
  return {...f,ai,svc:service(f.repo,ai,{dispatch:async()=>{}})};
}
const brainOf=async(repo,ctx)=>repo.brain(ctx);

test('statuses: Pilot and Completed / Historical are available, with labels and timing that say how drafts describe them',async()=>{
  assert.deepEqual(Programs.KEYS,['PLANNING','PRE_LAUNCH','PILOT','ACTIVE','PAUSED','COMPLETED','DISCONTINUED']);
  assert.equal(Programs.label('COMPLETED'),'Completed / Historical');
  assert.equal(Programs.label('PILOT'),'Pilot');
  assert.ok(Programs.runsToday({status:'PILOT'})&&Programs.runsToday({status:'ACTIVE'})&&!Programs.runsToday({status:'PLANNING'}));
  assert.ok(!Programs.offerable({status:'COMPLETED'})&&Programs.offerable({status:'PILOT'}));
  assert.match(Programs.timing({status:'COMPLETED'}),/past tense/);
  assert.match(Programs.timing({status:'PLANNING'}),/only as a plan/);
  const {pg,owner,manager,svc,repo}=await setup();
  try{
    let b=await brainOf(repo,owner);
    await svc.handle(owner,{action:'save_program',id:RUNNING,revision:b.programs.find(p=>p.id===RUNNING).revision,brain_revision:b.revision,program:{status:'PILOT'}});
    b=await brainOf(repo,owner);
    const lab=b.programs.find(p=>p.id===RUNNING);
    assert.equal(lab.status,'PILOT');
    assert.ok(lab.status_confirmed_at,'choosing a status in the editor counts as checking it');
    await assert.rejects(svc.handle(owner,{action:'save_program',id:RUNNING,revision:lab.revision,brain_revision:b.revision,program:{status:'HISTORICAL'}}),/Invalid program status/);
    await assert.rejects(svc.handle(manager,{action:'save_program',id:RUNNING,revision:lab.revision,brain_revision:b.revision,program:{status:'ACTIVE'}}),/Executive approval is required/);
  }finally{await pg.close();}
});

test('the status check asks once: answers are recorded per program, and only new programs bring it back',async()=>{
  const {pg,owner,manager,svc,repo}=await setup();
  try{
    let boot=await svc.handle(owner,{action:'bootstrap'});
    let c=boot.program_check;
    assert.equal(c.ask,true);
    assert.equal(c.all_planned,true);
    assert.equal(c.unconfirmed,3);
    assert.equal(c.unlinked_results,2,'both results are not linked to a program yet');
    assert.equal(c.undated_results,2);
    const answers=c.programs.map(p=>({id:p.id,revision:p.revision,status:{[PLANNED]:'PLANNING',[RUNNING]:'ACTIVE',[PAST]:'COMPLETED'}[p.id]}));
    await assert.rejects(svc.handle(manager,{action:'confirm_program_statuses',brain_revision:boot.brain.revision,programs:answers}),/Executive approval is required/);
    await assert.rejects(svc.handle(owner,{action:'confirm_program_statuses',brain_revision:boot.brain.revision,programs:[{...answers[0],revision:answers[0].revision+5}]}),/changed/);
    await assert.rejects(svc.handle(owner,{action:'confirm_program_statuses',brain_revision:boot.brain.revision,programs:[{...answers[0],status:'SOMETIMES'}]}),/Invalid program status/);
    await svc.handle(owner,{action:'confirm_program_statuses',brain_revision:boot.brain.revision,programs:answers});
    boot=await svc.handle(owner,{action:'bootstrap'});c=boot.program_check;
    assert.equal(c.ask,false);
    assert.equal(c.all_planned,false);
    assert.deepEqual(c.programs.map(p=>[p.id,p.status,p.label,p.confirmed]),[[PLANNED,'PLANNING','Planning',true],[RUNNING,'ACTIVE','Active',true],[PAST,'COMPLETED','Completed / Historical',true]]);
    // A program added outside the editor (for example by a seed import) is asked about; the others are not.
    await repo.writeBrain(owner,await brainOf(repo,owner),[{table:'gf_programs',id:C.randomUUID(),content:{name:'Synthetic New Effort',status:'PLANNING',tags:[]}}]);
    c=(await svc.handle(owner,{action:'bootstrap'})).program_check;
    assert.equal(c.ask,true);
    assert.equal(c.unconfirmed,1);
  }finally{await pg.close();}
});

test('results link to a program and a period without changing their approval, wording or source',async()=>{
  const {pg,owner,manager,svc,repo}=await setup();
  try{
    let b=await brainOf(repo,owner);
    const alumni=b.facts.find(f=>f.id===ALUMNI);
    const link={id:ALUMNI,revision:alumni.revision,program_id:RUNNING,period_start:'2023-09',period_end:'2024-06',period_label:'2023-24 school year'};
    await assert.rejects(svc.handle(manager,{action:'link_results',brain_revision:b.revision,links:[link]}),/Executive approval is required/);
    await assert.rejects(svc.handle(owner,{action:'link_results',brain_revision:b.revision,links:[{...link,period_start:'2023-13'}]}),/Periods use a year/);
    await assert.rejects(svc.handle(owner,{action:'link_results',brain_revision:b.revision,links:[{...link,period_start:'2024',period_end:'2023-12'}]}),/ends before it starts/);
    await assert.rejects(svc.handle(owner,{action:'link_results',brain_revision:b.revision,links:[{...link,program_id:C.randomUUID()}]}),/Program not found/);
    await svc.handle(owner,{action:'link_results',brain_revision:b.revision,links:[link]});
    b=await brainOf(repo,owner);
    const linked=b.facts.find(f=>f.id===ALUMNI);
    assert.equal(linked.program_id,RUNNING);
    assert.deepEqual([linked.period_start,linked.period_end,linked.period_label],['2023-09','2024-06','2023-24 school year']);
    for(const k of ['value','verification_status','approved_by','approved_at','source_reference','source_locator','grant_use_allowed'])assert.equal(linked[k],alumni[k],k+' is unchanged');
    assert.equal(Programs.periodText(linked),'2023-24 school year (Sep 2023 to Jun 2024)');
    assert.equal(Programs.periodText({period_start:'2019',period_end:'2023'}),'2019 to 2023');
    assert.equal(Programs.periodText({period_start:'2022-03'}),'Since Mar 2022');
    // The fact editor takes and clears the same fields.
    await svc.handle(owner,{action:'save_fact',id:ALUMNI,revision:linked.revision,brain_revision:b.revision,fact:{period_start:'2023',period_end:'',period_label:''}});
    b=await brainOf(repo,owner);
    const edited=b.facts.find(f=>f.id===ALUMNI);
    assert.equal(edited.period_start,'2023');
    assert.equal(edited.period_end,undefined);
    assert.equal(edited.period_label,undefined);
    await assert.rejects(svc.handle(owner,{action:'save_fact',id:ALUMNI,revision:edited.revision,brain_revision:b.revision,fact:{period_end:'June 2024'}}),/Periods use a year/);
  }finally{await pg.close();}
});

test('drafting prefers the program with linked results, and the writer learns each result’s program, status and period',async()=>{
  const {pg,owner,svc,ai,repo}=await setup();
  try{
    let b=await brainOf(repo,owner);
    await svc.handle(owner,{action:'link_results',brain_revision:b.revision,links:[{id:ALUMNI,revision:b.facts.find(f=>f.id===ALUMNI).revision,program_id:RUNNING,period_start:'2022',period_end:'2024'}]});
    b=await brainOf(repo,owner);
    await svc.handle(owner,{action:'confirm_program_statuses',brain_revision:b.revision,programs:b.programs.map(p=>({id:p.id,revision:p.revision,status:p.id===RUNNING?'ACTIVE':p.status}))});
    let a=await svc.handle(owner,{action:'new_application',funder_name:'Synthetic Youth Fund',grant_program_name:'Youth workforce grants',
      text:'1. Describe the youth workforce program, the young adults and families it serves, and its results for careers. Maximum 250 words.'});
    a=await svc.handle(owner,{action:'prepare_first_draft',application_id:a.id,revision:a.revision});
    assert.equal(a.content.primary_program_id,RUNNING,'both programs match the funder’s words equally; the one with linked results is chosen');
    assert.equal(a.content.program_selection.status,'PROPOSED');
    const plan=await svc.handle(owner,{action:'first_draft_status',application_id:a.id});
    for(const id of plan.pending)a=await svc.handle(owner,{action:'first_draft_question',application_id:a.id,revision:a.revision,question_id:id});
    const write=ai.calls.find(c=>c.task==='write');
    const evidence=write.data.evidence.find(e=>e.id===ALUMNI);
    assert.deepEqual(evidence.program_context,{name:'Synthetic Career Lab',status:'Active',timing:Programs.TIMING.ACTIVE});
    assert.equal(evidence.period,'2022 to 2024');
    const stored=(await brainOf(repo,owner)).facts.find(f=>f.id===ALUMNI);
    assert.equal(stored.program_context,undefined,'annotations go to the writer only');
  }finally{await pg.close();}
});

test('results from a completed program count as track record for a planned program, described in the past tense',async()=>{
  const {pg,owner,svc,ai,repo}=await setup();
  try{
    let b=await brainOf(repo,owner);
    await svc.handle(owner,{action:'link_results',brain_revision:b.revision,links:[
      {id:HISTORY,revision:b.facts.find(f=>f.id===HISTORY).revision,program_id:PAST,period_start:'2018',period_end:'2020'},
      {id:ALUMNI,revision:b.facts.find(f=>f.id===ALUMNI).revision,program_id:RUNNING}]});
    b=await brainOf(repo,owner);
    await svc.handle(owner,{action:'confirm_program_statuses',brain_revision:b.revision,programs:b.programs.map(p=>({id:p.id,revision:p.revision,status:{[PAST]:'COMPLETED',[RUNNING]:'ACTIVE'}[p.id]||'PLANNING'}))});
    let a=await svc.handle(owner,{action:'new_application',funder_name:'Synthetic Youth Fund',grant_program_name:'Career Academy launch',
      text:'1. Describe your organization’s past results and outcomes. Maximum 250 words.'});
    a=await svc.handle(owner,{action:'save_application',application_id:a.id,revision:a.revision,application:{primary_program_id:PLANNED}});
    const view=(await svc.handle(owner,{action:'get_application',application_id:a.id})).app;
    const facts=view.readiness.items.find(i=>i.id==='facts');
    assert.match(facts.detail,/no approved results for Synthetic Career Academy \(planned\) yet/);
    assert.match(facts.detail,/OA can cite 2 results from Synthetic Career Lab \(active\) and Synthetic Summer Jobs \(completed \/ historical\) as track record/);
    b=await brainOf(repo,owner);
    const sel=W.select(view.questions[0],b,view);
    assert.equal(sel.selection.find(x=>x.id===HISTORY)?.scope,'RELATED_PROGRAM_HISTORY');
    a=await svc.handle(owner,{action:'prepare_first_draft',application_id:a.id,revision:view.revision});
    assert.equal(a.content.primary_program_id,PLANNED,'the chosen program is kept');
    const plan=await svc.handle(owner,{action:'first_draft_status',application_id:a.id});
    for(const id of plan.pending)a=await svc.handle(owner,{action:'first_draft_question',application_id:a.id,revision:a.revision,question_id:id});
    const evidence=ai.calls.find(c=>c.task==='write').data.evidence.find(e=>e.id===HISTORY);
    assert.equal(evidence.program_context.status,'Completed / Historical');
    assert.match(evidence.program_context.timing,/past tense, as track record/);
    assert.equal(evidence.period,'2018 to 2020');
  }finally{await pg.close();}
});

test('when every program is still marked as planned, readiness offers the status check instead of guessing',async()=>{
  const {pg,owner,svc,repo}=await setup();
  try{
    const b=await brainOf(repo,owner);
    // No results anywhere: only the organization name is approved.
    await repo.writeBrain(owner,b,[ALUMNI,HISTORY].map(id=>({table:'gf_facts',id,content:{...b.facts.find(f=>f.id===id),verification_status:'NEEDS_VERIFICATION',grant_use_allowed:false,external_use_allowed:false}})).map(c=>{const {id,revision,updated_at,...content}=c.content;return {...c,content};}));
    const a=await svc.handle(owner,{action:'new_application',funder_name:'Synthetic Youth Fund',grant_program_name:'Youth workforce grants',
      text:'1. Describe the youth workforce program. Maximum 250 words.'});
    const view=(await svc.handle(owner,{action:'get_application',application_id:a.id})).app;
    const facts=view.readiness.items.find(i=>i.id==='facts');
    assert.equal(facts.status,'SUGGESTED');
    assert.match(facts.detail,/Every program is marked as planned/);
    assert.deepEqual(facts.fix,{action:'program-status',label:'Check program status'});
    assert.equal(view.readiness.can_draft,true,'a suggestion never stops Draft now');
  }finally{await pg.close();}
});
