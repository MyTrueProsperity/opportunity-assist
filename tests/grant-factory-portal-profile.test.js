"use strict";
// Fix plan 2.2: the Portal Profile fills portal fields from approved facts,
// shows where each came from, lists what is Needed, flags disagreeing facts,
// and the Portal pack lays a profile and an application out in portal order.
// Synthetic facts mirror the plan's acceptance values; no live portal.
const test=require('node:test'),assert=require('node:assert/strict');
const C=require('../netlify/lib/grant-factory/core');
const Profile=require('../netlify/lib/grant-factory/portal-profile');
const {service}=require('../netlify/lib/grant-factory/service');
const {createTestRepo,ORG}=require('./helpers/grant-db');

const fact=(fact_key,display_name,value,extra={})=>({table:'gf_facts',id:C.randomUUID(),content:{org_id:ORG,program_id:null,fact_key,display_name,value,
  verification_status:'APPROVED',external_use_allowed:true,grant_use_allowed:true,sensitivity_level:'PUBLIC',source_reference:'Synthetic IRS letter',source_locator:'p1',...extra}});
async function setup(){
  const f=await createTestRepo();
  await f.repo.writeBrain(f.owner,await f.repo.brain(f.owner),[
    fact('legal_name','Legal name','Institute of Bright Minds, Inc.'),
    fact('former_name','Former name','Bank Roll\'d Inc.'),
    fact('tax_exemption_date','Tax exemption effective date','2021-01-05'),
    fact('website','Website','https://example.org'),
    fact('ein','EIN','00-0000000'),
    // Not current, internal-only, or waiting: never fill a field.
    fact('proposed_legal_name','Proposed new legal name','Synthetic Future Name, Inc.'),
    fact('mailing_address','Mailing address','1 Old Road, Oldtown, FL 32000',{internal_only:true,verification_status:'INTERNAL_ONLY',grant_use_allowed:false,external_use_allowed:false}),
    fact('phone','Phone','555-0100',{verification_status:'NEEDS_VERIFICATION',grant_use_allowed:false,external_use_allowed:false}),
    // Program facts are not organization profile facts.
    {...fact('organization_email','Organization email','academy@example.org'),content:{...fact('organization_email','Organization email','academy@example.org').content,program_id:null,application_id:C.randomUUID()}},
  ]);
  return {...f,svc:service(f.repo,{enabled:false})};
}
const field=(profile,id)=>profile.fields.find(f=>f.id===id);

test('the plan’s acceptance values: legal name, former name and exemption date, with Needed fields and hints',async()=>{
  const {pg,owner,svc}=await setup();
  try{
    const p=(await svc.handle(owner,{action:'bootstrap'})).portal_profile;
    assert.deepEqual([field(p,'legal_name').status,field(p,'legal_name').value],['FILLED','Institute of Bright Minds, Inc.']);
    assert.deepEqual([field(p,'other_names').status,field(p,'other_names').value],['FILLED','Bank Roll\'d Inc.']);
    assert.deepEqual([field(p,'tax_exemption_date').status,field(p,'tax_exemption_date').value],['FILLED','January 5, 2021']);
    assert.equal(field(p,'legal_name').sources[0].source_reference,'Synthetic IRS letter');
    // The current street address is Needed; the internal-only one is mentioned, never used.
    assert.equal(field(p,'mailing_address').status,'NEEDED');
    assert.deepEqual(field(p,'mailing_address').hints,['1 matching fact is marked Internal Only']);
    assert.deepEqual(field(p,'phone').hints,['1 matching fact is waiting in Truth Review']);
    assert.equal(field(p,'email').status,'NEEDED','an application-only fact is not an organization fact');
    assert.equal(Profile.FIELDS.length,28);
    for(const id of ['ein','mailing_address','physical_address','phone','website','email','organization_type','tax_status','public_charity_status','determination_letter_date','year_founded','fiscal_year_end','operating_budget','staff_full_time','staff_part_time','volunteers','board_chair','executive_director','grant_contact','mission_short','mission_long','service_area','populations_served','uei','sam_status'])
      assert.ok(field(p,id),id);
  }finally{await pg.close();}
});

test('typing a Needed value saves a sourced fact: approved for an owner, Truth Review for anyone else',async()=>{
  const {pg,owner,manager,svc,repo}=await setup();
  try{
    let b=await repo.brain(owner);
    const out=await svc.handle(owner,{action:'save_portal_field',brain_revision:b.revision,field:'mailing_address',value:'123 Main Street, Suite 4, Sanford, FL 32771'});
    assert.equal(out.approved,true);
    b=await repo.brain(owner);
    const saved=b.facts.find(f=>f.fact_key==='mailing_address'&&f.verification_status==='APPROVED');
    assert.deepEqual([saved.source_reference,saved.source_locator,saved.approved_by],['Entered in Portal Profile','Portal Profile · Mailing address',owner.user_id]);
    assert.equal(field(Profile.build(b),'mailing_address').value,'123 Main Street, Suite 4, Sanford, FL 32771');
    const m=await svc.handle(manager,{action:'save_portal_field',brain_revision:b.revision,field:'phone',value:'555-0199'});
    assert.equal(m.approved,false);
    b=await repo.brain(owner);
    assert.equal(field(Profile.build(b),'phone').status,'NEEDED');
    assert.deepEqual(field(Profile.build(b),'phone').hints,['2 matching facts are waiting in Truth Review']);
    await assert.rejects(svc.handle(owner,{action:'save_portal_field',brain_revision:b.revision,field:'tax_exemption_date',value:'January 5'}),/with its year/);
    await assert.rejects(svc.handle(owner,{action:'save_portal_field',brain_revision:b.revision,field:'not_a_field',value:'x'}),/not found/);
  }finally{await pg.close();}
});

test('disagreeing facts are a Conflict until an owner picks one; the pick changes no fact',async()=>{
  const {pg,owner,manager,svc,repo}=await setup();
  try{
    await repo.writeBrain(owner,await repo.brain(owner),[fact('current_legal_name','Current legal name','BANK ROLL\'D INC.')]);
    let b=await repo.brain(owner),f=field(Profile.build(b),'legal_name');
    assert.equal(f.status,'CONFLICT');
    assert.deepEqual(f.options.map(o=>o.value).sort(),['BANK ROLL\'D INC.','Institute of Bright Minds, Inc.']);
    const pick=f.options.find(o=>o.value==='Institute of Bright Minds, Inc.').fact_id;
    await assert.rejects(svc.handle(manager,{action:'save_portal_selection',brain_revision:b.revision,field:'legal_name',fact_id:pick}),/Executive approval/);
    await assert.rejects(svc.handle(owner,{action:'save_portal_selection',brain_revision:b.revision,field:'legal_name',fact_id:C.randomUUID()}),/Choose one of the approved values/);
    const before=b.facts.map(x=>[x.id,x.revision,x.verification_status]);
    await svc.handle(owner,{action:'save_portal_selection',brain_revision:b.revision,field:'legal_name',fact_id:pick});
    b=await repo.brain(owner);f=field(Profile.build(b),'legal_name');
    assert.deepEqual([f.status,f.value,f.chosen],['FILLED','Institute of Bright Minds, Inc.',true]);
    assert.deepEqual(b.facts.map(x=>[x.id,x.revision,x.verification_status]),before,'facts are untouched');
  }finally{await pg.close();}
});

test('Portal pack: the Wells Fargo template in portal order, address split, type matched and limits checked',async()=>{
  const {pg,owner,svc,repo}=await setup();
  try{
    let b=await repo.brain(owner);
    await svc.handle(owner,{action:'save_portal_field',brain_revision:b.revision,field:'mailing_address',value:'123 Main Street, Suite 4, Sanford, FL 32771'});
    b=await repo.brain(owner);
    await svc.handle(owner,{action:'save_portal_field',brain_revision:b.revision,field:'organization_type',value:'B20'});
    b=await repo.brain(owner);
    // A long other-names value must warn against the portal's 100-character limit.
    await repo.writeBrain(owner,b,[fact('dba','Doing business as','Synthetic Learning Collaborative for Professional Readiness and Community Financial Capability')]);
    let a=await svc.handle(owner,{action:'new_application',funder_name:'Synthetic Trust',grant_program_name:'Community grants'});
    a=await svc.handle(owner,{action:'apply_portal_template',application_id:a.id,revision:a.revision,template_id:'WFPS_COMMON_GRANT_APPLICATION'});
    const pack=(await svc.handle(owner,{action:'get_application',application_id:a.id})).app.portal_pack;
    assert.equal(pack.template.id,'WFPS_COMMON_GRANT_APPLICATION');
    const row=label=>pack.rows.find(r=>r.label===label);
    assert.deepEqual(pack.rows.slice(0,3).map(r=>r.label),['Tax Exemption Date','Tax Exemption Comments','Organization Name'],'portal order');
    assert.deepEqual([row('Tax Exemption Date').value,row('Tax Exemption Date').status],['January 5, 2021','READY']);
    assert.equal(row('Organization Name').value,'Institute of Bright Minds, Inc.');
    assert.deepEqual(['Address 1','Second address line (Address 2)','City','State','Zip','Country'].map(l=>row(l).value),['123 Main Street','Suite 4','Sanford','FL','32771','United States']);
    assert.equal(row('City').note,null);assert.equal(row('Country').note,'From the US state and ZIP in the Mailing address');
    assert.deepEqual([row('Organization Type').value,row('Organization Type').note],['Education','Matched from “B20”']);
    const aka=row('Also Known As / Doing Business As');
    assert.equal(aka.over,true);assert.ok(aka.length>100);
    assert.equal(row('Tax Exemption Comments').status,'NEEDED');
    assert.equal(row('Physical Address').status,'NEEDED');
    assert.ok(pack.rows.some(r=>r.section==='OA standard questions'),'standard questions follow the captured step');
    assert.equal(pack.over,1);
  }finally{await pg.close();}
});

test('Portal pack without a template: the profile first, then each question with its answer and limit',async()=>{
  const {pg,owner,svc}=await setup();
  try{
    const a=await svc.handle(owner,{action:'new_application',funder_name:'Synthetic Fund',grant_program_name:'Youth grants',text:'1. Describe the program. Maximum 5 words.\n2. Organization name'});
    const pack=(await svc.handle(owner,{action:'get_application',application_id:a.id})).app.portal_pack;
    assert.equal(pack.template,null);
    assert.equal(pack.rows[0].section,'Portal Profile · Identity');
    assert.equal(pack.rows.filter(r=>r.section.startsWith('Portal Profile')).length,Profile.FIELDS.length);
    const q=pack.rows.find(r=>r.label==='Describe the program. Maximum 5 words.');
    assert.equal(q.status,'NEEDED');assert.deepEqual(q.limit,{type:'WORDS',value:5});
  }finally{await pg.close();}
});

test('field matching is conservative: exact keys first, one clear display name, never a guess',()=>{
  assert.equal(Profile.fieldFor({fact_key:'current_legal_name'}).id,'legal_name');
  assert.equal(Profile.fieldFor({fact_key:'x',display_name:'Former legal name'}).id,'other_names');
  assert.equal(Profile.fieldFor({fact_key:'x',display_name:'Executive director phone'}),null);
  assert.equal(Profile.fieldFor({fact_key:'x',display_name:'A very long description of the organization phone and website'}),null);
  assert.equal(Profile.splitAddress('PO Box 12 Sanford'),null);
  assert.equal(Profile.splitAddress('500 Oak Ave, Sanford, FL 32771, USA').country,'United States');
});

test('organization type words map to the portal option (education, health, arts), not only NTEE codes', () => {
  const P = require('../netlify/lib/grant-factory/portal-profile');
  const options = ['Arts, Culture and Humanities', 'Education', 'Health', 'Human Services'];
  assert.equal(P.option('Youth education and workforce development', options), 'Education');
  assert.equal(P.option('Community health clinic', options), 'Health');
  assert.equal(P.option('Performing arts', options), 'Arts, Culture and Humanities');
  assert.equal(P.option('B20', options), 'Education');
  assert.equal(P.option('Something unrelated', options), null);
});
