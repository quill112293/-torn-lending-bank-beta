import test from 'node:test';
import assert from 'node:assert/strict';
import TB from '../lib/engine.js';
import {quoteIsland,islandDefaults} from '../lib/islands.js';
import {manualLendingHold} from '../lib/loan-terms.js';
import {applyAction,project} from '../lib/operations.js';

const owner='3542697',staff='9000102',one='9000001',two='9000002';
const fresh=()=>TB.seed(TB.newState());
const run=(s,p,actor=owner)=>applyAction(s,actor,'islands',p);
const get=(s,id)=>project(s,id).state.islands;
const listing={op:'register',id:'123',name:'North Cove',owned:true,cost:1678000000};
const terms={op:'import',id:'123',customer:one,reference:'Original-123',price:1694780000,down:84739000,
  regular:500000000,extra:0,pledged:84739000,pledgeRef:'Loan A',start:'2026-09-08',due:'2027-03-27',
  installment:100000000,days:100,refund:50,basis:'all',original:'Private loan setoff first',confirm:true};
const grant={op:'access',staff,enabled:true,defaults:[],customers:{[one]:['payments']}};
const imported=()=>run(run(fresh(),listing),terms);
test('a refund-value correction holds new funding until an undersecured pledge is resolved',async t=>{
 const now=Date.UTC(2026,11,19,20);
 t.mock.timers.enable({apis:['Date'],now});
 const s=run(fresh(),listing),loan=s.loans[0],reference='torn-api-trade:1122';
 s.islands.inventory[0].status='assigned';
 s.islands.contracts.push({id:'123',customer:one,status:'active',nextDueAt:'2026-12-31T00:00:00.000Z',
   payments:[{kind:'extra',reference,amount:100e6,purchaseCredit:100e6,completedAt:'2026-12-01T00:00:00.000Z'}],
   terms:{price:500e6,down:50e6,regular:50e6,extra:100e6,refund:50,installment:50e6,days:50,grandfathered:false},
   pledge:{loanId:loan.id,amount:50e6}});
 const reported=run(s,{op:'openDispute',id:'123',kind:'payment',reference,evidence:'The receipt shows ten million.'},one);
 const item=reported.islands.contracts[0].disputes[0];
 const review={op:'reviewDispute',id:'123',disputeId:item.id,round:0,decision:'upheld',amount:10e6,evidence:'Reviewed the completed Torn receipt.'};
 assert.throws(()=>run(reported,review),/date and time/);
 const fixed=run(reported,{...review,resolveBy:'2026-12-21T20:00'});
 const view=get(fixed,one).contracts[0];
 assert.equal(view.balances.collateralShortfall,20e6);
 assert.equal(view.correctionResolution.due,'2026-12-21T20:00:00.000Z');
 assert.equal(view.balances.pledged,50e6);
 assert.match(manualLendingHold(fixed,{borrowerId:one},TB.today()),/island collateral shortfall/);
 assert.deepEqual(fixed.loans,reported.loans);
});

test('a missing payment dispute can only be upheld against a verified matching amount and date',()=>{
 const s=run(fresh(),listing);
 s.islands.inventory[0].status='assigned';
 s.islands.contracts.push({id:'123',customer:one,status:'active',payments:[],
   terms:{price:200e6,down:100e6,regular:50e6,extra:0,refund:50,grandfathered:false}});
 const requested=run(s,{op:'openDispute',id:'123',kind:'missing',reference:'44335',date:'2026-01-01',
   amount:50e6,evidence:'A receipt was never credited.'},one);
 const contract=requested.islands.contracts[0],item=contract.disputes[0];
 const review={op:'reviewDispute',id:'123',disputeId:item.id,decision:'upheld',round:0,receipt:'torn-api-trade:44335',evidence:'Matched in Torn.'};
 assert.throws(()=>run(requested,review),/Verify the missing payment/);
 contract.payments.push({kind:'extra',reference:review.receipt,amount:50e6,completedAt:'2026-01-01T13:30:00.000Z'});
 contract.terms.extra=50e6;
 const matched=run(requested,review);
 assert.equal(matched.islands.contracts[0].disputes[0].decisions[0].receipt,review.receipt);
 assert.equal(matched.islands.contracts[0].terms.extra,50e6);
 assert.equal(matched.islands.contracts[0].adjustments,undefined);
});
test('islands do not require migrating old bank data, change lending rules or expose private listings',()=>{
 const s=fresh(),n=run(s,listing);
 assert.equal(s.islands,undefined);
 assert.deepEqual(n.rules,s.rules);
 assert.deepEqual(n.ledger,s.ledger);
 assert.equal(get(n,staff),undefined);
 assert.deepEqual(get(n,one).inventory,[]);
 assert.deepEqual(quoteIsland(listing.cost,islandDefaults),{price:1694780000,deposit:84739000});
 const pub=run(n,{op:'listing',id:'123',status:'listed'});
 assert.deepEqual(get(pub,one).inventory,[{id:'123',name:'North Cove',price:1694780000,deposit:84739000}]);
 assert.throws(()=>run(pub,terms));
 assert.throws(()=>run(n,{...listing,id:'00123'}));
 assert.throws(()=>run(n,{...listing,id:'124',owned:false}));
});
test('original terms, payments and pledge stay locked across pricing changes',()=>{
 const s=imported(),n=run(s,{op:'settings',settings:{...islandDefaults,markup:'3.5',down:'10'}});
 assert.deepEqual(s.islands.contracts,n.islands.contracts);
 assert.equal(get(n,owner).contracts[0].terms.pledged,84739000);
 assert.equal(get(n,one).contracts[0].terms.price,1694780000);
 assert.equal(get(n,one).contracts[0].terms.pledgeRef,undefined);
 assert.equal(get(n,one).contracts[0].terms.original,undefined);
 assert.equal(get(n,two).contracts.length,0);
 assert.throws(()=>run(n,terms));
 assert.throws(()=>run(n,{op:'listing',id:'123',status:'listed'}));
 assert.throws(()=>run(n,{op:'settings',settings:{...islandDefaults,markup:-1}}));
 assert.throws(()=>applyAction(n,owner,'resetBank',{confirm:'1234'}));
});
test('a grandfathered refund records the owner’s original calculation and requires pledge reconciliation',()=>{
 const original=imported();
 const requested=run(original,{op:'requestRefund',id:'123',note:'Review original cancellation terms'},one);
 const approve={op:'approveRefund',id:'123',checked:true,amount:250e6,note:'Apply the signed loan setoff before calculating 50% of the remaining paid amount.'};
 assert.throws(()=>run(requested,approve),/recorded pledge/);
 const granted=run(requested,{...grant,customers:{[one]:['refunds']}});
 const proposed=run(granted,{op:'propose',id:'123',task:'refunds',note:'Reviewed original loan setoff.'},staff);
 assert.throws(()=>run(proposed,{...approve,legacyPledgeResolved:true},staff),/outside your permissions/);
 const approved=run(proposed,{...approve,legacyPledgeResolved:true});
 const agreement=get(approved,owner).contracts[0];
 assert.deepEqual(agreement.terms,original.islands.contracts[0].terms);
 assert.equal(agreement.refund.quote.amount,250e6);
 assert.equal(agreement.refund.status,'approved');
 assert.equal(agreement.status,'refund_pending');
 assert.equal(get(approved,one).contracts[0].refund.quote.amount,250e6);
});
test('invalid imports cannot create balances or duplicate a reference',()=>{
 const s=run(fresh(),listing);
 for(const change of [{confirm:false},{price:1},{start:'2026-02-30'},{regular:-1},{pledgeRef:''},{customer:'not-a-user'},{days:0},{extra:1.1}]){
  assert.throws(()=>run(s,{...terms,...change}));
 }
 const n=run(imported(),{...listing,id:'456'});
 assert.throws(()=>run(n,{...terms,id:'456',reference:'original-123'}));
});
test('customer access and task permissions are enforced by the server independently',()=>{
 const s=run(run(imported(),{...listing,id:'456'}),{...terms,id:'456',customer:two,reference:'second'});
 for(const actor of [staff,one])for(const p of [listing,terms,grant,{op:'settings',settings:islandDefaults},{op:'propose',task:'payments',id:'123',note:'a'}])assert.throws(()=>run(s,p,actor));
 const n=run(s,grant);
 assert.deepEqual(get(n,staff).contracts.map(c=>c.id),['123']);
 assert.equal(get(n,staff).history,undefined);
 assert.equal(get(n,staff).access,undefined);
 const all=run(n,{...grant,all:true,defaults:['agreements'],customers:{[one]:[]}});
 assert.deepEqual(get(all,staff).contracts.map(c=>c.tasks),[[],['agreements']]);
 assert.throws(()=>run(all,{op:'propose',id:'123',task:'agreements',note:'Change'},staff));
 assert.throws(()=>run(n,{op:'propose',id:'456',task:'payments',note:'Change'},staff));
 assert.throws(()=>run(s,{...grant,defaults:['approve']}));
});
test('staff recommendations are owner-reviewed once, leave money intact and respect revocation',()=>{
 const s=run(imported(),grant);
 const n=run(s,{op:'propose',id:'123',task:'payments',note:'Check amount'},staff);
 const item=n.islands.proposals[0],p={op:'review',id:item.id,status:'endorsed',note:'Evidence reviewed'};
 assert.equal(item.by,staff);
 assert.throws(()=>run(n,p,staff));
 const reviewed=run(n,p);
 assert.equal(reviewed.islands.proposals[0].reviewer,owner);
 assert.deepEqual(reviewed.ledger,s.ledger);
 assert.deepEqual(reviewed.islands.contracts,s.islands.contracts);
 assert.equal(get(reviewed,one).proposals,undefined);
 assert.throws(()=>run(reviewed,p));
 const revoked=run(n,{...grant,enabled:false});
 assert.equal(get(revoked,staff),undefined);
 assert.throws(()=>run(revoked,p));
 assert.equal(run(revoked,{...p,status:'returned'}).islands.proposals[0].status,'returned');
});
test('opening payment history reconciles by category without changing totals or duplicating receipts',()=>{
 const rows='2026-09-08 | down | 84739000 | D1\n2026-09-09 | regular | 500000000 | R2';
 const s=run(fresh(),listing);
 const n=run(s,{...terms,rows});
 assert.equal(n.islands.contracts[0].terms.regular,500000000);
 assert.equal(n.islands.contracts[0].terms.rows.length,2);
 assert.throws(()=>run(s,{...terms,rows:rows.replace('R2','d1')}));
 assert.throws(()=>run(s,{...terms,rows:rows.replace('regular','extra')}));
 assert.throws(()=>run(run(n,{...listing,id:'456'}),{...terms,id:'456',reference:'new',rows}));
});

const listed=()=>run(run(fresh(),listing),{op:'listing',id:'123',status:'listed'});
const application={op:'apply',propertyId:'123',price:1694780000,deposit:84739000,down:84739000,installment:50000000,days:50};

test('the $50M for 50 days plan reserves one island and signs a saved offer with no payment credit',()=>{
 const s=listed(),n=run(s,application,one);
 const app=get(n,one).applications[0];
 assert.equal(app.status,'approved');
 assert.equal(app.terms.financed,1610041000);
 assert.equal(app.terms.regularPayments,32);
 assert.equal(app.terms.finalPayment,10041000);
 assert.equal(app.terms.finalDays,11);
 assert.equal(app.terms.estimatedDays,1611);
 assert.deepEqual(get(n,two).inventory,[]);
 assert.deepEqual(get(n,two).applications,[]);
 assert.throws(()=>run(n,application,two),/available/);
 assert.throws(()=>run(n,{op:'listing',id:'123',status:'private'}),/reserved/);
 const sign={op:'sign',id:app.id,noticeVersion:1,acknowledge:true};
 assert.throws(()=>run(n,sign,two),/unavailable/);
 assert.throws(()=>run(n,{...sign,acknowledge:false},one),/acknowledge/);
 assert.throws(()=>run(n,{...sign,noticeVersion:0},one),/acknowledge/);
 const changed=run(n,{op:'settings',settings:{...islandDefaults,markup:5,down:10}});
 const signed=run(changed,sign,one),agreement=get(signed,one).contracts[0];
 assert.equal(agreement.terms.price,1694780000);
 assert.equal(agreement.terms.downRequired,84739000);
 assert.equal(agreement.terms.down,0);
 assert.equal(agreement.status,'awaiting_first_payment');
 assert.equal(agreement.signature.by,one);
 assert.equal(agreement.signature.notice.version,1);
 assert.equal(agreement.signature.at,signed.islands.applications[0].signedAt);
 assert.equal(get(signed,two).contracts.length,0);
 assert.equal(signed.islands.inventory[0].status,'assigned');
 assert.equal(signed.borrowers[one].piRto,n.borrowers[one].piRto);
 assert.deepEqual(signed.ledger,s.ledger);
 assert.throws(()=>run(signed,sign,one),/signing window/);
});

test('exception applications require an owner decision and signing releases competing pending applications',()=>{
 let s=run(listed(),{...application,days:90},one);
 const app=get(s,one).applications[0];
 assert.equal(app.status,'pending');
 assert.match(app.reasons.join(' '),/daily rate/i);
 assert.throws(()=>run(s,{...application,days:90},one),/open application/);
 s=run(s,{...application,days:70},two);
 s=run(s,{...grant,customers:{[one]:['agreements']}});
 const action={op:'decideApplication',id:app.id,decision:'approve',reason:'Approved an exception'};
 assert.throws(()=>run(s,action,staff),/permissions/);
 s=run(s,{op:'propose',applicationId:app.id,task:'agreements',note:'Verified the request'},staff);
 assert.equal(get(s,staff).proposals[0].applicationId,app.id);
 assert.equal(get(s,staff).applications.length,1);
 s=run(s,action);
 s=run(s,{op:'sign',id:app.id,noticeVersion:1,acknowledge:true},one);
 assert.equal(get(s,two).applications[0].status,'unavailable');
});

test('signing expiry and withdrawal free the reservation and stale quotes are rejected',()=>{
 const start=listed();
 assert.throws(()=>run(start,{...application,price:application.price-1},one),/quote/);
 const n=run(start,application,one);
 const app=get(n,one).applications[0];
 const stale=structuredClone(n);
 stale.islands.applications[0].signBy='2026-01-01T00:00:00.000Z';
 assert.equal(get(stale,one).applications[0].status,'expired');
 assert.equal(get(stale,two).inventory.length,1);
 assert.throws(()=>run(stale,{op:'sign',id:app.id,noticeVersion:1,acknowledge:true},one),/signing window/);
 assert.equal(get(run(stale,application,two),two).applications[0].status,'approved');
 const released=run(n,{op:'withdraw',id:app.id},one);
 assert.equal(get(released,two).inventory.length,1);
 assert.equal(get(released,one).applications[0].status,'withdrawn');
});

test('term and active-agreement limits route to owner approval while errors leave balances untouched',()=>{
 const s=run(run(imported(),{...listing,id:'456'}),{op:'listing',id:'456',status:'listed'});
 const p={...application,propertyId:'456',installment:10000000,days:100};
 const n=run(s,p,one);
 const app=get(n,one).applications[0];
 assert.equal(app.status,'pending');
 assert.match(app.reasons.join(' '),/term exceeds/);
 assert.match(app.reasons.join(' '),/reached the automatic approval limit/);
 assert.throws(()=>run(s,{...p,down:0},one),/whole number/);
 assert.throws(()=>run(s,{...p,installment:application.price},one),/whole number/);
 assert.deepEqual(n.islands.contracts,s.islands.contracts);
});

test('owner rental fallback matches the signed terms, records provenance and preserves grandfathered records',()=>{
 const old=imported();
 let s=run(run(old,{...listing,id:'456'}),{op:'listing',id:'456',status:'listed'});
 const zeroDown={...islandDefaults,down:0};
 s=run(s,{op:'settings',settings:zeroDown});
 s=run(s,{...application,propertyId:'456',deposit:0,down:0},two);
 const app=get(s,two).applications[0];
 s=run(s,{op:'sign',id:app.id,noticeVersion:1,acknowledge:true},two);
 s=run(s,{...grant,customers:{[two]:['payments']}});
 const report={op:'reportPayment',kind:'firstRental',id:'456',evidence:'Customer provided the rental receipt'};
 s=run(s,report,staff);
 assert.throws(()=>run(s,report,two),/already awaiting review/);
 const postedAt=get(s,two).contracts[0].signature.at.slice(0,19);
 const entry={op:'recordRentalManually',kind:'firstRental',id:'456',completedAt:postedAt,amount:50e6,days:50,
   reference:'Rental-123',checked:true,evidence:'Matched renter, property, amount and rental duration'};
 assert.throws(()=>run(s,entry,staff),/permissions/);
 assert.throws(()=>run(s,{...entry,amount:49e6}),/differs/);
 assert.throws(()=>run(s,{...entry,days:49}),/differs/);
 const active=run(s,entry),agreement=active.islands.contracts[1];
 assert.equal(agreement.payments[0].reference,'torn-owner-rental:rental-123');
 assert.equal(agreement.paymentReports[0].status,'verified');
 assert.equal(agreement.terms.regular,50e6);
 assert.equal(get(active,two).contracts[0].payments[0].evidence,undefined);
 assert.equal(get(active,two).contracts[0].paymentReports[0].evidence,undefined);
 assert.deepEqual(active.islands.contracts[0],old.islands.contracts[0]);
 assert.deepEqual(run(active,entry).islands,active.islands);
});

test('renewal grace, owner-only catch-up approval, late verification and offer expiry follow one payment period',t=>{
 const instant=Date.UTC(2026,11,19,18);
 t.mock.timers.enable({apis:['Date'],now:instant});
 let s=run(listed(),{op:'settings',settings:{...islandDefaults,down:0}});
 s=run(s,{...application,deposit:0,down:0},one);
 const app=get(s,one).applications[0];
 s=run(s,{op:'sign',id:app.id,noticeVersion:1,acknowledge:true},one);
 const proof={op:'recordRentalManually',kind:'firstRental',id:'123',completedAt:new Date(instant).toISOString().slice(0,19),
   amount:50e6,days:50,reference:'Rental-01',checked:true,evidence:'Owner confirmed Torn receipt'};
 s=run(s,proof);
 const period=s.islands.contracts[0].nextDueAt,due=Date.parse(period),day=86400000,hour=3600000;
 t.mock.timers.setTime(due+day);
 assert.equal(get(s,one).contracts[0].renewal.status,'Grace period');
 const request={op:'requestCatchUp',id:'123',period,option:'different',days:30};
 s=run(s,request,one);
 assert.throws(()=>run(s,request,one),/open request/);
 const pending=get(s,one).contracts[0].renewal.pending;
 assert.equal(pending.amount,30000000);
 t.mock.timers.setTime(due+8*day);
 assert.equal(get(s,one).contracts[0].renewal.status,'Awaiting owner review');
 const approve={op:'decideCatchUp',id:'123',period,requestId:pending.id,decision:'approved',amount:30e6,days:30,
   reason:'Approved the catch-up offer',available:true};
 assert.throws(()=>run(s,approve,staff),/permissions/);
 assert.throws(()=>run(s,approve),/later payment deadline/);
 const rejected=run(s,{...approve,decision:'declined',reason:'Need another arrangement'});
 assert.equal(get(rejected,one).contracts[0].renewal.deadline,new Date(due+14*day).toISOString());
 const extended=new Date(due+10*day).toISOString().slice(0,19);
 s=run(s,{...approve,extendUntil:extended});
 const offer=get(s,one).contracts[0].renewal.offered;
 assert.equal(offer.acceptBy,new Date(due+9*day).toISOString());
 const acceptedAt=new Date(due+8*day+hour).toISOString().slice(0,19);
 t.mock.timers.setTime(due+11*day);
 assert.equal(get(s,one).contracts[0].renewal.expiredCount,1);
 s=run(s,{op:'reportPayment',kind:'renewal',id:'123',period,acceptedAt,evidence:'Accepted Torn offer on time'},one);
 assert.equal(get(s,one).contracts[0].renewal.expiredCount,0);
 assert.equal(get(s,one).contracts[0].renewal.status,'Awaiting owner review');
 const renewalProof={...proof,kind:'renewal',period,reference:'Rental-02',completedAt:acceptedAt,amount:30e6,days:30};
 assert.throws(()=>run(s,{...renewalProof,reference:'Rental-01'}),/already credited/);
 s=run(s,renewalProof);
 const contract=s.islands.contracts[0];
 assert.equal(contract.terms.regular,80000000);
 assert.equal(contract.catchUpRequests[0].status,'accepted');
 assert.equal(contract.paymentReports[0].status,'verified');
 assert.equal(contract.nextDueAt,new Date(due+38*day+hour).toISOString());
 assert.deepEqual(run(s,renewalProof).islands,s.islands);
});

test('the second expired catch-up offer suspends requests until the owner allows one more',t=>{
 const now=Date.UTC(2026,11,19,18),hour=3600000,day=24*hour;
 t.mock.timers.enable({apis:['Date'],now});
 let s=run(listed(),{op:'settings',settings:{...islandDefaults,down:0}});
 s=run(s,{...application,deposit:0,down:0},one);
 s=run(s,{op:'sign',id:get(s,one).applications[0].id,noticeVersion:1,acknowledge:true},one);
 s=run(s,{op:'recordRentalManually',kind:'firstRental',id:'123',completedAt:new Date(now).toISOString().slice(0,19),
   amount:50e6,days:50,reference:'first',checked:true,evidence:'Owner confirmed Torn receipt'});
 const period=s.islands.contracts[0].nextDueAt,due=Date.parse(period);
 const request={op:'requestCatchUp',id:'123',period,option:'repeat'};
 for(const age of [day,3*day]){
   t.mock.timers.setTime(due+age);
   s=run(s,request,one);
   const requestId=get(s,one).contracts[0].renewal.pending.id;
   s=run(s,{op:'decideCatchUp',id:'123',period,requestId,decision:'approved',amount:50e6,
     days:50,reason:'Offer posted in Torn',available:true});
 }
 t.mock.timers.setTime(due+5*day);
 const closed=get(s,one).contracts[0].renewal;
 assert.equal(closed.expiredCount,2);
 assert.equal(closed.canRequest,false);
 assert.throws(()=>run(s,request,one),/owner review/);
 s=run(s,{op:'reopenCatchUp',id:'123',period});
 assert.equal(get(s,one).contracts[0].renewal.canRequest,true);
 assert.equal(s.islands.contracts[0].nextDueAt,period);
});

test('account-wide recovery allocation and exact payoff preserve loan holds',()=>{
 const s=fresh(),loan=s.loans[0],alt={...loan,id:'LOAN-ALT',status:'active',collateralConfirmed:{amount:150e6,piAmount:0}};
 const terms={price:200e6,regular:50e6,down:130e6,extra:0,refund:50,grandfathered:false};
 const first={id:'123',customer:one,terms:{...terms},status:'active',nextDueAt:'2027-01-01T00:00:00.000Z',recovery:{balance:60e6,since:'2026-12-01'}};
 const second={id:'456',customer:one,terms:{...terms},status:'active',recovery:{balance:40e6,since:'2026-12-02'}};
 s.loans.push(alt);
 s.islands={settings:{},contracts:[first,second],inventory:[first,second].map(c=>({id:c.id,owner,status:'assigned'})),applications:[],access:{},proposals:[],history:[]};
 assert.throws(()=>run(s,{op:'setIslandPledge',id:'123',loanId:loan.id,amount:5e6,reason:'Recovery balance is outstanding'}),/recovery balance/);
 assert.throws(()=>run(s,{op:'requestExtra',id:'123',amount:120000001},one),/exceeds/);
 const pending=run(s,{op:'requestExtra',id:'123',amount:50e6},one);
 assert.deepEqual(pending.islands.contracts[0].extraRequests[0].allocation,{purchase:0,recovery:[{id:'123',amount:30e6},{id:'456',amount:20e6}]});
 const manual=structuredClone(s);
 manual.islands.settings={recoveryPriority:'smallest'};
 const chosen=run(manual,{op:'requestExtra',id:'123',amount:50e6},one);
 assert.deepEqual(chosen.islands.contracts[0].extraRequests[0].allocation,{purchase:0,recovery:[{id:'456',amount:40e6},{id:'123',amount:10e6}]});

 for(const c of s.islands.contracts)delete c.recovery;
 const firstPledge=run(s,{op:'setIslandPledge',id:'123',loanId:loan.id,amount:25e6,reason:'Pledge approved on the borrower’s first island'});
 assert.throws(()=>run(firstPledge,{op:'setIslandPledge',id:'123',loanId:alt.id,amount:15e6,reason:'Duplicate request for the same island'}),/already secures another loan/);
 const both=run(firstPledge,{op:'setIslandPledge',id:'456',loanId:loan.id,amount:25e6,reason:'Pledge approved on the borrower’s second island'});
 assert.equal(both.loans[0].islandCollateralAmount,50e6);
 const payoff=run(both,{op:'requestExtra',id:'123',amount:20e6},one);
 const intent=payoff.islands.contracts[0].extraRequests[0];
 const paid=applyAction(payoff,owner,'islands',{op:'verifyExtraPayment',id:'123',intentId:intent.id},TB.today(),{islandPayment:{
   reference:'torn-api-trade:92000',tradeId:'92000',amount:20e6,completedAt:new Date().toISOString(),source:'Torn API trade'
 }});
 const view=get(paid,one).contracts[0];
 assert.equal(view.status,'paid_in_full');
 assert.equal(view.nextDueAt,null);
 assert.equal(view.balances.transferClear,false);
 assert.equal(view.transferAfter,first.nextDueAt);
 assert.throws(()=>run(paid,{op:'setIslandPledge',id:'123',loanId:loan.id,amount:0,reason:'Insufficient remaining collateral'}),/replacement collateral/);
 const settled=structuredClone(paid);
 settled.loans[0].status='repaid';
 const released=run(settled,{op:'setIslandPledge',id:'123',loanId:loan.id,amount:0,reason:'Loan fully repaid'});
 assert.equal(get(released,one).contracts[0].balances.transferClear,true);
});
