import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFile} from 'node:fs/promises';
import {handle} from '../dist/worker.mjs';
import TB from '../lib/engine.js';
import {applyAction} from '../lib/operations.js';
import {eligibility} from '../lib/eligibility.js';
import {digest} from '../server/context.js';

const owner='3542697',borrower='9000001',token='a'.repeat(64);
const schema=(await Promise.all(['0001_bank.sql','0002_notifications.sql'].map(name=>readFile(new URL('../migrations/'+name,import.meta.url),'utf8')))).join('\n');
async function fixture(){
 const sqlite=new DatabaseSync(':memory:');sqlite.exec(schema);
 const DB={sqlite,prepare(sql){let args=[];const statement={bind(...values){args=values;return statement;},async first(){return sqlite.prepare(sql).get(...args)||null;},async all(){return {results:sqlite.prepare(sql).all(...args)};},async run(){return {meta:{changes:Number(sqlite.prepare(sql).run(...args).changes)}};}};return statement;},async batch(statements){sqlite.exec('BEGIN');try{const results=[];for(const statement of statements)results.push(await statement.run());sqlite.exec('COMMIT');return results;}catch(error){sqlite.exec('ROLLBACK');throw error;}}};
 let state=TB.newState();state.bankOnline=true;TB.person(state,borrower).memberProgram='faction';
 state=applyAction(state,borrower,'apply',{...TB.sampleApp({borrowerId:borrower,tier:0,requested:100e6,cashCollateral:100e6,items:[]}),acceptPreapproval:true},TB.today(),{networth:1e9,factionMember:true,checkedAt:new Date().toISOString()});
 state.lastDueReview=TB.today();
 sqlite.prepare('INSERT INTO bank_state(id,data,revision) VALUES(?,?,?)').run('main',JSON.stringify(state),state.revision);
 sqlite.prepare('INSERT INTO identities(id,torn_id,name,profile,verified_at) VALUES(?,?,?,?,?)').run('torn:'+owner,owner,'Owner','{}',new Date().toISOString());
 sqlite.prepare('INSERT INTO sessions(token_hash,torn_id,expires_at) VALUES(?,?,0)').run(await digest(token),owner);
 return {DB,ASSETS:{fetch:async()=>new Response('page')}};
}
async function call(env,path,body,session=token){
 const request=new Request('https://bank.example/api/'+path,{method:body===undefined?'GET':'POST',headers:{origin:'https://www.torn.com',authorization:'Bearer '+session,...(body===undefined?{}:{'content-type':'application/json','x-tlb-action':'1'})},...(body===undefined?{}:{body:JSON.stringify(body)})});
 const response=await handle(request,env);return {status:response.status,data:await response.json()};
}
const persisted=env=>JSON.parse(env.DB.sqlite.prepare('SELECT data FROM bank_state WHERE id=?').get('main').data);

for(const postingOrder of ['renewal first','extra payment first']){
 test('an early renewal and a later extra payment each post once with '+postingOrder,async t=>{
  const day=86400000,firstAt=Date.UTC(2026,10,1,15),dueAt=firstAt+50*day;
  const renewalAt=dueAt-2*day,extraAt=dueAt-day;
  t.mock.timers.enable({apis:['Date'],now:renewalAt});
  const env=await fixture(),key='MockOwnerKey0001',id='248';
  const period=new Date(dueAt).toISOString();
  const state=applyAction(persisted(env),owner,'islands',{op:'register',id,name:'Seaside',cost:500e6,owned:true});
  state.islands.inventory[0].status='assigned';
  state.islands.contracts.push({id,customer:borrower,status:'active',nextDueAt:period,
   signature:{by:borrower,at:new Date(firstAt-day).toISOString()},
   terms:{grandfathered:false,price:505e6,down:30e6,regular:50e6,extra:0,refund:50,installment:50e6,days:50,reference:'test-agreement'},
   payments:[{kind:'firstRental',amount:50e6,days:50,reference:'torn-owner-rental:first',completedAt:new Date(firstAt).toISOString()}]});
  env.DB.sqlite.prepare('UPDATE bank_state SET data=? WHERE id=?').run(JSON.stringify(state),'main');
  const submit=(payload,requestId,revision=persisted(env).revision)=>call(env,'bank',{action:'islands',payload:{id,...payload},requestId,revision});
  const contract=()=>persisted(env).islands.contracts[0];
  const renewal={op:'verifyInitialPayment',kind:'renewal',period,key};
  let tradeDescription,logRequests=0;
  t.mock.method(globalThis,'fetch',async(url,options)=>{
   assert.equal(options.headers.Authorization,'ApiKey '+key);
   if(url.pathname==='/v2/user/basic')return Response.json({profile:{id:Number(owner)}});
   if(url.pathname==='/v2/user/log'){
    logRequests++;
    const log={id:'early-extension',timestamp:renewalAt/1000,details:{id:5943},
     data:{property_id:Number(id),user_id:Number(borrower),rent:50e6,days:50}};
    const from=Number(url.searchParams.get('from'));
    return Response.json({log:log.timestamp>=from?[log]:[],_metadata:{}});
   }
   assert.equal(url.pathname,'/v2/user/94001/trade');
   return Response.json({trade:{id:94001,description:tradeDescription,completed_at:extraAt/1000,
    user:{id:Number(owner)},trader:{id:Number(borrower)},
    items:[{type:'Money',user_id:Number(borrower),details:{amount:20e6}}]}});
  });
  async function verifyRenewal(){
   const revision=persisted(env).revision;
   const posted=await submit(renewal,'renewal');
   assert.equal(posted.status,200,posted.data.error);
   const saved=contract(),checks=logRequests;
   assert.equal(saved.terms.regular,100e6);
   assert.equal(Date.parse(saved.nextDueAt),dueAt+50*day);
   assert.equal((await submit(renewal,'renewal',revision)).status,200);
   assert.equal((await submit(renewal,'fresh-renewal-retry')).status,200);
   assert.equal(logRequests,checks);
   assert.deepEqual(contract(),saved);
  }
  async function verifyExtra(){
   t.mock.timers.setTime(extraAt);
   const before=contract();
   const prepared=await submit({op:'requestExtra',amount:20e6},'prepare-extra');
   assert.equal(prepared.status,200,prepared.data.error);
   tradeDescription=contract().extraRequests[0].id;
   const posted=await submit({op:'verifyExtraPayment',intentId:tradeDescription,tradeId:'94001',key},'extra');
   assert.equal(posted.status,200,posted.data.error);
   assert.equal(contract().nextDueAt,before.nextDueAt);
  }
  if(postingOrder==='renewal first'){
   await verifyRenewal();
   await verifyExtra();
  }else{
   await verifyExtra();
   await verifyRenewal();
  }
  const saved=contract();
  assert.equal((await submit({...renewal,period:saved.nextDueAt},'reuse-next-period')).status,400);
  assert.deepEqual(contract(),saved);
  assert.equal(saved.terms.extra,20e6);
  assert.equal(saved.terms.regular,100e6);
  assert.equal(saved.terms.price-saved.terms.down-saved.terms.regular-saved.terms.extra,355e6);
  assert.equal(Date.parse(saved.nextDueAt),dueAt+50*day);
  assert.equal(saved.payments.filter(item=>item.reference==='torn-owner-rental:early-extension').length,1);
  assert.equal(saved.payments.filter(item=>item.reference==='torn-api-trade:94001').length,1);
 });
}

test('the Worker corrects a $100M credit to $10M once, restores $90M due, and protects the reopened agreement',async t=>{
 const now=Date.UTC(2026,11,19,20),stamp=new Date(now).toISOString(),customerSession='b'.repeat(64);
 t.mock.timers.enable({apis:['Date'],now});
 const env=await fixture(),sqlite=env.DB.sqlite;
 sqlite.prepare('INSERT INTO allowed_members(torn_id,created_at,created_by) VALUES(?,?,?)').run(borrower,stamp,owner);
 sqlite.prepare('INSERT INTO identities(id,torn_id,name,profile,verified_at) VALUES(?,?,?,?,?)').run('torn:'+borrower,borrower,'Customer','{}',stamp);
 sqlite.prepare('INSERT INTO sessions(token_hash,torn_id,expires_at) VALUES(?,?,0)').run(await digest(customerSession),borrower);
 const state=applyAction(persisted(env),owner,'islands',{op:'register',id:'248',name:'Seaside',cost:200e6,owned:true});
 state.islands.inventory[0].status='assigned';
 const reference='torn-api-trade:91500',transferAfter='2026-12-01T00:00:00.000Z';
 const payment={reference,kind:'extra',amount:100e6,purchaseCredit:100e6,newRefundable:50e6,completedAt:'2026-11-29T00:00:00.000Z'};
 state.islands.contracts.push({id:'248',customer:borrower,status:'paid_in_full',transferAfter,signature:{by:borrower,at:'2026-10-01T00:00:00.000Z'},
  payments:[payment],terms:{grandfathered:false,reference:'agreement-248',price:200e6,down:50e6,regular:50e6,extra:100e6,
    refund:50,installment:50e6,days:50,policy:{graceHours:24,appeals:1}}});
 sqlite.prepare('UPDATE bank_state SET data=? WHERE id=?').run(JSON.stringify(state),'main');
 const act=(payload,requestId,session=token,revision=persisted(env).revision)=>call(env,'bank',{action:'islands',payload:{id:'248',...payload},requestId,revision},session);
 const open={op:'openDispute',kind:'payment',reference,evidence:'The receipt shows a $10M extra payment.'};
 const opened=await act(open,'dispute-open',customerSession);
 assert.equal(opened.status,200,opened.data.error);
 const reviewCase=opened.data.state.islands.contracts[0].disputes[0];
 assert.equal(opened.data.state.islands.contracts[0].protectedAmount,100e6);
 const duplicate=await act(open,'dispute-open-again',customerSession);
 assert.equal(duplicate.status,400);
 const handover=await act({op:'verifyHandover'},'dispute-handover');
 assert.equal(handover.status,400);
 assert.match(handover.data.error,/open payment dispute/);
 const review={op:'reviewDispute',disputeId:reviewCase.id,round:0,decision:'upheld',amount:10e6,evidence:'The completed Torn receipt confirmed $10M.'};
 const denied=await act(review,'dispute-borrower-cannot-review',customerSession);
 assert.equal(denied.status,400);
 const before=persisted(env);
 const result=await act(review,'dispute-correct');
 assert.equal(result.status,200,result.data.error);
 const after=persisted(env),agreement=after.islands.contracts[0];
 assert.equal(after.revision,before.revision+1);
 assert.equal(agreement.status,'active');
 assert.equal(agreement.nextDueAt,transferAfter);
 assert.equal(agreement.terms.extra,10e6);
 assert.equal(result.data.state.islands.contracts[0].balances.purchase,90e6);
 assert.equal(result.data.state.islands.contracts[0].balances.refundable,30e6);
 assert.deepEqual(agreement.payments,[payment]);
 assert.equal(agreement.adjustments.length,1);
 assert.equal(agreement.adjustments[0].purchaseAfter,90e6);
 assert.equal(agreement.disputes[0].protectedUntil,'2026-12-20T20:00:00.000Z');
 assert.deepEqual(after.ledger,before.ledger);
 assert.equal(after.islands.history.filter(entry=>entry.op==='reviewDispute').length,1);
 for(const [requestId,revision,status] of [
  ['dispute-correct',before.revision,200],['dispute-stale',before.revision,409],['dispute-new-retry',after.revision,200]
 ]){
  assert.equal((await act(review,requestId,token,revision)).status,status);
  assert.deepEqual(persisted(env),after);
 }
 const noChange=await act({op:'appealDispute',disputeId:reviewCase.id,evidence:open.evidence},'dispute-appeal-duplicate',customerSession);
 assert.equal(noChange.status,400);
 const appeal=await act({op:'appealDispute',disputeId:reviewCase.id,evidence:'Additional reference from Torn support'},'dispute-appeal',customerSession);
 assert.equal(appeal.status,200,appeal.data.error);
 assert.equal((await act(review,'dispute-old-round')).status,400);
 const dismissed=await act({...review,round:1,decision:'dismissed',evidence:'The additional reference did not change the verified amount.'},'dispute-appeal-decision');
 assert.equal(dismissed.status,200,dismissed.data.error);
 assert.equal(dismissed.data.state.islands.contracts[0].balances.purchase,90e6);
 assert.equal(dismissed.data.state.islands.contracts[0].protectedAmount,90e6);
 const secondAppeal=await act({op:'appealDispute',disputeId:reviewCase.id,evidence:'Third reference'},'dispute-second-appeal',customerSession);
 assert.equal(secondAppeal.status,400);
 assert.equal((await act(open,'dispute-new-case-after-decision',customerSession)).status,400);
});

test('the Worker verifies the approved refund customer and amount and records a canonical Torn receipt once',async t=>{
 const now=Date.UTC(2026,11,19,20),stamp=new Date(now).toISOString();
 t.mock.timers.enable({apis:['Date'],now});
 const env=await fixture(),sqlite=env.DB.sqlite,customerSession='b'.repeat(64),key='MockOwnerKey0001';
 sqlite.prepare('INSERT INTO allowed_members(torn_id,created_at,created_by) VALUES(?,?,?)').run(borrower,stamp,owner);
 sqlite.prepare('INSERT INTO identities(id,torn_id,name,profile,verified_at) VALUES(?,?,?,?,?)').run('torn:'+borrower,borrower,'Customer','{}',stamp);
 sqlite.prepare('INSERT INTO sessions(token_hash,torn_id,expires_at) VALUES(?,?,0)').run(await digest(customerSession),borrower);
 const signedState=applyAction(persisted(env),owner,'islands',{op:'register',id:'248',name:'Seaside',cost:1678e6,owned:true});
 signedState.islands.inventory[0].status='assigned';
 signedState.islands.contracts.push({id:'248',customer:borrower,status:'active',nextDueAt:'2026-12-01T00:00:00.000Z',
  signature:{by:borrower,at:'2026-10-01T00:00:00.000Z'},recovery:{balance:65e6},
  terms:{grandfathered:false,reference:'original-248',price:1694780000,down:130e6,regular:50e6,extra:35e6,refund:50,installment:50e6,days:50}});
 sqlite.prepare('UPDATE bank_state SET data=? WHERE id=?').run(JSON.stringify(signedState),'main');
 const act=(payload,requestId,session=token,revision=persisted(env).revision)=>call(env,'bank',{action:'islands',payload:{id:'248',...payload},requestId,revision},session);
 const requested=await act({op:'requestRefund',note:'Cancel the agreement and review the refund'},'refund-request',customerSession);
 assert.equal(requested.status,200,requested.data.error);
 assert.deepEqual(requested.data.state.islands.contracts[0].refundQuote,{legacy:false,pledged:0,blockers:[],gross:82.5e6,recovery:65e6,amount:17.5e6});
 const approval={op:'approveRefund',amount:17.5e6,note:'Reviewed all Torn payments and the expired rental',checked:true};
 assert.equal((await act(approval,'refund-borrower-cannot-approve',customerSession)).status,400);
 const badQuote=await act({...approval,amount:82.5e6},'refund-invalid-quote');
 assert.equal(badQuote.status,400);
 assert.match(badQuote.data.error,/amount changed/);
 const approved=await act(approval,'refund-approve');
 assert.equal(approved.status,200,approved.data.error);
 const refund=approved.data.state.islands.contracts[0].refund;
 assert.equal(refund.status,'approved');
 assert.equal(approved.data.state.islands.contracts[0].recovery.balance,0);
 const lateRental=await act({op:'recordRentalManually',kind:'firstRental'},'refund-payment-locked');
 assert.equal(lateRental.status,400);
 assert.match(lateRental.data.error,/closed to new payments/);
 const verify={op:'verifyRefund',refundId:refund.id,tradeId:'80001',key};
 let counterparty=borrower,amount=17.5e6,reads=0;
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  assert.equal(options.headers.Authorization,'ApiKey '+key);
  if(url.pathname==='/v2/user/basic')return Response.json({profile:{id:Number(owner)}});
  assert.ok(['/v2/user/80001/trade','/v2/user/81001/trade','/v2/user/81002/trade'].includes(url.pathname));
  reads++;
  return Response.json({trade:{id:url.pathname==='/v2/user/81002/trade'?81002:81001,
    description:refund.id,completed_at:now/1000,user:{id:Number(counterparty)},trader:{id:Number(owner)},
    items:[{type:'Money',user_id:Number(owner),details:{amount}}]}});
 });
 const synced=await call(env,'trades',{key,tradeId:'80001'});
 assert.equal(synced.status,200,synced.data.error);
 assert.match(synced.data.results[0].result,/Private Islands agreement/);
 const held=await act({op:'holdRefund',note:'Please check how recovery was deducted'},'refund-hold',customerSession);
 assert.equal(held.status,200,held.data.error);
 const paused=await act(verify,'refund-held');
 assert.equal(paused.status,400);
 assert.match(paused.data.error,/hold first/);
 assert.equal(reads,1);
 const resumed=await act({op:'resumeRefund',note:'Reconciled signed terms and explained the single deduction'},'refund-resume');
 assert.equal(resumed.status,200,resumed.data.error);
 const before=persisted(env);
 counterparty='9000022';
 const wrongCustomer=await act(verify,'refund-wrong-customer');
 assert.equal(wrongCustomer.status,400);
 assert.match(wrongCustomer.data.error,/approved customer/);
 assert.deepEqual(persisted(env),before);
 counterparty=borrower;
 amount=17e6;
 const wrongAmount=await act(verify,'refund-wrong-amount');
 assert.equal(wrongAmount.status,400);
 assert.match(wrongAmount.data.error,/exact approved refund amount/);
 assert.deepEqual(persisted(env),before);
 amount=17.5e6;
 const paid=await act(verify,'refund-pay');
 assert.equal(paid.status,200,paid.data.error);
 const after=persisted(env),finished=after.islands.contracts[0];
 assert.equal(after.revision,before.revision+1);
 assert.equal(finished.status,'cancelled');
 assert.equal(finished.refund.status,'paid');
 assert.equal(finished.refund.receipt.reference,'torn-api-trade:81001');
 assert.equal(finished.refund.receipt.amount,17.5e6);
 assert.equal(after.islands.history.filter(entry=>entry.op==='verifyRefund').length,1);
 assert.deepEqual(after.ledger,before.ledger);
 const fresh=await act({...verify,tradeId:'81001'},'refund-retry-alias');
 assert.equal(fresh.status,200,fresh.data.error);
 const same=await act(verify,'refund-pay',token,before.revision);
 assert.equal(same.status,200,same.data.error);
 assert.equal(reads,4);
 const other=await act({...verify,tradeId:'81002'},'refund-retry-other');
 assert.equal(other.status,400);
 assert.match(other.data.error,/different verified Torn receipt/);
 assert.deepEqual(persisted(env),after);
 const receipt=await call(env,'bank',undefined,customerSession);
 assert.equal(receipt.data.state.islands.contracts[0].refund.receipt.reference,'torn-api-trade:81001');
});

test('the Worker verifies the exact island and its new owner, then closes the agreement once',async t=>{
 const now=Date.UTC(2026,11,19,20);
 t.mock.timers.enable({apis:['Date'],now});
 const env=await fixture(),sqlite=env.DB.sqlite,customerSession='b'.repeat(64);
 const stamp=new Date(now).toISOString(),key='MockOwnerKey0001';
 sqlite.prepare('INSERT INTO allowed_members(torn_id,created_at,created_by) VALUES(?,?,?)').run(borrower,stamp,owner);
 sqlite.prepare('INSERT INTO identities(id,torn_id,name,profile,verified_at) VALUES(?,?,?,?,?)').run('torn:'+borrower,borrower,'Customer','{}',stamp);
 sqlite.prepare('INSERT INTO sessions(token_hash,torn_id,expires_at) VALUES(?,?,0)').run(await digest(customerSession),borrower);
 const act=(payload,requestId,session=token,revision=persisted(env).revision)=>call(env,'bank',{action:'islands',payload,requestId,revision},session);
 for(const [payload,requestId,session] of [
  [{op:'register',id:'248',name:'Seaside',owned:true,cost:200e6},'handover-register',token],
  [{op:'listing',id:'248',status:'listed'},'handover-list',token],
  [{op:'apply',propertyId:'248',price:202e6,deposit:10.1e6,down:100e6,installment:50e6,days:50},'handover-apply',customerSession]
 ]){
  const result=await act(payload,requestId,session);
  assert.equal(result.status,200,result.data.error);
 }
 const application=persisted(env).islands.applications[0];
 const signed=await act({op:'sign',id:application.id,noticeVersion:1,acknowledge:true},'handover-sign',customerSession);
 assert.equal(signed.status,200,signed.data.error);
 let property={id:248,owner:{id:Number(borrower)},used_by:[]},lookups=0;
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  assert.equal(options.headers.Authorization,'ApiKey '+key);
  if(url.pathname==='/v2/user/basic')return Response.json({profile:{id:Number(owner)}});
  if(url.pathname==='/v2/property/248/property'){
   lookups++;
   assert.equal(url.searchParams.get('timestamp'),String(Date.now()));
   return Response.json({property});
  }
  const payoff=url.pathname==='/v2/user/92002/trade';
  assert.ok(payoff||url.pathname==='/v2/user/92001/trade');
  const description=payoff?persisted(env).islands.contracts[0].extraRequests[0].id:application.id;
  return Response.json({trade:{id:payoff?92002:92001,description,completed_at:now/1000,user:{id:Number(owner)},
    trader:{id:Number(borrower)},items:[{type:'Money',user_id:Number(borrower),details:{amount:payoff?52e6:100e6}}]}});
 });
 const down=await act({op:'verifyInitialPayment',id:'248',kind:'down',tradeId:'92001',key},'handover-down');
 assert.equal(down.status,200,down.data.error);
 const rental=await act({op:'recordRentalManually',id:'248',kind:'firstRental',completedAt:stamp.slice(0,19),
  amount:50e6,days:50,reference:'handover-rental',checked:true,evidence:'Verified Torn rental'},'handover-rental');
 assert.equal(rental.status,200,rental.data.error);
 const extra=await act({op:'requestExtra',id:'248',amount:52e6},'handover-payoff-request',customerSession);
 assert.equal(extra.status,200,extra.data.error);
 const payoff=await act({op:'verifyExtraPayment',id:'248',tradeId:'92002',key,
  intentId:extra.data.state.islands.contracts[0].extraRequests[0].id},'handover-payoff');
 assert.equal(payoff.status,200,payoff.data.error);
 const before=persisted(env),contract=before.islands.contracts[0];
 assert.equal(contract.status,'paid_in_full');
 const verify={op:'verifyHandover',id:'248',key};
 const activeRental=await act(verify,'handover-early');
 assert.equal(activeRental.status,400);
 assert.match(activeRental.data.error,/rental ends/);
 const denied=await act(verify,'handover-borrower',customerSession);
 assert.equal(denied.status,400);
 assert.match(denied.data.error,/only the island owner/i);
 assert.equal(lookups,0);
 t.mock.timers.setTime(Date.parse(contract.transferAfter)+1000);
 for(const [tornProperty,expectedError,requestId] of [
  [{id:249,owner:{id:Number(borrower)}},/different island/,'wrong-island'],
  [{id:248,owner:{id:Number(owner)},used_by:[{id:Number(borrower)}]},/customer as the island owner/,'wrong-owner'],
  [{id:248,owner:{id:Number(borrower)},rented_by:{id:42}},/active rental/,'still-rented']
 ]){
  property=tornProperty;
  // Client-supplied ownership fields cannot substitute for the Torn response.
  const rejected=await act({...verify,verifiedHandover:{propertyId:'248',customer:borrower}},requestId);
  assert.equal(rejected.status,400);
  assert.match(rejected.data.error,expectedError);
  assert.deepEqual(persisted(env),before);
 }
 property={id:248,owner:{id:Number(borrower)},used_by:[]};
 const closed=await act(verify,'finish-handover');
 assert.equal(closed.status,200,closed.data.error);
 const after=persisted(env),finished=after.islands.contracts[0];
 assert.equal(after.revision,before.revision+1);
 assert.equal(finished.status,'transferred');
 assert.deepEqual(finished.handover,{propertyId:'248',customer:borrower,source:'Torn property lookup',by:owner,at:new Date().toISOString()});
 assert.equal(after.islands.inventory[0].status,'transferred');
 assert.equal(after.islands.history.filter(entry=>entry.op==='verifyHandover').length,1);
 assert.deepEqual(finished.payments,contract.payments);
 assert.deepEqual(after.ledger,before.ledger);
 for(const [requestId,revision,status] of [
  ['finish-handover',before.revision,200],['retry-handover-stale',before.revision,409],['retry-handover',after.revision,200]
 ]){
  const retry=await act(verify,requestId,token,revision);
  assert.equal(retry.status,status,retry.data.error);
  assert.deepEqual(persisted(env),after);
 }
 assert.equal(lookups,4);
 const relist=await act({op:'listing',id:'248',status:'listed'},'handover-relist');
 assert.equal(relist.status,400);
 const receipt=await call(env,'bank',undefined,customerSession);
 assert.equal(receipt.status,200,receipt.data.error);
 assert.deepEqual(receipt.data.state.islands.contracts[0].handover,finished.handover);
 assert.deepEqual(receipt.data.state.islands.inventory,[]);
});

test('authenticated old clients cannot activate or accept collateral through standalone endpoints',async()=>{
 const env=await fixture(),before=persisted(env),id=before.fundingRequests[0].id;
 const oldCollateral=await call(env,'collateral-check',{loanId:id,key:'never-used000000',tradeId:'1',checked:true});
 assert.equal(oldCollateral.status,410);assert.match(oldCollateral.data.error,/trade-page menu/);
 for(const action of ['fund','confirmTerms','piCollateral']){
  const result=await call(env,'bank',{action,payload:{id,checked:true,reference:'old-manual-action'},revision:before.revision,requestId:'legacy-'+action});
  assert.equal(result.status,400,action);assert.match(result.data.error,/strict trade-page menu/);
 }
 assert.deepEqual(persisted(env),before);assert.deepEqual(persisted(env).loans,[]);
});

test('loading legacy approved records moves them into Applications without losing trade progress on save',async()=>{
 const env=await fixture(),state=persisted(env),request=state.fundingRequests[0];
 request.tradeFlow={stage:'collateral_reviewed',staffId:owner,apiTradeId:'88001',nativeTradeId:'11687899',reservedBy:null};
 state.loans=state.fundingRequests;delete state.fundingRequests;
 env.DB.sqlite.prepare('UPDATE bank_state SET data=? WHERE id=?').run(JSON.stringify(state),'main');
 const viewed=await call(env,'bank');assert.equal(viewed.status,200);
 assert.deepEqual(viewed.data.state.loans,[]);assert.equal(viewed.data.state.fundingRequests[0].id,request.id);
 assert.deepEqual(viewed.data.state.fundingRequests[0].tradeFlow,request.tradeFlow);
 const saved=await call(env,'bank',{action:'applicationNote',payload:{id:request.applicationId,note:'Reviewed existing application'},revision:state.revision,requestId:'save-migrated-application'});
 assert.equal(saved.status,200,saved.data.error);
 const after=persisted(env);assert.deepEqual(after.loans,[]);assert.deepEqual(after.fundingRequests[0],request);assert.equal(after.revision,state.revision+1);
 const stale=await call(env,'bank',{action:'applicationNote',payload:{id:request.applicationId,note:'stale'},revision:state.revision,requestId:'stale-application-write'});
 assert.equal(stale.status,409);assert.deepEqual(persisted(env),after);
});

test('the Worker credits the first and second $50M rentals once and advances the renewal date once',async t=>{
 const env=await fixture();
 const sqlite=env.DB.sqlite,session='b'.repeat(64),stamp=new Date().toISOString();
 sqlite.prepare('INSERT INTO allowed_members(torn_id,created_at,created_by) VALUES(?,?,?)').run(borrower,stamp,owner);
 sqlite.prepare('INSERT INTO identities(id,torn_id,name,profile,verified_at) VALUES(?,?,?,?,?)').run('torn:'+borrower,borrower,'Customer','{}',stamp);
 sqlite.prepare('INSERT INTO sessions(token_hash,torn_id,expires_at) VALUES(?,?,0)').run(await digest(session),borrower);
 const change=(payload,revision,requestId,as=token)=>call(env,'bank',{action:'islands',payload,revision,requestId},as);
 const register=await change({op:'register',id:'248',name:'Seaside',cost:1678000000,owned:true},persisted(env).revision,'pi-register');
 assert.equal(register.status,200,register.data.error);
 const list=await change({op:'listing',id:'248',status:'listed'},register.data.state.revision,'pi-list');
 assert.equal(list.status,200,list.data.error);
 const asCustomer=await call(env,'bank',undefined,session);
 assert.equal(asCustomer.status,200,asCustomer.data.error);
 const property=asCustomer.data.state.islands.inventory[0];
 const applied=await change({
  op:'apply',propertyId:property.id,price:property.price,deposit:property.deposit,down:property.deposit,installment:50000000,days:50
 },list.data.state.revision,'pi-apply',session);
 assert.equal(applied.status,200,applied.data.error);
 const app=applied.data.state.islands.applications[0];
 assert.equal(app.status,'approved');
 const sign={op:'sign',id:app.id,noticeVersion:1,acknowledge:true};
 const stale=await change(sign,list.data.state.revision,'pi-sign-stale',session);
 assert.equal(stale.status,409);
 const signed=await change(sign,applied.data.state.revision,'pi-sign',session);
 assert.equal(signed.status,200,signed.data.error);
 const repeat=await change(sign,applied.data.state.revision,'pi-sign',session);
 assert.equal(repeat.status,200,repeat.data.error);
 const final=persisted(env);
 assert.equal(final.islands.contracts.length,1);
 assert.equal(final.islands.contracts[0].signature.by,borrower);
 assert.equal(final.islands.contracts[0].terms.down,0);
 assert.deepEqual(final.ledger,[]);
 const key='MockOwnerKey0001';
 const postedAt=Math.floor(Date.now()/1000);
 const trade={id:87001, description:app.id, completed_at:postedAt, user:{id:Number(owner)}, trader:{id:Number(borrower)},
   items:[{type:'Money',details:{amount:84739000},user_id:Number(borrower)}]};
 const log={id:'rental-receipt-01',timestamp:postedAt,details:{id:5937},data:{property_id:248,user_id:Number(borrower),rent:50000000,days:50}};
 let wrongAmount=true,wrongRental=true,calls=0,renewalLogs=null;
 t.mock.method(globalThis,'fetch',async(url,options)=>{
   calls++;
   assert.equal(url.hostname,'api.torn.com');
   assert.equal(options.headers.Authorization,'ApiKey '+key);
   if(url.pathname==='/v2/user/basic')return Response.json({profile:{id:Number(owner)}});
   // Both the native page ID and completed ID are resolved by Torn to the same canonical receipt.
   if(['/v2/user/80001/trade','/v2/user/87001/trade'].includes(url.pathname)){
     const item=trade.items[0];
     return Response.json({trade:{...trade,items:[{...item,details:{amount:wrongAmount?1:item.details.amount}}]}});
   }
   assert.equal(url.pathname,'/v2/user/log');
   assert.equal(url.searchParams.get('log'),renewalLogs?'5937,5943':'5937');
   return Response.json({log:renewalLogs??[{...log,data:{...log.data,days:wrongRental?49:50}}],_metadata:{}});
 });
 const down={op:'verifyInitialPayment',id:property.id,kind:'down',tradeId:'80001',key};
 const rental={op:'verifyInitialPayment',id:property.id,kind:'firstRental',key};
 const forged=await change({...rental,proof:log},final.revision,'pi-forged',session);
 assert.equal(forged.status,400);
 assert.equal(calls,0);
 const early=await change(rental,final.revision,'pi-rental-too-soon');
 assert.equal(early.status,400);assert.match(early.data.error,/down payment first/);
 const badDown=await change(down,final.revision,'pi-wrong-down');
 assert.equal(badDown.status,400);assert.match(badDown.data.error,/exact down payment/);
 wrongAmount=false;
 const report=await change({op:'reportPayment',id:property.id,kind:'down',evidence:'Torn trade 80001'},
   final.revision,'pi-reported',session);
 assert.equal(report.status,200,report.data.error);
 assert.equal(persisted(env).islands.contracts[0].terms.down,0);
 const paid=await change(down,report.data.state.revision,'pi-down');
 assert.equal(paid.status,200,paid.data.error);
 assert.equal(paid.data.state.islands.contracts[0].payments[0].reference,'torn-api-trade:87001');
 assert.equal(paid.data.state.islands.contracts[0].paymentReports[0].status,'verified');
 assert.equal(paid.data.state.borrowers[borrower].piRtoVerifiedAt,undefined);
 const staleDown=await change({...down,tradeId:'87001'},report.data.state.revision,'pi-stale-down-alias');
 assert.equal(staleDown.status,409);
 const alias=await change({...down,tradeId:'87001'},paid.data.state.revision,'pi-down-alias');
 assert.equal(alias.status,200,alias.data.error);
 assert.equal(alias.data.state.islands.contracts[0].payments.length,1);
 const mismatch=await change(rental,alias.data.state.revision,'pi-not-50-days');
 assert.equal(mismatch.status,400);assert.match(mismatch.data.error,/No rental log matched/);
 assert.equal(persisted(env).islands.contracts[0].terms.regular,0);
 wrongRental=false;
 const rented=await change(rental,alias.data.state.revision,'pi-first-rental');
 assert.equal(rented.status,200,rented.data.error);
 const checks=calls;
 const retry=await change(rental,rented.data.state.revision,'pi-first-rental-duplicate');
 assert.equal(retry.status,200,retry.data.error);
 assert.equal(calls,checks);
 const persistedState=persisted(env),verified=persistedState.islands.contracts[0];
 assert.deepEqual(verified.payments.map(payment=>payment.amount),[84739000,50000000]);
 assert.equal(verified.terms.price-verified.terms.down-verified.terms.regular,1560041000);
 assert.equal(verified.status,'active');
 assert.equal(Date.parse(verified.nextDueAt)-Date.parse(verified.startedAt),50*86400000);
 assert.equal(eligibility(persistedState,borrower,'external').assignedTier,4);
 assert.deepEqual(persistedState.ledger,[]);
 assert.ok(!JSON.stringify(persistedState).includes(key));
 const loanSync=await call(env,'trades',{key,tradeId:'87001'});
 assert.equal(loanSync.status,200,loanSync.data.error);
 assert.match(loanSync.data.results[0].result,/already credited to private island/i);
 assert.deepEqual(persisted(env).pendingPayments,[]);
 // An early 5943 extension starts at the existing lease end.
 const firstDue=verified.nextDueAt, accepted=Date.parse(firstDue)-2*86400000;
 t.mock.timers.enable({apis:['Date'],now:accepted+1000});
 const verifyRenewal={...rental,kind:'renewal',period:firstDue};
 const before=structuredClone(persisted(env));
 renewalLogs=[log];
 const reused=await change(verifyRenewal,before.revision,'pi-reuse-first-rental');
 assert.equal(reused.status,400);assert.match(reused.data.error,/No rental log matched/);
 assert.deepEqual(persisted(env),before);
 // Also reject the original ID if Torn returns the same receipt with a changed timestamp.
 renewalLogs=[{...log,timestamp:accepted/1000,details:{id:5943}}];
 const reusedWithNewDate=await change(verifyRenewal,before.revision,'pi-reuse-first-rental-new-date');
 assert.equal(reusedWithNewDate.status,400);
 assert.deepEqual(persisted(env),before);
 const log2={...log,id:'rental-receipt-02',timestamp:accepted/1000,details:{id:5943}};
 renewalLogs=[log,log2];
 const second=await change(verifyRenewal,before.revision,'pi-second-rental');
 assert.equal(second.status,200,second.data.error);
 const after=persisted(env),account=after.islands.contracts[0],secondDue=account.nextDueAt;
 assert.equal(account.terms.regular,100000000);
 assert.equal(account.terms.price-account.terms.down-account.terms.regular,1510041000);
 assert.equal(Date.parse(secondDue)-Date.parse(firstDue),50*86400000);
 assert.equal(account.payments[2].period,firstDue);
 assert.equal(account.payments[2].reference,'torn-owner-rental:rental-receipt-02');
 const previousChecks=calls;
 const retrySecond=await change(verifyRenewal,after.revision,'pi-second-rental-retry');
 assert.equal(retrySecond.status,200,retrySecond.data.error);
 assert.equal(calls,previousChecks);
 assert.deepEqual(persisted(env).islands.contracts[0],account);
 const staleSecond=await change(verifyRenewal,before.revision,'pi-second-rental-stale');
 assert.equal(staleSecond.status,409);
 const replayOnNext=await change({...verifyRenewal,period:secondDue},retrySecond.data.state.revision,'pi-second-rental-next');
 assert.equal(replayOnNext.status,400);
 assert.deepEqual(persisted(env).islands.contracts[0],account);

});

test('the Worker splits $100M against $65M recovery once across fresh, stale and aliased retry requests',async t=>{
 const now=Date.UTC(2026,11,19,20);
 t.mock.timers.enable({apis:['Date'],now});
 const env=await fixture(),sqlite=env.DB.sqlite,session='b'.repeat(64);
 const stamp=new Date(now).toISOString();
 sqlite.prepare('INSERT INTO allowed_members(torn_id,created_at,created_by) VALUES(?,?,?)').run(borrower,stamp,owner);
 sqlite.prepare('INSERT INTO identities(id,torn_id,name,profile,verified_at) VALUES(?,?,?,?,?)').run('torn:'+borrower,borrower,'Customer','{}',stamp);
 sqlite.prepare('INSERT INTO sessions(token_hash,torn_id,expires_at) VALUES(?,?,0)').run(await digest(session),borrower);
 const update=(actor,op)=>applyAction(persisted(env),actor,'islands',op);
 const persist=s=>sqlite.prepare('UPDATE bank_state SET data=? WHERE id=?').run(JSON.stringify(s),'main');
 persist(update(owner,{op:'register',id:'248',name:'Seaside',owned:true,cost:1678000000}));
 persist(update(owner,{op:'listing',id:'248',status:'listed'}));
 persist(update(borrower,{op:'apply',propertyId:'248',price:1694780000,deposit:84739000,down:130e6,installment:50e6,days:50}));
 const application=persisted(env).islands.applications[0];
 persist(update(borrower,{op:'sign',id:application.id,noticeVersion:1,acknowledge:true}));
 let state=applyAction(persisted(env),owner,'islands',{op:'verifyInitialPayment',id:'248',kind:'down'},TB.today(),{islandPayment:{
   reference:'torn-api-trade:91001',tradeId:'91001',amount:130e6,completedAt:stamp,source:'Torn API trade'
 }});
 persist(state);
 persist(update(owner,{op:'recordRentalManually',id:'248',kind:'firstRental',completedAt:stamp.slice(0,19),
   amount:50e6,days:50,reference:'first-248',checked:true,evidence:'Owner confirmed signed Torn rental'}));
 state=persisted(env);
 // The real owner-only setoff path below creates the $65M recovery, rather than seeding the expected split.
 const loan=state.fundingRequests.pop();
 Object.assign(loan,{status:'active',fundedOn:'2026-11-01',start:'2026-11-01',maturity:'2026-12-01',issuer:owner,rate:0,termInterest:0,
   collateralConfirmed:{amount:65e6,piAmount:65e6,holder:owner,by:owner}});
 state.loans.push(loan);
 state.borrowers[borrower].strikes.push({loanId:loan.id,finalDefaultOn:'2026-12-08',event:loan.id+':2026-12-01'});
 persist(state);
 persist(update(owner,{op:'setIslandPledge',id:'248',loanId:loan.id,amount:65e6,reason:'Confirm available refundable down payment as loan collateral'}));
 const applyPledge={op:'applyIslandPledge',id:'248',loanId:loan.id,amount:65e6,expectedPledge:65e6,reason:'Loan at the verified final-payment liquidation cutoff'};
 assert.throws(()=>update(borrower,applyPledge),/only the owner/i);
 persist(update(owner,applyPledge));
 assert.throws(()=>update(owner,applyPledge),/pledge changed/);
 let before=persisted(env);
 const originalPurchase=before.islands.contracts[0].terms.price-130e6-50e6;
 assert.equal(before.islands.contracts[0].recovery.balance,65e6);
 assert.equal(before.loans[0].payments[0].islandCredit,65e6);
 assert.deepEqual(before.ledger,[]);
 const act=(payload,id,who=token,revision=persisted(env).revision)=>call(env,'bank',{action:'islands',payload,requestId:id,revision},who);
 const prepared=await act({op:'requestExtra',id:'248',amount:100e6},'pi-100m',session);
 assert.equal(prepared.status,200,prepared.data.error);
 const contract=prepared.data.state.islands.contracts[0],intent=contract.extraRequests[0];
 assert.equal(contract.balances.accountRecovery,65e6);
 assert.deepEqual(intent.allocation,{purchase:35e6,recovery:[{id:'248',amount:65e6}]});
 const key='MockOwnerKey0001',trade={id:91002,description:intent.id,completed_at:now/1000,user:{id:Number(owner)},trader:{id:Number(borrower)},
   items:[{type:'Money',user_id:Number(borrower),details:{amount:100e6}}]};
 let tradeReads=0;
 t.mock.method(globalThis,'fetch',async(url,options)=>{
   assert.equal(options.headers.Authorization,'ApiKey '+key);
   if(url.pathname==='/v2/user/basic')return Response.json({profile:{id:Number(owner)}});
   assert.ok(['/v2/user/90002/trade','/v2/user/91002/trade'].includes(url.pathname));
   tradeReads++;
   return Response.json({trade});
 });
 const verify={op:'verifyExtraPayment',id:'248',intentId:intent.id,tradeId:'90002',key};
 const denied=await act(verify,'pi-verify-borrower',session);
 assert.equal(denied.status,400);assert.equal(tradeReads,0);
 const sync=await call(env,'trades',{key,tradeId:'91002'});
 assert.equal(sync.status,200,sync.data.error);
 assert.match(sync.data.results[0].result,/Private Islands agreement/);
 assert.deepEqual(persisted(env).pendingPayments,before.pendingPayments);
 const preCredit=persisted(env).revision;
 const applied=await act(verify,'pi-verify-100m');
 assert.equal(applied.status,200,applied.data.error);
 const accepted=persisted(env),after=accepted.islands.contracts[0],extra=after.payments.at(-1);
 assert.equal(extra.purchaseCredit,35e6);
 assert.equal(extra.newRefundable,17.5e6);
 assert.deepEqual(extra.recoveryCredit,[{id:'248',amount:65e6,balance:0}]);
 assert.equal(after.recovery.balance,0);
 assert.equal(applied.data.state.islands.contracts[0].balances.refundable,82.5e6);
 assert.equal(applied.data.state.islands.contracts[0].balances.purchase,originalPurchase-35e6);
 assert.equal(after.nextDueAt,contract.nextDueAt);
 const cached=await act(verify,'pi-verify-100m',token,preCredit);
 assert.equal(cached.status,200,cached.data.error);
 const stale=await act({...verify,tradeId:'91002'},'pi-verify-stale',token,preCredit);
 assert.equal(stale.status,409);
 const fetchesBeforeRetry=tradeReads;
 const retry=await act({...verify,tradeId:'91002'},'pi-verify-new-request');
 assert.equal(retry.status,200,retry.data.error);
 assert.equal(tradeReads,fetchesBeforeRetry);
 assert.deepEqual(persisted(env).islands.contracts[0],after);
 assert.deepEqual(persisted(env).ledger,[]);
 const future=await act({op:'requestExtra',id:'248',amount:100e6},'pi-new-extra',session);
 assert.equal(future.status,200,future.data.error);
 const later=future.data.state.islands.contracts[0].extraRequests.at(-1);
 const replay=await act({...verify,intentId:later.id},'pi-credit-old-receipt');
 assert.equal(replay.status,400);assert.match(replay.data.error,/description/);
 assert.deepEqual(persisted(env).islands.contracts[0].payments,after.payments);
});
