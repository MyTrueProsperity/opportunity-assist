"use strict";
// Reading questions a person pasted or uploaded (fix plan 1.4).
//
// Questions copied out of a portal are often unnumbered: a field label, a
// prompt such as "Describe how the funds will be used", or a heading followed
// by a short paragraph. The basic parser handles numbered and starred forms;
// this layer adds those looser shapes. Every question still quotes an exact
// line from the saved original and points at its location, and character,
// word and page limits are read the same way as before.
const P=require('./parser');
const PROMPT=/^(?:please\s+)?(?:briefly\s+)?(?:describe|explain|list|provide|tell|share|summarize|summarise|outline|identify|discuss|include|indicate|detail|define|attach|upload|what|how|why|who|whom|when|where|which)\b/i;
const NOTE=/^(?:\(?\s*(?:limit|max(?:imum)?|up to|no more than)\b|\(?\d[\d,]*\s*(?:characters?|words?|pages?)\b|characters? remaining|words? remaining|note\b|format\b|required\b|optional\b|select (?:one|all)|e\.g\.)/i;
const STRUCTURED=/\*\s*$|^\s*(?:\d+[.)]|[A-Z][.)]|Q\d+[:.)])\s+/;
function lineNumber(locator){const m=/^Line (\d+)$/.exec(String(locator||''));return m?Number(m[1]):null;}
function rows(blocks){
  const out=[];
  for(const b of blocks){
    const lines=String(b.text||'').split(/\r?\n/);
    lines.forEach((raw,i)=>{const text=raw.trim();if(text)out.push({text,locator:b.locator,document_id:b.source_document_id||b.document_id||null,line:lineNumber(b.locator),first:i===0});});
  }
  return out;
}
const prompt=t=>PROMPT.test(t)||/\?\s*(?:\(.*\))?$/.test(t);
const note=t=>NOTE.test(t);
const heading=t=>!note(t)&&!prompt(t)&&t.split(/\s+/).length<=12&&t.length<=100&&!/[.;]$/.test(t);
// Group lines into questions: a prompt starts one; a heading starts one and
// keeps the prompt that follows it; notes and limits stay with their question.
function units(list){
  const out=[];let current=null;
  list.forEach((r,i)=>{
    const gap=i>0&&r.line!=null&&list[i-1].line!=null&&r.line-list[i-1].line>1;
    if(heading(r.text)){current={rows:[r],prompted:false};out.push(current);return;}
    if(prompt(r.text)){
      // A heading keeps the prompt that follows it, on the next line or after one blank line.
      const previous=list[i-1];
      if(current&&!current.prompted&&current.rows.length===1&&heading(current.rows[0].text)&&(!gap||r.line-previous.line===2)){current.rows.push(r);current.prompted=true;return;}
      current={rows:[r],prompted:true};out.push(current);return;
    }
    if(current)current.rows.push(r);
  });
  return out;
}
function fromUnit(unit,n){
  const head=unit.rows[0],text=unit.rows.map(r=>r.text).join('\n');
  // Read type and limits from the whole unit as one numbered line.
  const [q]=P.basic([{locator:head.locator,text:'1. '+unit.rows.map(r=>r.text).join(' ')}]).questions;
  return P.question({...q,section:'Application',question_number:String(n+1),question_text:text,
    source_document_id:head.document_id,source_locator:head.locator,source_quote:head.text,
    instruction_sources:unit.rows.slice(1).map(r=>({source_locator:r.locator,source_quote:r.text}))});
}
// A bare field label copied from a portal ("Amount Requested", "Project Start
// Date") is a short field, not a narrative prompt.
function refine(q){
  const label=String(q.source_quote||'').replace(/\s*\*\s*$/,'').trim();
  if(q.question_type!=='NARRATIVE'||(q.instruction_sources||[]).some(r=>!note(r.source_quote||''))||!heading(label))return q;
  if(/\bdates?\b/i.test(label))return {...q,question_type:'DATE'};
  if(/\b(?:amount|total|cost|dollars?|number of|how many|count)\b/i.test(label)&&!/\bnarrative\b/i.test(label))return {...q,question_type:'NUMBER'};
  if(/\b(?:title|name|website|url|e-?mail|phone|address|city|state|zip|country|county|contact)\b/i.test(label))return {...q,question_type:'OTHER'};
  return q;
}
// Parse questions from a person's own paste or upload. Numbered or starred
// forms keep the basic parser's result; looser pastes use it only when it
// finds more questions.
function parse(blocks){
  const base=P.basic(blocks),list=rows(blocks);
  if(list.some(r=>STRUCTURED.test(r.text)))return {...base,questions:base.questions.map(refine)};
  const found=units(list).filter(u=>u.rows.some(r=>!note(r.text)));
  if(found.length<=base.questions.length)return {...base,questions:base.questions.map(refine)};
  return {...base,questions:found.map(fromUnit).map(refine),warnings:[...base.warnings,'OA read these as unnumbered pasted questions. Check that each one matches the funder’s form, including limits and required fields.']};
}
module.exports={parse};
