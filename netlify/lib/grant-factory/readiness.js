"use strict";
// What stands between an application and a reviewable first draft
// (fix plan 1.1: "OA decides, Bill reviews").
//
// Every check is one of three states:
//   DONE       nothing to do
//   SUGGESTED  OA filled a gap or found something worth a glance; drafting
//              goes ahead and the item becomes a note on the draft
//   BLOCKER    a true stopper: the funder prohibits AI, the applicant is
//              clearly ineligible, or the deadline has passed (plus the
//              organization's own strict AI policy, when chosen)
//
// This model only decides whether a first draft may be written. Final approval
// and export keep every existing check in core.qa.
const C=require('./core'),Conditions=require('./ai-conditions'),First=require('./first-draft'),
  Eligibility=require('./eligibility'),Standard=require('./standard-questions'),Portals=require('./portals'),Amount=require('./request-amount'),Profile=require('./portal-profile'),Programs=require('./program-status'),Health=require('../../../assets/pipeline-health');
const VERSION='GRANT_READINESS_2026-12-07';
const DONE='DONE',SUGGESTED='SUGGESTED',BLOCKER='BLOCKER';
const DAY=86400000;
const PORTAL_LABELS=['Legal name','Website','Email','Phone','Address'];
function money(n){return '$'+Number(n).toLocaleString('en-US',{maximumFractionDigits:0});}
function day(d){return d.toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'});}
// A deadline counts only when it names a year; "April 1" alone is not a date.
function deadlineDate(raw){
  const text=String(raw||'').trim();if(!text||!/\b(?:19|20)\d{2}\b/.test(text))return null;
  const d=/^\d{4}-\d{2}-\d{2}$/.test(text)?new Date(text+'T23:59:59Z'):new Date(text);
  return Number.isFinite(+d)?d:null;
}
function listOf(items,word){return items.length<2?items.join(''):items.slice(0,-1).join(', ')+' '+word+' '+items[items.length-1];}
function questionsItem(app,reading){
  const n=app.questions.length,paste={action:'paste-questions',label:'Paste questions'};
  const intake=Portals.forApp(app),login=intake.portal?'The application is behind a login at '+intake.portal.name+'. ':'';
  if(!n)return [SUGGESTED,'No funder questions yet. '+login+'Paste them'+(intake.template?', start from the '+intake.template.name+' template,':'')+' or Draft now with OA’s '+Standard.SET.length+' standard grant questions.',paste];
  // A built-in template, or one the owner saved from an earlier application.
  const template=app.content.portal_template&&(Portals.template(app.content.portal_template.id)||(app.content.portal_template.name?{name:app.content.portal_template.name}:null));
  if(Standard.only(app)&&template)return [SUGGESTED,'Using likely questions from the '+template.name+' template; confirm them in the portal. '+(app.content.portal_template.missing_steps?.length?'OA’s standard questions stand in for '+listOf(app.content.portal_template.missing_steps,'and')+' until you paste those questions.':''),paste];
  if(Standard.only(app))return [SUGGESTED,'Drafting to OA’s '+n+' standard questions. Paste or upload the funder’s questions when you have them.',paste];
  const loaded=n+' question'+(n===1?'':'s')+' loaded';
  if(reading&&reading.sources?.length&&!reading.complete)return [SUGGESTED,loaded+'. The funder source is longer than OA reads at once; check the original for anything missed.',{tab:'questions',label:'Open questions'}];
  if(app.content.reconciliation_preview)return [SUGGESTED,loaded+'. Source repairs are waiting for your review; drafting uses the current questions.',{action:'reconciliation',label:'Review repairs'}];
  if(app.content.questions_transcribed&&!app.content.parser_reviewed)return [SUGGESTED,loaded+', read from screenshots. Check each one against the portal before you submit.',{tab:'questions',label:'Open questions'}];
  if(!app.content.parser_reviewed)return [SUGGESTED,loaded+'. Glance at them against the funder’s form before you submit.',{tab:'questions',label:'Open questions'}];
  return [DONE,loaded+' and checked.'];
}
function programItem(app,brain){
  const fix={action:'application-details',field:'program',label:'Change'};
  const sel=app.content.program_selection,current=brain.programs.find(p=>p.id===app.content.primary_program_id);
  const names=ids=>(ids||[]).map(id=>brain.programs.find(p=>p.id===id)?.name).filter(Boolean);
  const extras=s=>{
    const supporting=s?.supporting?.length?' Supporting: '+s.supporting.map(x=>x.name).join(', ')+'.':'';
    const runner=s?.runner_up?' Runner-up: '+s.runner_up.name+(s.supporting?.some(x=>x.id===s.runner_up.id)?' (also supporting).':' ('+s.runner_up.reason.replace(/\.$/,'').replace(/^./,c=>c.toLowerCase())+').'):'';
    return supporting+runner;
  };
  if(current&&sel?.status!=='PROPOSED'){const sup=names(app.content.secondary_program_ids);return [DONE,current.name+(sup.length?' · supporting: '+sup.join(', '):'')];}
  if(current)return [SUGGESTED,'OA suggested '+current.name+'. '+(sel?.reason||'')+extras(sel),fix,null,{item:'program'}];
  const pick=First.chooseProgram(brain,app),name=pick&&brain.programs.find(p=>p.id===pick.id)?.name;
  if(name)return [SUGGESTED,'OA will suggest '+name+'. '+pick.reason+extras(pick),fix];
  return [SUGGESTED,'No program matches yet. Narrative answers will ask which program this request funds.',{...fix,label:'Choose program'}];
}
function amountItem(app){
  const c=app.content,fix={action:'application-details',field:'amount',label:'Change'},sel=c.amount_selection;
  const min=Number(c.award_min),max=Number(c.award_max),hasMin=c.award_min!=null&&Number.isFinite(min),hasMax=c.award_max!=null&&Number.isFinite(max)&&max>0;
  const amount=Number(c.request_amount),set=!(c.request_amount==null||c.request_amount===''||!Number.isFinite(amount)||amount<=0);
  const notes=(sel?.notes||[]).length?' '+sel.notes.join(' '):'';
  if(set&&sel?.status==='PROPOSED'&&sel.amount===amount)return [SUGGESTED,'OA suggested '+money(amount)+'. '+sel.math+notes,fix,null,{item:'amount'}];
  if(!set){
    const rec=Amount.recommend(app);
    if(rec.amount)return [SUGGESTED,'Not set. OA will suggest '+money(rec.amount)+' when you Draft now or generate the strategy. '+rec.math,{...fix,label:'Set amount'}];
    return [SUGGESTED,'Not set. '+rec.math,c.funder_giving?.status==='AMBIGUOUS'?{action:'application-details',field:'funder_ein',label:'Add funder EIN'}:{...fix,label:'Set amount'}];
  }
  if(hasMax&&amount>max)return [SUGGESTED,money(amount)+' is above the funder’s stated maximum of '+money(max)+'.',fix];
  if(hasMin&&amount<min)return [SUGGESTED,money(amount)+' is below the funder’s stated minimum of '+money(min)+'.',fix];
  return [DONE,money(amount)];
}
function aiItem(app,brain,reading,now){
  const e=Conditions.effective(app,brain,reading,now),r=e.record,badge=Conditions.badge(e),fix={tab:'ai-conditions',label:'Open AI conditions'};
  let blocker=null;try{Conditions.gate(app,brain,reading);}catch(err){blocker=err.message;}
  if(blocker)return [BLOCKER,blocker,fix,badge];
  const s=r?.automatic?r.scan:null;
  if(s&&!s.sources.length)return [SUGGESTED,'No funder source captured yet, so there was nothing to check. Drafting follows your organization’s AI policy; OA checks again when a funder source is added.',fix,badge];
  if(s?.disclosure)return [SUGGESTED,'The funder asks about AI use: “'+s.disclosure.quote+'” Add the disclosure before you submit.',fix,badge];
  if(s?.matches.length)return [SUGGESTED,'The funder mentions AI but OA found no prohibition: “'+s.matches[0].quote+'”',fix,badge];
  if(s&&!s.complete)return [SUGGESTED,'OA checked the first '+s.scanned_characters.toLocaleString('en-US')+' of '+s.total_characters.toLocaleString('en-US')+' characters of funder text and found no AI language.',fix,badge];
  if(r?.automatic)return [DONE,badge.replace(/^Funder AI policy: /,'Funder AI policy ')+'. Responsible: '+r.responsible_human+'.',null,badge];
  return [DONE,'Reviewed by '+(r.responsible_human||'a person')+(r.checked_date?' on '+r.checked_date:'')+'.',null,badge];
}
function factsItem(app,brain){
  const fix={action:'go-truth',label:'Open Truth Review'};
  const programId=app.content.primary_program_id||First.chooseProgram(brain,app)?.id||null;
  const inScope=f=>!f.research&&(!f.org_id||f.org_id===app.org_id)&&(!f.program_id||f.program_id===programId);
  const approved=C.authorizedFacts(brain,app.id).filter(inScope),results=approved.filter(First.isResult);
  const waiting=brain.facts.filter(f=>!f.research&&(f.review_required||['NEEDS_VERIFICATION','DRAFT','CONFLICTED'].includes(f.verification_status))).length;
  const hidden=brain.facts.filter(f=>inScope(f)&&(f.internal_only||f.verification_status==='INTERNAL_ONLY')&&First.isResult(f)).length;
  const extra=(hidden?' '+hidden+' result'+(hidden===1?' is':'s are')+' marked Internal Only.':'')+(waiting?' '+waiting+' fact'+(waiting===1?' is':'s are')+' waiting in Truth Review.':'');
  if(results.length)return [DONE,results.length+' approved result'+(results.length===1?'':'s')+' and '+approved.length+' approved facts for this request.'+extra];
  // Fix plan 3.1: results from the organization's other programs, past ones
  // included, still count as track record; and when every program is still
  // marked as planned, ask once which ones run today or ran in the past.
  const program=brain.programs.find(p=>p.id===programId),check=Programs.check(brain);
  const track=C.authorizedFacts(brain,app.id).filter(f=>!f.research&&(!f.org_id||f.org_id===app.org_id)&&f.program_id&&f.program_id!==programId&&First.isResult(f));
  const cited=new Set(track.map(f=>f.program_id)),from=brain.programs.filter(p=>cited.has(p.id)).map(p=>p.name+' ('+Programs.label(p.status).toLowerCase()+')');
  const history=track.length?' OA can cite '+track.length+' result'+(track.length===1?'':'s')+' from '+listOf(from,'and')+' as track record.':'';
  const ask=check.ask&&check.all_planned,statusFix={action:'program-status',label:'Check program status'};
  const status=ask?' Every program is marked as planned. If any run today or ran in the past with results, update their status so drafts can lead with results.':'';
  const name=program?program.name+(Programs.phase(program.status)==='PLANNED'?' (planned)':''):'this program';
  if(approved.length)return [SUGGESTED,approved.length+' approved fact'+(approved.length===1?'':'s')+', but no approved results for '+name+' yet. Drafts will describe planned work as planned.'+history+status+extra,ask?statusFix:fix];
  return [SUGGESTED,'No approved facts for '+name+' yet. Narrative answers will ask for supporting details.'+history+status+extra,ask?statusFix:fix];
}
// The portal fields nearly every funder asks for first (fix plan 2.2).
const PORTAL_CORE=['legal_name','ein','mailing_address','phone','website','email','tax_exemption_date'];
function portalItem(app,brain){
  const p=Profile.build(brain),core=p.fields.filter(f=>PORTAL_CORE.includes(f.id)),fix={view:'portal',label:'Open Portal Profile'};
  const lower=l=>/^[A-Z0-9]{2,}\b/.test(l)?l:l.charAt(0).toLowerCase()+l.slice(1);
  const missing=core.filter(f=>f.status==='NEEDED').map(f=>lower(f.label)),conflicts=core.filter(f=>f.status==='CONFLICT').map(f=>lower(f.label));
  if(!missing.length&&!conflicts.length)return [DONE,'Legal name, EIN, address, phone, website, email and tax exemption date are ready in the Portal Profile.'];
  return [SUGGESTED,[missing.length?'Portal Profile needs '+listOf(missing,'and')+'.':null,conflicts.length?'Pick one value for '+listOf(conflicts,'and')+'.':null].filter(Boolean).join(' ')+' Portal forms ask for these first.',fix];
}
function deadlineItem(app,now){
  const raw=app.content.deadline,fix={action:'application-details',field:'deadline',label:'Edit deadline'};
  if(!raw)return [SUGGESTED,'No deadline on file. Confirm it on the funder’s page.',fix];
  const d=deadlineDate(raw);
  if(!d)return [SUGGESTED,'Deadline on file: “'+String(raw).slice(0,120)+'”. OA can’t read it as a full date; confirm it.',fix];
  // One day of grace so a time zone difference never blocks a same-day deadline.
  if(d.getTime()+DAY<now.getTime())return [BLOCKER,'The deadline on file, '+day(d)+', has passed. If this is a new cycle, update the deadline.',fix];
  const midnight=x=>Date.UTC(x.getUTCFullYear(),x.getUTCMonth(),x.getUTCDate());
  const days=Math.max(0,Math.round((midnight(d)-midnight(now))/DAY));
  return [DONE,day(d)+' ('+days+' day'+(days===1?'':'s')+' away)'];
}
// Fix plan 4.3: a funder's stated giving practice ("primarily supporting
// organizations in Milwaukee and Palm Beach") outside the organization's
// service area is a warning, never a stop.
function givingPractice(brain,reading){
  const area=Profile.build(brain).fields.find(f=>f.id==='service_area');
  if(area?.status!=='FILLED')return null;
  const texts=(reading?.blocks||[]).map(b=>({text:b.text,source:[b.title,b.locator].filter(Boolean).join(' · ')}));
  const p=Health.practice(texts,{service_areas:area.value});
  return p&&p.outside?p:null;
}
function eligibilityItem(app,brain,now,reading){
  const practice=givingPractice(brain,reading);
  const note=practice?' Giving practice: the funder mostly supports '+listOf(practice.places,'and')+'; your service area is '+practice.service_area+'. Not excluded; expect a lower fit.':'';
  const [status,detail,fix]=eligibilityRules(app,brain,now);
  if(!note||status===BLOCKER)return [status,detail,fix];
  return [SUGGESTED,detail+note,fix||{tab:'strategy',label:'Open eligibility'}];
}
function eligibilityRules(app,brain,now){
  const fix={tab:'strategy',label:'Open eligibility'};
  const rules=C.eligibility(app.content.eligibility,C.authorizedFacts(brain,app.id)).map(r=>Eligibility.effective(r,brain,app.id));
  const failed=rules.filter(r=>r.status==='FAIL');
  if(failed.length)return [BLOCKER,'Not eligible: '+failed.map(r=>(r.rule||r.fact_key||'Eligibility rule')+' ('+r.reason+')').join('; '),fix];
  if(!rules.length)return [SUGGESTED,'No eligibility rules captured yet. Check 501(c)(3) status and service area against the funder’s page.',fix];
  const open=rules.filter(r=>!Eligibility.resolved(r,brain,app.id)).length;
  if(open)return [SUGGESTED,open+' of '+rules.length+' eligibility rule'+(rules.length===1?'':'s')+' need'+(open===1?'s':'')+' a check.',fix];
  return [DONE,'All '+rules.length+' eligibility rule'+(rules.length===1?'':'s')+' pass.'];
}
function evaluate(app,brain,reading=null,{now=new Date()}={}){
  const items=[];
  const add=(id,label,[status,detail,fix=null,badge,accept])=>items.push({id,label,status,detail,fix,...(badge?{badge}:{}),...(accept?{accept}:{})});
  add('questions','Questions',questionsItem(app,reading));
  add('program','Program',programItem(app,brain));
  add('amount','Request amount',amountItem(app));
  add('ai_policy','AI policy',aiItem(app,brain,reading,now));
  add('facts','Key facts',factsItem(app,brain));
  add('portal','Portal basics',portalItem(app,brain));
  add('deadline','Deadline',deadlineItem(app,now));
  add('eligibility','Eligibility',eligibilityItem(app,brain,now,reading));
  const blockers=items.filter(i=>i.status===BLOCKER);
  return {version:VERSION,items,can_draft:blockers.length===0,blockers,
    suggested:items.filter(i=>i.status===SUGGESTED).length,
    ai_badge:items.find(i=>i.id==='ai_policy').badge||null};
}
// Notes that travel with the draft: every item that still needs a glance.
function flags(result){return result.items.filter(i=>i.status===SUGGESTED).map(({id,label,detail})=>({id,label,detail}));}
module.exports={VERSION,DONE,SUGGESTED,BLOCKER,evaluate,flags,deadlineDate,givingPractice};
