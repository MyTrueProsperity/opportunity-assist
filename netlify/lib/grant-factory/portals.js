"use strict";
// Login portals and shared portal forms (fix plan 1.4).
//
// Many funders take applications only inside a login portal, so a public fetch
// can never reach the questions. OA recognizes the portal from its address,
// says so plainly, and offers the three ways forward: paste the questions,
// upload the application, or draft now. Where many funders share one common
// form, OA keeps that form as a template of likely questions to confirm
// against the portal. A template holds only what was actually captured from
// the form; steps not captured yet are listed, never guessed.
const C=require('./core');
const PORTALS=[
  {id:'CYBERGRANTS',name:'CyberGrants',hosts:[/(?:^|\.)cybergrants\.com$/i]},
  {id:'FLUXX',name:'Fluxx',hosts:[/(?:^|\.)fluxx\.io$/i]},
  {id:'SUBMITTABLE',name:'Submittable',hosts:[/(?:^|\.)submittable\.com$/i]},
  {id:'SMAPPLY',name:'SurveyMonkey Apply',hosts:[/(?:^|\.)smapply\.(?:io|org|ca|net)$/i]},
  {id:'FOUNDANT',name:'Foundant',hosts:[/(?:^|\.)grantinterface\.com$/i]},
  {id:'BLACKBAUD',name:'Blackbaud Grantmaking',hosts:[/(?:^|\.)grantrequest\.com$/i,/(?:^|\.)blackbaudgrantmaking\.com$/i]},
];
const ORGANIZATION_TYPES=['Arts, Culture and Humanities','Education','Environment/Animals','Health','Human Services','International','Mutual/Membership Benefit','Public/Society Benefit','Religion'];
const TEMPLATES=[{
  id:'WFPS_COMMON_GRANT_APPLICATION',version:'2026-12-07',portal:'CYBERGRANTS',
  name:'Wells Fargo Philanthropic Services Common Grant Application',
  // Wells Fargo-managed trusts link "Apply Online" to this one form.
  matches:[/cybergrants\.com\/wfps\b/i,/wellsfargo\.com\/private-foundations\//i],
  apply_url:'https://www.cybergrants.com/wfps/common_grant_application',
  captured:'Organization Information fields recorded in a signed-in walkthrough on December 7, 2026.',
  steps:['Welcome','Foundation Selection','Organization Information','Organization Details','Request Summary','Request Details'],
  captured_steps:['Organization Information'],
  note:'The form branches on earlier answers, so the portal may show questions that are not listed here.',
  questions:[
    // "profile" names the Portal Profile field (and address part) that fills each one.
    ['Organization Information','Tax Exemption Date','DATE',{profile:['tax_exemption_date']}],
    ['Organization Information','Tax Exemption Comments','OTHER',{limit:1000}],
    ['Organization Information','Organization Name','OTHER',{profile:['legal_name']}],
    ['Organization Information','Also Known As / Doing Business As','OTHER',{limit:100,profile:['other_names']}],
    ['Organization Information','Country','OTHER',{profile:['mailing_address','country']}],
    ['Organization Information','Address 1','OTHER',{profile:['mailing_address','line1']}],
    // Worded so the legal-address fact is not copied into every address line.
    ['Organization Information','Second address line (Address 2)','OTHER',{required:false,profile:['mailing_address','line2']}],
    ['Organization Information','Third address line (Address 3)','OTHER',{required:false,profile:['mailing_address','line3']}],
    ['Organization Information','City','OTHER',{profile:['mailing_address','city']}],
    ['Organization Information','State','OTHER',{profile:['mailing_address','state']}],
    ['Organization Information','Zip','OTHER',{profile:['mailing_address','zip']}],
    ['Organization Information','Physical Address','OTHER',{profile:['physical_address']}],
    ['Organization Information','Website Address','OTHER',{profile:['website']}],
    ['Organization Information','Organization Type','SINGLE_SELECT',{options:ORGANIZATION_TYPES,profile:['organization_type']}],
  ],
}];
function host(url){try{const u=new URL(String(url||''));return /^https?:$/.test(u.protocol)?u.hostname:null;}catch{return null;}}
// The login portal an address belongs to, or null.
function detect(url){
  const h=host(url);if(!h)return null;
  const p=PORTALS.find(p=>p.hosts.some(r=>r.test(h)));
  return p?{id:p.id,name:p.name,url:String(url)}:null;
}
function portalById(id){const p=PORTALS.find(p=>p.id===id);return p?{id:p.id,name:p.name}:null;}
function template(id){return TEMPLATES.find(t=>t.id===id)||null;}
function templateFor(urls){return TEMPLATES.find(t=>urls.some(u=>t.matches.some(r=>r.test(String(u||'')))))||null;}
// Every address OA knows for this application's funder and application.
function knownUrls(app){
  const c=app.content||{},m=c.application_import||{},s=c.source_metadata||{};
  return [c.source_identity_review?.url,m.url,m.portal?.url,m.last_retry?.url,m.last_retry?.portal?.url,m.source_selection?.url,
    s.application_url,s.source_url,s.funder_url,...(m.attempts||[]).map(a=>a.url),...(m.last_retry?.attempts||[]).map(a=>a.url)]
    .filter(u=>typeof u==='string'&&/^https?:\/\//i.test(u));
}
// What OA knows about how this funder takes applications.
function forApp(app){
  const urls=knownUrls(app),t=templateFor(urls);
  const direct=urls.map(detect).find(Boolean)||app.content?.application_import?.portal||app.content?.application_import?.last_retry?.portal||null;
  const portal=direct||(t?{...portalById(t.portal),url:t.apply_url}:null);
  return {portal,template:t?summary(t):null};
}
function summary(t){return {id:t.id,name:t.name,portal:portalById(t.portal),apply_url:t.apply_url,captured:t.captured,steps:t.steps,captured_steps:t.captured_steps,
  missing_steps:t.steps.filter(s=>!t.captured_steps.includes(s)&&!['Welcome','Foundation Selection'].includes(s)),question_count:t.questions.length,note:t.note};}
function message(portal,t){
  if(!portal)return null;
  return 'This funder’s application is behind a login at '+portal.name+'. Paste the questions'+(t?', start from the '+t.name+' template,':'')+' or draft now with OA’s standard questions.';
}
// Likely questions from a shared form, marked as a template to confirm.
function questions(t){
  return t.questions.map(([step,label,type,o={}],i)=>({
    id:C.randomUUID(),section:t.name+' · '+step,question_number:String(i+1),
    question_text:label+'\nLikely question from the '+t.name+' template. Confirm it against the portal.',
    question_type:type,input_format:null,limit_type:o.limit?'CHARACTERS':'NONE',limit_value:o.limit||null,spaces_count:null,
    required:o.required!==false,required_explicit:false,conditional_trigger:o.conditional||null,options:o.options||[],
    source_document_id:null,source_locator:'Portal template: '+t.name+' ('+t.version+') · '+step,source_quote:label,
    question_category:step,status:'NEEDS_REVIEW',instruction_sources:[],template_id:t.id,template_version:t.version,
  }));
}
// The Portal Profile field behind a template question, if any.
function profileFor(q){
  const t=q?.template_id&&template(q.template_id);if(!t)return null;
  const def=t.questions.find(([,label])=>label===q.source_quote);
  const p=def?.[3]?.profile;return p?{field:p[0],part:p[1]||null}:null;
}
module.exports={PORTALS,TEMPLATES,detect,template,templateFor,knownUrls,forApp,summary,message,questions,profileFor};
