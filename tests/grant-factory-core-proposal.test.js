"use strict";
// Fix plan 2.1: the Core Proposal. Every section at three lengths from
// approved facts, with sentence-level citations, planned work kept as plans,
// only affected sections rebuilt when facts change, and funder answers that
// start from the matching section. Synthetic organization facts; stand-in AI.
const test=require('node:test'),assert=require('node:assert/strict');
const C=require('../netlify/lib/grant-factory/core');
const Core=require('../netlify/lib/grant-factory/core-proposal');
const {service}=require('../netlify/lib/grant-factory/service');
const {createTestRepo,ORG}=require('./helpers/grant-db');

const ACADEMY='66666666-6666-4666-8666-666666666666',COMMUNITY='99999999-9999-4999-8999-999999999999';
const fact=(fact_key,display_name,value,extra={})=>({table:'gf_facts',id:C.randomUUID(),content:{org_id:ORG,program_id:null,fact_key,display_name,value,
  verification_status:'APPROVED',external_use_allowed:true,grant_use_allowed:true,sensitivity_level:'PUBLIC',source_reference:'Synthetic annual report',source_locator:'p2',...extra}});
async function setup(){
  const f=await createTestRepo();
  await f.repo.writeBrain(f.owner,await f.repo.brain(f.owner),[
    {table:'gf_programs',id:ACADEMY,content:{name:'Synthetic Professional Academy',status:'PLANNING',tags:['workforce']}},
    {table:'gf_programs',id:COMMUNITY,content:{name:'Synthetic Community Programming',status:'ACTIVE',tags:['financial capability']}},
    fact('mission','Mission','The organization helps young adults build careers and financial stability.'),
    fact('history','History','The organization was founded in 2016 in Sanford and has served families since.'),
    fact('need','Local need','In the service area, 38% of young adults are not working or in school.'),
    fact('population_served','Population served','The organization serves 120 young adults each year in Seminole County.'),
    fact('alumni_outcomes','Alumni outcomes','123 alumni have documented outcomes, with graduates attending 30 colleges.',{program_id:ACADEMY,category:'Results'}),
    fact('evaluation_method','Evaluation method','Staff measure outcomes with pre and post surveys and track placement at 6 months.'),
    fact('board','Board of directors','A board of 7 directors governs the organization and meets quarterly.'),
    fact('executive_director','Executive director','The executive director has led youth workforce programs for 15 years.'),
    fact('operating_budget','Annual operating budget','The annual operating budget is $450,000.'),
    fact('funding_mix','Funding mix and sustainability','Revenue comes from foundations, corporate partners and earned income from training contracts.'),
    fact('academy_plan','Academy enrollment plan','The academy plans to enroll 30 participants in its first cohort in 2027.',{program_id:ACADEMY,temporal_context:'PLANNED',verification_status:'PROJECTED'}),
    fact('workshops','Financial capability workshops','Community workshops on budgeting and credit reached 210 families in 2025.',{program_id:COMMUNITY}),
  ]);
  const calls=[];
  const ai={enabled:true,calls,async call(task,data){calls.push({task,data});
    if(task!=='write')throw Error('Unexpected '+task);
    const used=data.evidence.slice(0,2);
    return {data:{status:'DRAFTED',answer:used.map(e=>e.value).join(' '),evidence_ids:used.map(e=>e.id),warnings:[],missing_information:[]},usage:{input_tokens:0,output_tokens:0},model:'synthetic'};}};
  return {...f,ai,svc:service(f.repo,ai)};
}
async function generate(svc,ctx){
  let out=await svc.handle(ctx,{action:'core_proposal'});
  for(const id of out.core.pending)out=await svc.handle(ctx,{action:'core_proposal_section',question_id:id,revision:out.app.revision});
  return out;
}

test('with no application, Generate core proposal writes every section at three lengths, cited, with plans labeled',async()=>{
  const {pg,owner,svc,ai,repo}=await setup();
  try{
    // An owner's strict per-funder AI policy does not apply: the Core Proposal answers no funder.
    await svc.handle(owner,{action:'save_ai_policy',brain_revision:(await repo.brain(owner)).revision,policy:{stance:'REQUIRE_SOURCE_REVIEW',responsible_human:'Synthetic owner'}});
    let out=await svc.handle(owner,{action:'core_proposal'});
    assert.equal(out.core.counts.total,(Core.SECTIONS.length+2)*3);
    assert.equal(out.core.pending.length,out.core.counts.total);
    out=await generate(svc,owner);
    assert.equal(out.core.counts.current,out.core.counts.total,'every section and length is written and current');
    for(const s of out.core.sections){
      assert.deepEqual(s.lengths.map(l=>l.length),['short','medium','long'],s.title);
      for(const l of s.lengths){
        assert.ok(l.text.trim(),s.title+' '+l.length);
        assert.ok(l.evidence.length>0,'cited: '+s.title);
        assert.ok(l.sentences.some(x=>x.fact_ids.length),'a sentence links to its fact: '+s.title);
      }
    }
    // Each section leads with facts on its own topic.
    const lead=key=>out.core.sections.find(s=>s.key===key).lengths[0].evidence[0].label;
    assert.deepEqual(['mission','budget','evaluation','capacity','sustainability'].map(lead),['Mission','Annual operating budget','Evaluation method','Board of directors','Funding mix and sustainability']);
    const academy=out.core.sections.find(s=>s.key==='program:'+ACADEMY);
    assert.equal(academy.title,'Program description: Synthetic Professional Academy');
    assert.ok(academy.lengths[0].evidence.some(e=>e.planned&&/plans to enroll 30/.test(e.value)),'planned work is labeled as planned');
    assert.ok(academy.lengths[0].evidence.every(e=>e.id!==undefined&&!/210 families/.test(e.value)),'a program section uses only its own program and organization facts');
    // Every write call was a Core Proposal section; limits are three sizes.
    assert.ok(ai.calls.every(c=>c.task==='write'&&c.data.core_proposal&&!c.data.core_proposal_section));
    assert.deepEqual([...new Set(ai.calls.map(c=>c.data.question.limit_value))].sort((a,b)=>a-b),[110,275,550]);
    // It never appears as an application.
    const boot=await svc.handle(owner,{action:'bootstrap'});
    assert.equal(boot.applications.length,0);
  }finally{await pg.close();}
});

test('when a fact changes, only the sections built on it go out of date and are rebuilt',async()=>{
  const {pg,owner,svc,repo,ai}=await setup();
  try{
    let out=await generate(svc,owner);
    const b=await repo.brain(owner),budget=b.facts.find(f=>f.fact_key==='operating_budget');
    const using=out.core.sections.flatMap(s=>s.lengths.filter(l=>l.evidence.some(e=>e.id===budget.id)).map(l=>s.key+':'+l.length));
    assert.ok(using.length>0&&using.length<out.core.counts.total);
    await svc.handle(owner,{action:'save_fact',brain_revision:b.revision,fact:{...budget,value:'The annual operating budget is $480,000.'}});
    out=await svc.handle(owner,{action:'core_proposal'});
    const stale=out.core.sections.flatMap(s=>s.lengths.filter(l=>l.state==='STALE').map(l=>s.key+':'+l.length));
    assert.ok(stale.length>0);
    assert.ok(stale.length<out.core.counts.total,'unaffected sections stay current');
    assert.equal(out.core.pending.length,stale.length);
    const before=ai.calls.length;
    out=await generate(svc,owner);
    assert.equal(ai.calls.length-before,stale.length,'only affected sections are rewritten');
    assert.equal(out.core.counts.current,out.core.counts.total);
    assert.ok(out.core.sections.flatMap(s=>s.lengths).some(l=>/\$480,000/.test(l.text)));
  }finally{await pg.close();}
});

test('a funder answer starts from the matching Core Proposal section at the length that fits',async()=>{
  const {pg,owner,svc,ai}=await setup();
  try{
    await generate(svc,owner);
    let a=await svc.handle(owner,{action:'new_application',funder_name:'Synthetic Fund',grant_program_name:'Youth grants',text:'1. Describe your organization\'s mission and vision. Maximum 250 words.\n2. Describe the results you have achieved. Maximum 600 characters.'});
    a=await svc.handle(owner,{action:'save_application',application_id:a.id,revision:a.revision,application:{primary_program_id:ACADEMY}});
    const before=ai.calls.length;
    a=await svc.handle(owner,{action:'prepare_first_draft',application_id:a.id,revision:a.revision});
    for(const id of (await svc.handle(owner,{action:'first_draft_status',application_id:a.id})).pending)
      a=await svc.handle(owner,{action:'first_draft_question',application_id:a.id,revision:a.revision,question_id:id});
    const writes=ai.calls.slice(before);
    const mission=writes.find(c=>/mission and vision/.test(c.data.question.question_text));
    assert.deepEqual([mission.data.core_proposal_section.title,mission.data.core_proposal_section.length],['Mission and vision','medium']);
    const results=writes.find(c=>/results you have achieved/.test(c.data.question.question_text));
    assert.deepEqual([results.data.core_proposal_section.title,results.data.core_proposal_section.length],['Results and evidence','short'],'600 characters is about 100 words');
    for(const id of results.data.core_proposal_section.evidence_ids)assert.ok(results.data.evidence.some(e=>e.id===id),'the core section’s evidence stays citable');
    const answer=a.answers.find(x=>x.question_id===a.questions[0].id);
    assert.equal(answer.core_section.key,'mission');
    assert.ok(answer.warnings.some(w=>/Started from the Core Proposal section “Mission and vision” \(medium\), which no one has reviewed yet/.test(w)));
  }finally{await pg.close();}
});

test('programs added or retired keep the sections in step, and retired drafts are kept',async()=>{
  const {pg,owner,svc,repo}=await setup();
  try{
    let out=await generate(svc,owner);
    const b=await repo.brain(owner),community=b.programs.find(p=>p.id===COMMUNITY);
    await svc.handle(owner,{action:'save_program',brain_revision:b.revision,id:COMMUNITY,revision:community.revision,program:{status:'COMPLETED'}});
    out=await svc.handle(owner,{action:'core_proposal'});
    assert.ok(!out.core.sections.some(s=>s.key==='program:'+COMMUNITY));
    const app=await repo.app(owner,out.app.id);
    assert.ok(app.content.retired_sections.some(r=>r.title==='Program description: Synthetic Community Programming'&&r.draft_text));
  }finally{await pg.close();}
});

test('sentence citations link numbers and words to facts and flag numbers no fact contains',()=>{
  const facts=[{id:'a',value:'123 alumni have documented outcomes.',display_name:'Alumni outcomes'},{id:'b',value:'The annual operating budget is $450,000.',display_name:'Budget'}];
  const c=Core.citations('Our 123 alumni show documented outcomes. The budget is $450,000. We served 999 families.',facts);
  assert.deepEqual(c.map(x=>x.fact_ids),[['a'],['b'],[]]);
  assert.deepEqual(c[2].unmatched_numbers,['999']);
  assert.equal(Core.lengthFor({limit_type:'WORDS',limit_value:500}),'long');
  assert.equal(Core.lengthFor({limit_type:'CHARACTERS',limit_value:1500}),'medium');
  assert.equal(Core.lengthFor({limit_type:'NONE'}),'medium');
});
