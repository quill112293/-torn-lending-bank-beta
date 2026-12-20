import {hasIslandCollateralShortfall,recoveryTotal,recoveryScope} from './island-equity.js';
import {islandReceiptUsed} from './island-payment-references.js';
import {hasVerifiedTradeCollateral} from './collateral-shortfall.js';
import {liquidationHolders} from './collateral-custody.js';
import {investmentTerms} from './investment-timing.js';
import {addMonths,needsTermApproval,installmentCount} from './repayment-terms.js';
import {allLoanRecords,findLoanRecord,normalizeFundingState,isFundedLoan} from './funding-lifecycle.js';
import {factionTrust} from './faction-trust.js';
import {loanCounts} from './loan-counts.js';
import {enrichHistory} from './history.js';
import {createExpectedCollateral} from './expected-collateral.js';
import {applicationFactionConfirmed} from './faction-verification.js';
/* Torn Lending Bank 0.1.0 — shared calculation engine. No game actions. */
const TB = (() => {
  'use strict';
  const VERSION='1.0.0-beta.1', DAY=86400000, MAX=1e14;
  const clone=x=>JSON.parse(JSON.stringify(x));
  const today=()=>new Date().toISOString().slice(0,10);
  function day(s){if(!/^\d{4}-\d{2}-\d{2}$/.test(s||''))throw Error('Enter a valid date.');const n=Date.parse(s+'T00:00:00Z');if(!Number.isFinite(n)||new Date(n).toISOString().slice(0,10)!==s)throw Error('Enter a valid date.');return n/DAY;}
  const date=n=>new Date(n*DAY).toISOString().slice(0,10);
  const addDays=(s,n)=>date(day(s)+n);
  const uid=prefix=>prefix+'-'+(crypto.randomUUID?crypto.randomUUID():Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join(''));
  function number(v,label='Amount',max=MAX){if(v===null||v===undefined||v===''||typeof v==='boolean')throw Error(label+' is required.');const n=Number(v);if(!Number.isFinite(n)||n<0||n>max)throw Error(label+' must be between 0 and '+max.toLocaleString()+'.');return n;}
  function money(v,label='Amount'){const n=number(v,label);if(!Number.isInteger(n))throw Error(label+' must be whole Torn dollars.');return n;}
  function text(v,max=500){return String(v??'').trim().slice(0,max);}
  function ident(v){const s=text(v,12);if(!/^\d{1,10}$/.test(s)||Number(s)<1)throw Error('Enter a numeric Torn ID.');return s;}
  function need(ok,msg){if(!ok)throw Error(msg);}
  const DEFAULTS={version:1,loanLimitsVersion:1,programCap:1e10,itemCredit:.9,threshold:2e9,oilThreshold:3e9,lateRate:.015,staffCap:1e9,vaultCap:1e10,maturityLateMode:'maturity',lateReplaces:true,
    faction:[{name:'Level 1',nw:.40,rate:.005,coll:.75,cap:2.5e9,open:1,promote:1},{name:'Level 2',nw:.65,rate:.005,coll:.42,cap:5e9,open:3,promote:5},{name:'Level 3',nw:.90,rate:.005,coll:.10,cap:7.5e9,open:5,promote:10},{name:'VIP',nw:1,rate:.005,coll:0,cap:1e10,open:10,promote:null}],
    external:[{name:'Level 1',open:1,nw:.2,rate:.015,cap:2.5e9,completed:0,coll:[.75,1,1.25,1.25]},{name:'Level 2',open:3,nw:.3,rate:.01,cap:5e9,completed:1,coll:[.5,.75,1,1.25]},{name:'Level 3',open:5,nw:.4,rate:.0075,cap:7.5e9,completed:3,coll:[.25,.5,.75,1.25]},{name:'VIP',open:10,nw:.5,rate:.005,cap:1e10,completed:6,coll:[.1,.25,.5,1]},{name:'VIP-PI',open:10,nw:.5,rate:.005,cap:1e10,completed:0,coll:[.1,.25,.5,.75]}]};
  // Upgrade existing bank rules once; preserve later owner edits and saved loan terms.
  function withLoanLimits(r){
    const legacy=r.loanLimitsVersion!==1;
    return {...r,maturityLateMode:'maturity',loanLimitsVersion:1,version:r.version+(legacy?1:0),
      faction:Array.isArray(r.faction)?r.faction.map((t,i)=>legacy&&i===3?{...t,open:10}:t):r.faction,
      external:Array.isArray(r.external)?r.external.map((t,i)=>({...t,open:legacy&&i>=3?10:t.open??DEFAULTS.external[i]?.open})):r.external};
  }
  function validateRules(r){need(r&&Number.isInteger(r.version)&&r.version>=1,'Unknown rule format.');r=withLoanLimits(r);for(const k of ['programCap','threshold','oilThreshold','staffCap','vaultCap'])need(money(r[k],k)>0,k+' must be positive.');number(r.itemCredit,'Item credit',1);number(r.lateRate,'Late rate',.25);need(['review','maturity','after7'].includes(r.maturityLateMode),'Choose a maturity late-interest policy.');need(typeof r.lateReplaces==='boolean','Set the late-rate calculation.');for(const lane of ['faction','external']){need(Array.isArray(r[lane])&&r[lane].length===(lane==='faction'?4:5),'Keep all trust tiers.');r[lane].forEach(t=>{number(t.nw,'Net-worth allowance',1);number(t.rate,'Weekly rate',.25);money(t.cap,'Tier cap');need(Number.isInteger(t.open)&&t.open>0&&t.open<=100,'Invalid open-loan limit.');if(lane==='faction'){number(t.coll,'Collateral rate',5);}else{need(t.coll.length===4,'Four collateral groups are required.');t.coll.forEach(c=>number(c,'Collateral rate',5));number(t.completed,'Completed loans',10000);}});}return clone(r);}
  function installmentPlan({principal,installment,schedule,start,rate,freeDays=0}){
    principal=money(principal,'Requested loan');
    installment=money(installment,'Payment');
    need(principal>0,'Enter the requested loan amount.');
    need(installment>0,'Enter your payment per installment.');
    need([7,14,28,'monthly'].includes(schedule),'Choose a payment frequency.');
    const origin=day(start);
    let previous=0,unpaidInterest=0;
    for(let count=1;;count++){
      const maturity=schedule==='monthly'?addMonths(start,count):addDays(start,count*schedule);
      const days=day(maturity)-origin;
      need(days<=3660,'Raise the payment to pay off the loan within ten years.');
      unpaidInterest+=principal*rate*Math.max(0,days-Math.max(previous,freeDays))/7;
      const payoff=Math.ceil(principal+unpaidInterest-1e-7);
      if(payoff<=installment)return {maturity,paymentCount:count,finalPayment:payoff};
      if(schedule!=='monthly'&&previous>=freeDays)
        need(installment>principal*rate*schedule/7,'Raise the payment above the interest due each interval.');
      principal-=Math.max(0,installment-unpaidInterest);
      unpaidInterest=Math.max(0,unpaidInterest-installment);
      previous=days;
    }
  }
  function pricing(a,r){
    return {rate:a.product==='bank'?.005:tierFor(a,r).rate,
      freeDays:(a.lane==='faction'?a.tier===3:(a.piRto||a.tier===3||a.tier===4))?7:0};
  }
  function normalizeApp(a,previous=null,rules=DEFAULTS){need(a&&typeof a==='object','Invalid application.');const lane=a.lane==='faction'?'faction':a.lane==='external'?'external':null;need(lane,'Choose a program.');const tier=Number(a.tier);need(Number.isInteger(tier)&&tier>=0&&tier<=(lane==='faction'?3:4),'Choose a trust level.');const product=a.product;need(['regular','bank','house'].includes(product),'Choose a loan type.');need(!(lane==='faction'&&product==='bank')&&!(lane==='external'&&product==='house'),'Use House Term for faction and Bank Investment for non-faction.');const items=(Array.isArray(a.items)?a.items:[]).slice(0,30).map(i=>({...(Number.isSafeInteger(i.itemId)&&i.itemId>0?{itemId:i.itemId}:{}),name:text(i.name,120),qty:money(i.qty,'Quantity'),reference:money(i.reference,'Reference price'),source:text(i.source,200),checked:text(i.checked,30)})).filter(i=>i.name&&i.qty>0);let start=a.start||today();day(start);
    // Older clients sent only a projected date. New requests still require
    // the actual Torn end date after funding, regardless of client version.
    const requestedDays=a.investmentDays??(product==='bank'&&!previous&&a.maturity?day(a.maturity)-day(start):null);
    const investmentDays=product==='bank'&&requestedDays!=null?money(requestedDays,'Planned investment length'):null;
    if(investmentDays!==null){
      need(investmentDays>=1&&investmentDays<=90,'Bank investment terms are limited to 90 days.');
      if(previous?.investmentDays!==investmentDays&&!(previous?.product==='bank'&&!previous.investmentDays&&previous.maturity===a.maturity))need(investmentTerms.has(investmentDays),'Choose a Torn Bank investment term.');
    }
    const schedule=a.schedule==='monthly'?'monthly':Number(a.schedule||7);
    need([7,14,'monthly'].includes(schedule)||schedule===28&&(previous?.schedule===28||product!=='regular'),'Choose weekly, biweekly, or monthly payments.');
    const paymentPlan=product==='regular'&&a.paymentBased===true
      ?installmentPlan({principal:a.requested,installment:a.installment,schedule,start,...pricing({...a,tier,lane},rules)}):null;
    let maturity=paymentPlan?paymentPlan.maturity:investmentDays!==null?addDays(start,investmentDays):a.maturity||(product==='regular'?addMonths(start,12):'');if(maturity){need(day(maturity)>day(start),'Maturity must be after the start date.');need(day(maturity)-day(start)<=3660,'Use a term below ten years.');}if(product!=='regular'){need(maturity,'Enter the maturity date.');if(product==='bank')need(day(maturity)-day(start)<=90,'Bank investment terms are limited to 90 days.');}const sameTerm=previous?.product===product&&previous.start===start&&previous.maturity===maturity;
    if(product==='regular'&&!paymentPlan&&!sameTerm)need(maturity>=addMonths(start,12),'Installment loans require a term of at least one year.');
    const out={id:text(a.id,80)||uid('APP'),borrowerId:ident(a.borrowerId),name:text(a.name,100),lane,tier,product,piRto:a.piRto===true,factionMember:a.factionMember===true,oilEligible:a.oilEligible===true,networth:money(a.networth,'Net worth'),evidence:text(a.evidence,300),completed:money(a.completed??0,'Completed loans'),open:money(a.open??0,'Open loans'),requested:money(a.requested??0,'Requested amount'),cashCollateral:money(a.cashCollateral??0,'Cash collateral'),piCollateral:money(a.piCollateral??0,'PI payment collateral'),items,schedule,...(paymentPlan?{paymentBased:true,...paymentPlan}:{}),...(investmentDays!==null?{investmentDays}:{}),installment:money(a.installment??0,'Installment'),start,maturity,note:text(a.note,1000),created:text(a.created,30)||new Date().toISOString(),status:'pending'};need(out.name,'Enter the Torn name.');need(out.networth>0,'Enter a positive net worth.');return out;}
  function tierFor(a,r=DEFAULTS){const lane=a.lane==='faction'?'faction':'external',i=lane==='external'&&a.piRto?4:a.tier;return withLoanLimits(r)[lane][i];}
  function preapproval(a,r=DEFAULTS){const t=tierFor(a,r);need(t,'Invalid tier.');const limits={networth:Math.floor(money(a.networth,'Net worth')*t.nw),tier:t.cap,program:r.programCap};return {maximum:Math.min(...Object.values(limits)),allowance:t.nw,limits};}
  function collateralRequired(a,p,r=DEFAULTS){const t=tierFor(a,r);if(a.lane==='faction'){const threshold=a.oilEligible?r.oilThreshold:r.threshold;return t.coll===0?0:Math.ceil(Math.min(p,threshold)*t.coll+Math.max(0,p-threshold));}const i=p<=250e6?0:p<=500e6?1:p<=1e9?2:3;return Math.ceil(p*t.coll[i]);}
  function collateralSupport(a,c,r=DEFAULTS){const t=tierFor(a,r);if(a.lane==='faction'){if(t.coll===0)return r.programCap;const th=a.oilEligible?r.oilThreshold:r.threshold;return Math.floor(c<=th*t.coll?c/t.coll:th+c-th*t.coll);}return Math.max(0,...t.coll.map((rate,i)=>{const lo=[1e8,250e6+1,500e6+1,1e9+1][i],hi=[250e6,500e6,1e9,r.programCap][i],cap=Math.min(hi,rate?Math.floor(c/rate):hi);return cap>=lo?cap:0;}));}
  function collateralValue(a,r=DEFAULTS){const itemMarket=a.items.reduce((s,i)=>s+i.qty*i.reference,0);need(Number.isSafeInteger(itemMarket)&&itemMarket<=MAX,'Item totals are too large.');const credited=a.cashCollateral+money(a.piCollateral??0,'PI payment collateral')+Math.floor(itemMarket*r.itemCredit);need(Number.isSafeInteger(credited)&&credited<=MAX,'Collateral total is too large.');return {itemMarket,credited};}
  function quote(a,r=DEFAULTS){const t=tierFor(a,r);need(t,'Invalid tier.');const {itemMarket,credited}=collateralValue(a,r);const limits={networth:Math.floor(a.networth*t.nw),collateral:collateralSupport(a,credited,r),tier:t.cap,program:r.programCap};const preapprovalMaximum=preapproval(a,r).maximum,maximum=Math.min(...Object.values(limits)),amount=Math.min(a.requested||maximum,maximum);const blockers=[];if(a.lane==='faction'&&!applicationFactionConfirmed(a))blockers.push('Faction membership needs confirmation.');if(a.lane==='external'&&a.tier===4&&!a.piRto)blockers.push('VIP-PI requires a confirmed Rent-to-Own participant.');if(a.lane==='external'&&!a.ownerAssignedTier&&a.completed<t.completed)blockers.push('Completed-loan history does not support this trust tier.');if(a.lane==='external'&&(a.requested||preapprovalMaximum)<1e8)blockers.push('Non-faction loans have a $100M minimum.');const warnings=[];if(!a.evidence)warnings.push('Net-worth evidence is missing.');if(a.open>=t.open)warnings.push('Open-loan limit reached; additional-loan approval required.');if(needsTermApproval(a))warnings.push('Installment terms over two years require manual owner approval.');const {rate,freeDays}=pricing(a,r);
    const lateRate=2*rate;
    return {amount,maximum,preapprovalMaximum,limits,credited,itemMarket,required:collateralRequired(a,a.requested||preapprovalMaximum,r),rate,lateRate,freeDays,blockers,warnings,tier:t.name,threshold:a.oilEligible?r.oilThreshold:r.threshold};}
  function estimate(p,rate,days,free=0,compound=false){const d=Math.max(0,days-free),w=Math.floor(d/7),rem=d%7;return compound?p*((1+rate)**w*(1+rate*rem/7)-1):p*rate*d/7;}
  function fullTermInterest(terms){
    const {principal,rate,freeDays,start,maturity,product}=terms;
    if(product==="regular"&&(!terms.status||terms.decliningBalance))return null;
    if(!maturity)return null;
    return Math.round(estimate(principal,rate,day(maturity)-day(start),freeDays,product==='bank'));
  }
  function installmentAmount(terms){
    if(terms.product!=='regular')return 0;
    const {start,maturity,schedule,rate,freeDays=0,principal}=terms;
    const days=day(maturity)-day(start);
    // Fold a short trailing interval into the last payment at maturity.
    const count=schedule==='monthly'?installmentCount(start,maturity,schedule):Math.max(1,Math.floor(days/schedule));
    let previous=0,discount=1,presentValue=0;
    for(let i=1;i<=count;i++){
      const elapsed=i===count?days:schedule==='monthly'?day(addMonths(start,i))-day(start):i*schedule;
      const charged=Math.max(0,elapsed-Math.max(previous,freeDays));
      discount/=1+rate*charged/7;
      presentValue+=discount;
      previous=elapsed;
    }
    return Math.ceil(principal/presentValue);
  }
  function shiftLoanStart(loan,start){
    const shift=day(start)-day(loan.start);
    if(loan.product==='bank'&&loan.investmentDays&&!loan.investmentEnd)loan.maturity=addDays(start,loan.investmentDays);
    else if(loan.paymentBased)Object.assign(loan,installmentPlan({...loan,start}));
    else if(loan.product==='regular'&&loan.maturity){
      const months=[12,24].find(n=>addMonths(loan.start,n)===loan.maturity);
      loan.maturity=months?addMonths(start,months):addDays(loan.maturity,shift);
    }else if(loan.product!=='bank'&&loan.maturity)loan.maturity=addDays(loan.maturity,shift);
    loan.start=start;
  }
  function newState(){return {schema:1,revision:0,rules:clone(DEFAULTS),actorId:'3542697',bankOnline:false,bankRestocking:false,staff:[{id:'3542697',name:'Aaron112293',role:'owner',parent:'',available:false}],applications:[],fundingRequests:[],loans:[],ledger:[],transfers:[],pendingPayments:[],borrowers:{},imports:[],audit:[],testDate:today()};}
  function actor(s){const a=s.staff.find(x=>x.id===s.actorId&&!x.disabled);need(a,'Select a operator.');return a;}
  function requireRole(s,roles=['owner','vault','staff']){const a=actor(s);need(roles.includes(a.role),'This role cannot perform that action.');return a;}
  function log(s,event,detail){s.audit.push(enrichHistory(s,{id:uid('AUD'),at:new Date().toISOString(),testDate:s.testDate,actor:s.actorId,event,detail:text(detail,1000)}));}
  function person(s,id){if(!s.borrowers[id])s.borrowers[id]={strikes:[],flags:[]};return s.borrowers[id];}
  function grade(s,id){const p=person(s,id),active=p.flags.filter(f=>!f.lifted);return {strikes:p.strikes.length,color:active.length?'red':p.strikes.length?'yellow':'green',label:active.length?'Do Not Lend':p.strikes.length?'Caution':'Good Standing',flags:active};}
  function cash(s,id){return s.ledger.reduce((sum,l)=>sum+(l.to===id?l.amount:0)-(l.from===id?l.amount:0),0);}
  function reserved(s,id){return s.transfers.filter(t=>t.from===id&&t.status==='pending').reduce((n,t)=>n+t.amount,0)+allLoanRecords(s).filter(l=>l.status==='approved'&&(l.tradeFlow?.reservedBy||l.issuer)===id).reduce((n,l)=>n+l.principal,0);}
  const spendable=(s,id)=>cash(s,id)-reserved(s,id);
  function holdingsCap(s,id){const p=s.staff.find(p=>p.id===id);need(p,'Unknown cash holder.');return p.role==='staff'?s.rules.staffCap:p.role==='vault'?s.rules.vaultCap:Infinity;}
  function ledger(s,type,from,to,amount,reference,loanId=''){need(amount>0,'Amount must be positive.');s.ledger.push({id:uid('LED'),type,from,to,amount,date:s.testDate,reference:text(reference,200),loanId,actor:s.actorId});}
  function addStaff(s,p){requireRole(s,['owner']);const id=ident(p.id);need(!s.staff.some(x=>x.id===id),'That account is already in the team.');need(['staff','vault'].includes(p.role),'Choose staff or vault lender.');if(p.role==='staff')need(s.staff.some(x=>x.id===p.parent&&x.role==='vault'),'Choose a vault lender.');s.staff.push({id,name:text(p.name,100)||id,role:p.role,parent:p.role==='staff'?p.parent:'3542697',available:false});log(s,'Team member added',id+' / '+p.role);}
  function topup(s,amount,reference){requireRole(s,['owner']);amount=money(amount);need(text(reference),'Enter the completed funding reference.');need(!s.ledger.some(x=>x.reference===text(reference,200)),'This funding reference is already recorded.');ledger(s,'funding','external',s.actorId,amount,reference);log(s,'Funding recorded',amount+' / '+reference);}
  function requestTransfer(s,to,amount,endShift=false){const a=requireRole(s);const recipient=s.staff.find(p=>p.id===to);need(recipient&&!recipient.disabled&&recipient.id!==a.id,'Choose another team member.');amount=money(amount);need(amount>0&&amount<=spendable(s,a.id),'Not enough unreserved cash held by this person.');const allowed=a.role==='owner'?['vault','staff'].includes(recipient.role):a.role==='vault'?recipient.role==='owner'||recipient.role==='staff'&&recipient.parent===a.id:recipient.role==='vault'&&recipient.id===a.parent;need(allowed,'Follow the owner → vault → assigned staff funding ladder.');if(endShift){need(a.role!=='owner','The owner reserve has no shift return.');need(to===(a.role==='staff'?a.parent:'3542697'),'Return shift funds to your assigned vault, or to the owner for a vault lender.');need(!s.transfers.some(t=>t.status==='pending'&&(t.from===a.id||t.to===a.id)),'Settle existing handovers before ending this shift.');need(amount===cash(s,a.id),'Return all remaining cash when ending a shift.');}const inbound=s.transfers.filter(t=>t.to===to&&t.status==='pending').reduce((n,t)=>n+t.amount,0);need(cash(s,to)+inbound+amount<=holdingsCap(s,to),'This would exceed the recipient’s cash-holding limit.');s.transfers.push({id:uid('TR'),from:a.id,to,amount,date:s.testDate,status:'pending',endShift});if(endShift)a.available=false;log(s,endShift?'Shift handover requested':'Transfer requested',amount+' from '+a.id+' to '+to);}
  function confirmTransfer(s,id,reference){const a=requireRole(s),t=s.transfers.find(t=>t.id===id);need(t&&t.status==='pending','Transfer is not pending.');need(t.to===a.id,'Switch to the receiving person to confirm receipt.');need(cash(s,a.id)+t.amount<=holdingsCap(s,a.id),'Recipient cash limit exceeded.');need(text(reference),'Enter a transfer reference.');need(cash(s,t.from)>=t.amount,'Sender balance changed; review the transfer.');ledger(s,'internal',t.from,t.to,t.amount,reference);t.status='received';t.reference=text(reference,200);t.confirmedBy=a.id;log(s,'Transfer receipt confirmed',t.id);}
  function addApplication(s,input){requireRole(s);const a=normalizeApp(input,null,s.rules);need(!s.applications.some(x=>x.id===a.id),'This application has already been imported.');s.applications.push(a);person(s,a.borrowerId);log(s,'Application received',a.id+' / '+a.borrowerId);return a;}
  function recordApproval(s,id,amount,reason,checks,op){
    const automatic=op.role==='system',a=s.applications.find(a=>a.id===id);
    need(a&&a.status==='pending','Choose a pending application.');
    need(!hasIslandCollateralShortfall(s,a.borrowerId),'Resolve the island collateral shortfall before approving a new loan.');
    const recovery=recoveryTotal(s,a.borrowerId);
    need(!recovery||op.role==='owner'&&text(reason),'Outstanding island recovery requires owner approval with a reason.');
    need(grade(s,a.borrowerId).color!=='red','Do Not Lend: the owner must review and lift each restriction first.');
    a.open=loanCounts(s,a.borrowerId,!!a.isTest).open;
    const record=person(s,a.borrowerId),history=record.trust||Number.isSafeInteger(record.completed)?factionTrust(record,s.rules):null;
    if(a.lane==='faction'&&history)need(a.ownerAssignedTier||a.tier===history.tier||op.role==='owner'&&text(reason),'Use the recorded faction trust level, or ask the owner to document an exception.');
    const q=quote(a,s.rules);amount=money(amount);
    need(amount>0,'Approved principal must be positive.');
    const plan=a.paymentBased?installmentPlan({...a,principal:amount,rate:q.rate,freeDays:q.freeDays}):null;
    if(needsTermApproval(plan?{...a,...plan}:a))need(op.role==='owner'&&text(reason),'An installment term over two years needs manual owner approval and a recorded reason.');
    need(checks===true,'Review the applicant evidence, proposed collateral and agreed terms. Verify the actual collateral only in the trade-page menu.');
    if(automatic){
      need(s.bankOnline,'The bank is offline. New lending is paused.');
      need(grade(s,a.borrowerId).color==='green'&&!a.itemPricesNeedReview&&a.kind!=='exception'&&amount===a.requested&&amount<=q.preapprovalMaximum&&amount<=q.maximum&&q.credited>=collateralRequired(a,amount,s.rules)&&q.blockers.length===0&&q.warnings.length===0,'Automatic approval requires all applicant, collateral and loan requirements to be met.');
    }
    const exception=amount>q.maximum||q.blockers.length>0||q.warnings.some(w=>w.startsWith('Open-loan'));
    if(exception)need(op.role==='owner'&&text(reason),'An exception requires the owner and a recorded reason.');
    if(amount!==(a.requested||q.amount))need(text(reason),'Explain the changed approved amount.');
    need(amount<=s.rules.programCap,'Approved amount exceeds the program ceiling.');
    if(!a.isTest&&a.lane==='faction'&&!person(s,a.borrowerId).trust)person(s,a.borrowerId).trust={tier:a.tier,progress:0,total:0};
    a.status='approved';a.decision={by:op.id,date:s.testDate,amount,reason:text(reason,1000)};
    const agreedRules=clone(s.rules);
    agreedRules.lateRate=q.lateRate;
    agreedRules.lateReplaces=true;
    const loan={id:uid('LOAN'),isTest:a.isTest===true,applicationId:a.id,borrowerId:a.borrowerId,name:a.name,product:a.product,lane:a.lane,tier:a.tier,principal:amount,rate:q.rate,freeDays:q.freeDays,start:a.start,maturity:a.maturity,...(plan?{paymentBased:true,...plan}:{}),...(a.investmentDays?{investmentDays:a.investmentDays}:{}),schedule:a.schedule,...(a.product==='regular'?{decliningBalance:true}:{}),installment:plan?a.installment:a.product==='regular'?installmentAmount({...a,principal:amount,rate:q.rate,freeDays:q.freeDays}):a.installment,status:'approved',issuer:automatic?null:op.id,payments:[],extensions:[],rules:agreedRules,reason:text(reason,1000)};
    if(recovery)loan.ownerRecoveryApproval={by:op.id,at:new Date().toISOString(),reason:text(reason,700),scope:recoveryScope(s,a.borrowerId)};
    const expectedCollateral=createExpectedCollateral(a);
    if(expectedCollateral)loan.expectedCollateral=expectedCollateral;
    if(automatic){
      a.decision.automatic=true;a.reviewReasons=[];
      Object.assign(loan,{autoApproved:true,reference:a.reference,collateralRequired:collateralRequired(a,amount,s.rules),collateralConfirmed:false,borrowerConfirmed:{by:a.borrowerId,date:s.testDate,at:new Date().toISOString(),reference:a.reference||a.id,source:'Accepted with application'}});
    }
    s.fundingRequests??=[];s.fundingRequests.push(loan);
    const actorId=s.actorId;s.actorId=op.id;
    try{log(s,'Application approved',a.id+' / '+amount);}finally{s.actorId=actorId;}
    return loan;
  }
  function approve(s,id,amount,reason,checks){return recordApproval(s,id,amount,reason,checks,requireRole(s));}
  function autoApprove(s,id,amount,reason,evidence={}){
    const a=s.applications.find(a=>a.id===id);
    need(a&&s.actorId===a.borrowerId,'Automatic approval is only available for the submitting borrower.');
    need(evidence.verified===true&&evidence.accepted===true,'Verified applicant information and accepted terms are required for automatic approval.');
    return recordApproval(s,id,amount,reason,true,{id:'system',role:'system'});
  }
  function deny(s,id,reason){requireRole(s);const a=s.applications.find(a=>a.id===id);need(a&&a.status==='pending','Choose a pending application.');need(text(reason),'Enter the denial reason.');a.status='denied';a.decision={by:s.actorId,date:s.testDate,reason:text(reason,1000)};log(s,'Application denied',a.id+' / '+reason);}
  function fund(s,id,reference,verifiedSettlement=null){
    const op=requireRole(s);
    need(verifiedSettlement,'Verify the completed transfer through the trade-page menu. Separate disbursement is disabled.');
    normalizeFundingState(s);
    const l=s.fundingRequests.find(request=>request.id===id);
    need(l&&l.status==='approved','Choose an approved application awaiting its completed transfer.');
    need(!s.loans.some(loan=>loan.id===id||loan.applicationId===l.applicationId),'This application already has a funded loan.');
    const flow=l.tradeFlow;
    if(verifiedSettlement.verificationMode==='manual'){
      const placed=flow?.collateralPlaced,added=flow?.fundsAdded;
      need(flow?.version===2&&flow.verificationMode==='manual'&&flow.reservedBy===op.id&&flow.staffId===op.id&&flow.stage==='funds_added'&&flow.nativeTradeId===String(verifiedSettlement.nativeTradeId)&&flow.intentId===verifiedSettlement.intentId&&l.collateralTrade?.intentId===flow.intentId&&String(l.collateralTrade?.uiTradeId)===flow.nativeTradeId&&l.collateralTrade?.recipientId===op.id&&flow.reference===l.reference&&flow.borrowerId===l.borrowerId&&placed?.by===l.borrowerId&&placed.source==='Manual borrower confirmation'&&added?.by===op.id&&added.source==='Manual staff confirmation'&&added.amount===l.principal&&added.collateralPlacedAt===placed.at&&flow.termsFingerprint&&placed.termsFingerprint===flow.termsFingerprint&&added.termsFingerprint===flow.termsFingerprint&&reference==='manual-loan-trade:'+flow.nativeTradeId&&l.collateralConfirmed?.reference===reference&&l.collateralConfirmed.source==='Manual staff confirmation','The completed transfer must be confirmed by the receiving staff member after the manual trade steps.');
    }else{
      need(flow?.verificationMode!=='manual'&&flow?.reservedBy===op.id&&flow.staffId===op.id&&flow.apiTradeId===String(verifiedSettlement.ongoingTradeId)&&flow.stage==='funds_reviewed'&&flow.fundsReviewed?.by===l.borrowerId&&flow.fundsAdded?.by===op.id&&flow.collateralPlaced?.by===l.borrowerId&&flow.collateralReviewed?.by===op.id&&reference==='torn-api-trade:'+String(verifiedSettlement.tradeId)&&l.collateralConfirmed?.reference===reference,'A verified completed loan trade is required for this settlement.');
    }
    const completed=Date.parse(verifiedSettlement.completedAt);
    need(Number.isFinite(completed),'The completed trade date is unavailable.');
    const verifiedDate=new Date(completed).toISOString().slice(0,10);
    need(day(verifiedDate)>=day(l.start)&&day(verifiedDate)<=day(s.testDate),'The completed trade date must be between loan start and today.');
    const application=s.applications.find(a=>a.id===l.applicationId)||(s.recordArchives||[]).flatMap(entry=>entry.records?.applications||[]).find(a=>a.id===l.applicationId);
    need(application?.status==='approved','The application is no longer approved for funding.');
    need(!(l.payments||[]).length&&!s.ledger.some(entry=>entry.loanId===l.id),'This loan already has recorded cash movements or repayments.');
    // A verified settlement records money already transferred under the saved trade authorization.
    const credited=l.collateralConfirmed?.amount;
    const collateralVerified=verifiedSettlement.verificationMode==='manual'?hasVerifiedTradeCollateral(l,l.collateralRequired,credited):Number.isSafeInteger(credited)&&credited>=l.collateralRequired;
    need(!l.collateralRequired||collateralVerified,'Confirm the required collateral in full or record a verified trade shortfall before funding.');
    need(l.principal<=spendable(s,op.id)+((flow?.reservedBy||l.issuer)===op.id?l.principal:0),'This operator needs more bank cash before recording disbursement.');
    need(text(reference),'Enter a disbursement reference.');
    need(l.borrowerConfirmed,'Borrower confirmation of the approved terms is required.');
    ledger(s,'disbursement',op.id,'borrower:'+l.borrowerId,l.principal,reference,l.id);
    s.ledger.at(-1).date=verifiedDate;
    const delay=day(verifiedDate)-day(l.start);
    if(delay>0){l.approvedDates={start:l.start,maturity:l.maturity};shiftLoanStart(l,verifiedDate);}
    if(l.maturity)l.termInterest=fullTermInterest(l);
    l.finalPaymentPolicyVersion=1;l.status='active';l.issuer=op.id;l.fundedOn=verifiedDate;l.fundedAt=new Date(Date.parse(verifiedSettlement.completedAt)).toISOString();
    s.fundingRequests=s.fundingRequests.filter(request=>request.id!==l.id);s.loans.push(l);
    application.loanId=l.id;application.fundedAt=l.fundedAt;
    log(s,'Disbursement recorded',l.id+' / '+l.principal);
    log(s,'Loan created after verified transfer',l.id+' / '+l.reference);
    Object.assign(s.audit.at(-1),{applicationId:application.id,loanId:l.id,subjectIds:[l.borrowerId]});
  }
  const paidThrough=(l,d)=>l.payments.filter(p=>p.date<=d).reduce((n,p)=>n+p.credited,0);
  function extensionFor(l,due,asof){return l.extensions.filter(e=>e.originalDue===due&&e.approvedOn<=asof).sort((a,b)=>b.until.localeCompare(a.until))[0];}
  function scheduleRows(l,asof){
    if(!isFundedLoan(l)||asof<l.start)return [];
    const rows=[],paid=paidThrough(l,asof);
    const add=(due,target,term)=>{
      const extension=extensionFor(l,due,asof);
      rows.push({due,effectiveDue:extension?.until||due,extension,target,paid,term});
    };
    if(l.product==='regular'){
      need([7,14,28,'monthly'].includes(l.schedule),'Invalid saved installment frequency.');
      for(let i=1;;i++){
        const due=l.schedule==='monthly'?addMonths(l.start,i):addDays(l.start,i*l.schedule);
        if(l.maturity&&due>=l.maturity)break;
        if(l.decliningBalance&&l.schedule!=='monthly'&&day(l.maturity)-day(due)<l.schedule)break;
        add(due,i*l.installment,false);
        if(due>asof)break;
      }
    }
    if(l.maturity&&(!l.investmentDays||l.investmentEnd&&asof>=l.investmentEnd.recordedOn))add(l.maturity,Infinity,true);
    return rows;
  }
  const finalPaymentPolicy=l=>l.status==='active'||l.finalPaymentPolicyVersion===1;
  function balance(l,asof){
    const empty={principal:0,interest:0,total:0,late:0,unknown:false,allocations:[]};
    if(!isFundedLoan(l))return empty;
    const end=day(asof),start=day(l.start);
    if(end<start)return empty;
    need(end-start<=3660,'Test date is too far from this loan.');
    // Closed loans settled under daily accrual keep their historical allocation.
    const termInterest=l.termInterest??(l.status==='active'?fullTermInterest(l):null);
    const maturity=l.maturity?day(l.maturity):null;
    let principal=l.principal,interest=termInterest??0,capitalized=0,late=0,unknown=false;
    const allocations=[];
    const sorted=[...l.payments].sort((a,b)=>a.date.localeCompare(b.date)||a.seq-b.seq);
    let nextPayment=0;
    function applyThrough(d){
      while(nextPayment<sorted.length&&sorted[nextPayment].date<=d){
        const p=sorted[nextPayment++];
        const interestPaid=Math.min(interest,p.credited);
        const principalPaid=Math.min(principal,p.credited-interestPaid);
        interest-=interestPaid;
        capitalized=Math.max(0,capitalized-interestPaid);
        principal-=principalPaid;
        allocations.push({id:p.id,interest:interestPaid,principal:principalPaid,excess:p.credited-interestPaid-principalPaid});
      }
    }
    // House and investment loans have no installment or late charge before maturity.
    const pendingEnd=l.investmentDays&&!l.investmentEnd;
    const extraChargesFrom=!finalPaymentPolicy(l)&&l.investmentEnd?Math.max(maturity,day(l.investmentEnd.recordedOn)):maturity;
    const prepaidThrough=pendingEnd?end:termInterest!==null&&l.product!=='regular'?Math.max(start,Math.min(end,extraChargesFrom)):start;
    applyThrough(date(prepaidThrough));
    const dues=prepaidThrough<end?scheduleRows(l,asof):[];
    let latePrincipalDays=0,finalLate=0;
    const dailyFinalRate=l.rules.lateRate/7;
    let paid=allocations.reduce((sum,p)=>sum+p.interest+p.principal+p.excess,0),dueIndex=0;
    for(let cursor=prepaidThrough+1;cursor<=end;cursor++){
      const d=date(cursor),prev=date(cursor-1);
      if(principal+interest<.00001){applyThrough(d);continue;}
      while(dueIndex<dues.length&&!dues[dueIndex].term&&paid+.00001>=dues[dueIndex].target)dueIndex++;
      let overdue;
      for(let i=dueIndex;i<dues.length&&dues[i].due<d;i++){
        const row=dues[i],extension=row.extension&&extensionFor(l,row.due,prev);
        if((extension?.until||row.due)<d){overdue={extension};break;}
      }
      const pass=l.extensions.find(e=>e.approvedOn<=d&&d>e.originalDue&&d<=e.until);
      let rate=l.rate,normal=true;
      const finalExtension=maturity!==null&&cursor>maturity?extensionFor(l,l.maturity,d):null;
      const pastFinalDue=finalPaymentPolicy(l)&&!pendingEnd&&maturity!==null&&cursor>maturity&&(!finalExtension||d>finalExtension.until);
      if(pastFinalDue){
        rate=l.rules.lateRate;normal=false;
      }else if(pass){
        rate=l.product==='bank'?0:l.rate;
        normal=l.product!=='bank';
      }else if(overdue){
        if(l.product==='regular'||overdue.extension){
          rate=l.rules.lateRate+(l.rules.lateReplaces?0:l.rate);
          normal=false;
        }else if(maturity!==null&&cursor>maturity){
          normal=false;
          if(l.rules.maturityLateMode==='review'){unknown=true;rate=0;}
          else if(l.rules.maturityLateMode==='after7'&&cursor<=maturity+7)rate=0;
          else rate=l.rules.lateRate+(l.rules.lateReplaces?0:l.rate);
        }
      }
      const free=cursor<=start+l.freeDays;
      if(free&&normal)rate=0;
      if(termInterest!==null&&cursor<=maturity){
        // The ordinary rate is already in the term charge. Only an applicable late surcharge is additional.
        rate=normal?0:Math.max(0,rate-(free?0:l.rate));
      }
      const base=termInterest===null&&normal&&l.product==='bank'?principal+capitalized:principal;
      let accrued=base*rate/7;
      if(pastFinalDue){
        // Round the accumulated charge once. Seven unchanged daily balances
        // incur exactly a week's late interest in whole Torn dollars.
        latePrincipalDays+=principal;
        const rounded=Math.round(latePrincipalDays*dailyFinalRate);
        accrued=rounded-finalLate;
        finalLate=rounded;
      }
      interest+=accrued;
      if(!normal)late+=accrued;
      if(termInterest===null&&normal&&l.product==='bank'&&!free&&(cursor-start-l.freeDays)%7===0)capitalized=interest;
      const beforePayment=nextPayment;
      applyThrough(d);
      for(let i=beforePayment;i<nextPayment;i++)paid+=sorted[i].credited;
    }
    return {principal,interest,total:principal+interest,late,finalLate,unknown,allocations,termInterest};
  }
  // Project on a copy so only confirmed payments ever reach the ledger.
  function installmentForecast(l,asof,current){
    if(!l.decliningBalance||!l.maturity||!l.installment||current.unknown)return null;
    const actual=l.payments.filter(p=>p.date<=asof);
    const extensions=l.extensions.filter(e=>e.approvedOn<=asof);
    const simulated={...l,payments:[...actual],extensions};
    const rows=scheduleRows(simulated,l.maturity);
    const finalDue=extensionFor(simulated,l.maturity,asof)?.until||l.maturity;
    if(finalDue<asof||day(finalDue)-day(l.start)>3660)return null;
    // Continue the agreed installment at each future due date, even when
    // earlier extra principal payments have satisfied cumulative minimums.
    let paidToday=actual.filter(p=>p.date===asof).reduce((sum,p)=>sum+p.credited,0);
    const predictions=new Map();
    for(const row of rows.sort((a,b)=>a.effectiveDue.localeCompare(b.effectiveDue))){
      if(row.term||row.effectiveDue<asof||row.effectiveDue>=finalDue)continue;
      let credited=l.installment;
      if(row.effectiveDue===asof){
        const applied=Math.min(paidToday,credited);
        paidToday-=applied;
        credited-=applied;
      }
      if(!credited)continue;
      const id='forecast-'+row.due;
      predictions.set(id,row.effectiveDue);
      simulated.payments.push({id,seq:simulated.payments.length,date:row.effectiveDue,credited});
    }
    const result=balance(simulated,finalDue);
    if(result.unknown)return null;
    let remaining=result.interest,payoffDate=result.total>.00001?finalDue:asof;
    for(const p of result.allocations){
      if(!predictions.has(p.id))continue;
      remaining+=p.interest;
      if(result.total<=.00001&&p.principal+p.interest>.00001)payoffDate=predictions.get(p.id);
    }
    return {remaining,payoffDate};
  }
  function expectedInterest(terms){
    if(terms.paymentBased&&terms.paymentCount>0&&terms.finalPayment!=null)
      return (terms.paymentCount-1)*terms.installment+terms.finalPayment-terms.principal;
    const fixed=terms.termInterest??fullTermInterest(terms);
    if(fixed!=null||!terms.decliningBalance||!terms.maturity)return fixed;
    const original={...terms,status:'active',installment:terms.installment||installmentAmount(terms),
      payments:[],extensions:[],rules:terms.rules||DEFAULTS};
    return installmentForecast(original,original.start,{unknown:false})?.remaining??null;
  }
  function submitPayment(s,id,input,islandCredit=0){requireRole(s);if(islandCredit){requireRole(s,['owner']);money(islandCredit,'Island collateral credit');}const l=s.loans.find(l=>l.id===id);need(l&&l.status==='active','Choose an active loan.');const cashAmount=money(input.cash??0,'Cash payment'),itemValue=money(input.itemReference??0,'Item reference total');need(cashAmount+itemValue+islandCredit>0||input.hasItems===true,'Enter a payment amount.');const hasItems=input.hasItems===true;need(!itemValue||hasItems,'Mark the trade as containing items.');const reference=text(input.reference,150);need(reference,'Enter a unique trade or receipt reference.');need(!(s.removedReferences||[]).includes(reference),'This removed receipt reference cannot be reused.');need(!islandReceiptUsed(s,reference),'This receipt was already recorded for Private Island Rent-to-Own.');need(!(s.receipts||[]).some(receipt=>receipt.reference===reference&&receipt.manualFundingReview),'This receipt overlaps manually recorded loan funding and needs staff reconciliation before it can be a repayment.');need(!s.pendingPayments.some(p=>p.reference===reference)&&!allLoanRecords(s).some(l=>l.collateralConfirmed?.reference===reference||l.fundsReceived?.reference===reference||l.tradeFlow?.completion?.reference===reference||l.payments.some(p=>p.reference===reference))&&!(s.receipts||[]).some(r=>r.reference===reference&&['collateral','loan_trade'].includes(r.status)),'This reference was already recorded.');const received=input.recipient||s.actorId;need(s.staff.some(p=>p.id===received),'Choose a team recipient.');const dt=input.date||s.testDate;need(day(dt)>=day(l.start)&&day(dt)<=day(s.testDate),'Payment date must be between loan start and the record date.');need(!l.payments.length||dt>=l.payments[l.payments.length-1].date,'Backdated payments require reconciliation; review the earlier receipt before newer ones.');const p={id:uid('PAY'),loanId:id,cash:cashAmount,hasItems,itemReference:itemValue,itemDescription:text(input.itemDescription,300),reference,recipient:received,date:dt,status:'pending',source:islandCredit?'Applied Private Island collateral':'Manual receipt entry',...(islandCredit?{islandCredit}:{})};s.pendingPayments.push(p);log(s,'Payment queued for review',p.id);return p;}
  function acceptPayment(s,id){requireRole(s);const p=s.pendingPayments.find(p=>p.id===id);need(p&&p.status==='pending','Payment is not pending.');need(!islandReceiptUsed(s,p.reference),'This receipt was already recorded for Private Island Rent-to-Own.');const l=s.loans.find(l=>l.id===p.loanId);need(l&&l.status==='active','Loan is not active.');need(!l.payments.some(x=>x.date>p.date),'A newer payment was accepted first; chronological reconciliation is required.');if(p.hasItems)need(p.itemReference>0&&text(p.valuationSource),'Value every item and record the source before accepting the whole trade.');const b=balance(l,p.date);need(!b.unknown,'Choose the maturity late-interest policy before posting a post-maturity payment.');const itemCredit=Math.floor(p.itemReference*l.rules.itemCredit),credit=p.cash+itemCredit+(p.islandCredit||0);if(p.islandCredit)requireRole(s,['owner']);need(credit>0,'This payment has no credited value.');need(credit<=Math.ceil(b.total),'Overpayment handling is not settled. Enter no more than the current payoff.');const credited=Math.min(credit,b.total);l.finalPaymentPolicyVersion=1;if(b.termInterest!=null)l.termInterest=b.termInterest;l.payments.push({id:p.id,seq:l.payments.length,credited,cash:p.cash,items:itemCredit,...(p.islandCredit?{islandCredit:p.islandCredit}:{}),date:p.date,reference:p.reference,recipient:p.recipient,reviewer:s.actorId});if(p.cash)ledger(s,'repayment','borrower:'+l.borrowerId,p.recipient,p.cash,p.reference,l.id);p.status='accepted';p.acceptedBy=s.actorId;p.itemCredit=itemCredit;for(const receipt of s.receipts||[])if(receipt.paymentId===p.id)receipt.status='credited';if(balance(l,s.testDate).total<.01){l.status='repaid';l.repaidOn=p.date;if(!l.isTest){const personRecord=person(s,l.borrowerId);personRecord.completed=(personRecord.completed||0)+1;if(l.lane==='faction'){const t=personRecord.trust||(personRecord.trust={tier:l.tier||0,progress:0,total:0});t.progress++;t.total++;const target=s.rules.faction[t.tier].promote;if(target&&t.progress>=target){t.tier=Math.min(3,t.tier+1);t.progress=0;log(s,'Faction trust promoted',l.borrowerId+' / '+s.rules.faction[t.tier].name);}}}}log(s,'Payment accepted',p.id+' / credited '+credited+'; items held separately from bank cash');}
  function extend(s,id,originalDue,until,reason){requireRole(s);const l=s.loans.find(l=>l.id===id);need(l&&l.status==='active','Choose an active loan.');if(l.product==='regular'&&until>addMonths(l.start,24))requireRole(s,['owner']);need(scheduleRows(l,addDays(s.testDate,366)).some(r=>r.due===originalDue),'Select an actual scheduled due date.');need(day(until)>day(originalDue)&&day(until)>=day(s.testDate),'New due date must be later than the original due date and not in the past.');need(text(reason),'Enter the extension reason.');l.extensions.push({id:uid('EXT'),originalDue,until,reason:text(reason,500),approvedOn:s.testDate,by:s.actorId});log(s,'Manual extension approved',l.id+' / '+originalDue+' → '+until+' / '+reason);}
  function reviewFinalPayment(s,l,p,row){
    if(!finalPaymentPolicy(l))return;
    const event=l.id+':'+row.due,prior=p.strikes.find(strike=>strike.event===event);
    const threshold=addDays(row.effectiveDue,7);
    // A later extension pauses collection. A strike already earned under
    // an earlier deadline still uses the original cutoff for reconciliation.
    const cutoff=prior?.finalDefaultOn&&row.extension?.approvedOn>=prior.finalDefaultOn?prior.finalDefaultOn:threshold;
    if(s.testDate<cutoff||balance(l,addDays(cutoff,-1)).total<.01){
      if(prior&&(prior.finalDefaultOn||l.status==='active'&&prior.reason==='Payment incomplete after its due date')){
        p.strikes=p.strikes.filter(strike=>strike!==prior);
        log(s,'Final payment strike corrected',l.id+' / '+cutoff);
        // Reconcile a restriction caused by the corrected count only.
        if(p.strikes.length<3)for(const flag of p.flags||[]){
          if(flag.cause==='strikes'&&!flag.lifted)flag.lifted={by:'system',date:s.testDate,reason:'Final payment strike corrected'};
        }
      }
      return;
    }
    if(prior?.finalDefaultOn){prior.unresolved=l.status==='active';return;}
    const strike=prior||{event,loanId:l.id,due:row.due,recorded:s.testDate};
    Object.assign(strike,{effectiveDue:row.effectiveDue,finalDefaultOn:cutoff,reason:'Final balance unpaid seven days after maturity',unresolved:l.status==='active'});
    if(!prior){p.strikes.push(strike);log(s,'Strike recorded',l.borrowerId+' / '+event);}
    if(liquidationHolders(s,l).length)log(s,'Collateral liquidation due',l.id+' / '+cutoff);
  }
  function refreshStrikes(s){
    requireRole(s);
    for(const l of s.loans.filter(l=>!l.isTest&&['active','repaid'].includes(l.status))){
      const p=person(s,l.borrowerId);
      for(const row of scheduleRows(l,s.testDate)){
        if(row.term){reviewFinalPayment(s,l,p,row);continue;}
        if(row.effectiveDue>=s.testDate)continue;
        const due=row.effectiveDue;
        const wasLate=paidThrough(l,due)+.01<row.target&&balance(l,due).total>.01;
        if(!wasLate)continue;
        const event=l.id+':'+row.due;
        let strike=p.strikes.find(x=>x.event===event);
        if(!strike){strike={event,loanId:l.id,due:row.due,effectiveDue:due,recorded:s.testDate,reason:'Payment incomplete after its due date',unresolved:false};p.strikes.push(strike);log(s,'Strike recorded',l.borrowerId+' / '+event);}
        if(!row.extension&&day(s.testDate)>day(row.due)+7){const cutoff=addDays(row.due,7);if(paidThrough(l,cutoff)<row.target)strike.unresolved=true;}
      }
      if(p.strikes.length>=3&&!p.flags.some(f=>f.cause==='strikes'&&(!f.lifted||(f.strikeCount||3)>=p.strikes.length)))p.flags.push({id:uid('FLAG'),cause:'strikes',strikeCount:p.strikes.length,reason:'Three or more payment strikes',created:s.testDate});
    }
  }
  function ban(s,id,reason){requireRole(s);need(text(reason),'Record the evidence for this flag.');const p=person(s,id);if(!p.flags.some(f=>f.cause==='ban'&&!f.lifted))p.flags.push({id:uid('FLAG'),cause:'ban',reason:text(reason,500),created:s.testDate});log(s,'Confirmed ban flag',id+' / '+reason);}
  function lift(s,id,flagId,reason){requireRole(s,['owner']);need(text(reason),'Record the owner review reason.');const f=person(s,id).flags.find(f=>f.id===flagId&&!f.lifted);need(f,'Flag is not active.');f.lifted={by:s.actorId,date:s.testDate,reason:text(reason,500)};log(s,'Owner restriction review',id+' / '+reason);}
  function packet(kind,data){return {format:'TLB-TEST',version:1,kind,id:uid('X'),created:new Date().toISOString(),data:clone(data)};}
  function encode(p){const bytes=new TextEncoder().encode(JSON.stringify(p));let s='';for(const b of bytes)s+=String.fromCharCode(b);return 'TLB1.'+btoa(s);}
  function decode(s){need(typeof s==='string'&&s.length<=500000,'Code is too large.');need(s.trim().startsWith('TLB1.'),'Paste a TLB1 test code.');let p;try{const bin=atob(s.trim().slice(5));p=JSON.parse(new TextDecoder().decode(Uint8Array.from(bin,c=>c.charCodeAt(0))));}catch{throw Error('The test code is incomplete or invalid.');}need(p.format==='TLB-TEST'&&p.version===1&&['application','response'].includes(p.kind)&&typeof p.id==='string','Unsupported test code.');return p;}
  function response(s,appId){const a=s.applications.find(a=>a.id===appId);need(a,'Choose an application.');const l=s.loans.find(l=>l.applicationId===appId);return packet('response',{borrowerId:a.borrowerId,application:clone(a),loan:l?clone(l):null,grade:grade(s,a.borrowerId),bankOnline:s.bankOnline,asof:s.testDate,rules:clone(s.rules),notice:'Manual test snapshot. Not authenticated or live.'});}
  function overview(s){const loans=s.loans.filter(l=>['active','repaid'].includes(l.status));return {cash:cash(s,'bank')+s.staff.reduce((n,p)=>n+cash(s,p.id),0),reserved:s.transfers.filter(t=>t.status==='pending').reduce((n,t)=>n+t.amount,0),principal:loans.reduce((n,l)=>n+balance(l,s.testDate).principal,0),interestReceived:loans.reduce((n,l)=>n+balance(l,s.testDate).allocations.reduce((a,p)=>a+p.interest,0),0),itemsHeld:s.loans.reduce((n,l)=>n+l.payments.reduce((v,p)=>v+p.items,0),0)};}
  function sampleApp(overrides={}){return normalizeApp({borrowerId:'9000001',name:'Demo Borrower',lane:'faction',tier:1,product:'house',factionMember:true,piRto:false,oilEligible:false,networth:600e6,evidence:'Fictional test evidence',completed:2,open:0,requested:250e6,cashCollateral:0,items:[{name:'Demo collateral',qty:1,reference:150e6,source:'Manual test reference',checked:today()}],schedule:7,installment:20e6,start:today(),maturity:addDays(today(),90),...overrides});}
  function seed(s){need(allLoanRecords(s).length+s.applications.length+s.ledger.length===0,'Use an empty draft to load the sample.');s.testDate=today();topup(s,12e9,'DEMO-OPENING');addStaff(s,{id:'9000101',name:'Demo Vault',role:'vault'});addStaff(s,{id:'9000102',name:'Demo Staff',role:'staff',parent:'9000101'});requestTransfer(s,'9000101',2e9);s.actorId='9000101';confirmTransfer(s,s.transfers[0].id,'DEMO-VAULT');requestTransfer(s,'9000102',1e9);s.actorId='9000102';confirmTransfer(s,s.transfers[1].id,'DEMO-STAFF');const a=addApplication(s,sampleApp());const l=approve(s,a.id,250e6,'Sample case',true);l.borrowerConfirmed={date:s.testDate,by:a.borrowerId,reference:'Demo agreement'};/* Historical demo snapshot, never an available live funding action. */l.status='active';l.fundedOn=s.testDate;s.fundingRequests=s.fundingRequests.filter(request=>request.id!==l.id);s.loans.push(l);ledger(s,'disbursement',s.actorId,'borrower:'+l.borrowerId,l.principal,'DEMO-LOAN',l.id);s.actorId='3542697';s.bankOnline=true;person(s,'9000001').memberProgram='faction';person(s,'9000002').memberProgram='faction';addApplication(s,sampleApp({id:uid('APP'),borrowerId:'9000002',name:'Demo Oil Rig Applicant',networth:8e9,requested:2.5e9,oilEligible:true,cashCollateral:1.1e9,items:[]}));return s;}
  return {ledger,VERSION,DAY,DEFAULTS,clone,today,day,date,addDays,uid,number,money,text,ident,need,withLoanLimits,validateRules,normalizeApp,tierFor,preapproval,collateralRequired,collateralSupport,collateralValue,quote,estimate,fullTermInterest,expectedInterest,installmentForecast,installmentPlan,installmentAmount,shiftLoanStart,newState,actor,requireRole,log,person,grade,cash,reserved,spendable,holdingsCap,addStaff,topup,requestTransfer,confirmTransfer,addApplication,approve,autoApprove,deny,fund,balance,scheduleRows,submitPayment,acceptPayment,extend,refreshStrikes,ban,lift,packet,encode,decode,response,overview,sampleApp,seed};
})();
export default TB;

