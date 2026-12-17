"use strict";
// OA's standard grant questions (fix plan 1.1).
//
// When a funder's own questions are not loaded yet (a login portal, an
// overview page), Draft now writes to these eight questions so there is
// something real to review. They are clearly marked as OA's, not the funder's,
// and final approval stays blocked until the funder's questions replace them.
// The Core Proposal (fix plan 2.1) will take over this role.
const C=require('./core');
const VERSION='OA_STANDARD_QUESTIONS_2026-12-07';
const SET=[
  ['organization','Organization overview','Describe your organization: its mission, its history and the people it serves.'],
  ['need','Need','What need or opportunity does this request address, and for whom?'],
  ['program','Program description','Describe the program this request would support and how it works.'],
  ['population','Population and geography','Who will the program serve, how many people, and where?'],
  ['results','Results and evidence','What results has your organization achieved with this program or related work?'],
  ['evaluation','Evaluation','How will you measure progress and results during the grant period?'],
  ['funds','Use of funds','How would the grant funds be used?'],
  ['sustainability','Sustainability','How will this work continue after the grant period ends?'],
];
const NOTE='About 250 words. This is OA’s standard question, not the funder’s.';
function questions(){
  return SET.map(([key,label,text],i)=>({
    id:C.randomUUID(),section:'OA standard questions',question_number:String(i+1),
    question_text:text+'\n'+NOTE,question_type:'NARRATIVE',input_format:null,
    limit_type:'NONE',limit_value:null,spaces_count:null,required:true,required_explicit:false,
    conditional_trigger:null,options:[],source_document_id:null,
    source_locator:'OA standard question set',source_quote:text,question_category:label,
    status:'NEEDS_REVIEW',instruction_sources:[],standard_set:true,standard_key:key,
  }));
}
// Provisional questions stand in until the funder's own questions arrive:
// OA's standard questions and likely questions from a portal template.
function provisional(q){return q.standard_set===true||!!q.template_id;}
// True when every loaded question is provisional.
function only(app){return app.questions.length>0&&app.questions.every(provisional);}
// Load the standard set into an application that has no questions.
function apply(app){
  if(app.questions.length)return false;
  app.questions=questions();
  app.content.standard_questions={version:VERSION,applied_at:C.now()};
  return true;
}
// Make room for the funder's own questions. The provisional draft is kept on
// the application for reference, never discarded.
function release(app){
  if(!only(app))return false;
  const ids=new Set(app.questions.map(q=>q.id));
  const drafted=app.answers.filter(a=>ids.has(a.question_id)&&a.draft_text?.trim());
  if(drafted.length)app.content.standard_draft_archive={version:VERSION,archived_at:C.now(),
    answers:drafted.map(a=>{const q=app.questions.find(q=>q.id===a.question_id);return {question:q?.template_id?String(q.question_text).split('\n')[0]:q?.question_category||'',draft_text:a.draft_text,evidence_ids:a.evidence_ids||[]};})};
  app.questions=[];app.answers=[];
  app.content.inputs=(app.content.inputs||[]).filter(i=>!ids.has(i.question_id));
  app.content.standard_questions=null;app.content.portal_template=null;
  return true;
}
function issues(app){
  return app.questions.some(q=>q.standard_set===true)
    ?[{code:'STANDARD_QUESTIONS',message:'These answers were written to OA’s standard questions, not the funder’s own form. Paste or upload the funder’s questions before final approval.'}]
    :[];
}
module.exports={VERSION,SET,questions,provisional,only,apply,release,issues};
