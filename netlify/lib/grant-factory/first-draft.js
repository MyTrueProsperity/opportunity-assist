"use strict";
const C=require('./core'),W=require('./writing'),Programs=require('./program-status');
const key=s=>String(s||'').toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^_|_$/g,'');
const forbidden=/\b(?:certif\w*|attest\w*|agree\w*|acknowledg\w*|signature|signed|consent|commit\w*|pledge|bank|routing|social security|taxpayer|ein|budget|request(?:ed)? amount|funding amount|salary|wages|match(?:ing)? funds|authorized representative)\b/i;
const fields=[
  {labels:/^(?:legal )?(?:organization|organisation|nonprofit|applicant) (?:legal )?name\b/i,keys:['organization_name','legal_name','organization_legal_name','org_name','name'],valid:v=>v.length<=300},
  {labels:/^(?:organization |organisation |nonprofit )?(?:website|web site|website url)\b/i,keys:['website','organization_website','website_url','org_website'],valid:v=>/^https?:\/\/[^\s]+$/.test(v)},
  {labels:/^(?:(?:organization|organisation|primary contact|contact) )?(?:email|email address)\b/i,keys:['email','contact_email','organization_email','primary_contact_email'],valid:v=>/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)},
  {labels:/^(?:(?:organization|organisation|primary contact|contact) )?(?:phone|telephone)(?: number)?\b/i,keys:['phone','contact_phone','organization_phone','phone_number'],valid:v=>/^[+()\d .-]{7,30}$/.test(v)},
  {labels:/^(?:organization |organisation |mailing |street )?address\b/i,keys:['address','organization_address','mailing_address','street_address'],valid:v=>v.length<=400},
];
function direct(q,brain,app){
  const title=q.question_text.split(/\n/)[0].replace(/^\s*\d+[.)]\s*/,'').replace(/[?:.*]+$/,'').trim();
  if(!['OTHER','NUMBER','DATE'].includes(q.question_type)||forbidden.test(title))return null;
  const field=fields.find(f=>f.labels.test(title));
  // Exact approved field matches can fill numbers/dates/short values without
  // letting the model estimate reach or invent an institutional decision.
  const exact=C.authorizedFacts(brain,app.id).filter(f=>(!f.org_id||f.org_id===app.org_id)&&!f.research&&!f.program_id&&key(f.display_name)===key(title)&&f.verification_status!=='PROJECTED');
  if(!field){
    const values=[...new Set(exact.map(f=>String(f.value||'').trim()))];if(values.length!==1)return null;
    const value=values[0];
    if(q.question_type==='NUMBER'){
      if(!/^[-+]?\d+(?:\.\d+)?$/.test(value))return null;
      if(/integer/i.test(q.input_format||q.question_text)&&!Number.isInteger(Number(value)))return null;
      if(q.input_min!=null&&Number(value)<q.input_min||q.input_max!=null&&Number(value)>q.input_max)return null;
    }
    if(q.question_type==='DATE'&&(!/^\d{4}-\d{2}-\d{2}$/.test(value)||!Number.isFinite(Date.parse(value))||new Date(value).toISOString().slice(0,10)!==value))return null;
    if(q.question_type==='OTHER'&&(value.length>300||/[\r\n]/.test(value)))return null;
    if(C.limits.check(value,q).over)return null;
    return {answer:value,evidence_ids:exact.map(f=>f.id),status:'DRAFTED',warnings:[],missing_information:[],method:'APPROVED_FIELD_COPY'};
  }
  if(q.question_type!=="OTHER")return null;
  const facts=C.authorizedFacts(brain,app.id).filter(f=>(!f.org_id||f.org_id===app.org_id)&&!f.program_id&&!f.research&&f.verification_status!=='PROJECTED'&&field.keys.includes(key(f.fact_key))&&field.valid(String(f.value||'').trim()));
  const values=[...new Set(facts.map(f=>String(f.value).trim()))];if(values.length!==1)return null;
  const text=values[0];if(C.limits.check(text,q).over)return null;
  return {answer:text,evidence_ids:facts.map(f=>f.id),status:'DRAFTED',warnings:[],missing_information:[],method:'APPROVED_FIELD_COPY'};
}
// Rank programs against this funder (fix plan 1.3): the funder's wording and
// focus, the geography and population it names, and the approved facts and
// results behind each program. Planned programs are kept; completed and
// discontinued ones are not offered. A program with linked results, dated
// results and work running today ranks ahead (fix plan 3.1).
const GENERIC=new Set('program programs organization community project services people support delivery activities provide through development nonprofit impact results outcomes funded funding application grant grants describe explain current future existing'.split(' '));
function words(s){return [...new Set(String(s||'').toLowerCase().match(/[a-z]{5,}/g)||[])].filter(w=>!GENERIC.has(w));}
function rankPrograms(brain,app){
  const c=app.content||{},live=brain.programs.filter(Programs.offerable);
  const list=v=>Array.isArray(v)?v.join(' '):String(v||'');
  const text=[c.grant_program_name,c.funding_purpose,c.funder_priorities,c.rubric_or_scoring,list(c.eligible_applicants),list(c.eligible_geographies),...(app.questions||[]).map(q=>q.question_text)].join(' ').toLowerCase();
  const place=[list(c.eligible_geographies),c.funding_purpose,c.funder_priorities,c.grant_program_name].join(' ').toLowerCase();
  const facts=C.authorizedFacts(brain,app.id).filter(f=>!f.research&&f.program_id&&(!f.org_id||f.org_id===app.org_id));
  return live.map(p=>{
    const tags=(p.tags||[]).filter(t=>t&&new RegExp('(?:^|[^a-z0-9])'+String(t).toLowerCase().replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'(?:$|[^a-z0-9])').test(text));
    const shared=words([p.name,p.description,p.target_population_summary].join(' ')).filter(w=>new RegExp('\\b'+w+'\\b').test(text));
    const geo=String(p.primary_geography||'').split(/[,;/]|\band\b/).map(x=>x.trim().toLowerCase()).filter(x=>x.length>=3&&place.includes(x));
    const own=facts.filter(f=>f.program_id===p.id),proven=own.filter(isResult),results=proven.length,dated=proven.filter(Programs.hasPeriod).length;
    const score=tags.length*3+Math.min(shared.length,5)+geo.length*2+Math.min(results,5)*1.5+Math.min(dated,5)*0.5+Math.min(own.length,12)*0.25+(p.status==='ACTIVE'?1:p.status==='PILOT'?0.5:0);
    const reasons=[tags.length?'matches the funder’s focus on '+tags.join(', '):null,shared.length?'its description shares '+shared.slice(0,4).join(', '):null,
      geo.length?'serves '+geo.join(', '):null,results?results+' approved result'+(results===1?'':'s'):own.length?own.length+' approved fact'+(own.length===1?'':'s')+', no approved results yet':'no approved facts yet',
      p.status==='ACTIVE'?'running today':p.status==='PILOT'?'running today as a pilot':null].filter(Boolean);
    return {id:p.id,name:p.name,score,signal:tags.length+shared.length+geo.length,results,facts:own.length,reasons};
  }).sort((a,b)=>b.score-a.score||b.results-a.results||b.facts-a.facts);
}
function sentence(reasons){const r=reasons.join('; ');return r.charAt(0).toUpperCase()+r.slice(1)+'.';}
function choosePrimary(brain,app,ranked){
  const live=brain.programs.filter(Programs.offerable);
  const r=C.recommend({...app.content,questions:app.questions},live),top=r.ranked[0];
  if(top?.score){
    // A tie on the funder's own terms goes to the program with more approved evidence.
    const tied=r.ranked.filter(x=>x.score===top.score).map(x=>x.program_id);
    const best=tied.length>1?ranked.find(x=>tied.includes(x.id))?.id||top.program_id:top.program_id;
    const chosen=r.ranked.find(x=>x.program_id===best);
    const fit=ranked.find(x=>x.id===best);
    return {id:best,reason:chosen.reasons.join('; ')+(tied.length>1?'; Another program also matches; OA chose this one on overall fit ('+(fit?.reasons||[]).join('; ')+'). Review this proposed choice.':'')};
  }
  const text=JSON.stringify([app.content.grant_program_name,app.content.funding_purpose,app.questions.map(q=>q.question_text)]).toLowerCase();
  // Equal matches on the funder's wording go to the program with more linked results.
  const order=new Map(ranked.map((x,i)=>[x.id,i]));
  const byWords=live.map(p=>{const hits=words(p.name+' '+(p.description||'')).filter(w=>new RegExp('\\b'+w+'\\b').test(text));return {p,hits};}).sort((a,b)=>b.hits.length-a.hits.length||(order.get(a.p.id)??99)-(order.get(b.p.id)??99));
  if(byWords[0]?.hits.length>=2)return {id:byWords[0].p.id,reason:'Program description matches '+byWords[0].hits.slice(0,5).join(', ')+'. This is a proposed fit; confirm the funded scope.'};
  if(live.length===1)return {id:live[0].id,reason:'The organization has one available program. Review this proposed selection.'};
  // Otherwise the best overall fit, provided it has some evidence or signal.
  // Programs without approved facts or any match are not guessed.
  const best=ranked[0];
  if(best&&best.score>0&&(best.signal>0||best.facts>0))return {id:best.id,reason:(best.signal?'':'No program matched the funder’s wording. ')+'Suggested because it '+(best.results?'has the most approved results ('+best.results+')':best.signal?'fits best: '+best.reasons.join('; '):'has the most approved facts ('+best.facts+')')+'. Review this choice.'};
  return null;
}
// OA's suggested program, with up to two supporting programs and the runner-up.
function chooseProgram(brain,app){
  if(app.content.primary_program_id)return null;
  const ranked=rankPrograms(brain,app),pick=choosePrimary(brain,app,ranked);
  if(!pick)return null;
  const top=ranked.find(r=>r.id===pick.id),rest=ranked.filter(r=>r.id!==pick.id);
  const supporting=rest.filter(r=>r.signal>0&&r.score>=Math.max(1,(top?.score||0)*0.5)).slice(0,2).map(r=>({id:r.id,name:r.name,reason:sentence(r.reasons)}));
  const runner=rest[0]?{id:rest[0].id,name:rest[0].name,reason:sentence(rest[0].reasons)}:null;
  return {...pick,supporting,runner_up:runner};
}
// An approved fact that reports something that already happened (not a plan or projection).
const isResult=Programs.isResult;
function prepare(brain,app,reading){
  const selected=chooseProgram(brain,app);
  if(selected&&!app.answers.some(a=>a.draft_text?.trim()&&app.questions.find(q=>q.id===a.question_id)?.question_type==='NARRATIVE')){app.content.primary_program_id=selected.id;app.content.program_selection={status:'PROPOSED',reason:selected.reason,prepared_at:C.now(),requires_review:true};}
  const facts=C.authorizedFacts(brain,app.id).filter(f=>(!f.org_id||f.org_id===app.org_id)&&(!f.program_id||f.program_id===app.content.primary_program_id));
  if(!app.content.strategy?.primary_case&&app.content.primary_program_id){
    const impact=app.questions.find(q=>W.kind(q)==='past_results')||{question_text:'What proven results and capacity support this program?'};
    const plan=W.plan(impact,W.select(impact,brain,app),app);
    const proof=plan.opening_candidates[0];const program=brain.programs.find(p=>p.id===app.content.primary_program_id);
    app.content.strategy={primary_case:proof?.claim||'Prepare the strongest supported case for '+(program?.name||'the selected program')+' against the original application requirements. Review the proposed program, funded scope and evidence before approval.',approved:false,preliminary:true,evidence_ids:proof?[proof.evidence_id]:[],funding_recommendations:W.fundingOptions(brain,app,reading,facts),prepared_at:C.now()};
  }
  const remaining=pending(app,brain).length;
  app.content.first_draft={status:remaining?'IN_PROGRESS':'READY_FOR_REVIEW',started_at:app.content.first_draft?.started_at||C.now(),completed_at:remaining?null:C.now(),brain_revision:brain.revision,question_count:app.questions.length,requires_review:true};
}
function signature(q,brain,app){return C.hash({question:q,brain_revision:brain.revision,program:app.content.primary_program_id||null,source:app.content.source_document_id,additional:app.content.additional_source_document_ids,strategy:app.content.strategy,history:app.content.funder_history});}
function pending(app,brain){return app.questions.filter(q=>{
  const a=app.answers.find(a=>a.question_id===q.id);
  if(a?.draft_text?.trim()||a?.edited_by||a?.status==='APPROVED')return false;
  return a?.first_draft_signature!==signature(q,brain,app);
});}
function requiresDecision(q){
  const head=q.question_text.split(/\n/)[0];
  return /^(?:I|we)\s+(?:hereby\s+)?(?:certify|attest|agree|commit|acknowledge)|^(?:do you|will you|are you willing).{0,60}(?:agree|commit|certify)|^(?:authorized )?signature\b/i.test(head);
}
function needsInput(q,app){
  if(q.question_type==='NARRATIVE'&&!app.content.primary_program_id)return 'Choose which organization program this application should fund. The proposed program is unclear.';
  if(q.question_type==='UPLOAD')return 'Link the requested attachment: '+q.question_text;
  if(['CERTIFICATION','SIGNATURE'].includes(q.question_type)||forbidden.test(q.question_text))return 'A person must provide or authorize this commitment, signature, financial detail or protected identifier: '+q.question_text;
  return 'Provide the exact value or decision required for: '+q.question_text;
}
module.exports={direct,prepare,pending,signature,needsInput,forbidden,chooseProgram,rankPrograms,requiresDecision,isResult,fields,key};
