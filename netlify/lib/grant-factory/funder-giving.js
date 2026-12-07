"use strict";
// A funder's yearly giving from its IRS filings, through ProPublica's
// Nonprofit Explorer API (fix plan 1.3).
//
// Only the public API is used; ProPublica's robots.txt disallows automated
// downloads of filing PDFs and XML, so OA never fetches those. The API's
// filing summaries give a private foundation's total grants paid for each
// year (Form 990-PF "contributions, gifts, grants paid"), not the individual
// grants. A funder found by name is accepted only on an exact name match;
// several close matches are listed for a person to choose, never guessed.
const C=require('./core'),F=require('../source-intelligence/fetch-page'),I=require('./application-import');
const API='https://projects.propublica.org/nonprofits/api/v2';
const SITE='https://projects.propublica.org/nonprofits/organizations/';
const FORMS={0:'990',1:'990-EZ',2:'990-PF'};
const SOURCE='IRS Form 990 filings via ProPublica Nonprofit Explorer';
function ein(value){const d=String(value||'').replace(/\D/g,'');return d.length===9?d:null;}
function formatEin(d){return d?d.slice(0,2)+'-'+d.slice(2):null;}
// Names compared without punctuation, case or a leading "The".
function normalName(s){return String(s||'').toLowerCase().replace(/&/g,' and ').replace(/[^a-z0-9 ]+/g,' ').replace(/\b(?:the|inc|incorporated|corp|corporation)\b/g,' ').replace(/\s+/g,' ').trim();}
function loader(){
  const deadline=Date.now()+9000;
  return url=>F.fetchPage(url,null,(u,o)=>F.requestPublic(u,{...o,timeoutMs:4500,deadline,urlPolicy:I.safeUrl}),{maxTextChars:1500000});
}
async function json(load,url){
  const page=await load(url);
  if(page.status&&page.status>=400)throw Object.assign(Error('HTTP '+page.status),{httpStatus:page.status});
  if(page.text_truncated)throw Error('The giving record is larger than OA reads at once.');
  try{return JSON.parse(page.raw??page.text);}catch{throw Error('The giving record could not be read.');}
}
function filing(f){
  const form=FORMS[f.formtype]||null,grants=form==='990-PF'&&Number.isFinite(Number(f.contrpdpbks))?Number(f.contrpdpbks):null;
  const period=String(f.tax_prd||'');
  return {tax_year:Number(f.tax_prd_yr)||null,period_end:/^\d{6}$/.test(period)?period.slice(0,4)+'-'+period.slice(4):null,form,
    grants_paid:grants,total_revenue:Number.isFinite(Number(f.totrevenue))?Number(f.totrevenue):null,total_assets:Number.isFinite(Number(f.totassetsend))?Number(f.totassetsend):null};
}
// Look up a funder by EIN, or by exact name. Never throws for a missing or
// unreachable record: the result says what happened.
async function lookup({ein:given,name},load=loader()){
  const at=C.now();let id=ein(given),match=id?'EIN':null,candidates=[];
  try{
    if(!id){
      if(!String(name||'').trim())return {status:'NO_FUNDER',fetched_at:at,source:SOURCE};
      const found=await json(load,API+'/search.json?q='+encodeURIComponent(String(name).slice(0,120)));
      const orgs=(found.organizations||[]).map(o=>({ein:ein(o.ein),name:o.name||'',city:o.city||'',state:o.state||''})).filter(o=>o.ein);
      const exact=orgs.filter(o=>normalName(o.name)===normalName(name));
      if(exact.length===1){id=exact[0].ein;match='EXACT_NAME';}
      else{candidates=(exact.length?exact:orgs).slice(0,5).map(o=>({...o,ein:formatEin(o.ein)}));
        return {status:candidates.length?'AMBIGUOUS':'NOT_FOUND',query:String(name).slice(0,120),candidates,fetched_at:at,source:SOURCE};}
    }
    const data=await json(load,API+'/organizations/'+id+'.json');
    const filings=(data.filings_with_data||[]).map(filing).filter(f=>f.tax_year).sort((a,b)=>b.tax_year-a.tax_year).slice(0,5);
    return {status:filings.length?'FOUND':'NO_FILING_DATA',ein:formatEin(id),name:data.organization?.name||name||'',state:data.organization?.state||null,match,
      filings,latest:filings.find(f=>f.grants_paid!=null)||filings[0]||null,source:SOURCE,source_url:SITE+id,fetched_at:at};
  }catch(e){
    return {status:'FAILED',ein:formatEin(id),reason:/robots/i.test(e.message)?'The giving record is not open to automated reading.':/HTTP 404/.test(e.message)?'No filings were found for this EIN.':'The giving record could not be reached. Try again later.',fetched_at:at,source:SOURCE};
  }
}
module.exports={lookup,loader,normalName,ein,formatEin,API,SOURCE};
