"use strict";
const C=require('./core'),P=require('./parser');
const VERSION='AI_CONDITIONS_2026-10-11';
const PERMISSIONS=['ALLOWED','PROHIBITED','NOT_STATED','UNKNOWN'];
function scope(app){return {funder:app.content.funder_name||'',program:app.content.grant_program_name||'',cycle:app.content.application_cycle||'',stage:app.content.revision_workflow?.stage||'FULL_APPLICATION'};}
function signature(app,brain){const r=app.content.ai_conditions,ids=[app.content.source_document_id,...(app.content.additional_source_document_ids||[]),r?.source_document_id,r?.disclosure_document_id].filter(Boolean);return C.hash({scope:scope(app),conditions:r?Object.fromEntries(Object.entries(r).filter(([k])=>!['signature','by','at'].includes(k))):null,sources:ids.map(id=>{const d=brain.documents.find(d=>d.id===id);return d?[id,d.sha256,d.version,d.revision,d.status,d.extraction_status,d.internal_only,d.sensitivity_level,d.external_use_allowed,d.expiration_date]:[id,'MISSING'];})});}
function normalize(raw,app){
 if(!raw||typeof raw!=='object'||Array.isArray(raw))C.fail('Record the application-specific AI conditions.');
 const r={version:VERSION,scope:scope(app)};
 for(const k of ['source_document_id','disclosure_question_id','disclosure_document_id','source_url','source_locator','source_quote','policy_date','checked_date','responsible_human','disclosure_format','disclosure_text','confidentiality','prohibited_data','unresolved','review_note'])r[k]=C.str(raw[k]||'',k==='source_quote'?4000:2000);
 if(r.source_url&&!/^https?:\/\//i.test(r.source_url)||!require('./project-model').date(r.checked_date)||new Date(r.checked_date+'T00:00:00Z')>new Date())C.fail('Use a valid source URL when supplied and an actual date checked; an uploaded source can have no public URL.');
 for(const k of ['preparation','editing','substantive_generation']){if(!PERMISSIONS.includes(raw[k]))C.fail('Record permission, prohibition, no stated rule or unknown for '+k+'.');r[k]=raw[k];}
 if(!['REQUIRED','NOT_REQUIRED','NOT_STATED','UNKNOWN'].includes(raw.disclosure))C.fail('Review disclosure requirements.');r.disclosure=raw.disclosure;
 r.actor='APPLICANT';r.reviewer_conditions=C.str(raw.reviewer_conditions||'',3000);r.reviewed=raw.reviewed===true;
 if(!r.responsible_human.trim()||!r.review_note.trim())C.fail('Name the responsible human and summarize the source review.');
 return r;
}
async function save(repo,ctx,brain,app,body){
 const r=normalize(body.conditions,app),doc=await repo.document(ctx,C.id(r.source_document_id));
 if(doc.internal_only||doc.sensitivity_level==='RESTRICTED'||doc.extraction_status!=='COMPLETE'||!brain.documents.some(d=>d.id===doc.id&&d.status==='AVAILABLE')||!P.sourceGrounded({source_locator:r.source_locator,source_quote:r.source_quote},doc.blocks))C.fail('AI conditions must trace to an available unrestricted source with an exact quote.');
 if(!r.reviewed)C.fail('Compare the conditions with the governing application before saving review.');
 if(r.disclosure_document_id){const disclosure=await repo.document(ctx,C.id(r.disclosure_document_id));if(disclosure.internal_only||disclosure.sensitivity_level==='RESTRICTED'||!disclosure.external_use_allowed||disclosure.status!=='AVAILABLE'||disclosure.extraction_status!=='COMPLETE'||!r.disclosure_text.trim()||!disclosure.blocks.some(b=>b.text.includes(r.disclosure_text)))C.fail('The disclosure attachment must be available for external use and contain the exact disclosure text.');r.disclosure_document_hash=C.hash([disclosure.sha256,disclosure.version,disclosure.revision]);}
 if(app.content.ai_conditions)app.content.ai_conditions_history=[...(app.content.ai_conditions_history||[]),app.content.ai_conditions].slice(-30);
 app.content.ai_conditions={...r,by:ctx.user_id,at:C.now()};app.content.ai_conditions.signature=signature(app,brain);
}
function sourceBan(reading){
 // Explicit applicant/application prohibitions only. Reviewer privacy rules
 // are deliberately not treated as applicant drafting prohibitions.
 return (reading?.blocks||[]).find(b=>String(b.text).split(/(?<=[.!?])\s+|\n/).some(s=>!/reviewers?|peer review/i.test(s)&&(/(?:applicants?|applications?|proposals?).{0,120}(?:must not|may not|cannot|prohibit|not permitted|not allowed).{0,100}(?:AI.generated|AI generated|generative AI|artificial intelligence)/i.test(s)||/(?:AI.generated|AI generated|generative AI).{0,100}(?:prohibited|not permitted|not allowed).{0,100}(?:applications?|proposals?|applicants?)/i.test(s))));
}
// ---------------------------------------------------------------------------
// Organization AI policy and the automatic per-application record.
//
// The organization sets its stance once. Under the default stance
// (ALLOWED_UNLESS_PROHIBITED) OA scans the application's captured funder
// sources for AI language and records what it found: "not stated" when the
// sources say nothing, the quoted rule when they do. Only a prohibition stops
// AI drafting. REQUIRE_SOURCE_REVIEW keeps the earlier rule that every
// application needs a person's sourced review before AI use.
//
// A person's sourced review (save) always takes precedence over the automatic
// record, and the narrow applicant prohibition in sourceBan still cannot be
// bypassed by any record.
// ---------------------------------------------------------------------------
const POLICY_VERSION='ORG_AI_POLICY_2026-12-07';
const SCAN_VERSION='AI_SOURCE_SCAN_2026-12-07';
const STANCES=['ALLOWED_UNLESS_PROHIBITED','REQUIRE_SOURCE_REVIEW'];
const DEFAULT_POLICY=Object.freeze({version:POLICY_VERSION,stance:'ALLOWED_UNLESS_PROHIBITED',responsible_human:'Workspace owner',disclosure:'FOLLOW_FUNDER'});
// The organization's stance, or the built-in default when none is saved.
function policy(brain){
 const p=brain?.ai_policy;
 if(!p||typeof p!=='object'||!STANCES.includes(p.stance))return {...DEFAULT_POLICY,built_in:true};
 return {...DEFAULT_POLICY,stance:p.stance,responsible_human:String(p.responsible_human||'').trim()||DEFAULT_POLICY.responsible_human,updated_by:p.updated_by||null,updated_at:p.updated_at||null,built_in:false};
}
function normalizePolicy(raw){
 if(!raw||typeof raw!=='object'||Array.isArray(raw))C.fail('Choose the organization AI policy.');
 if(!STANCES.includes(raw.stance))C.fail('Choose how AI may be used on applications.');
 const responsible=C.str(raw.responsible_human||'',200).trim();
 if(!responsible)C.fail('Name the person responsible for AI use on applications.');
 return {version:POLICY_VERSION,stance:raw.stance,responsible_human:responsible,disclosure:'FOLLOW_FUNDER'};
}
// AI language. "AI" itself is matched case-sensitively so ordinary words are not caught.
const AI_ABBREVIATION=/\b(?:AI|A\.I\.)(?:\b|-)/;
const AI_WORDS=/artificial intelligence|generative|chat\s?gpt|large language models?|\bLLMs?\b|machine[- ]generated|automated (?:writing )?tools?|writing assistants?/i;
const PROHIBITS=/must not|may not|cannot|can not|shall not|should not|do not use|don['’]t use|prohibit|not permitted|not allowed|forbidden|not acceptable|will not be (?:accepted|considered|reviewed|funded|read)|will be (?:rejected|disqualified|declined|returned|removed)|ineligible|disqualif/i;
const APPLICANT_SUBJECT=/applicants?|applications?|proposals?|submissions?|narratives?|responses?|answers?|materials|content|\byou\b|\byour\b/i;
const FUNDER_SIDE=/reviewers?|peer review|panelists?|evaluators?|\bour staff\b|\bwe (?:use|may use|will use)\b/i;
const DISCLOSES=/disclos|acknowledg|identify (?:any|the|whether)|indicate (?:any|whether)|state whether|describe (?:any|how|the) use|attest|certify/i;
function aiLanguage(s){return AI_ABBREVIATION.test(s)||AI_WORDS.test(s);}
function classify(s){
 if(FUNDER_SIDE.test(s)&&!/\b(?:applicants?|you|your)\b/i.test(s))return 'FUNDER_SIDE';
 if(PROHIBITS.test(s)&&(APPLICANT_SUBJECT.test(s)||/^\s*(?:do not|don['’]t|never) use/i.test(s)))return 'PROHIBITION';
 if(DISCLOSES.test(s))return 'DISCLOSURE';
 return 'MENTION';
}
// Scan the captured funder sources (the bounded reading packet) for AI language.
function scan(reading){
 const matches=[],seen=new Set();
 for(const b of reading?.blocks||[])for(const raw of String(b.text||'').split(/(?<=[.!?])\s+|\n+/)){
  const s=raw.trim();if(!s||!aiLanguage(s))continue;
  const quote=s.slice(0,500);if(seen.has(quote))continue;seen.add(quote);
  matches.push({kind:classify(s),document_id:b.document_id||null,title:b.title||'',locator:b.locator||'',quote});
  if(matches.length>=20)break;
 }
 const narrow=sourceBan(reading);
 const prohibition=matches.find(m=>m.kind==='PROHIBITION')||(narrow?{kind:'PROHIBITION',document_id:narrow.document_id||null,title:narrow.title||'',locator:narrow.locator||'',quote:String(narrow.text||'').slice(0,500)}:null);
 return {version:SCAN_VERSION,sources:(reading?.sources||[]).map(s=>({id:s.id,title:s.title,sha256:s.sha256||null})),
  scanned_characters:reading?.included_source_characters||0,total_characters:reading?.total_source_characters||0,complete:!!reading?.complete,
  matches,prohibition,disclosure:matches.find(m=>m.kind==='DISCLOSURE')||null};
}
function sourceUrls(app){
 const c=app.content||{};
 return [...new Set([c.source_identity_review?.url,c.application_import?.url,c.application_import?.source_selection?.url,c.source_metadata?.url,c.source_metadata?.source_url,c.source_url]
  .filter(u=>typeof u==='string'&&/^https?:\/\//i.test(u)))].slice(0,8);
}
function displayDate(iso){const d=new Date(String(iso||'')+'T12:00:00Z');return Number.isFinite(+d)?d.toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'}):String(iso||'');}
function withRecord(app,r){return {...app,content:{...app.content,ai_conditions:r}};}
// The record OA would keep for this application now, or null when the
// organization requires a person's sourced review instead.
function automatic(app,brain,reading,at=new Date()){
 const p=policy(brain);if(p.stance!=='ALLOWED_UNLESS_PROHIBITED')return null;
 const s=scan(reading),checked=at.toISOString().slice(0,10),lead=s.prohibition||s.disclosure||s.matches[0]||null;
 const sources=s.sources.length;
 const summary=!sources?'No funder source was captured to scan. Drafting proceeds under the organization AI policy; OA checks again when a funder source is added.'
  :s.prohibition?'The funder sources prohibit AI-generated applications (quoted). AI drafting is off for this application.'
  :s.disclosure?'The funder sources ask applicants to disclose AI use (quoted). Drafting proceeds under the organization AI policy; add the disclosure before submitting.'
  :s.matches.length?'The funder sources mention AI but state no prohibition (quoted). Drafting proceeds under the organization AI policy.'
  :'No AI language found in '+sources+' funder source'+(sources===1?'':'s')+'. Recorded as not stated under the organization AI policy.';
 const notStated='Not stated in the scanned funder sources.';
 const r={version:VERSION,scope:scope(app),method:'AUTOMATIC_SCAN',automatic:true,
  org_policy:{version:p.version,stance:p.stance,responsible_human:p.responsible_human},
  source_document_id:lead?.document_id||app.content.source_document_id||null,source_url:sourceUrls(app)[0]||'',source_urls:sourceUrls(app),
  source_locator:lead?.locator||'',source_quote:lead?.quote||'',policy_date:'',checked_date:checked,
  responsible_human:p.responsible_human,actor:'APPLICANT',reviewed:false,reviewer_conditions:'',
  preparation:'NOT_STATED',editing:'NOT_STATED',substantive_generation:s.prohibition?'PROHIBITED':'NOT_STATED',
  disclosure:s.disclosure?'REQUIRED':'NOT_STATED',disclosure_question_id:'',disclosure_document_id:'',
  disclosure_format:s.disclosure?'As the funder states: '+s.disclosure.quote:'',disclosure_text:'',
  confidentiality:notStated,prohibited_data:notStated,unresolved:'',review_note:summary,scan:s,by:'OA',at:C.now()};
 r.signature=signature(withRecord(app,r),brain);
 return r;
}
function samePolicy(r,p){return r?.org_policy?.stance===p.stance&&r?.org_policy?.responsible_human===p.responsible_human;}
// Which record governs AI use right now:
// - a person's current sourced review;
// - a stale review that recorded a prohibition (it stays until a person reviews again);
// - the stored automatic record while sources, scope and policy are unchanged;
// - otherwise a fresh automatic scan (or none under REQUIRE_SOURCE_REVIEW).
function effective(app,brain,reading=null,at=new Date()){
 const r=app.content.ai_conditions||null,current=!!r&&r.signature===signature(app,brain),p=policy(brain);
 if(r&&!r.automatic&&current)return {record:r,current:true,automatic:false,stored:true,policy:p};
 if(r&&!r.automatic&&[r.preparation,r.editing,r.substantive_generation].includes('PROHIBITED'))return {record:r,current:false,automatic:false,stored:true,policy:p,needs_review:true};
 if(r&&r.automatic&&current&&samePolicy(r,p))return {record:r,current:true,automatic:true,stored:true,policy:p};
 if(!reading)return {record:r,current:false,automatic:!!r?.automatic,stored:!!r,policy:p};
 const auto=automatic(app,brain,reading,at);
 if(!auto)return {record:r&&!r.automatic?r:null,current:false,automatic:false,stored:!!r,policy:p,strict:true};
 return {record:auto,current:true,automatic:true,stored:false,policy:p};
}
// Keep the automatic record that governed this AI step. Returns true when the
// application changed. A person's review is never replaced.
function record(app,brain,reading,at=new Date()){
 const e=effective(app,brain,reading,at);
 if(!e.automatic||e.stored||!e.record)return false;
 if(app.content.ai_conditions)app.content.ai_conditions_history=[...(app.content.ai_conditions_history||[]),app.content.ai_conditions].slice(-30);
 app.content.ai_conditions=e.record;
 return true;
}
// One plain line for the workspace, e.g. "Funder AI policy: not stated (checked Dec 7, 2026)".
function badge(e){
 const r=e?.record;
 if(!r)return e?.strict?'Funder AI policy: needs your sourced review (organization policy)':'Funder AI policy: not checked yet';
 const when=r.checked_date?' (checked '+displayDate(r.checked_date)+')':'';
 if(r.substantive_generation==='PROHIBITED')return 'Funder AI policy: AI-generated applications prohibited'+when;
 if(r.disclosure==='REQUIRED')return 'Funder AI policy: disclosure required'+when;
 if(r.automatic&&!r.scan?.sources?.length)return 'Funder AI policy: no funder source to check yet';
 if(r.automatic&&r.scan?.matches?.length)return 'Funder AI policy: AI mentioned, no prohibition found'+when;
 if([r.preparation,r.editing,r.substantive_generation].every(v=>v==='NOT_STATED'))return 'Funder AI policy: not stated'+when;
 return 'Funder AI policy: reviewed'+when;
}
const AUTOMATIC_NOTE='The funder rules below come from OA’s scan of the captured funder sources. The organization’s AI policy permits AI for preparation, editing and drafting unless the funder prohibits it; follow any disclosure rule the funder states. Applicant and reviewer restrictions are separate. Never change tools or models to get around a prohibition.';
const REVIEW_NOTE='No stated rule is not affirmative permission. Historical library policies never govern a different program/cycle. Applicant and reviewer restrictions are separate. Do not change tools/models or rely on a human signature to bypass a substantive-generation prohibition.';
function context(app,brain,reading=null){
 const e=effective(app,brain,reading),r=e.record;let generation_blocker=null;try{gate(app,brain,reading);}catch(err){generation_blocker=err.message;}
 return {can_generate:!generation_blocker,generation_blocker,version:VERSION,scope:scope(app),conditions:r||null,review_current:!!r&&e.current,
  automatic:!!e.automatic,recorded:!!e.stored&&e.current,policy:e.policy,badge:badge(e),
  status:!r?'UNKNOWN_NOT_PERMISSION':e.automatic?'AUTOMATIC_SOURCE_SCAN':'SOURCE_REVIEWED_CONDITIONS',
  note:e.automatic?AUTOMATIC_NOTE:REVIEW_NOTE};
}
function gate(app,brain,reading,mode="GENERATE"){
 const e=effective(app,brain,reading),r=e.record,ban=sourceBan(reading);
 if(r?.automatic&&e.current&&r.substantive_generation==='PROHIBITED'&&mode==='GENERATE'){
  const m=r.scan?.prohibition;C.fail('The funder prohibits AI-generated applications: “'+(m?.quote||r.source_quote)+'”'+(m?.title||m?.locator?' ('+[m.title,m.locator].filter(Boolean).join(', ')+')':'')+'. AI drafting is off for this application. If OA misread the source, record the conditions yourself under AI conditions.',409);
 }
 if(e.needs_review)C.fail('Previously recorded AI restrictions are stale and need a fresh sourced review before generation.',409);
 if(!r||!e.current)C.fail('Review the current governing funder/program/cycle AI conditions before generation. '+(e.strict?'Your organization’s AI policy requires a sourced review for each application. ':'')+'Unknown or stale permissions do not authorize AI use.',409);
 const relevant=mode==='PREPARATION'?[r.preparation]:mode==='AUDIT'?[r.preparation,r.editing]:[r.preparation,r.editing,r.substantive_generation];
 if(relevant.includes('UNKNOWN'))C.fail('Resolve unknown preparation, editing and generation conditions before AI use.',409);
 if(r.preparation==='PROHIBITED'||mode!=='PREPARATION'&&r.editing==='PROHIBITED')C.fail('This AI workflow includes preparation and editing that the governing source prohibits. Use human preparation under the recorded conditions.',409);
 if(ban&&mode==="GENERATE")C.fail('The captured application contains an applicant AI-generation prohibition. Resolve the governing source conditions before drafting; a human signature or different model cannot bypass it.',409);
 if(mode==='GENERATE'&&r.substantive_generation==='PROHIBITED')C.fail('This application prohibits substantive AI generation. Use human-authored answers under the recorded conditions.',409);
 if(r.unresolved?.trim())C.fail('Resolve the application-specific AI condition before substantive generation.',409);
}
function issues(app,brain){const r=app.content.ai_conditions,out=[];const add=(code,message)=>out.push({code,message});
 const p=policy(brain),current=!!r&&r.signature===signature(app,brain)&&(!r.automatic||samePolicy(r,p)&&p.stance==='ALLOWED_UNLESS_PROHIBITED');
 if(!current)add('AI_CONDITIONS_REVIEW',r?.automatic&&p.stance==='ALLOWED_UNLESS_PROHIBITED'?'The funder sources or AI policy changed after OA checked the funder’s AI rules. OA checks again on the next drafting or review step.':'Check the governing program/cycle AI conditions, record source/date and name the responsible human before final approval.');
 else {
  if(r.unresolved?.trim()||[r.preparation,r.editing,r.substantive_generation,r.disclosure].includes('UNKNOWN'))add('AI_CONDITIONS_UNKNOWN','Resolve the recorded unknown AI conditions or document that the reviewed source states no rule.');
  if(r.disclosure==='REQUIRED'){const answer=app.answers.find(a=>a.question_id===r.disclosure_question_id),document=brain.documents.find(d=>d.id===r.disclosure_document_id),attachment=(app.content.attachments||[]).find(a=>a.document_id===r.disclosure_document_id&&a.reviewed&&document&&r.disclosure_document_hash===C.hash([document.sha256,document.version,document.revision]));if(!r.disclosure_format?.trim()||!r.disclosure_text?.trim()||!(answer?.draft_text?.includes(r.disclosure_text)||attachment))add('AI_DISCLOSURE','Prepare and locate the disclosure in the actual answer or reviewed attachment exported to the funder, in its required format.');}
  if(!r.confidentiality?.trim()||!r.prohibited_data?.trim())add('AI_DATA_REVIEW','Review confidentiality and prohibited data; record “not stated” where the complete source has no rule.');
  if(r.substantive_generation==='PROHIBITED'&&app.answers.some(a=>a.draft_text?.trim()&&(a.ai_generated===true||a.generated_at&&a.draft_method!=='APPROVED_FIELD_COPY')))add('AI_PROHIBITED_CONTENT','AI-generated answers remain in this application under a substantive-generation prohibition. Replace them with human-authored work; edits and signatures do not clear this history.');
 }
 return out;
}
module.exports={VERSION,PERMISSIONS,POLICY_VERSION,STANCES,DEFAULT_POLICY,scope,signature,normalize,save,sourceBan,policy,normalizePolicy,scan,automatic,effective,record,badge,context,gate,issues};
