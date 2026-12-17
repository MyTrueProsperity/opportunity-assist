"use strict";
// Fix plan 3.2: conflicts become one decision card, the legal name history is
// one fact, results from the organization's own reports default to "Ready
// pending your OK", and Truth Review is sorted by what blocks an application
// with bulk decisions. Synthetic organization and documents.
const test=require('node:test'),assert=require('node:assert/strict');
const C=require('../netlify/lib/grant-factory/core');
const Review=require('../netlify/lib/grant-factory/fact-review');
const Profile=require('../netlify/lib/grant-factory/portal-profile');
const {service}=require('../netlify/lib/grant-factory/service');
const {createTestRepo,ORG}=require('./helpers/grant-db');

const IRS='a1111111-1111-4111-8111-111111111111',AMEND='a2222222-2222-4222-8222-222222222222',IMPACT='a3333333-3333-4333-8333-333333333333',
  MINUTES='a4444444-4444-4444-8444-444444444444',BUDGET='a5555555-5555-4555-8555-555555555555',PLAN='a6666666-6666-4666-8666-666666666666';
const OLD_NAME='b1111111-1111-4111-8111-111111111111',NEW_NAME='b2222222-2222-4222-8222-222222222222',OLD_AGAIN='b3333333-3333-4333-8333-333333333333';
const EIN='c1111111-1111-4111-8111-111111111111',ADDRESS='c2222222-2222-4222-8222-222222222222',ALUMNI='c3333333-3333-4333-8333-333333333333',
  MEETING='c4444444-4444-4444-8444-444444444444',TARGET='c5555555-5555-4555-8555-555555555555',ACTUAL='c6666666-6666-4666-8666-666666666666',
  PLANNED='c7777777-7777-4777-8777-777777777777',LOW='c8888888-8888-4888-8888-888888888888',PROGRAM_FACT='c9999999-9999-4999-8999-999999999999';
const PROGRAM='d1111111-1111-4111-8111-111111111111';
const doc=(id,title,document_type,text,external=false)=>({table:'gf_documents',id,content:{title,document_type,status:'AVAILABLE',extraction_status:'COMPLETE',
  external_use_allowed:external,sensitivity_level:'INTERNAL',verification_status:'VERIFIED',version:1,blocks:[{id:'p1',locator:'p1',text}]}});
const pending=(id,source,quote,extra)=>({table:'gf_facts',id,content:{org_id:ORG,program_id:null,verification_status:'NEEDS_VERIFICATION',external_use_allowed:false,grant_use_allowed:false,
  internal_only:false,sensitivity_level:'INTERNAL',...(source?{source_document_id:source,source_reference:'Synthetic source',source_locator:'p1',source_quote:quote}:{}),...extra}});
async function setup(){
  const f=await createTestRepo();
  await f.repo.writeBrain(f.owner,await f.repo.brain(f.owner),[
    doc(IRS,'IRS determination letter','IRS_DETERMINATION',"BANK ROLL'D INC. EIN 12-3456789. Exempt under section 501(c)(3).",true),
    doc(AMEND,'Articles amendment','ARTICLES_AMENDMENT','The name of the corporation is changed to Institute of Bright Minds, Inc.',true),
    doc(IMPACT,'2025 impact report','IMPACT_REPORT','123 alumni have documented outcomes, attending 30 colleges. About 40 alumni may have found jobs.'),
    doc(MINUTES,'Board minutes, March','BOARD_MINUTES','The board discussed moving the spring gala to May.'),
    doc(BUDGET,'2026 budget','ORGANIZATIONAL_BUDGET','Target budget of $600,000 for 2027. Annual operating budget is $450,000.'),
    doc(PLAN,'Academy plan','PROGRAM_PLAN','The academy plans to enroll 30 students in 2027.'),
    {table:'gf_programs',id:PROGRAM,content:{name:'Synthetic Academy',status:'PLANNING',tags:[]}},
    // The legal name, as Bill's data had it: the old name marked Internal Only, the new one waiting as a proposal.
    pending(OLD_NAME,IRS,"BANK ROLL'D INC.",{fact_key:'current_legal_name',display_name:'Current legal name',value:"BANK ROLL'D INC.",verification_status:'INTERNAL_ONLY',internal_only:true}),
    pending(NEW_NAME,AMEND,'Institute of Bright Minds, Inc.',{fact_key:'proposed_new_legal_name',display_name:'Proposed new legal name',value:'Institute of Bright Minds, Inc.'}),
    pending(OLD_AGAIN,null,null,{fact_key:'legal_name',display_name:'Legal name',value:"Bank Roll'd Inc.",source_reference:'Old website',source_locator:'Footer'}),
    pending(EIN,IRS,'EIN 12-3456789',{fact_key:'ein',display_name:'EIN',value:'12-3456789'}),
    pending(ADDRESS,null,null,{fact_key:'mailing_address',display_name:'Mailing address',value:'123 Main Street, Suite 4, Sanford, FL 32771'}),
    pending(ALUMNI,IMPACT,'123 alumni have documented outcomes, attending 30 colleges.',{fact_key:'alumni_outcomes',display_name:'Alumni outcomes',category:'Results',value:'123 alumni have documented outcomes, attending 30 colleges.',verification_status:'INTERNAL_ONLY',internal_only:true}),
    pending(MEETING,MINUTES,'The board discussed moving the spring gala to May.',{fact_key:'gala_timing',display_name:'Gala timing',value:'The board discussed moving the spring gala to May.'}),
    pending(TARGET,BUDGET,'Target budget of $600,000 for 2027.',{fact_key:'budget_target',display_name:'Budget target',value:'Target budget of $600,000 for 2027.'}),
    pending(ACTUAL,BUDGET,'Annual operating budget is $450,000.',{fact_key:'operating_budget',display_name:'Annual operating budget',value:'$450,000'}),
    pending(PLANNED,PLAN,'The academy plans to enroll 30 students in 2027.',{fact_key:'academy_enrollment_plan',display_name:'Academy enrollment plan',value:'The academy plans to enroll 30 students in 2027.',temporal_context:'PLANNED'}),
    pending(LOW,IMPACT,'About 40 alumni may have found jobs.',{fact_key:'alumni_jobs',display_name:'Alumni employment',category:'Results',value:'About 40 alumni may have found jobs.',confidence:'LOW'}),
    pending(PROGRAM_FACT,null,null,{program_id:PROGRAM,fact_key:'academy_schedule',display_name:'Academy schedule',value:'Classes meet four days a week.',source_reference:'Academy plan',source_locator:'p2'}),
  ]);
  return {...f,svc:service(f.repo,{enabled:false},{dispatch:async()=>{}})};
}
const review=async(svc,ctx)=>(await svc.handle(ctx,{action:'bootstrap'}));
const factsOf=async(repo,ctx)=>new Map((await repo.brain(ctx)).facts.map(f=>[f.id,f]));

test('values that mean the same thing compare equal; different ones do not',()=>{
  const n=Review.normalize;
  assert.equal(n('legal_name',"BANK ROLL'D INC."),n('legal_name',"Bank Roll'd Inc."));
  assert.equal(n('ein','12-3456789'),n('ein','123456789'));
  assert.equal(n('tax_exemption_date','January 5, 2021'),n('tax_exemption_date','2021-01-05'));
  assert.equal(n('tax_exemption_date','1/5/2021'),'2021-01-05');
  assert.equal(n('mailing_address','123 Main Street, Suite 4'),n('mailing_address','123 Main St., Ste 4'));
  assert.equal(n('website','https://www.example.org/'),n('website','example.org'));
  assert.equal(n('tax_status','Tax-exempt under 501(c)(3)'),n('tax_status','501(c)(3) public charity'));
  assert.notEqual(n('ein','12-3456789'),n('ein','98-7654321'));
  assert.notEqual(n('legal_name','Institute of Bright Minds, Inc.'),n('legal_name',"Bank Roll'd Inc."));
  assert.deepEqual(Review.subjectOf({fact_key:'proposed_new_legal_name',display_name:'Proposed new legal name'}).role,'PROPOSED');
  assert.deepEqual(Review.subjectOf({fact_key:'former_legal_name',display_name:'Former legal name'}),{subject:'legal_name',field:Profile.FIELDS[0],role:'FORMER'});
  assert.equal(Review.subjectOf({fact_key:'dba',display_name:'DBA'}),null,'a DBA is not a former legal name');
});

test('the current and proposed legal names become one decision card; deciding records the name history',async()=>{
  const {pg,owner,manager,svc,repo}=await setup();
  try{
    let boot=await review(svc,owner),r=boot.fact_review;
    assert.equal(r.conflicts.length,1);
    const card=r.conflicts[0];
    assert.equal(card.subject,'legal_name');
    assert.deepEqual(card.values.map(v=>[v.value,v.role,v.facts.length]),[["BANK ROLL'D INC.",'CURRENT',2],['Institute of Bright Minds, Inc.','PROPOSED',1]]);
    assert.ok(r.queue.filter(x=>[NEW_NAME,OLD_AGAIN].includes(x.id)).every(x=>x.conflict==='Legal name'),'the name facts wait for the card, not for one-by-one review');
    // Bulk approval refuses a fact that is part of an open decision.
    const facts=await factsOf(repo,owner);
    await assert.rejects(svc.handle(owner,{action:'bulk_review',brain_revision:boot.brain.revision,reviewed:true,decisions:[{id:NEW_NAME,revision:facts.get(NEW_NAME).revision,decision:'approve'}]}),/Decide the legal name in its decision card first/);
    const seen=card.values.flatMap(v=>v.facts.map(f=>({id:f.id,revision:f.revision})));
    const decision={action:'resolve_fact_subject',brain_revision:boot.brain.revision,subject:'legal_name',facts:seen,current:'Institute of Bright Minds, Inc.',
      others:[{value:"BANK ROLL'D INC.",role:'FORMER'}],share_former:true,name_change:{effective_date:'2025-03-01',irs_accepted:'YES',irs_accepted_date:'2025-06-15'}};
    await assert.rejects(svc.handle(manager,decision),/Executive approval is required/);
    await assert.rejects(svc.handle(owner,{...decision,others:[]}),/Choose what “BANK ROLL'D INC\.” is/);
    await assert.rejects(svc.handle(owner,{...decision,facts:seen.map(x=>({...x,revision:x.revision+1}))}),/changed since you opened them/);
    await assert.rejects(svc.handle(owner,{...decision,name_change:{effective_date:'2099-01-01'}}),/takes effect later is a proposed name/);
    await svc.handle(owner,decision);
    const after=await factsOf(repo,owner);
    const current=after.get(NEW_NAME),former=after.get(OLD_NAME),dup=after.get(OLD_AGAIN);
    assert.deepEqual([current.fact_key,current.display_name,current.verification_status,current.grant_use_allowed,current.temporal_context],['legal_name','Legal name','VERIFIED',true,'CURRENT']);
    assert.equal(current.source_quote,'Institute of Bright Minds, Inc.','its source is kept');
    assert.deepEqual([former.fact_key,former.display_name,former.internal_only,former.grant_use_allowed,former.temporal_context],['former_legal_name','Former legal name',false,true,'HISTORICAL']);
    assert.deepEqual([dup.verification_status,dup.superseded_by],['SUPERSEDED',OLD_NAME],'the duplicate old name is kept in history, not deleted');
    const history=[...after.values()].find(f=>f.fact_type==='NAME_HISTORY');
    assert.deepEqual(history.name_history,{current_legal_name:'Institute of Bright Minds, Inc.',former_names:["BANK ROLL'D INC."],effective_date:'2025-03-01',irs_accepted:'YES',irs_accepted_date:'2025-06-15'});
    assert.equal(history.value,"Institute of Bright Minds, Inc. is the organization’s legal name, effective March 1, 2025. Former legal name: BANK ROLL'D INC. The IRS has accepted the name change (June 15, 2025).");
    assert.ok(C.factAllowed(history),'the history is usable in drafts');
    boot=await review(svc,owner);r=boot.fact_review;
    assert.equal(r.conflicts.length,0);
    assert.equal(r.name_history.irs_accepted,'YES');
    const profile=boot.portal_profile.fields;
    assert.equal(profile.find(f=>f.id==='legal_name').value,'Institute of Bright Minds, Inc.');
    assert.match(profile.find(f=>f.id==='other_names').value,/BANK ROLL'D INC\./);
    // The name history dialog reopens the same decision later; the former name stays former.
    const again=r.legal_name;
    assert.deepEqual(again.values.map(v=>v.role).sort(),['CURRENT','FORMER']);
    await svc.handle(owner,{action:'resolve_fact_subject',brain_revision:boot.brain.revision,subject:'legal_name',facts:again.values.flatMap(v=>v.facts.map(f=>({id:f.id,revision:f.revision}))),
      current:'Institute of Bright Minds, Inc.',others:[{value:'Bright Minds Academy, Inc.',role:'FORMER'}],share_former:true,name_change:{effective_date:'2025-03-01',irs_accepted:'YES',irs_accepted_date:'2025-06-15'}});
    const h=(await review(svc,owner)).fact_review.name_history;
    assert.deepEqual(h.former_names,['Bright Minds Academy, Inc.',"BANK ROLL'D INC."]);
  }finally{await pg.close();}
});

test('a conflicting EIN is decided once; duplicates of the chosen value are merged into history',async()=>{
  const {pg,owner,svc,repo}=await setup();
  try{
    const b=await repo.brain(owner);
    const SAME=C.randomUUID(),WRONG=C.randomUUID();
    await repo.writeBrain(owner,b,[pending(SAME,null,null,{fact_key:'federal_ein',display_name:'Federal EIN',value:'123456789',source_reference:'Bank letter',source_locator:'p1'}),
      pending(WRONG,null,null,{fact_key:'ein',display_name:'EIN',value:'98-7654321',source_reference:'Old W-9',source_locator:'p1'})]);
    const boot=await review(svc,owner);
    const card=boot.fact_review.conflicts.find(g=>g.subject==='ein');
    assert.ok(card,'two different EINs are a conflict');
    assert.equal(boot.fact_review.conflicts[0].subject,'legal_name','eligibility basics come in their usual order');
    assert.deepEqual(card.values.map(v=>v.facts.length),[2,1]);
    await assert.rejects(svc.handle(owner,{action:'resolve_fact_subject',brain_revision:boot.brain.revision,subject:'ein',facts:card.values.flatMap(v=>v.facts.map(f=>({id:f.id,revision:f.revision}))),current:'12-3456789',others:[{value:'98-7654321',role:'FORMER'}]}),/Choose what 98-7654321 is/);
    await svc.handle(owner,{action:'resolve_fact_subject',brain_revision:boot.brain.revision,subject:'ein',facts:card.values.flatMap(v=>v.facts.map(f=>({id:f.id,revision:f.revision}))),current:'12-3456789',others:[{value:'98-7654321',role:'WRONG'}],notes:'The W-9 was for another entity.'});
    const after=await factsOf(repo,owner);
    assert.equal(after.get(EIN).verification_status,'VERIFIED','the fact quoted from the IRS letter is kept as the EIN');
    assert.deepEqual([after.get(SAME).verification_status,after.get(SAME).superseded_by],['SUPERSEDED',EIN]);
    assert.deepEqual([after.get(WRONG).verification_status,after.get(WRONG).conflict_resolution.note],['SUPERSEDED','Marked wrong or outdated: The W-9 was for another entity.']);
    assert.ok(!(await review(svc,owner)).fact_review.conflicts.some(g=>g.subject==='ein'));
  }finally{await pg.close();}
});

test('defaults: own-report results are ready pending your OK, notes and budget targets stay internal, and nothing is approved by a suggestion',async()=>{
  const {pg,owner,svc,repo}=await setup();
  try{
    const a=await svc.handle(owner,{action:'new_application',funder_name:'Synthetic Fund',grant_program_name:'Academy grants'});
    await svc.handle(owner,{action:'save_application',application_id:a.id,revision:a.revision,application:{primary_program_id:PROGRAM}});
    const r=(await review(svc,owner)).fact_review,item=id=>r.queue.find(x=>x.id===id);
    assert.deepEqual(item(ALUMNI).suggestion.decision,'approve');
    assert.equal(item(ALUMNI).suggestion.label,'Ready pending your OK');
    assert.match(item(ALUMNI).suggestion.reason,/own impact report\. Internal Only may be stricter than you need/);
    assert.equal(item(EIN).suggestion.decision,'approve','basics from official documents too');
    assert.equal(item(MEETING).suggestion.decision,'private');
    assert.equal(item(TARGET).suggestion.decision,'private');
    assert.equal(item(ACTUAL).suggestion,null,'an actual budget figure is not a target');
    assert.equal(item(PLANNED).suggestion.decision,'planned');
    assert.equal(item(LOW).suggestion,null,'a low-confidence extraction gets no default');
    assert.equal(item(ADDRESS).suggestion,null,'no source document, no default');
    // Sorted by what blocks an application: eligibility basics first, in order.
    assert.deepEqual(r.queue.filter(x=>x.tier===1).map(x=>x.id),[OLD_NAME,OLD_AGAIN,EIN,ADDRESS]);
    assert.equal(item(OLD_NAME).conflict,'Legal name','the Internal Only legal name from the IRS letter is back in view, inside its decision');
    assert.equal(item(PROGRAM_FACT).tier,2);
    assert.equal(item(PROGRAM_FACT).reason,'Used by Synthetic Fund.');
    assert.equal(item(ACTUAL).tier,3);
    assert.equal(item(ALUMNI).tier,4);
    assert.deepEqual(r.queue.map(x=>x.tier),[...r.queue.map(x=>x.tier)].sort((x,y)=>x-y));
    // Nothing became usable on its own.
    const facts=await factsOf(repo,owner);
    for(const id of [ALUMNI,EIN,MEETING,PLANNED])assert.ok(!C.factAllowed(facts.get(id)),id);
  }finally{await pg.close();}
});

test('bulk review: approve several facts with their sources, approve a source with them, keep others internal',async()=>{
  const {pg,owner,svc,repo}=await setup();
  try{
    let boot=await review(svc,owner),facts=await factsOf(repo,owner);
    const d=(id,decision)=>({id,revision:facts.get(id).revision,decision});
    const base={action:'bulk_review',brain_revision:boot.brain.revision};
    await assert.rejects(svc.handle(owner,{...base,decisions:[d(EIN,'approve')]}),/Confirm that you checked these facts/);
    const noSource=C.randomUUID();
    await repo.writeBrain(owner,await repo.brain(owner),[pending(noSource,null,null,{fact_key:'year_founded',display_name:'Year founded',value:'2016'})]);
    boot=await review(svc,owner);facts=await factsOf(repo,owner);
    await assert.rejects(svc.handle(owner,{...base,brain_revision:boot.brain.revision,reviewed:true,decisions:[d(noSource,'approve')]}),/no source yet, so they cannot be approved: Year founded/);
    await assert.rejects(svc.handle(owner,{...base,brain_revision:boot.brain.revision,reviewed:true,decisions:[d(EIN,'approve')],approve_sources:[MINUTES]}),/Approve a source only together with a fact from it/);
    await assert.rejects(svc.handle(owner,{...base,brain_revision:boot.brain.revision,reviewed:true,decisions:[{...d(EIN,'approve'),revision:99}]}),/changed since you opened this review/);
    await svc.handle(owner,{...base,brain_revision:boot.brain.revision,reviewed:true,approve_sources:[IMPACT,PLAN],
      decisions:[d(EIN,'approve'),d(ALUMNI,'approve'),d(MEETING,'private'),d(PLANNED,'planned')]});
    const b=await repo.brain(owner),usable=new Set(C.authorizedFacts(b).map(f=>f.id)),after=new Map(b.facts.map(f=>[f.id,f]));
    assert.ok(usable.has(EIN)&&usable.has(ALUMNI)&&usable.has(PLANNED),'approved facts, and the result from the newly approved report, are usable');
    assert.equal(after.get(ALUMNI).verification_status,'VERIFIED');
    assert.equal(after.get(ALUMNI).internal_only,false);
    assert.equal(after.get(PLANNED).verification_status,'PROJECTED');
    assert.deepEqual([after.get(MEETING).verification_status,usable.has(MEETING)],['INTERNAL_ONLY',false]);
    assert.equal(b.documents.find(x=>x.id===IMPACT).external_use_allowed,true);
    assert.equal(b.documents.find(x=>x.id===MINUTES).external_use_allowed,false);
  }finally{await pg.close();}
});
