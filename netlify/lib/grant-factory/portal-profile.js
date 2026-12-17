"use strict";
// Portal Profile and Portal pack (fix plan 2.2).
//
// Every funder portal opens with the same organization fields: legal name,
// address, tax exemption date and so on. The Portal Profile fills each one
// from approved organization facts and shows the fact it came from. A field
// with no approved fact is "Needed"; two approved facts that disagree are a
// "Conflict" until someone picks one. Picks are portal preferences, kept
// with the workspace; they never change or hide a fact.
//
// The Portal pack lays out the profile and one application's answers in the
// order the portal asks for them, with copy-ready values and limit checks.
const C=require('./core'),Limits=require('../../../assets/grant-factory-limits'),Portals=require('./portals');
const VERSION='PORTAL_PROFILE_2026-12-08';
const key=s=>String(s||'').toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^_|_$/g,'');
// [id, label, group, exact fact keys, display-name pattern, options]
const FIELDS=[
  ['legal_name','Legal name','Identity',['legal_name','organization_legal_name','current_legal_name','legal_organization_name','organization_name','nonprofit_name','official_name'],/^(?!.*\b(?:former|previous|prior)\b).*\blegal name\b|^organi[sz]ation name$/i],
  ['other_names','Other names (DBA and former names)','Identity',['dba','doing_business_as','also_known_as','aka','former_name','former_legal_name','previous_name','prior_name','other_names'],/\b(?:dba|doing business as|also known as|former (?:legal )?name|previous (?:legal )?name|prior name)\b/i,{multi:true}],
  ['ein','EIN','Identity',['ein','federal_ein','tax_id','federal_tax_id','employer_identification_number','tax_identification_number'],/\bEIN\b|employer identification|federal tax id/i],
  ['mailing_address','Mailing address','Contact',['mailing_address','address','organization_address','street_address','legal_address'],/\b(?:mailing|street|organi[sz]ation(?:al)?|legal) address\b|^address$/i],
  ['physical_address','Physical address','Contact',['physical_address','site_address','location_address'],/\bphysical address\b|\bsite address\b/i],
  ['phone','Phone','Contact',['phone','telephone','organization_phone','main_phone','phone_number'],/^(?:organi[sz]ation |main )?(?:tele)?phone(?: number)?$/i],
  ['website','Website','Contact',['website','web_site','website_url','organization_website'],/^(?:organi[sz]ation )?web ?site(?: url| address)?$/i],
  ['email','Organization email','Contact',['email','organization_email','general_email','email_address'],/^(?:organi[sz]ation |general )?e-?mail(?: address)?$/i],
  ['organization_type','Organization type (NTEE major group)','Tax status',['ntee','ntee_code','ntee_category','ntee_major_group','organization_type'],/\bNTEE\b|^organi[sz]ation type$/i],
  ['tax_status','501(c)(3) status','Tax status',['tax_status','tax_exempt_status','irs_status','501c3_status','exemption_status','tax_exemption_status'],/501\s*\(c\)\s*\(3\)|tax[- ]exempt(?:ion)? status|irs status/i],
  ['public_charity_status','Public charity status','Tax status',['public_charity_status','foundation_status','509a_status'],/public charity|foundation status|509\s*\(a\)/i],
  ['tax_exemption_date','Tax exemption effective date','Tax status',['tax_exemption_date','exemption_effective_date','tax_exemption_effective_date','effective_date_of_exemption','ruling_date'],/exemption (?:effective )?date|effective date of (?:tax )?exemption|ruling date/i,{format:'date'}],
  ['determination_letter_date','IRS determination letter date','Tax status',['determination_letter_date','irs_determination_letter_date','determination_date'],/determination letter/i,{format:'date'}],
  ['year_founded','Year founded','Organization',['year_founded','founded','founding_year','year_established','established','incorporation_year','year_incorporated'],/^(?:year )?(?:founded|established|incorporated)$|^founding year$/i],
  ['fiscal_year_end','Fiscal year end','Organization',['fiscal_year_end','fiscal_year','fiscal_year_ending'],/fiscal year/i],
  ['operating_budget','Annual operating budget','Organization',['operating_budget','annual_operating_budget','annual_budget','organization_budget','organizational_budget'],/^(?:annual |total )?(?:operating |organi[sz]ation(?:al)? )?budget$/i],
  ['staff_full_time','Full-time staff','Organization',['full_time_staff','staff_full_time','full_time_employees','paid_full_time_staff'],/full[- ]time (?:staff|employees)/i],
  ['staff_part_time','Part-time staff','Organization',['part_time_staff','staff_part_time','part_time_employees'],/part[- ]time (?:staff|employees)/i],
  ['volunteers','Volunteers','Organization',['volunteers','volunteer_count','number_of_volunteers'],/^(?:number of )?volunteers?(?: count)?$/i],
  ['board_chair','Board chair','People',['board_chair','board_president','board_chairperson','chair_of_the_board'],/^board (?:chair|president|chairperson)$|^chair(?:person)? of the board$/i],
  ['executive_director','Executive director or CEO','People',['executive_director','ceo','president_and_ceo','chief_executive','executive_director_name','chief_executive_officer'],/^(?:executive director|ceo|chief executive(?: officer)?|president and ceo)(?: name)?$/i],
  ['grant_contact','Primary grant contact','People',['grant_contact','primary_contact','primary_grant_contact','grants_contact','contact_person'],/^(?:primary )?grants? contact$|^primary contact$|^contact person$/i],
  ['mission_short','Mission (short)','Mission and reach',['mission_short','short_mission','mission_statement_short','tagline'],/short mission|mission \(short\)|^tagline$/i,{limit:250}],
  ['mission_long','Mission (long)','Mission and reach',['mission','mission_statement','mission_long','organization_mission'],/^(?:organi[sz]ation(?:al)? )?mission(?: statement)?$/i],
  ['service_area','Service area (counties)','Mission and reach',['service_area','counties_served','geographic_area','service_counties','area_served','geography_served'],/service area|counties served|area served|geograph(?:y|ic area) served/i],
  ['populations_served','Populations served','Mission and reach',['populations_served','population_served','target_population','people_served'],/populations? served|target population|people served/i],
  ['uei','UEI','Federal',['uei','sam_uei','unique_entity_id','unique_entity_identifier'],/\bUEI\b|unique entity id/i],
  ['sam_status','SAM registration status','Federal',['sam_status','sam_registration','sam_registration_status','sam_gov_status'],/\bSAM(?:\.gov)? registration\b|^SAM status$/i],
].map(([id,label,group,keys,pattern,o={}])=>({id,label,group,keys,pattern,multi:!!o.multi,format:o.format||'text',limit:o.limit||null}));
const NOT_CURRENT=/\b(?:proposed|planned|future|target|goal|projected|draft)\b/i;
const MONTHS=['January','February','March','April','May','June','July','August','September','October','November','December'];
function display(field,value){
  const v=String(value||'').trim();
  if(field.format==='date'){const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(v);if(m&&+m[2]>=1&&+m[2]<=12)return MONTHS[+m[2]-1]+' '+(+m[3])+', '+m[1];}
  return v;
}
const same=v=>String(v||'').toLowerCase().replace(/[.,;:'’"]/g,'').replace(/\s+/g,' ').trim();
// Which profile field an organization fact fills, if exactly one.
function fieldFor(f){
  const k=key(f.fact_key);
  const byKey=FIELDS.find(x=>x.keys.includes(k));if(byKey)return byKey;
  const name=String(f.display_name||'').trim();
  if(!name||name.split(/\s+/).length>6)return null;
  const hits=FIELDS.filter(x=>x.pattern.test(name));
  return hits.length===1?hits[0]:null;
}
function eligible(f,brain){
  return !f.research&&!f.program_id&&!f.application_id&&(!f.org_id||!brain.org_id||f.org_id===brain.org_id)&&f.verification_status!=='PROJECTED'&&f.temporal_context!=='PLANNED'&&!NOT_CURRENT.test(f.display_name||'')&&!NOT_CURRENT.test(String(f.fact_key||'').replace(/_/g,' '));
}
function source(f){return {fact_id:f.id,display_name:f.display_name||f.fact_key,source_reference:f.source_reference||null,source_locator:f.source_locator||null,source_document_id:f.source_document_id||null};}
// The organization's portal profile, built from approved facts.
function build(brain,selections=brain.portal_profile?.selections||{}){
  const approved=new Set(C.authorizedFacts(brain,null).map(f=>f.id));
  const by=new Map(FIELDS.map(x=>[x.id,{ok:[],internal:0,waiting:0}]));
  for(const f of brain.facts){
    if(!eligible(f,brain))continue;
    const field=fieldFor(f);if(!field)continue;
    const slot=by.get(field.id);
    if(approved.has(f.id))slot.ok.push(f);
    else if(f.internal_only||f.verification_status==='INTERNAL_ONLY')slot.internal++;
    else if(f.review_required||['NEEDS_VERIFICATION','DRAFT','CONFLICTED'].includes(f.verification_status))slot.waiting++;
  }
  const fields=FIELDS.map(field=>{
    const {ok,internal,waiting}=by.get(field.id),base={id:field.id,label:field.label,group:field.group,format:field.format,limit:field.limit};
    const hints=[internal?internal+' matching fact'+(internal===1?' is':'s are')+' marked Internal Only':null,waiting?waiting+' matching fact'+(waiting===1?' is':'s are')+' waiting in Truth Review':null].filter(Boolean);
    const distinct=[];for(const f of ok)if(!distinct.some(d=>same(d.value)===same(f.value)))distinct.push(f);
    if(!distinct.length)return {...base,status:'NEEDED',value:'',sources:[],hints};
    if(field.multi||distinct.length===1)return {...base,status:'FILLED',value:distinct.map(f=>display(field,f.value)).join('; '),sources:ok.map(source),hints};
    const chosen=distinct.find(f=>f.id===selections[field.id]);
    const options=distinct.map(f=>({fact_id:f.id,value:display(field,f.value),source:source(f)}));
    if(chosen)return {...base,status:'FILLED',value:display(field,chosen.value),sources:[source(chosen)],chosen:true,options,hints};
    return {...base,status:'CONFLICT',value:'',sources:[],options,hints};
  });
  return {version:VERSION,fields,needed:fields.filter(f=>f.status==='NEEDED').length,conflicts:fields.filter(f=>f.status==='CONFLICT').length};
}
// A US mailing address split for portals that ask for its parts. Only an
// address that clearly ends in "City, ST 12345" is split.
function splitAddress(value){
  const m=/^(.+?),\s*([^,]+),\s*([A-Z]{2})\s+(\d{5}(?:-\d{4})?)(?:,?\s*(?:USA|U\.S\.A\.|United States(?: of America)?))?\.?$/i.exec(String(value||'').replace(/\s*\n\s*/g,', ').trim());
  if(!m)return null;
  const street=m[1].split(/\s*,\s*/);
  return {line1:street[0],line2:street[1]||'',line3:street.slice(2).join(', '),city:m[2].trim(),state:m[3].toUpperCase(),zip:m[4],country:'United States'};
}
// NTEE major group: a code such as "B20" maps by its letter; a name maps by words.
const NTEE_LETTERS={A:'Arts, Culture and Humanities',B:'Education',C:'Environment/Animals',D:'Environment/Animals',E:'Health',F:'Health',G:'Health',H:'Health',
  I:'Human Services',J:'Human Services',K:'Human Services',L:'Human Services',M:'Human Services',N:'Human Services',O:'Human Services',P:'Human Services',
  Q:'International',R:'Public/Society Benefit',S:'Public/Society Benefit',T:'Public/Society Benefit',U:'Public/Society Benefit',V:'Public/Society Benefit',W:'Public/Society Benefit',
  X:'Religion',Y:'Mutual/Membership Benefit'};
const NTEE_WORDS=[[/\barts?\b|culture|humanities/i,'Arts, Culture and Humanities'],[/\beducation/i,'Education'],[/environment|animal/i,'Environment/Animals'],
  [/\bhealth/i,'Health'],[/human services/i,'Human Services'],[/international/i,'International'],[/public|societ/i,'Public/Society Benefit'],[/religio/i,'Religion'],[/mutual|membership/i,'Mutual/Membership Benefit']];
function option(value,options){
  if(!options?.length)return value;
  const v=String(value||'').trim(),exact=options.find(o=>same(o)===same(v));if(exact)return exact;
  const code=/^(?:NTEE\s*(?:code)?\s*:?\s*)?([A-Z])\d{0,3}[A-Z]?\b/.exec(v);
  const mapped=code?NTEE_LETTERS[code[1].toUpperCase()]:NTEE_WORDS.find(([r])=>r.test(v))?.[1];
  return mapped&&options.includes(mapped)?mapped:null;
}
function limitCheck(text,limit){
  if(!limit?.type||limit.type==='NONE'||!limit.value)return {length:String(text||'').length,over:false};
  const r=Limits.check(String(text||''),{limit_type:limit.type,limit_value:limit.value});
  return {length:r.value,over:!!r.over,unit:limit.type==='WORDS'?'words':'characters'};
}
// Copy-ready rows: the profile and this application's answers, in the order the portal asks.
function pack(app,brain,profile=build(brain)){
  const byId=new Map(profile.fields.map(f=>[f.id,f])),answers=new Map((app.answers||[]).map(a=>[a.question_id,a]));
  const template=app.content?.portal_template?Portals.template(app.content.portal_template.id):null;
  const rows=[];
  const add=(section,label,value,status,extra={})=>rows.push({section,label,value:value||'',status,...extra,...limitCheck(value,extra.limit)});
  if(!template)for(const f of profile.fields)add('Portal Profile · '+f.group,f.label,f.value,f.status==='FILLED'?'READY':f.status,{field:f.id,sources:f.sources,limit:f.limit?{type:'CHARACTERS',value:f.limit}:null});
  for(const q of app.questions||[]){
    const title=String(q.question_text||'').split('\n')[0],limit=q.limit_type&&q.limit_type!=='NONE'?{type:q.limit_type,value:q.limit_value}:null;
    const map=q.template_id?Portals.profileFor(q):null;
    if(map){
      const f=byId.get(map.field);let value=f?.status==='FILLED'?f.value:'',note=null,status=f?.status==='FILLED'?'READY':f?.status||'NEEDED';
      if(map.part&&value){const parts=splitAddress(value);value=parts?parts[map.part]:'';note=!parts?'The Mailing address on file could not be split into parts; enter this one in the portal.':map.part==='country'?'From the US state and ZIP in the Mailing address':null;status=parts&&(value||!q.required)?'READY':'NEEDED';}
      if(q.options?.length&&value){const o=option(value,q.options);note=o&&o!==value?'Matched from “'+value+'”':note;value=o||'';status=o?'READY':'NEEDED';}
      if(!value&&status==='READY'&&!q.required)status='OPTIONAL';
      add(q.section,title,value,status,{question_id:q.id,field:map.field,sources:f?.sources||[],note,limit});
      continue;
    }
    const a=answers.get(q.id),text=a?.draft_text||'';
    add(q.section||'Application',title,text,text.trim()?(a?.status==='APPROVED'?'READY':'DRAFT'):q.required?'NEEDED':'OPTIONAL',{question_id:q.id,limit});
  }
  return {version:VERSION,template:template?{id:template.id,name:template.name}:null,rows,
    over:rows.filter(r=>r.over).length,needed:rows.filter(r=>r.status==='NEEDED'||r.status==='CONFLICT').length};
}
// A fact for a value a person typed into the profile. Owners approve their
// own entry; anyone else's goes to Truth Review (core.validateFact).
function factFor(fieldId,value,ctx){
  const field=FIELDS.find(f=>f.id===fieldId);if(!field)C.fail('Portal Profile field not found.',404);
  const v=C.str(String(value??''),4000).trim();if(!v)C.fail('Enter a value for '+field.label+'.');
  if(field.format==='date'&&!/^\d{4}-\d{2}-\d{2}$/.test(v)&&!/\b(?:19|20)\d{2}\b/.test(v))C.fail('Enter '+field.label.toLowerCase()+' with its year, for example 2021-01-05.');
  return C.validateFact({fact_key:field.keys[0],display_name:field.label,value:v,category:'Organization profile',verification_status:'APPROVED',
    sensitivity_level:'PUBLIC',grant_use_allowed:true,external_use_allowed:true,source_reference:'Entered in Portal Profile',source_locator:'Portal Profile · '+field.label,
    notes:'Entered directly in the Portal Profile.',program_id:null},ctx,null);
}
module.exports={VERSION,FIELDS,build,pack,factFor,fieldFor,splitAddress,option,display};
