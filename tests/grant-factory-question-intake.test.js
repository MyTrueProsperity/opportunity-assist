"use strict";
// Fix plan 1.4: getting the questions in never dead-ends. Login portals are
// recognized by address and never fetched, pasted questions are read with
// their limits, and a shared portal form is offered as a template of likely
// questions. Synthetic applicant data; the funder page mirrors the public
// Weyenberg trust page's links, with no live network.
const test=require('node:test'),assert=require('node:assert/strict');
const C=require('../netlify/lib/grant-factory/core');
const I=require('../netlify/lib/grant-factory/application-import');
const Portals=require('../netlify/lib/grant-factory/portals');
const Intake=require('../netlify/lib/grant-factory/question-intake');
const {service}=require('../netlify/lib/grant-factory/service');
const {createTestRepo,ORG}=require('./helpers/grant-db');

const PROGRAM='66666666-6666-4666-8666-666666666666',PIPE='77777777-7777-4777-8777-777777777777',OPP='88888888-8888-4888-8888-888888888888';
const WF='https://www.wellsfargo.com/private-foundations/weyenberg-charitable-trust/';
const CG='https://www.cybergrants.com/wfps/common_grant_application';
const WF_HTML='<h1>Frank L. Weyenberg Charitable Trust</h1><h2>Start your application</h2><p>Applications are accepted year-round.</p><a href="'+CG+'">Apply Online</a><h2>View Saved Applications</h2><a href="http://www.cybergrants.com/wfps/history">Sign On</a><p>To be eligible, organizations must qualify as exempt organizations under Section 501(c)(3) of the Internal Revenue Code.</p>';
const page=(raw,url)=>({url,raw,text:I.pageText(raw),text_truncated:false,links:[...raw.matchAll(/<a href="([^"]+)">([^<]+)<\/a>/g)].map(m=>({url:m[1],text:m[2]})),bytes:Buffer.from(raw)});
const fact=(extra={})=>({org_id:ORG,verification_status:'APPROVED',external_use_allowed:true,grant_use_allowed:true,sensitivity_level:'PUBLIC',source_reference:'Synthetic report',source_locator:'p1',...extra});
async function seed(repo,owner){
  await repo.writeBrain(owner,await repo.brain(owner),[
    {table:'gf_programs',id:PROGRAM,content:{name:'Synthetic Professional Academy',status:'PLANNING',tags:[]}},
    {table:'gf_facts',id:C.randomUUID(),content:fact({program_id:PROGRAM,fact_key:'alumni_outcomes',display_name:'Alumni outcomes',value:'The synthetic academy recorded 40 alumni with documented outcomes.'})},
    {table:'gf_facts',id:C.randomUUID(),content:fact({program_id:null,fact_key:'organization_name',display_name:'Organization name',value:'Synthetic Learning Institute, Inc.'})},
    {table:'gf_facts',id:C.randomUUID(),content:fact({program_id:null,fact_key:'website',display_name:'Website',value:'https://example.org'})},
  ]);
}
function fakeAi(){const calls=[];return {enabled:true,calls,async call(task,data){calls.push(task);if(task!=='write')throw Error('Unexpected '+task);const e=data.evidence[0];return {data:{status:'DRAFTED',answer:e.value,evidence_ids:[e.id],warnings:[],missing_information:[]},usage:{input_tokens:0,output_tokens:0},model:'synthetic'};}};}
async function setup(){
  const f=await createTestRepo();await seed(f.repo,f.owner);
  await f.pg.exec('alter table opportunities add column source_url text');
  await f.pg.query('insert into opportunities(id,title,source_url) values($1,$2,$3)',[OPP,'Frank L. Weyenberg Charitable Trust',WF]);
  // A captured lead without a verified program name, like the walkthrough.
  f.repo.pipelineItem=async()=>({id:PIPE,title:'Frank L. Weyenberg Charitable Trust',stage:'Qualified',opportunity_id:OPP,
    opportunity:{id:OPP,title:'Frank L. Weyenberg Charitable Trust',source_url:WF,deadline:'2099-04-01'},funding_program:{id:C.randomUUID(),source_name:'Frank L. Weyenberg Charitable Trust'}});
  const visited=[],ai=fakeAi();
  const svc=service(f.repo,ai,{dispatch:async()=>{},applicationFetch:async url=>{visited.push(url);if(/cybergrants/i.test(url))throw Error('A login portal must never be fetched');return page(WF_HTML,url);}});
  return {...f,svc,ai,visited};
}
const item=(view,id)=>view.readiness.items.find(i=>i.id===id);
const open=async(svc,ctx,a)=>(await svc.handle(ctx,{action:'get_application',application_id:a.id})).app;

test('Weyenberg: OA recognizes CyberGrants, offers the paste box and the Wells Fargo template, and allows drafting',async()=>{
  const {pg,owner,svc,ai,visited}=await setup();
  try{
    let a=await svc.handle(owner,{action:'import_pipeline',pipeline_item_id:PIPE});
    assert.deepEqual(visited,[WF],'only the public funder page is fetched; the portal never is');
    assert.equal(a.content.application_import.failure_code,'LOGIN_PORTAL');
    assert.equal(a.content.application_import.portal.name,'CyberGrants');
    let view=await open(svc,owner,a);
    assert.equal(view.question_intake.portal.name,'CyberGrants');
    assert.equal(view.question_intake.template.id,'WFPS_COMMON_GRANT_APPLICATION');
    assert.match(view.question_intake.message,/behind a login at CyberGrants\. Paste the questions, start from the Wells Fargo Philanthropic Services Common Grant Application template, or draft now/);
    assert.match(item(view,'questions').detail,/behind a login at CyberGrants/);
    assert.equal(item(view,'questions').fix.action,'paste-questions');
    assert.equal(view.readiness.can_draft,true);

    // The template: likely questions to confirm, standard questions for the steps it hasn't captured.
    a=await svc.handle(owner,{action:'apply_portal_template',application_id:a.id,revision:a.revision,template_id:'WFPS_COMMON_GRANT_APPLICATION'});
    const template=a.questions.filter(q=>q.template_id),standard=a.questions.filter(q=>q.standard_set);
    assert.equal(template.length,Portals.template('WFPS_COMMON_GRANT_APPLICATION').questions.length);
    assert.equal(standard.length,8);
    assert.deepEqual(a.content.portal_template.missing_steps,['Organization Details','Request Summary','Request Details']);
    assert.ok(template.every(q=>/Confirm it against the portal/.test(q.question_text)&&/^Portal template:/.test(q.source_locator)));
    assert.equal(template.find(q=>q.source_quote==='Also Known As / Doing Business As').limit_value,100);
    assert.deepEqual(template.find(q=>q.source_quote==='Organization Type').options.length,9);

    // Draft now works from the template.
    a=await svc.handle(owner,{action:'prepare_first_draft',application_id:a.id,revision:a.revision});
    for(const id of (await svc.handle(owner,{action:'first_draft_status',application_id:a.id})).pending)
      a=await svc.handle(owner,{action:'first_draft_question',application_id:a.id,revision:a.revision,question_id:id});
    const answer=label=>a.answers.find(x=>x.question_id===a.questions.find(q=>q.source_quote===label)?.id);
    assert.equal(answer('Organization Name').draft_text,'Synthetic Learning Institute, Inc.');
    assert.equal(answer('Website Address').draft_text,'https://example.org');
    assert.equal(answer('Second address line (Address 2)').draft_text,'','the address fact is not copied into every line');
    assert.ok(a.answers.some(x=>x.ai_generated&&x.draft_text.includes('40 alumni')));
    assert.ok(ai.calls.length>0&&ai.calls.every(t=>t==='write'));
    assert.equal(a.content.first_draft.portal_template,'WFPS_COMMON_GRANT_APPLICATION');

    // Pasting the real Request Details questions replaces the provisional set; the draft is kept.
    a=await svc.handle(owner,{action:'attach_application',application_id:a.id,revision:a.revision,
      text:'Project Description *\nPlease briefly describe the project for which you are requesting funding.\n1,000 characters remaining\nAmount Requested *\nProject Start Date *'});
    assert.deepEqual(a.questions.map(q=>[q.source_quote,q.question_type,q.limit_type,q.limit_value]),[
      ['Project Description *','NARRATIVE','CHARACTERS',1000],['Amount Requested *','NUMBER','NONE',null],['Project Start Date *','DATE','NONE',null]]);
    assert.ok(a.questions.every(q=>!q.template_id&&!q.standard_set));
    assert.equal(a.content.portal_template,null);
    assert.ok(a.content.standard_draft_archive.answers.some(x=>x.question==='Organization Name'&&x.draft_text==='Synthetic Learning Institute, Inc.'));
    assert.equal(a.content.reconciliation_preview??null,null);
    view=await open(svc,owner,a);
    await assert.rejects(svc.handle(owner,{action:'apply_portal_template',application_id:a.id,revision:view.revision,template_id:'WFPS_COMMON_GRANT_APPLICATION'}),/already has the funder’s own questions/);
  }finally{await pg.close();}
});

test('login portals are recognized by address and never fetched',async()=>{
  for(const [url,name] of [['https://www.cybergrants.com/pls/cybergrants/quiz.display_question','CyberGrants'],['https://acme.fluxx.io/user_sessions/new','Fluxx'],
    ['https://fund.submittable.com/submit','Submittable'],['https://fund.smapply.io/prog/x/','SurveyMonkey Apply'],['https://www.grantinterface.com/Home/Logon?urlkey=x','Foundant'],['https://www.grantrequest.com/SID_123','Blackbaud Grantmaking']])
    assert.equal(Portals.detect(url)?.name,name,url);
  for(const url of ['https://www.cybergrants.com.example.net/','https://example.org/cybergrants.com','not a url'])assert.equal(Portals.detect(url),null,url);
  const visited=[];
  const found=await I.discover({application_url:'https://fund.submittable.com/submit',source_url:'https://fund.example/grants'},async url=>{visited.push(url);return page('<h1>Grants</h1><p>About our fund.</p>',url);});
  assert.deepEqual(visited,['https://fund.example/grants']);
  assert.equal(found.failure_code,'LOGIN_PORTAL');assert.equal(found.portal.name,'Submittable');
  assert.ok(found.attempts.some(x=>x.code==='LOGIN_PORTAL'));
  assert.match(I.diagnosis(found).message,/behind a login at Submittable/);
  // Wells Fargo-managed trust pages map to the common application, even before a fetch.
  assert.equal(Portals.forApp({content:{source_metadata:{source_url:WF}}}).template.id,'WFPS_COMMON_GRANT_APPLICATION');
  assert.equal(Portals.forApp({content:{source_metadata:{source_url:WF}}}).portal.name,'CyberGrants');
  assert.equal(Portals.forApp({content:{source_metadata:{source_url:'https://fund.example/'}}}).portal,null);
});

test('pasted questions are split, typed and limited, and every one quotes an exact pasted line',()=>{
  const lines=t=>t.split('\n').map((text,i)=>({locator:'Line '+(i+1),text,source_document_id:'doc'})).filter(b=>b.text.trim());
  const check=(text,expected)=>{
    const blocks=lines(text),qs=Intake.parse(blocks).questions;
    assert.deepEqual(qs.map(q=>[q.question_text.split('\n')[0],q.question_type,q.limit_type,q.limit_value]),expected);
    for(const q of qs)assert.ok(blocks.some(b=>b.locator===q.source_locator&&b.text.includes(q.source_quote)),'grounded: '+q.source_quote);
  };
  check("Describe your organization's mission and history. Limit 2,500 characters.\nWhat need does this project address?\nHow will you measure success? (500 words)\nDescribe how the grant funds will be used",[
    ["Describe your organization's mission and history. Limit 2,500 characters.",'NARRATIVE','CHARACTERS',2500],
    ['What need does this project address?','NARRATIVE','NONE',null],
    ['How will you measure success? (500 words)','NARRATIVE','WORDS',500],
    ['Describe how the grant funds will be used','NARRATIVE','NONE',null]]);
  check("Organization background\n\nDescribe your organization's history and current programs. 2000 character limit.\n\nProject budget narrative\n\nExplain how the requested funds will be spent.",[
    ['Organization background','NARRATIVE','CHARACTERS',2000],['Project budget narrative','NARRATIVE','NONE',null]]);
  check('Project Title\nAmount Requested\nProject Start Date',[['Project Title','OTHER','NONE',null],['Amount Requested','NUMBER','NONE',null],['Project Start Date','DATE','NONE',null]]);
  // Numbered forms keep the basic parser's reading.
  check('1. Describe your program. Maximum 250 words.\n2. Organization name',[['Describe your program. Maximum 250 words.','NARRATIVE','WORDS',250],['Organization name','OTHER','NONE',null]]);
});

test('extraction review is a readiness item, not a drafting gate',async()=>{
  const {pg,owner,svc,ai,repo}=await setup();
  try{
    let a=await svc.handle(owner,{action:'new_application',funder_name:'Synthetic Fund',grant_program_name:'Youth grants',text:'1. Describe the academy and its results. Maximum 250 words.'});
    a=await svc.handle(owner,{action:'save_application',application_id:a.id,revision:a.revision,application:{primary_program_id:PROGRAM,strategy:{primary_case:'Lead with alumni outcomes.'},strategy_approved:true}});
    assert.equal(a.content.parser_reviewed,false);
    a=await svc.handle(owner,{action:'draft',application_id:a.id,revision:a.revision,question_id:a.questions[0].id});
    assert.match(a.answers[0].draft_text,/40 alumni/);assert.equal(ai.calls.length,1);
    const view=await open(svc,owner,a);
    assert.equal(item(view,'questions').status,'SUGGESTED');
    assert.ok(C.qa(a,await repo.brain(owner)).issues.some(i=>i.code==='PARSER_REVIEW'),'final approval still needs the extraction review');
  }finally{await pg.close();}
});
