import {hasIslandCollateralShortfall,recoveryTotal} from './island-equity.js';
import TB from './engine.js';
import {allLoanRecords} from './funding-lifecycle.js';
export function reference(){return 'TLB-'+crypto.randomUUID().replaceAll('-','').slice(0,12).toUpperCase();}
export function ensureReferences(s){for(const a of s.applications){a.reference ||= 'TLB-'+a.id;}for(const l of allLoanRecords(s)){l.reference ||= s.applications.find(a=>a.id===l.applicationId)?.reference || 'TLB-'+l.id;}}
export function lendingFunds(s){return Math.max(0,TB.spendable(s,'bank')+s.staff.filter(p=>!p.disabled).reduce((n,p)=>n+TB.spendable(s,p.id),0));}
export function canSeeCash(viewer,target){return viewer?.role==='owner'||viewer?.id===target.id||viewer?.role==='vault'&&target.role!=='owner';}
export function automaticApproval(s,a,verified,accepted){
 const q=TB.quote(a,s.rules);a.preapproval??={...TB.preapproval(a,s.rules),ruleVersion:s.rules.version,at:new Date().toISOString()};a.preapproval.amount=a.preapproval.maximum;const requested=a.requested||a.preapproval.maximum;a.requested=requested;
 const why=[];
 if(!verified)why.push('Verified applicant information needs review');
 if(a.itemPricesNeedReview)why.push('One or more collateral items need a market price review');
 if(a.kind==='exception'||requested>a.preapproval.maximum)why.push('Requested amount exceeds prequalification');
 if(q.credited<q.required)why.push('Proposed collateral does not cover the requested loan');
 if(!accepted)why.push('Borrower has not accepted the requested amount and terms');
 if(!s.bankOnline)why.push('Bank is offline');
 if(recoveryTotal(s,a.borrowerId)>0)why.push('Outstanding island recovery requires owner approval');
 if(hasIslandCollateralShortfall(s,a.borrowerId))why.push('Resolve the island collateral shortfall before approving a new loan');
 if(TB.grade(s,a.borrowerId).color!=='green')why.push('Borrower standing needs review');
 why.push(...q.blockers,...q.warnings);
 if(requested<=0)why.push('No eligible amount');
 a.reviewReasons=[...new Set(why)];
 if(why.length)return;
 return TB.autoApprove(s,a.id,requested,'Automatically approved within prequalification; staff must review the approval and verify and accept collateral before funding.',{verified,accepted});
}

