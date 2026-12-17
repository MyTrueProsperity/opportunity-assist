"use strict";
// OA's suggested request amount (fix plan 1.3).
//
// The suggestion rests on real award sizes, in this order:
//   1. source-traced awards from the funder's published history (median),
//   2. the award range the funder states for this application,
//   3. the award range on the captured program record.
// For a first request OA stays near the middle: the median when awards are
// known, otherwise the middle of the range on a log scale (grant sizes bunch
// toward the low end), rounded to a plain number. The costed project request
// caps it. A funder's total yearly giving from its IRS filings is shown for
// context and as a check, but a total alone cannot say how large a typical
// grant is, so OA says so instead of guessing.
const Project=require('./project-model');
const VERSION='REQUEST_AMOUNT_2026-12-07';
function money(n){return '$'+Math.round(Number(n)).toLocaleString('en-US');}
function plain(n){const step=n>=5000?1000:n>=1000?500:100;return Math.max(step,Math.round(n/step)*step);}
function median(values){const v=[...values].sort((a,b)=>a-b),m=Math.floor(v.length/2);return v.length%2?v[m]:(v[m-1]+v[m])/2;}
function range(min,max){
  const lo=Number(min),hi=Number(max);
  const okLo=min!=null&&min!==''&&Number.isFinite(lo)&&lo>0,okHi=max!=null&&max!==''&&Number.isFinite(hi)&&hi>0;
  if(okLo&&okHi&&lo<=hi)return {min:lo,max:hi};
  if(okHi)return {min:null,max:hi};
  return null;
}
function givingLine(g){
  const f=g?.status==='FOUND'?g.latest:null;
  if(!f||f.grants_paid==null)return null;
  return g.name+' paid '+money(f.grants_paid)+' in grants in its '+f.tax_year+' filing year ('+f.form+', EIN '+g.ein+').';
}
function recommend(app){
  const c=app.content||{},sources=[],notes=[];
  const g=c.funder_giving,giving=givingLine(g);
  if(giving)sources.push({kind:'IRS_FILING',label:'IRS filing via ProPublica Nonprofit Explorer',url:g.source_url,detail:giving});
  // Award history keeps "$" amounts as dollars of unstated currency; a request
  // amount is in dollars too, so both count. Other currencies never do.
  const usd=(c.funder_history?.awards||[]).filter(a=>a.amount>0&&(!a.currency||['USD','DOLLARS_CURRENCY_UNSPECIFIED'].includes(a.currency))).map(a=>a.amount);
  let amount=null,basis=null,math='';
  if(usd.length>=3){
    const m=median(usd);amount=plain(m);basis='AWARD_HISTORY';
    math=usd.length+' published awards from the funder’s history, median '+money(m)+', range '+money(Math.min(...usd))+' to '+money(Math.max(...usd))+'. Suggesting '+money(amount)+' as a first request, the median rounded.';
    sources.push({kind:'AWARD_HISTORY',label:'Source-traced awards in Funder history (a sample, not every grant)'});
  }else{
    const stated=range(c.award_min,c.award_max),record=range(c.source_metadata?.award_min,c.source_metadata?.award_max);
    const r=stated||record;
    if(r){
      basis=stated?'STATED_RANGE':'PROGRAM_RECORD_RANGE';
      const where=stated?'The funder lists awards':'The captured program record lists awards';
      if(r.min){const mid=Math.sqrt(r.min*r.max);amount=Math.min(r.max,Math.max(r.min,plain(mid)));
        math=where+' of '+money(r.min)+' to '+money(r.max)+'. Grant sizes bunch toward the low end of a range, so OA uses its middle on a log scale, about '+money(mid)+', rounded to '+money(amount)+' for a first request.';}
      else{amount=plain(r.max/2);math=where+' up to '+money(r.max)+'. Suggesting about half the maximum, '+money(amount)+', for a first request.';}
      sources.push({kind:basis,label:stated?'Award range stated for this application':'Award range on the captured program record'});
    }
  }
  if(amount){
    const t=Project.validate(c.project_model,c).totals,request=Number(t?.request);
    if(Number.isFinite(request)&&request>0&&request<amount){amount=request;math+=' Capped at the costed project request of '+money(request)+'.';}
    const paid=g?.status==='FOUND'?g.latest?.grants_paid:null;
    if(paid&&amount>paid*0.2)notes.push(money(amount)+' would be more than a fifth of the funder’s '+money(paid)+' in yearly grants. Check that this size of request is realistic.');
    if(giving)math+=' For context: '+giving;
    return {version:VERSION,status:'SUGGESTED',amount,basis,math,sources,notes};
  }
  const why=giving?giving+' The filing summary doesn’t list individual grants, so OA can’t tell a typical award. Add the funder’s grant list under Funder history (for example the grant list from its 990-PF), or set the amount.'
    :g?.status==='AMBIGUOUS'?'Several funders match “'+g.query+'” in IRS filings. Add the funder’s EIN, or set the amount.'
    :'No award sizes are known for this funder yet. Add its grant list under Funder history, or set the amount.';
  return {version:VERSION,status:'NEEDS_DATA',amount:null,basis:null,math:why,sources,notes};
}
module.exports={VERSION,recommend,plain,median};
