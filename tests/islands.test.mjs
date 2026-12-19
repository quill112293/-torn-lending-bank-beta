import test from 'node:test';
import assert from 'node:assert/strict';
import TB from '../lib/engine.js';
import {quoteIsland,islandDefaults} from '../lib/islands.js';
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
