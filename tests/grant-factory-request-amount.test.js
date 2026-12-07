"use strict";
// Fix plan 1.3: OA recommends the program, supporting programs and request
// amount, explains both, and labels them for review. Funder giving comes from
// ProPublica's public API (stubbed here with the shape of its real response);
// award sizes come only from real award data. Synthetic applicant and award
// fixtures; no live network or provider.
const test=require('node:test'),assert=require('node:assert/strict');
const C=require('../netlify/lib/grant-factory/core');
const I=require('../netlify/lib/grant-factory/application-import');
const Giving=require('../netlify/lib/grant-factory/funder-giving');
const Amount=require('../netlify/lib/grant-factory/request-amount');
const First=require('../netlify/lib/grant-factory/first-draft');
const {service}=require('../netlify/lib/grant-factory/service');
const {createTestRepo,ORG}=require('./helpers/grant-db');

const ACADEMY='66666666-6666-4666-8666-666666666666',COMMUNITY='99999999-9999-4999-8999-999999999999';
const PIPE='77777777-7777-4777-8777-777777777777',OPP='88888888-8888-4888-8888-888888888888';
const WF='https://www.wellsfargo.com/private-foundations/weyenberg-charitable-trust/',CG='https://www.cybergrants.com/wfps/common_grant_application';
const API='https://projects.propublica.org/nonprofits/api/v2';
// The fields OA reads, as ProPublica's API returns them for this trust's 990-PF filings.
const ORG_JSON={organization:{ein:391461670,name:'Frank L Weyenberg Charitable Trust',state:'MO'},filings_with_data:[
  {tax_prd:202507,tax_prd_yr:2025,formtype:2,contrpdpbks:328755,totrevenue:415605,totassetsend:4651983},
  {tax_prd:202407,tax_prd_yr:2024,formtype:2,contrpdpbks:353000,totrevenue:443084,totassetsend:4680421}]};
const SEARCH_JSON={organizations:[{ein:391461670,name:'Frank L Weyenberg Charitable Trust',city:'Saint Louis',state:'MO'},{ein:391420482,name:'The Weyenberg Public Library Foundation Inc',city:'Mequon',state:'WI'}]};
function propublica(calls){
  return ()=>async url=>{calls.push(url);
    if(url.startsWith(API+'/search.json?q='))return {status:200,raw:JSON.stringify(SEARCH_JSON)};
    if(url===API+'/organizations/391461670.json')return {status:200,raw:JSON.stringify(ORG_JSON)};
    return {status:404,raw:'{}'};};
}
const fact=(extra={})=>({org_id:ORG,verification_status:'APPROVED',external_use_allowed:true,grant_use_allowed:true,sensitivity_level:'PUBLIC',source_reference:'Synthetic report',source_locator:'p1',...extra});
async function seed(repo,owner){
  await repo.writeBrain(owner,await repo.brain(owner),[
    {table:'gf_programs',id:ACADEMY,content:{name:'Synthetic Professional Academy',status:'PLANNING',tags:['workforce'],description:'Paid professional training for young adults.',primary_geography:'Milwaukee'}},
    {table:'gf_programs',id:COMMUNITY,content:{name:'Synthetic Community Programming',status:'PLANNING',tags:['financial capability'],description:'Financial capability workshops for families.'}},
    {table:'gf_facts',id:C.randomUUID(),content:fact({program_id:ACADEMY,fact_key:'alumni_outcomes',display_name:'Alumni outcomes',value:'The synthetic academy recorded 40 alumni with documented outcomes.'})},
    {table:'gf_facts',id:C.randomUUID(),content:fact({program_id:COMMUNITY,fact_key:'schedule',display_name:'Schedule',value:'Workshops meet monthly.'})},
  ]);
}
// The stand-in AI reads award lines ("Recipient, City ST, Purpose, $Amount") from the supplied source.
function fakeAi(){const calls=[];return {enabled:true,calls,async call(task,data){calls.push(task);
  if(task==='funder_history'){const s=data.sources[0],b=s.blocks[0];
    const awards=b.text.split('\n').map(line=>line.match(/^(.+?), .+?, (\$[\d,]+)$/)).filter(Boolean).map(m=>({recipient:m[1],description:'',amount_text:m[2],year:null,source_url:s.url,source_locator:b.locator,source_quote:m[0],selection_reason:null}));
    return {data:{awards,patterns:[],similarities:[],missing_information:[],rounds:[]},usage:{input_tokens:0,output_tokens:0},model:'synthetic'};}
  throw Error('Unexpected '+task);}};}
async function setup(){
  const f=await createTestRepo();await seed(f.repo,f.owner);
  await f.pg.exec('alter table opportunities add column source_url text');
  await f.pg.query('insert into opportunities(id,title,source_url) values($1,$2,$3)',[OPP,'Frank L. Weyenberg Charitable Trust',WF]);
  f.repo.pipelineItem=async()=>({id:PIPE,title:'Frank L. Weyenberg Charitable Trust',stage:'Qualified',opportunity_id:OPP,
    opportunity:{id:OPP,title:'Frank L. Weyenberg Charitable Trust',source_url:WF,deadline:'2099-04-01'},funding_program:{id:C.randomUUID(),source_name:'Frank L. Weyenberg Charitable Trust'}});
  const raw='<h1>Frank L. Weyenberg Charitable Trust</h1><a href="'+CG+'">Apply Online</a>';
  const lookups=[],ai=fakeAi();
  const svc=service(f.repo,ai,{dispatch:async()=>{},givingLoader:propublica(lookups),
    applicationFetch:async url=>({url,raw,text:I.pageText(raw),text_truncated:false,links:[{url:CG,text:'Apply Online'}],bytes:Buffer.from(raw)})});
  return {...f,svc,ai,lookups};
}
const item=(view,id)=>view.readiness.items.find(i=>i.id===id);
const open=async(svc,ctx,a)=>(await svc.handle(ctx,{action:'get_application',application_id:a.id})).app;

test('Weyenberg with no program: Generate strategy picks and explains the program, finds IRS giving, and continues',async()=>{
  const {pg,owner,svc,ai,lookups}=await setup();
  try{
    let a=await svc.handle(owner,{action:'import_pipeline',pipeline_item_id:PIPE});
    const out=await svc.handle(owner,{action:'strategy',application_id:a.id,revision:a.revision});
    assert.ok(out.job,'strategy continues');
    a=out.app;
    assert.equal(a.content.primary_program_id,ACADEMY);
    assert.equal(a.content.program_selection.status,'PROPOSED');
    assert.match(a.content.program_selection.reason,/approved result/);
    assert.equal(a.content.program_selection.runner_up.name,'Synthetic Community Programming');
    // IRS giving through the public API only: a name search, then the exact match's filings.
    assert.deepEqual(lookups.map(u=>u.replace(/\?q=.*/,'?q=…')),[API+'/search.json?q=…',API+'/organizations/391461670.json']);
    assert.ok(lookups.every(u=>!/download-filing|download-xml|display_990/.test(u)));
    const g=a.content.funder_giving;
    assert.deepEqual([g.status,g.ein,g.match,g.latest.tax_year,g.latest.form,g.latest.grants_paid],['FOUND','39-1461670','EXACT_NAME',2025,'990-PF',328755]);
    // A total alone does not say how big a typical grant is.
    assert.equal(a.content.request_amount??null,null);
    assert.equal(a.content.amount_selection??null,null,'nothing is saved until there is a real suggestion');
    let view=await open(svc,owner,a);
    assert.match(item(view,'amount').detail,/paid \$328,755 in grants in its 2025 filing year \(990-PF, EIN 39-1461670\)\. The filing summary doesn’t list individual grants/);
    assert.equal(item(view,'program').status,'SUGGESTED');assert.deepEqual(item(view,'program').accept,{item:'program'});
    assert.match(item(view,'program').detail,/Runner-up: Synthetic Community Programming/);
    assert.match(item(view,'amount').detail,/can’t tell a typical award/);
    assert.equal(ai.calls.length,0,'no model call for any of this');

    // Adding the funder's grant list (the trust's 990-PF grant list, synthetic here) gives a typical award.
    const list=['Synthetic Arts Center, Milwaukee WI, General operating, $5,000','Synthetic Food Pantry, Palm Beach FL, General operating, $7,500',
      'Synthetic Youth Club, Milwaukee WI, General operating, $10,000','Synthetic Clinic, Palm Beach FL, General operating, $12,000','Synthetic Nature Center, Mequon WI, General operating, $20,000'].join('\n');
    a=await svc.handle(owner,{action:'attach_funder_history',application_id:view.id,revision:view.revision,url:'https://example.org/990pf-grant-list',filename:'grants.txt',title:'990-PF grant list',base64:Buffer.from(list).toString('base64')});
    a=await svc.handle(owner,{action:'analyze_funder_history',application_id:a.id,revision:a.revision});
    assert.equal(a.content.request_amount,10000);
    assert.equal(a.content.amount_selection.status,'PROPOSED');
    assert.match(a.content.amount_selection.math,/^5 published awards from the funder’s history, median \$10,000, range \$5,000 to \$20,000\. Suggesting \$10,000 as a first request, the median rounded\. For context: Frank L Weyenberg Charitable Trust paid \$328,755/);
    view=await open(svc,owner,a);
    assert.equal(item(view,'amount').status,'SUGGESTED');assert.deepEqual(item(view,'amount').accept,{item:'amount'});
    // One click accepts each suggestion.
    a=await svc.handle(owner,{action:'accept_suggestion',application_id:a.id,revision:a.revision,item:'amount'});
    a=await svc.handle(owner,{action:'accept_suggestion',application_id:a.id,revision:a.revision,item:'program'});
    view=await open(svc,owner,a);
    assert.equal(item(view,'amount').status,'DONE');assert.equal(item(view,'amount').detail,'$10,000');
    assert.equal(item(view,'program').status,'DONE');
    await assert.rejects(svc.handle(owner,{action:'accept_suggestion',application_id:a.id,revision:a.revision,item:'amount'}),/no OA suggestion/);
  }finally{await pg.close();}
});

test('the amount follows real award sizes: stated range, program record range, project cap and a giving check',()=>{
  const app=content=>({content});
  let r=Amount.recommend(app({award_min:5000,award_max:21000}));
  assert.equal(r.amount,10000);assert.equal(r.basis,'STATED_RANGE');
  assert.match(r.math,/The funder lists awards of \$5,000 to \$21,000\. .*about \$10,247, rounded to \$10,000 for a first request\./);
  r=Amount.recommend(app({source_metadata:{award_min:1000,award_max:4000}}));
  assert.equal(r.amount,2000);assert.equal(r.basis,'PROGRAM_RECORD_RANGE');
  r=Amount.recommend(app({award_max:50000}));assert.equal(r.amount,25000);
  // A smaller costed project request caps the suggestion.
  r=Amount.recommend(app({award_min:5000,award_max:21000,project_model:require('./helpers/grant-proposal').project({id:'d',blocks:[{locator:'p1',text:'Quote'}],sha256:'x',version:1,revision:1})}));
  assert.equal(r.amount,250);assert.match(r.math,/Capped at the costed project request of \$250\./);
  // A request that is large next to yearly giving is flagged.
  r=Amount.recommend(app({award_min:50000,award_max:200000,funder_giving:{status:'FOUND',name:'Synthetic Trust',ein:'12-3456789',latest:{tax_year:2025,form:'990-PF',grants_paid:300000}}}));
  assert.equal(r.amount,100000);assert.match(r.notes[0],/more than a fifth of the funder’s \$300,000 in yearly grants/);
  // Nothing known: no guess.
  r=Amount.recommend(app({}));assert.equal(r.amount,null);assert.equal(r.status,'NEEDS_DATA');
  assert.equal(Amount.plain(9700),10000);assert.equal(Amount.plain(2240),2000);assert.equal(Amount.plain(740),700);
});

test('IRS giving lookup: exact names only, several matches are listed not guessed, and failures never throw',async()=>{
  const calls=[];
  const ambiguous=async url=>{calls.push(url);return {status:200,raw:JSON.stringify({organizations:[{ein:111111111,name:'Synthetic Family Foundation',state:'FL'},{ein:222222222,name:'Synthetic Family Foundation',state:'WI'}]})};};
  let g=await Giving.lookup({name:'Synthetic Family Foundation'},ambiguous);
  assert.equal(g.status,'AMBIGUOUS');assert.deepEqual(g.candidates.map(c=>c.ein),['11-1111111','22-2222222']);assert.equal(calls.length,1);
  g=await Giving.lookup({name:'Synthetic Nobody Trust'},async()=>({status:200,raw:JSON.stringify({organizations:[]})}));assert.equal(g.status,'NOT_FOUND');
  g=await Giving.lookup({ein:'39-1461670'},async()=>{throw Error('robots.txt disallows this path');});
  assert.equal(g.status,'FAILED');assert.match(g.reason,/not open to automated reading/);
  g=await Giving.lookup({ein:'39-1461670'},propublica([])());
  assert.equal(g.match,'EIN');assert.equal(g.latest.grants_paid,328755);assert.equal(g.filings.length,2);
  assert.equal(Giving.normalName('The Frank L. Weyenberg Charitable Trust, Inc.'),Giving.normalName('Frank L Weyenberg Charitable Trust'));
});

test('a funder EIN entered by a person replaces a name search; a person’s amount is never overwritten',async()=>{
  const {pg,owner,svc,lookups}=await setup();
  try{
    let a=await svc.handle(owner,{action:'new_application',funder_name:'Some Other Name',grant_program_name:'General support'});
    a=await svc.handle(owner,{action:'save_application',application_id:a.id,revision:a.revision,application:{funder_ein:'391461670'}});
    assert.equal(a.content.funder_ein,'39-1461670');
    assert.deepEqual(lookups,[API+'/organizations/391461670.json']);
    assert.equal(a.content.funder_giving.match,'EIN');
    a=await svc.handle(owner,{action:'save_application',application_id:a.id,revision:a.revision,application:{request_amount:15000}});
    a=await svc.handle(owner,{action:'save_application',application_id:a.id,revision:a.revision,application:{award_min:5000,award_max:21000}});
    a=await svc.handle(owner,{action:'funder_giving',application_id:a.id,revision:a.revision});
    assert.equal(a.content.request_amount,15000,'a person’s amount stays');
    await assert.rejects(svc.handle(owner,{action:'save_application',application_id:a.id,revision:a.revision,application:{funder_ein:'12345'}}),/9-digit EIN/);
  }finally{await pg.close();}
});

test('program ranking weighs the funder’s focus, geography and approved results, and names the runner-up',()=>{
  const fact=(program_id,key)=>({id:C.randomUUID(),org_id:ORG,program_id,fact_key:key,display_name:key,value:'x',verification_status:'APPROVED',external_use_allowed:true,grant_use_allowed:true,sensitivity_level:'PUBLIC',source_reference:'S',source_locator:'p'});
  const brain={facts:[fact('b','alumni_outcomes'),fact('b','completion_rate')],programs:[
    {id:'a',name:'Youth Arts Studio',status:'PLANNING',tags:['youth']},
    {id:'b',name:'Youth Career Academy',status:'ACTIVE',tags:['youth'],primary_geography:'Milwaukee'},
    {id:'c',name:'Retired Program',status:'COMPLETED',tags:['youth']}]};
  const app={id:'x',org_id:ORG,content:{grant_program_name:'Youth opportunity grants',eligible_geographies:['Milwaukee']},questions:[],answers:[]};
  const pick=First.chooseProgram(brain,app);
  assert.equal(pick.id,'b','a tie on the funder’s terms goes to the program with more evidence and the named geography');
  assert.match(pick.reason,/overall fit \(matches the funder’s focus on youth; .*serves milwaukee; 2 approved results; running today\)/);
  assert.equal(pick.runner_up.id,'a');
  assert.deepEqual(First.rankPrograms(brain,app).map(r=>r.id),['b','a'],'completed programs are not offered');
});
