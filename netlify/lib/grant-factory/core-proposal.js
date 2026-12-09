"use strict";
// The Core Proposal: a reusable master application (fix plan 2.1).
//
// Most funders ask for the same handful of things. The Core Proposal writes
// each of them once, from approved facts and the Research Library, at three
// lengths (about 100, 250 and 500 words) because portals have different
// limits. It is stored as a workspace-level record (content.kind
// CORE_PROPOSAL) so it is drafted by the same grounded writer as every
// application: evidence ids are checked, word limits enforced and planned
// work kept as plans. It never appears in the application list.
//
// A section goes out of date only when the facts behind it change, so only
// the affected sections are rebuilt. When an application is drafted, the
// matching current section (at the length that fits the question) is the
// starting point the writer tailors to the funder.
const C=require('./core'),W=require('./writing'),Programs=require('./program-status');
const VERSION='CORE_PROPOSAL_2026-12-08';
const KIND='CORE_PROPOSAL';
const SECTIONS=[
  ['organization','Organization overview and history','Describe the organization: why and when it began, its history, and what it does today.'],
  ['mission','Mission and vision','State the organization’s mission and its vision for the people and community it serves.'],
  ['need','Need statement','Describe the need the organization addresses, for whom, and why it matters now.'],
  ['population','Population and geography served','Describe who the organization serves, how many people, and where.'],
  ['results','Results and evidence','Describe the results the organization has achieved and the evidence behind them.'],
  ['evaluation','Evaluation plan','Describe how the organization measures progress and results.'],
  ['capacity','Organizational capacity, leadership and board','Describe the organization’s capacity to deliver: its leadership, staff, board, partners and systems.'],
  ['budget','Budget summary and narrative','Summarize the organization’s budget and how its funds are used.'],
  ['sustainability','Sustainability','Describe how the organization sustains its work over time: its funding mix, partnerships and plans.'],
];
// Topic words that make a fact belong to a section first in evidence ranking.
const TOPICS={organization:['history','founded','established','overview','incorporat','since'],mission:['mission','vision','purpose','values'],
  need:['need','gap','barrier','poverty','unemploy','disparit','challenge'],population:['serve','population','participant','county','geograph','demographic','families'],
  results:['outcome','result','alumni','graduat','placement','achiev','impact','completed'],evaluation:['evaluat','measure','survey','track','metric','assessment'],
  capacity:['board','staff','director','leadership','partner','experience','capacity','governance'],budget:['budget','revenue','expense','cost'],
  sustainability:['sustain','funding mix','revenue','diversif','earned income','long-term']};
const LENGTHS=[['short',100],['medium',250],['long',500]];
const LENGTH_LABEL={short:'About 100 words',medium:'About 250 words',long:'About 500 words'};
// Program sections cover programs a funder could fund; results from completed
// programs still reach the Results section as track record.
const live=brain=>brain.programs.filter(Programs.offerable);
function sectionList(brain){
  return [...SECTIONS.map(([key,title,prompt])=>({key,title,prompt,program_id:null})),
    ...live(brain).map(p=>({key:'program:'+p.id,title:'Program description: '+p.name,prompt:'Describe the '+p.name+' program: its purpose, who it serves, how it works, and its results or plans.',program_id:p.id}))];
}
function question(s,[length,words]){
  return {id:C.randomUUID(),section:'Core Proposal · '+s.title,question_number:s.key+':'+length,question_text:s.prompt+'\n'+LENGTH_LABEL[length]+'.',
    question_type:'NARRATIVE',input_format:null,limit_type:'WORDS',limit_value:Math.round(words*1.1),spaces_count:null,required:true,required_explicit:false,
    conditional_trigger:null,options:[],source_document_id:null,source_locator:'OA Core Proposal',source_quote:s.prompt,question_category:s.title,
    status:'NEEDS_REVIEW',instruction_sources:[],core_key:s.key,core_length:length,program_id:s.program_id,core_terms:TOPICS[s.key]||null};
}
function isCore(app){return app?.content?.kind===KIND;}
// One Core Proposal per workspace: its id is derived from the organization, so
// two simultaneous first opens create one record.
function idFor(org){const h=C.hash('grant-factory/core-proposal/'+C.id(org)).slice(0,32);return h.slice(0,8)+'-'+h.slice(8,12)+'-5'+h.slice(13,16)+'-a'+h.slice(17,20)+'-'+h.slice(20);}
function create(brain){
  const content={kind:KIND,version:VERSION,funder_name:'Core Proposal',grant_program_name:'Core Proposal',status:'IN_PROGRESS',
    primary_program_id:null,secondary_program_ids:live(brain).map(p=>p.id),warnings:[],inputs:[]};
  return {content,questions:sectionList(brain).flatMap(s=>LENGTHS.map(l=>question(s,l))),answers:[]};
}
// Keep one question per section and length, following the current programs.
// Returns true when anything changed. Answers to removed programs are kept in
// content.retired_sections for reference.
function sync(app,brain){
  const want=sectionList(brain),have=new Map(app.questions.map(q=>[q.core_key+':'+q.core_length,q]));let changed=false;
  const keys=new Set(want.flatMap(s=>LENGTHS.map(([l])=>s.key+':'+l)));
  const gone=app.questions.filter(q=>!keys.has(q.core_key+':'+q.core_length));
  if(gone.length){
    const ids=new Set(gone.map(q=>q.id));
    app.content.retired_sections=[...(app.content.retired_sections||[]),...app.answers.filter(a=>ids.has(a.question_id)&&a.draft_text).map(a=>({title:gone.find(q=>q.id===a.question_id).question_category,length:gone.find(q=>q.id===a.question_id).core_length,draft_text:a.draft_text,retired_at:C.now()}))].slice(-60);
    app.questions=app.questions.filter(q=>!ids.has(q.id));app.answers=app.answers.filter(a=>!ids.has(a.question_id));changed=true;
  }
  for(const s of want)for(const l of LENGTHS){
    const q=have.get(s.key+':'+l[0]);
    if(!q){app.questions.push(question(s,l));changed=true;}
    else if(q.question_category!==s.title||C.hash(q.core_terms||null)!==C.hash(TOPICS[s.key]||null)){Object.assign(q,{section:'Core Proposal · '+s.title,question_category:s.title,question_text:s.prompt+'\n'+LENGTH_LABEL[l[0]]+'.',source_quote:s.prompt,core_terms:TOPICS[s.key]||null});changed=true;}
  }
  const ids=live(brain).map(p=>p.id);
  if(C.hash(app.content.secondary_program_ids||[])!==C.hash(ids)){app.content.secondary_program_ids=ids;changed=true;}
  return changed;
}
// A section is current while the evidence the writer would select for it is
// unchanged: same facts, same values, same status.
function signature(q,brain,app){
  const ev=W.select(q,brain,app).evidence;
  return C.hash({v:VERSION,q:[q.core_key,q.core_length,q.question_text],ev:ev.map(f=>[f.id,f.value,f.verification_status,f.temporal_context||null,f.display_name])});
}
function state(q,a,brain,app){
  if(!a||!String(a.draft_text||'').trim())return a?.status==='NEEDS_INPUT'&&a.core_signature===signature(q,brain,app)?'NEEDS_INPUT':'MISSING';
  return a.core_signature===signature(q,brain,app)?'CURRENT':'STALE';
}
function pending(app,brain){
  const answers=new Map(app.answers.map(a=>[a.question_id,a]));
  return app.questions.filter(q=>['MISSING','STALE'].includes(state(q,answers.get(q.id),brain,app))).map(q=>q.id);
}
// Sentence-level citations. A sentence links to the evidence facts whose
// numbers or distinctive words it uses. A number that matches no evidence
// fact is flagged for a person to check.
const COMMON=new Set('about which their there these those would could should through organization program programs community students participants people their services provide provides provided support supports supported including within years year'.split(' '));
const numbers=t=>[...String(t||'').matchAll(/\$?\d[\d,]*(?:\.\d+)?%?/g)].map(m=>m[0].replace(/[$,]/g,'')).filter(n=>n.replace(/\D/g,'').length>0);
const words=t=>new Set((String(t||'').toLowerCase().match(/[a-z]{6,}/g)||[]).filter(w=>!COMMON.has(w)));
function citations(text,facts){
  const prepared=facts.map(f=>({f,nums:new Set(numbers(f.value)),w:words(f.value+' '+(f.display_name||''))}));
  return String(text||'').split(/(?<=[.!?])\s+/).map(s=>s.trim()).filter(Boolean).map(sentence=>{
    const nums=numbers(sentence),w=words(sentence);
    // A shared number, or two shared distinctive words, links a sentence to a fact.
    const linked=prepared.map(p=>({id:p.f.id,score:nums.filter(n=>p.nums.has(n)).length*3+[...w].filter(x=>p.w.has(x)).length})).filter(x=>x.score>=2).sort((a,b)=>b.score-a.score).slice(0,3).map(x=>x.id);
    const unmatched=nums.filter(n=>!prepared.some(p=>p.nums.has(n)));
    return {text:sentence,fact_ids:linked,unmatched_numbers:[...new Set(unmatched)]};
  });
}
const planned=f=>f.verification_status==='PROJECTED'||f.temporal_context==='PLANNED';
// The view the Core Proposal page needs: each section at each length.
function view(app,brain){
  const answers=new Map(app.answers.map(a=>[a.question_id,a])),facts=new Map(brain.facts.map(f=>[f.id,f]));
  const inputs=app.content.inputs||[];
  const sections=sectionList(brain).map(s=>({key:s.key,title:s.title,program_id:s.program_id,lengths:LENGTHS.map(([length])=>{
    const q=app.questions.find(x=>x.core_key===s.key&&x.core_length===length);if(!q)return {length,state:'MISSING'};
    const a=answers.get(q.id),st=state(q,a,brain,app),evidence=(a?.evidence_ids||[]).map(id=>facts.get(id)).filter(Boolean);
    return {length,question_id:q.id,state:st,text:a?.draft_text||'',words:a?.counts?.words??null,limit:q.limit_value,
      evidence:evidence.map((f,i)=>({n:i+1,id:f.id,label:f.display_name||f.fact_key,value:f.value,planned:planned(f),research:!!f.research,source:[f.source_reference,f.source_locator].filter(Boolean).join(', ')})),
      sentences:a?.draft_text?citations(a.draft_text,evidence):[],
      missing:inputs.filter(i=>i.question_id===q.id&&i.status==='OPEN').map(i=>i.prompt),warnings:a?.warnings||[]};
  })}));
  const all=sections.flatMap(s=>s.lengths);
  return {version:VERSION,sections,counts:{total:all.length,current:all.filter(x=>x.state==='CURRENT').length,stale:all.filter(x=>x.state==='STALE').length,
    missing:all.filter(x=>x.state==='MISSING').length,needs_input:all.filter(x=>x.state==='NEEDS_INPUT').length},pending:pending(app,brain)};
}
// Which core section a funder's question should start from, and at what length.
const MATCH=[
  ['mission',/\bmission\b|\bvision\b/i],
  ['sustainability',/sustain|after the grant|long[- ]term funding|continue (?:the|this) work/i],
  ['evaluation',/evaluat|measure|metrics|how will you (?:know|track)|assess(?:ment)? (?:of )?success/i],
  ['budget',/budget|use of funds|how (?:will|would) (?:the )?(?:grant )?funds be (?:used|spent)|\bcosts?\b|financial/i],
  ['results',/\bresults?\b|outcomes? (?:achieved|to date)|accomplishments|track record|impact (?:to date|so far)|past performance|evidence of (?:success|effectiveness)/i],
  ['population',/population|who (?:will|do|does) (?:you|the program) serve|demographic|geograph|service area|people served|participants served/i],
  ['capacity',/capacity|leadership|\bboard\b|\bstaff\b|qualifications|key personnel/i],
  ['need',/\bneeds?\b|problem|statement of need/i],
  ['organization',/organi[sz]ation(?:al)? (?:background|history|overview|description)|about (?:your|the) organi[sz]ation|history of (?:your|the) organi[sz]ation|describe (?:your|the) organi[sz]ation/i],
  ['program',/program|project description|proposed (?:project|program)|describe (?:the|your) (?:project|program)|activities/i],
];
function lengthFor(q){
  const n=Number(q.limit_value),words=q.limit_type==='WORDS'?n:/CHARACTERS/.test(q.limit_type||'')?n/6:null;
  if(!words||!Number.isFinite(words))return 'medium';
  return words<=150?'short':words<=375?'medium':'long';
}
function match(q,core,brain,app){
  if(!core||isCore(app)||q.question_type!=='NARRATIVE')return null;
  const text=String(q.question_text||'').split('\n').slice(0,2).join(' ');
  const hit=MATCH.find(([,r])=>r.test(text));if(!hit)return null;
  const key=hit[0]==='program'?(app.content.primary_program_id?'program:'+app.content.primary_program_id:null):hit[0];if(!key)return null;
  const length=lengthFor(q),cq=core.questions.find(x=>x.core_key===key&&x.core_length===length);if(!cq)return null;
  const a=core.answers.find(x=>x.question_id===cq.id);
  if(!a?.draft_text?.trim()||state(cq,a,brain,core)!=='CURRENT')return null;
  return {key,title:cq.question_category,length,question_id:cq.id,text:a.draft_text,evidence_ids:a.evidence_ids||[],reviewed:a.status==='APPROVED'};
}
module.exports={VERSION,KIND,SECTIONS,LENGTHS,isCore,idFor,create,sync,signature,state,pending,citations,view,match,lengthFor,sectionList};
