"use strict";
// Fix plan 1.1 and 1.2: the readiness panel, Draft now, and the automatic
// per-application AI record under the organization AI policy.
// Entirely synthetic applicant and funder fixtures. No live provider or portal.
const test=require('node:test'),assert=require('node:assert/strict');
const C=require('../netlify/lib/grant-factory/core');
const Policy=require('../netlify/lib/grant-factory/ai-conditions');
const Readiness=require('../netlify/lib/grant-factory/readiness');
const Standard=require('../netlify/lib/grant-factory/standard-questions');
const First=require('../netlify/lib/grant-factory/first-draft');
const G=require('../netlify/lib/grant-factory/grant-reading');
const {service}=require('../netlify/lib/grant-factory/service');
const {createTestRepo,ORG}=require('./helpers/grant-db');

const ACADEMY='66666666-6666-4666-8666-666666666666',FINCAP='77777777-7777-4777-8777-777777777777';
const fact=(extra={})=>({org_id:ORG,verification_status:'APPROVED',external_use_allowed:true,grant_use_allowed:true,sensitivity_level:'PUBLIC',source_reference:'Synthetic impact report',source_locator:'Results',...extra});
async function seed(repo,owner,{facts=true}={}){
  const b=await repo.brain(owner);
  await repo.writeBrain(owner,b,[
    {table:'gf_programs',id:ACADEMY,content:{name:'Synthetic Professional Academy',status:'PLANNING',tags:[]}},
    {table:'gf_programs',id:FINCAP,content:{name:'Synthetic Community Programming',status:'PLANNING',tags:[]}},
    ...(facts?[
      {table:'gf_facts',id:C.randomUUID(),content:fact({program_id:ACADEMY,fact_key:'alumni_outcomes',display_name:'Alumni outcomes',category:'Results',value:'The academy’s synthetic predecessor recorded 40 alumni with documented outcomes.'})},
      {table:'gf_facts',id:C.randomUUID(),content:fact({program_id:ACADEMY,fact_key:'schedule',display_name:'Weekly schedule',value:'Sessions meet weekly during the school year.'})},
      {table:'gf_facts',id:C.randomUUID(),content:fact({program_id:null,fact_key:'organization_name',display_name:'Organization name',value:'Synthetic Learning Institute, Inc.'})},
      {table:'gf_facts',id:C.randomUUID(),content:fact({program_id:null,fact_key:'website',display_name:'Website',value:'https://example.org'})},
    ]:[]),
  ]);
}
function fakeAi(){
  const calls=[];
  return {enabled:true,calls,async call(task,data){
    calls.push({task,data});
    if(task==='write'){const e=data.evidence[0];return {data:{status:'DRAFTED',answer:e.value,evidence_ids:[e.id],warnings:[],missing_information:[]},usage:{input_tokens:0,output_tokens:0},model:'synthetic'};}
    throw Error('Unexpected AI task '+task);
  }};
}
async function setup(options){
  const f=await createTestRepo();await seed(f.repo,f.owner,options);
  const ai=fakeAi(),svc=service(f.repo,ai,{dispatch:async()=>{}});
  return {...f,ai,svc};
}
const item=(readiness,id)=>readiness.items.find(i=>i.id===id);
async function open(svc,ctx,a){return (await svc.handle(ctx,{action:'get_application',application_id:a.id})).app;}
async function draftAll(svc,ctx,a){
  a=await svc.handle(ctx,{action:'prepare_first_draft',application_id:a.id,revision:a.revision});
  const plan=await svc.handle(ctx,{action:'first_draft_status',application_id:a.id});
  for(const id of plan.pending)a=await svc.handle(ctx,{action:'first_draft_question',application_id:a.id,revision:a.revision,question_id:id});
  return a;
}

test('with no questions and no program, the panel lists what is missing and Draft now still produces a draft',async()=>{
  const {pg,owner,svc,ai,repo}=await setup();
  try{
    let a=await svc.handle(owner,{action:'new_application',funder_name:'Synthetic Charitable Trust',grant_program_name:'Community grants'});
    const ready=(await open(svc,owner,a)).readiness;
    assert.equal(ready.can_draft,true);
    for(const id of ['questions','program','amount','ai_policy','portal','deadline','eligibility'])assert.equal(item(ready,id).status,'SUGGESTED',id);
    assert.equal(item(ready,'facts').status,'DONE');
    assert.match(item(ready,'questions').detail,/standard grant questions/);
    assert.match(item(ready,'program').detail,/Synthetic Professional Academy/);
    assert.match(item(ready,'portal').detail,/Portal Profile needs EIN, mailing address, phone, organization email and tax exemption effective date\./);assert.deepEqual(item(ready,'portal').fix,{view:'portal',label:'Open Portal Profile'});
    assert.equal(item(ready,'questions').fix.action,'paste-questions');

    a=await draftAll(svc,owner,a);
    assert.equal(a.questions.length,Standard.SET.length);
    assert.ok(a.questions.every(q=>q.standard_set));
    assert.equal(a.content.primary_program_id,ACADEMY);
    assert.equal(a.content.program_selection.status,'PROPOSED');
    assert.equal(a.content.first_draft.standard_questions,true);
    assert.ok(a.content.first_draft.flags.some(f=>f.id==='amount'));
    assert.ok(a.answers.some(x=>x.ai_generated&&x.draft_text.includes('40 alumni')),'narratives are drafted from approved facts');
    assert.ok(ai.calls.every(c=>c.task==='write'));
    // The AI record that governed drafting is kept on the application.
    assert.equal(a.content.ai_conditions.method,'AUTOMATIC_SCAN');
    assert.equal(a.content.ai_conditions.substantive_generation,'NOT_STATED');
    // Truth safeguards: standard questions cannot pass final review.
    assert.ok(C.qa(a,await repo.brain(owner)).issues.some(i=>i.code==='STANDARD_QUESTIONS'));

    // The funder's own questions replace the standard set; the earlier draft is kept.
    a=await svc.handle(owner,{action:'attach_application',application_id:a.id,revision:a.revision,text:'1. Describe the program this grant would support. Maximum 250 words.\n2. Organization name'});
    assert.ok(a.questions.length>=1&&a.questions.every(q=>!q.standard_set));
    assert.ok(a.content.standard_draft_archive.answers.some(x=>x.draft_text.includes('40 alumni')));
    assert.equal(a.content.reconciliation_preview??null,null);
  }finally{await pg.close();}
});

test('a funder source with no AI language: strategy runs without the AI form and the badge says not stated',async()=>{
  const {pg,owner,svc,ai}=await setup();
  try{
    let a=await svc.handle(owner,{action:'new_application',funder_name:'Synthetic Charitable Trust',grant_program_name:'Community grants',
      text:'1. Describe the program and the people it serves. Maximum 250 words.\nApplicants must be 501(c)(3) organizations. No grants for political purposes.'});
    assert.equal(a.content.primary_program_id??null,null);
    const out=await svc.handle(owner,{action:'strategy',application_id:a.id,revision:a.revision});
    assert.ok(out.job,'strategy is queued instead of stopping for a program choice');
    assert.equal(out.app.content.primary_program_id,ACADEMY);
    assert.equal(out.app.content.program_selection.status,'PROPOSED');
    const r=out.app.content.ai_conditions;
    assert.equal(r.method,'AUTOMATIC_SCAN');
    assert.deepEqual([r.preparation,r.editing,r.substantive_generation,r.disclosure],['NOT_STATED','NOT_STATED','NOT_STATED','NOT_STATED']);
    assert.equal(r.responsible_human,'Workspace owner');
    assert.equal(r.scan.sources.length,1);
    assert.equal(r.checked_date,new Date().toISOString().slice(0,10));
    const view=await open(svc,owner,out.app);
    assert.match(view.ai_condition_review.badge,/^Funder AI policy: not stated \(checked /);
    assert.equal(item(view.readiness,'ai_policy').status,'DONE');
    assert.equal(ai.calls.length,0,'queueing strategy makes no model call');
    // Approving the strategy confirms OA's suggested program.
    a=await svc.handle(owner,{action:'save_application',application_id:view.id,revision:view.revision,application:{strategy:{primary_case:'Lead with documented alumni outcomes.'},strategy_approved:true}});
    assert.equal(a.content.program_selection.status,'CONFIRMED');
  }finally{await pg.close();}
});

test('a source that prohibits AI-generated applications blocks drafting and shows the quote',async()=>{
  const {pg,owner,svc,ai}=await setup();
  try{
    const a=await svc.handle(owner,{action:'new_application',funder_name:'Synthetic Fund',grant_program_name:'Youth grants',
      text:'1. Describe the program. Maximum 250 words.\nApplications prepared with generative AI will not be considered.'});
    const view=await open(svc,owner,a);
    const ai_item=item(view.readiness,'ai_policy');
    assert.equal(view.readiness.can_draft,false);
    assert.equal(ai_item.status,'BLOCKER');
    assert.match(ai_item.detail,/Applications prepared with generative AI will not be considered/);
    await assert.rejects(svc.handle(owner,{action:'prepare_first_draft',application_id:a.id,revision:a.revision}),/prohibits AI-generated applications: “Applications prepared with generative AI will not be considered\.”/);
    await assert.rejects(svc.handle(owner,{action:'strategy',application_id:a.id,revision:a.revision}),/prohibits AI-generated applications/);
    assert.equal(ai.calls.length,0);
  }finally{await pg.close();}
});

test('disclosure rules and AI mentions are flagged for a glance but do not block drafting',async()=>{
  const {pg,owner,svc,repo}=await setup();
  try{
    let a=await svc.handle(owner,{action:'new_application',funder_name:'Synthetic Fund',grant_program_name:'Youth grants',
      text:'1. Describe the program. Maximum 250 words.\nApplicants who use AI tools must disclose that use in the final question.'});
    const view=await open(svc,owner,a);
    assert.equal(view.readiness.can_draft,true);
    assert.equal(item(view.readiness,'ai_policy').status,'SUGGESTED');
    assert.match(item(view.readiness,'ai_policy').detail,/must disclose that use/);
    a=await draftAll(svc,owner,a);
    assert.equal(a.content.ai_conditions.disclosure,'REQUIRED');
    assert.ok(C.qa(a,await repo.brain(owner)).issues.some(i=>i.code==='AI_DISCLOSURE'),'the disclosure is still required before final approval');
  }finally{await pg.close();}
});

test('an owner can require a sourced review for every application; managers cannot change the policy',async()=>{
  const {pg,owner,manager,svc,repo}=await setup();
  try{
    const policy={stance:'REQUIRE_SOURCE_REVIEW',responsible_human:'Synthetic owner'};
    await assert.rejects(svc.handle(manager,{action:'save_ai_policy',brain_revision:(await repo.brain(owner)).revision,policy}),/Executive approval/);
    await assert.rejects(svc.handle(owner,{action:'save_ai_policy',brain_revision:(await repo.brain(owner)).revision,policy:{stance:'ANYTHING',responsible_human:'X'}}),/Choose how AI may be used/);
    await svc.handle(owner,{action:'save_ai_policy',brain_revision:(await repo.brain(owner)).revision,policy});
    assert.equal((await repo.brain(owner)).ai_policy.stance,'REQUIRE_SOURCE_REVIEW');
    const a=await svc.handle(owner,{action:'new_application',funder_name:'Synthetic Fund',grant_program_name:'Youth grants',text:'1. Describe the program. Maximum 250 words.'});
    const view=await open(svc,owner,a);
    assert.equal(item(view.readiness,'ai_policy').status,'BLOCKER');
    assert.match(item(view.readiness,'ai_policy').detail,/requires a sourced review/);
    // A person's sourced review unlocks drafting again.
    const reviewed=await require('./helpers/grant-proposal').reviewSyntheticAI(repo,owner,await repo.app(owner,a.id));
    assert.equal(item((await open(svc,owner,reviewed)).readiness,'ai_policy').status,'DONE');
  }finally{await pg.close();}
});

test('true blockers: a passed deadline and a failed eligibility rule',()=>{
  const now=new Date('2026-12-07T15:00:00Z');
  const taxFact={id:C.randomUUID(),org_id:ORG,program_id:null,fact_key:'tax_status',display_name:'Tax status',value:'501(c)(4)',verification_status:'APPROVED',external_use_allowed:true,grant_use_allowed:true,sensitivity_level:'PUBLIC',source_reference:'Synthetic',source_locator:'p1'};
  const brain={revision:1,facts:[taxFact],documents:[],programs:[{id:ACADEMY,name:'Synthetic Professional Academy',status:'ACTIVE'}],ai_policy:null};
  const app={id:C.randomUUID(),org_id:ORG,revision:1,questions:[],answers:[],content:{primary_program_id:ACADEMY,deadline:'2026-04-01',
    eligibility:[{id:C.randomUUID(),rule:'Applicant is a 501(c)(3)',fact_key:'tax_status',operator:'EXACT',expected_value:'501(c)(3)'}]}};
  const reading=G.read([],app);
  let r=Readiness.evaluate(app,brain,reading,{now});
  assert.equal(r.can_draft,false);
  assert.equal(item(r,'deadline').status,'BLOCKER');assert.match(item(r,'deadline').detail,/Apr 1, 2026, has passed/);
  assert.equal(item(r,'eligibility').status,'BLOCKER');assert.match(item(r,'eligibility').detail,/501\(c\)\(3\)/);
  // One day of grace for time zones; future and yearless deadlines never block.
  app.content.deadline='2026-12-06';assert.equal(item(Readiness.evaluate(app,brain,reading,{now}),'deadline').status,'DONE');
  app.content.deadline='April 1';assert.equal(item(Readiness.evaluate(app,brain,reading,{now}),'deadline').status,'SUGGESTED');
  app.content.deadline='2027-04-01';assert.match(item(Readiness.evaluate(app,brain,reading,{now}),'deadline').detail,/Apr 1, 2027 \(115 days away\)/);
  taxFact.value='501(c)(3)';assert.equal(item(Readiness.evaluate(app,brain,reading,{now}),'eligibility').status,'DONE');
  assert.equal(Readiness.evaluate(app,brain,reading,{now}).can_draft,true);
});

test('the AI scan separates applicant rules from funder-side use and ordinary words',()=>{
  const reading=t=>({sources:[{id:'d1',title:'Synthetic RFP'}],complete:true,included_source_characters:t.length,total_source_characters:t.length,blocks:[{document_id:'d1',title:'Synthetic RFP',locator:'p1',text:t}]});
  const kinds=t=>Policy.scan(reading(t)).matches.map(m=>m.kind);
  assert.deepEqual(kinds('Reviewers may not use AI tools to score applications.'),['FUNDER_SIDE']);
  assert.deepEqual(kinds('We fund AI literacy programs for youth in Haiti.'),['MENTION']);
  assert.deepEqual(kinds('Our trustees said the aid would continue.'),[]);
  assert.deepEqual(kinds('Do not use ChatGPT or similar tools to write your responses.'),['PROHIBITION']);
  assert.deepEqual(kinds('Describe any use of artificial intelligence in preparing this proposal.'),['DISCLOSURE']);
  assert.ok(Policy.scan(reading('Applicants must not submit AI-generated proposals.')).prohibition,'the original narrow rule still counts');
});

test('a stale review is replaced by a fresh scan unless it recorded a prohibition',async()=>{
  const {pg,owner,svc,repo}=await setup();
  try{
    let a=await svc.handle(owner,{action:'new_application',funder_name:'Synthetic Fund',grant_program_name:'Youth grants',text:'1. Describe the program. Maximum 250 words.'});
    a=await require('./helpers/grant-proposal').reviewSyntheticAI(repo,owner,await repo.app(owner,a.id));
    assert.equal(Policy.effective(a,await repo.brain(owner)).automatic,false);
    a=await svc.handle(owner,{action:'save_application',application_id:a.id,revision:a.revision,application:{application_cycle:'2027 cycle'}});
    let view=await open(svc,owner,a);
    assert.equal(item(view.readiness,'ai_policy').status,'DONE','a changed cycle triggers a fresh scan, not a block');
    assert.equal(view.ai_condition_review.automatic,true);
    // A stale prohibition still needs a person.
    const stored=await repo.app(owner,a.id);
    stored.content.ai_conditions={...(await require('./helpers/grant-proposal').aiReview(stored,await repo.brain(owner))).content.ai_conditions,substantive_generation:'PROHIBITED'};
    const brain=await repo.brain(owner);
    assert.equal(Policy.effective(stored,brain,G.read([],stored)).needs_review,true);
  }finally{await pg.close();}
});

test('OA suggests the program with the most approved results when no wording matches',()=>{
  const facts=[
    {id:'a',org_id:ORG,program_id:FINCAP,fact_key:'schedule',display_name:'Schedule',value:'Weekly.',verification_status:'APPROVED',external_use_allowed:true,grant_use_allowed:true,sensitivity_level:'PUBLIC',source_reference:'S',source_locator:'p'},
    {id:'b',org_id:ORG,program_id:FINCAP,fact_key:'staff',display_name:'Staff',value:'Two staff.',verification_status:'APPROVED',external_use_allowed:true,grant_use_allowed:true,sensitivity_level:'PUBLIC',source_reference:'S',source_locator:'p'},
    {id:'c',org_id:ORG,program_id:ACADEMY,fact_key:'alumni_outcomes',display_name:'Alumni outcomes',value:'40 alumni.',verification_status:'APPROVED',external_use_allowed:true,grant_use_allowed:true,sensitivity_level:'PUBLIC',source_reference:'S',source_locator:'p'},
  ];
  const brain={revision:1,facts,documents:[],programs:[{id:FINCAP,name:'B',status:'PLANNING'},{id:ACADEMY,name:'A',status:'PLANNING'}]};
  const app={id:C.randomUUID(),org_id:ORG,content:{grant_program_name:'General support'},questions:[],answers:[]};
  const pick=First.chooseProgram(brain,app);
  assert.equal(pick.id,ACADEMY);assert.match(pick.reason,/most approved results \(1\)/);
  assert.equal(First.chooseProgram({...brain,facts:[]},app),null,'programs without approved facts are not guessed');
});
