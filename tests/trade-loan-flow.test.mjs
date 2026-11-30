import test from 'node:test';
import assert from 'node:assert/strict';
import {createTradeLoanDetailsController,loanTradeActions,parseReviewAmount} from '../src/trade-loan-match.js';

const OWNER='3542697',BORROWER='1234567',OTHER='7654321',KEY='abcdefghijklmnop',REPLACEMENT='1234567890abcdef';
const REFERENCE='TLB-TRADE-1',NATIVE='11687899',DATE='2026-11-16',STAMP='2026-11-16T10:00:00Z',INTENT='TRADE-1';
const clone=value=>structuredClone(value);
const record=(state,id='LOAN-1')=>[...(state.fundingRequests||[]),...(state.loans||[])].find(entry=>entry.id===id);
const kinds={'collateral-placed':['',BORROWER,'collateral_placed','collateralPlaced'],'funds-added':['collateral_placed',OWNER,'funds_added','fundsAdded'],complete:['funds_added',OWNER,'completed','completion']};
const terms=()=>({by:BORROWER,at:STAMP,date:DATE,reference:REFERENCE,source:'Accepted with application'});
const flowFor=stage=>({version:2,verificationMode:'manual',intentId:INTENT,reference:REFERENCE,borrowerId:BORROWER,staffId:OWNER,nativeTradeId:NATIVE,termsFingerprint:'current-terms',stage,
 ...(stage?{collateralPlaced:{by:BORROWER,at:STAMP,source:'Manual borrower confirmation',termsFingerprint:'current-terms'}}:{}),
 ...(stage==='funds_added'?{fundsAdded:{by:OWNER,at:STAMP,amount:130e6,source:'Manual staff confirmation',termsFingerprint:'current-terms',collateralPlacedAt:STAMP},reservedBy:OWNER}:{})});
function data(stage='',actor=BORROWER){
 const loan={id:'LOAN-1',applicationId:'APP-1',reference:REFERENCE,name:'Borrower',borrowerId:BORROWER,status:'approved',principal:130e6,collateralRequired:65e6,collateralConfirmed:false,borrowerConfirmed:terms(),start:DATE,maturity:'2027-01-01',rate:.01,rules:{itemCredit:.9},collateralTrade:{intentId:INTENT,loanId:'LOAN-1',borrowerId:BORROWER,reference:REFERENCE,recipientId:OWNER,uiTradeId:NATIVE,status:'created'},...(stage?{tradeFlow:flowFor(stage)}:{})};
 return {user:{id:actor},role:actor===OWNER?'owner':'borrower',state:{revision:0,testDate:DATE,bankOnline:true,staff:[{id:OWNER,role:'owner',disabled:false},{id:OTHER,role:'staff'}],borrowers:{[BORROWER]:{piRto:true,flags:[]}},loans:[],fundingRequests:[loan,{...clone(loan),id:'LOAN-2',applicationId:'APP-2',reference:'TLB-SECOND',borrowerId:OTHER,tradeFlow:undefined,collateralTrade:{intentId:'TRADE-2',loanId:'LOAN-2',borrowerId:OTHER,reference:'TLB-SECOND',recipientId:OWNER,uiTradeId:'11687900',status:'created'}}],applications:[{id:'APP-1',borrowerId:BORROWER,reference:REFERENCE}]}};
}
function deferred(){let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};}
const tick=async()=>{for(let i=0;i<5;i++)await Promise.resolve();};
function scenario(action='collateral-placed'){
 const [stage,actor]=kinds[action]||['funds_added',OWNER];
 const f={data:data(stage,actor),action,key:KEY,calls:[],models:[],consumedCreated:[],readCount:0,onRead:null,onWrite:null,nativeClicks:0,nativeReady:true,updated:0};
 f.context={page:true,route:'https://www.torn.com/trade.php#step=view&ID='+NATIVE,accountId:actor,tradeId:NATIVE,reference:REFERENCE,ambiguous:false};
 f.result=(payload)=>{
  const loan=record(f.data.state,payload.loanId);
  if(!loan.tradeFlow||loan.tradeFlow.verificationMode!=='manual')loan.tradeFlow=flowFor('');
  const flow=loan.tradeFlow;
  if(payload.action==='collateral-placed'&&payload.acceptTerms===true)loan.borrowerConfirmed={...terms(),source:'Accepted with manual collateral confirmation'};
  if(kinds[payload.action]){const next=kinds[payload.action];flow.stage=next[2];flow[next[3]]={by:f.data.user.id,at:STAMP,source:payload.action==='collateral-placed'?'Manual borrower confirmation':'Manual staff confirmation'};}
  if(payload.action==='funds-added')flow.reservedBy=OWNER;
  if(payload.action==='complete'){f.data.state.fundingRequests=f.data.state.fundingRequests.filter(entry=>entry.id!==loan.id);f.data.state.loans.push(loan);loan.status='active';loan.issuer=OWNER;loan.collateralConfirmed={by:OWNER,amount:65e6,source:'Manual staff confirmation'};loan.fundsReceived={by:OWNER,amount:130e6,source:'Manual staff confirmation'};loan.collateralTrade.status='completed';flow.reservedBy=null;}
  if(payload.action==='reset'){flow.stage='';for(const field of ['collateralPlaced','fundsAdded'])delete flow[field];flow.reservedBy=null;}
  return {...clone(f.data),tradeCheck:{verificationMode:'manual',reference:loan.reference,intentId:loan.collateralTrade.intentId,stage:flow.stage,ready:flow.stage==='funds_added',nativeTradeId:NATIVE}};
 };
 const transport={ready:Promise.resolve(),canRestore:()=>true,getSavedKey:()=>f.key,async request(path,payload){
  f.calls.push({path,...(payload===undefined?{}:{payload:clone(payload)})});
  if(path==='bank'){f.readCount++;const override=await f.onRead?.(f.readCount,f);return override??clone(f.data);}
  assert.equal(path,'loan-trade');const override=await f.onWrite?.(payload,f);return override??f.result(payload);
 }};
 const nativeAccept={availability:()=>({ready:f.nativeReady,reason:f.nativeReady?'':'Native control unavailable.'}),accept(){f.nativeClicks++;throw Error('The controller must never accept a native trade.');}};
 f.controller=createTradeLoanDetailsController({transport,readContext:()=>f.context,nativeAccept,onChange:model=>f.models.push(JSON.stringify(model)),onCreatedTradeReviewConsumed:detail=>f.consumedCreated.push(clone(detail)),onTradeUpdated:()=>f.updated++});
 f.open=async()=>{await f.controller.setOpen(true);assert.equal(f.controller.getState().selectedLoanId,'LOAN-1');};
 f.input={checked:true,...(action==='funds-added'?{cashCollateral:'65m',itemReference:'12m',piAmount:'2m',fundsAmount:'130m',notes:'Reviewed exact quantities and accepted values.'}:{})};
 f.posts=()=>f.calls.filter(call=>call.path!=='bank');return f;
}

function createdTrade(f){
 const loan=record(f.data.state);
 Object.assign(loan.collateralTrade,{intentId:'TRADE-1',loanId:loan.id,borrowerId:loan.borrowerId,reference:loan.reference,status:'created'});
 return {loanId:loan.id,intentId:'TRADE-1',nativeTradeId:NATIVE,borrowerId:loan.borrowerId};
}

test('linking an open trade requires matching native evidence and reopens the ordinary trade review',async()=>{
 for(const outcome of ['unobserved','other-trade','linked']){
  const d=data(),loan=record(d.state),intent=loan.collateralTrade,requests=[];
  delete intent.uiTradeId;intent.status='prepared';
  const context={page:true,route:'https://www.torn.com/trade.php#step=view&ID='+NATIVE,accountId:BORROWER,tradeId:NATIVE,reference:REFERENCE};
  const c=createTradeLoanDetailsController({readContext:()=>context,observeTrade:()=>outcome==='unobserved'?null:{
   reference:REFERENCE,recipientId:OWNER,uiTradeId:outcome==='other-trade'?'99999':NATIVE},
   transport:{ready:Promise.resolve(),canRestore:()=>true,getSavedKey:()=>KEY,async request(path,body){
    assert.equal(path,'bank');
    if(body){requests.push(body.action);assert.equal(body.payload.uiTradeId,NATIVE);assert.equal(body.revision,0);Object.assign(intent,{status:'created',uiTradeId:NATIVE,verifiedApiTradeId:'88444'});}
    return clone(d);
   }}});
  await c.setOpen(true);assert.equal(c.beginReview('refresh'),false);await c.linkExistingTrade();
  if(outcome==='linked'){
   assert.deepEqual(requests,['linkExistingTrade']);assert.match(c.getState().success,/Existing Torn trade linked/);
   assert.equal(c.beginReview('refresh'),true);assert.equal(loan.tradeFlow,undefined);
  }else{assert.deepEqual(requests,[]);assert.match(c.getState().reviewError,/Open the existing trade/);}
  c.dispose();
 }
});

test('the borrower can explicitly recover an unlinked open trade from collateral placement',async()=>{
 const f=scenario(),loan=record(f.data.state);
 loan.collateralTrade={status:'claimed',intentId:'TRADE-1',recipientId:OWNER};
 f.context={...f.context,reference:'Trade between Borrower & Lender',referenceEvidence:'unclassified'};
 await f.controller.setOpen(true);
 f.controller.select(loan.id);
 assert.equal(f.controller.beginReview('collateral-placed'),true);
 assert.equal(f.controller.getState().review.linkOnPlacement,true);
 await f.controller.submitReview({checked:true});
 assert.equal(f.posts().length,0);
 f.onWrite=()=>{Object.assign(loan.collateralTrade,{status:'created',uiTradeId:NATIVE});};
 await f.controller.submitReview({checked:true,linkOpenTrade:true});
 assert.equal(f.posts()[0].payload.nativeTradeId,NATIVE);
 assert.equal(f.posts()[0].payload.reference,REFERENCE);
 assert.equal(f.posts()[0].payload.linkOpenTrade,true);
 assert.match(f.controller.getState().success,/Collateral confirmed/);
});

test('an observed newly created own trade opens its review once after a fresh read, without consent or writes',async()=>{
 const f=scenario(),detail=createdTrade(f);delete record(f.data.state).borrowerConfirmed;
 const before=clone(f.data);f.context={...f.context,reference:'Trade',referenceEvidence:'unclassified'};
 assert.equal(await f.controller.openCreatedTrade(detail),true);
 const model=f.controller.getState();assert.equal(model.open,true);assert.equal(model.selectedLoanId,'LOAN-1');
 assert.deepEqual(model.review,{action:'collateral-placed',loanId:'LOAN-1'});assert.deepEqual(f.calls.map(call=>call.path),['bank']);
 assert.deepEqual(f.data,before);assert.equal(record(model.data.state).borrowerConfirmed,undefined);assert.equal(f.posts().length,0);assert.equal(f.nativeClicks,0);
 assert.deepEqual(f.consumedCreated,[detail]);
 await f.controller.setOpen(false);await f.controller.setOpen(true);const reads=f.calls.length;
 assert.equal(f.controller.getState().review,null);assert.equal(await f.controller.openCreatedTrade(detail),false);assert.equal(f.calls.length,reads);
});

test('the created review survives Torn rendering its heading while the bank is loading',async()=>{
 const f=scenario(),detail=createdTrade(f),first=deferred();
 f.context={...f.context,reference:null};f.onRead=n=>n===1?first.promise:undefined;
 const opening=f.controller.openCreatedTrade(detail);await tick();
 f.context={...f.context,reference:'Trade between Borrower & Lender',referenceEvidence:'unclassified'};
 assert.equal(await f.controller.contextChanged(),true);
 first.resolve(clone(f.data));await opening;
 assert.equal(f.controller.getState().review.action,'collateral-placed');
 assert.equal(f.posts().length,0);
 assert.deepEqual(f.consumedCreated,[detail]);
});

test('observed creation waits for its matching native detail without polling and cancels on an explicit close or different trade',async()=>{
 for(const outcome of ['matching','close','different','account']){
  const f=scenario(),detail=createdTrade(f),matching={...f.context};
  f.context={...f.context,route:'https://www.torn.com/trade.php#step=start',tradeId:null,reference:null};
  assert.equal(await f.controller.openCreatedTrade(detail),false);await f.controller.contextChanged();
  assert.equal(f.calls.length,0);assert.equal(f.controller.getState().open,false);assert.equal(f.consumedCreated.length,0);
  if(outcome==='close')await f.controller.setOpen(false);
  if(outcome==='different'||outcome==='account'){
   f.context={...matching,...(outcome==='different'?{tradeId:'11687900',reference:'TLB-SECOND'}:{accountId:OTHER})};
   await f.controller.contextChanged();assert.equal(f.calls.length,0);assert.equal(f.consumedCreated.length,1);
  }
  f.context=matching;await f.controller.contextChanged();
  assert.equal(!!f.controller.getState().review,outcome==='matching');assert.equal(f.calls.length,outcome==='matching'?1:0);
  assert.equal(f.posts().length,0);assert.equal(f.nativeClicks,0);assert.equal(f.consumedCreated.length,1);
 }
});

test('created-trade events are bound to fresh saved intent, own borrower, native identity and the initial stage',async()=>{
 const mutations=[
  f=>{record(f.data.state).collateralTrade.status='prepared';},
  f=>{record(f.data.state).collateralTrade.intentId='TRADE-OTHER';},
  f=>{record(f.data.state).collateralTrade.loanId='LOAN-2';},
  f=>{record(f.data.state).collateralTrade.uiTradeId='11687900';},
  f=>{record(f.data.state).collateralTrade.borrowerId=OTHER;},
  f=>{record(f.data.state).collateralTrade.reference='TLB-OTHER';},
  f=>{record(f.data.state).collateralTrade.cancellationRequired=true;},
  f=>{record(f.data.state).status='withdrawn';},
  f=>{record(f.data.state).borrowerId=OTHER;},
  f=>{record(f.data.state).tradeFlow={stage:'collateral_placed'};},
  f=>{f.data.user.id=OTHER;},
  f=>{f.context.reference='TLB-OTHER';f.context.referenceEvidence='loan-reference';},
  f=>{f.context.reference='An unrelated item sale';f.context.referenceEvidence='description';},
  f=>{f.context.ambiguous=true;},
  f=>{f.context.accountId=OWNER;},
  ...['accept','accept2','cancel'].map(step=>f=>{f.context.route='https://www.torn.com/trade.php#step='+step+'&ID='+NATIVE;})
 ];
 for(const mutate of mutations){
  const f=scenario(),detail=createdTrade(f);mutate(f);
  assert.equal(await f.controller.openCreatedTrade(detail),false);assert.equal(f.controller.getState().review,null);
  assert.equal(f.posts().length,0);assert.equal(f.nativeClicks,0);assert.equal(f.consumedCreated.length,1);
 }
 const unknown=scenario(),detail=createdTrade(unknown);detail.loanId='LOAN-UNKNOWN';
 assert.equal(await unknown.controller.openCreatedTrade(detail),false);assert.equal(unknown.controller.getState().review,null);
});

test('duplicate created events and cancellation during the fresh read never reopen or submit a stale review',async()=>{
 for(const cancel of [false,true]){
  const f=scenario(),detail=createdTrade(f),pending=deferred();f.onRead=()=>pending.promise;
  const opening=f.controller.openCreatedTrade(detail);await tick();
  assert.equal(await f.controller.openCreatedTrade({...detail,key:REPLACEMENT}),false);assert.equal(f.calls.length,1);
  if(cancel)await f.controller.setOpen(false);
  pending.resolve(clone(f.data));assert.equal(await opening,!cancel);
  assert.equal(!!f.controller.getState().review,!cancel);assert.equal(f.posts().length,0);assert.equal(f.consumedCreated.length,1);
  assert.equal(JSON.stringify(f.consumedCreated).includes(REPLACEMENT),false);
 }
 const busy=scenario(),detail=createdTrade(busy);await busy.open();busy.controller.beginReview(busy.action);
 assert.equal(await busy.controller.openCreatedTrade(detail),false);assert.equal(busy.calls.length,1);assert.ok(busy.controller.getState().review);
 const other=scenario(),event=createdTrade(other);other.data.role='owner';record(other.data.state,'LOAN-2').borrowerId=BORROWER;await other.open();other.controller.select('LOAN-2');
 assert.equal(await other.controller.openCreatedTrade(event),false);assert.equal(other.calls.length,1);assert.equal(other.controller.getState().selectedLoanId,'LOAN-2');assert.equal(other.controller.getState().review,null);
});

test('both participants can open a non-Accept review from an unclassified heading only with their saved native trade ID',async()=>{
 for(const action of ['collateral-placed','funds-added']){
  const f=scenario(action);f.context={...f.context,reference:'Current trade',referenceEvidence:'unclassified'};
  await f.controller.setOpen(true);f.controller.select('LOAN-1');
  assert.equal(loanTradeActions(f.data,record(f.data.state))[action],true);
  assert.equal(f.controller.beginReview(action),true,action);
  assert.deepEqual(f.controller.getState().review,{action,loanId:'LOAN-1'});
  assert.deepEqual(f.calls.map(call=>call.path),['bank']);assert.equal(f.posts().length,0);
  await f.controller.submitReview(f.input);
  assert.deepEqual(f.calls.map(call=>call.path),['bank','bank','loan-trade']);
  assert.equal(f.posts()[0].payload.loanId,'LOAN-1');assert.equal(Object.hasOwn(f.posts()[0].payload,'tradeId'),false);
  assert.equal(f.posts()[0].payload.nativeTradeId,NATIVE);
 }
});

test('unclassified-heading fallback preserves real description, reference, ambiguity, native ID and account conflicts',async()=>{
 const changes=[
  f=>{f.context.reference='TLB-OTHER';f.context.referenceEvidence='loan-reference';},
  f=>{f.context.reference='Trade TLB-OTHER awaiting acceptance';f.context.referenceEvidence='loan-reference';},
  f=>{f.context.reference='An unrelated item sale';f.context.referenceEvidence='description';},
  f=>{f.context.referenceEvidence='description';},
  f=>{delete f.context.referenceEvidence;},
  f=>{f.context.ambiguous=true;},
  f=>{f.context.tradeId='11687900';},
  f=>{f.context.tradeId=null;},
  f=>{delete record(f.data.state).collateralTrade.uiTradeId;if(record(f.data.state).tradeFlow)delete record(f.data.state).tradeFlow.nativeTradeId;},
  f=>{f.context.accountId=OTHER;},
  f=>{f.data.user.id=OTHER;f.context.accountId=OTHER;f.data.role='staff';}
 ];
 for(const action of ['collateral-placed','funds-added'])for(const mutate of changes){
  const f=scenario(action);f.context={...f.context,reference:'Trade',referenceEvidence:'unclassified'};mutate(f);
  await f.controller.setOpen(true);f.controller.select('LOAN-1');
  assert.equal(f.controller.beginReview(action),false,action);assert.equal(f.controller.getState().review,null);
  await f.controller.submitReview(f.input);assert.equal(f.posts().length,0);
 }
});

test('Accept remains strict and changed heading evidence invalidates an in-flight review',async()=>{
 const accept=scenario('accept-ready');accept.context={...accept.context,reference:'Trade',referenceEvidence:'unclassified'};
 await accept.controller.setOpen(true);accept.controller.select('LOAN-1');
 assert.equal(accept.controller.beginReview('accept-ready'),false);await accept.controller.submitReview({checked:true});
 assert.equal(accept.posts().length,0);assert.equal(accept.nativeClicks,0);
 const f=scenario(),pending=deferred();f.context={...f.context,reference:'Trade',referenceEvidence:'unclassified'};
 await f.controller.setOpen(true);f.controller.select('LOAN-1');assert.equal(f.controller.beginReview(f.action),true);
 f.onRead=n=>n===2?pending.promise:undefined;const submit=f.controller.submitReview(f.input);await tick();
 f.context={...f.context,referenceEvidence:'description'};pending.resolve(clone(f.data));await submit;
 assert.equal(f.posts().length,0);assert.equal(f.controller.getState().success,'');
});

test('roles follow the same-trade stages and only the bound receiving staff can review or fund',()=>{
 for(const [action,[stage,actor]] of Object.entries(kinds)){
  const d=data(stage,actor),loan=record(d.state);assert.equal(loanTradeActions(d,loan)[action],true,action);
  const outsider=clone(d);outsider.user.id=OTHER;outsider.role='staff';assert.equal(loanTradeActions(outsider,loan)[action],false,action);
 }
 const d=data('funds_added',OWNER),loan=record(d.state);
 assert.equal(!!loanTradeActions(d,loan)['accept-ready'],false);d.state.staff[0].disabled=true;assert.equal(!!loanTradeActions(d,loan)['accept-ready'],false);assert.equal(loanTradeActions(d,loan).complete,false);
 const borrower=data('funds_added',BORROWER);assert.equal(!!loanTradeActions(borrower,record(borrower.state))['accept-ready'],false);assert.equal(loanTradeActions(borrower,record(borrower.state)).complete,false);
});

test('legacy accepted collateral, wrong date and lending holds prevent premature steps but completed-proof review stays available',()=>{
 for(const mutate of [d=>{record(d.state).collateralConfirmed={amount:65e6};},d=>{record(d.state).status='withdrawn';}]){
  const d=data();mutate(d);assert.equal(loanTradeActions(d,record(d.state))['collateral-placed'],false);
 }
 for(const mutate of [d=>{d.state.bankOnline=false;},d=>{d.state.borrowers[BORROWER].flags=[{reason:'Hold'}];},d=>{record(d.state).start='2026-11-17';}]){
  const d=data('collateral_placed',OWNER);mutate(d);assert.equal(loanTradeActions(d,record(d.state))['funds-added'],false);assert.equal(loanTradeActions(d,record(d.state)).refresh,true);
 }
 const d=data('funds_added',OWNER);d.state.bankOnline=false;d.state.borrowers[BORROWER].flags=[{reason:'Hold'}];
 assert.equal(!!loanTradeActions(d,record(d.state))['accept-ready'],false);assert.equal(loanTradeActions(d,record(d.state)).complete,true);
 delete record(d.state).tradeFlow.nativeTradeId;assert.equal(!!loanTradeActions(d,record(d.state))['accept-ready'],false);
});

test('manually approved first placement requires independent explicit terms consent and saves it only with that action',async()=>{
 const f=scenario();delete record(f.data.state).borrowerConfirmed;await f.open();
 assert.equal(loanTradeActions(f.data,record(f.data.state))['collateral-placed'],true);assert.equal(f.controller.beginReview('collateral-placed'),true);
 await f.controller.submitReview({checked:true});assert.equal(f.posts().length,0);assert.equal(f.readCount,1);assert.match(f.controller.getState().reviewError,/explicitly accept the approved loan terms/);
 await f.controller.submitReview({checked:true,acceptTerms:false});assert.equal(f.posts().length,0);
 f.onRead=n=>{if(n===2)f.data.state.revision=7;};
 await f.controller.submitReview({checked:true,acceptTerms:true,termsRevision:999});assert.equal(f.posts().length,1);assert.equal(f.posts()[0].payload.acceptTerms,true);assert.equal(f.posts()[0].payload.termsRevision,7);assert.equal(record(f.controller.getState().data.state).borrowerConfirmed.by,BORROWER);assert.equal(record(f.controller.getState().data.state).tradeFlow.stage,'collateral_placed');
 for(const [action,[stage,actor]] of Object.entries(kinds).filter(([action])=>action!=='collateral-placed')){const d=data(stage,actor);delete record(d.state).borrowerConfirmed;assert.equal(loanTradeActions(d,record(d.state))[action],false,action);}
 const already=scenario();await already.open();already.controller.beginReview('collateral-placed');await already.controller.submitReview({checked:true,acceptTerms:true,termsRevision:999});assert.equal(Object.hasOwn(already.posts()[0].payload,'acceptTerms'),false);assert.equal(Object.hasOwn(already.posts()[0].payload,'termsRevision'),false);
 const staff=scenario('funds-added');await staff.open();staff.controller.beginReview(staff.action);await staff.controller.submitReview({...staff.input,acceptTerms:true});assert.equal(Object.hasOwn(staff.posts()[0].payload,'acceptTerms'),false);
 const incomplete=scenario();delete record(incomplete.data.state).borrowerConfirmed;await incomplete.open();incomplete.controller.beginReview(incomplete.action);incomplete.onWrite=payload=>{const result=incomplete.result(payload);delete record(result.state).borrowerConfirmed;return result;};await incomplete.controller.submitReview({checked:true,acceptTerms:true});assert.equal(incomplete.controller.getState().success,'');assert.match(incomplete.controller.getState().reviewError,/did not confirm acceptance/);
 const missingRevision=scenario();delete record(missingRevision.data.state).borrowerConfirmed;delete missingRevision.data.state.revision;await missingRevision.open();missingRevision.controller.beginReview(missingRevision.action);await missingRevision.controller.submitReview({checked:true,acceptTerms:true});assert.equal(missingRevision.posts().length,0);assert.match(missingRevision.controller.getState().reviewError,/revision is unavailable/);
});

test('receiving staff can reset only an existing review or reservation; an unbound record offers no manual actions',()=>{
 const d=data('collateral_placed',OWNER),loan=record(d.state);assert.equal(loanTradeActions(d,loan).reset,true);
 loan.tradeFlow.stage='';delete loan.tradeFlow.collateralPlaced;assert.equal(loanTradeActions(d,loan).reset,false);
 loan.tradeFlow.reservedBy=OWNER;assert.equal(loanTradeActions(d,loan).reset,true);
 delete loan.tradeFlow;delete loan.collateralTrade;assert.equal(loanTradeActions(d,loan).refresh,false);assert.equal(loanTradeActions(d,loan)['funds-added'],false);
});

test('every explicit confirmation uses fresh bank data and one whitelisted POST; UI trade number is never an API trade ID',async()=>{
 for(const action of Object.keys(kinds)){
  const f=scenario(action);await f.open();assert.equal(f.posts().length,0);assert.equal(f.controller.beginReview(action),true);
  f.onRead=n=>{if(n===2)f.data.state.revision=7;};
  await f.controller.submitReview({...f.input,loanId:'FORGED',action:'complete',nativeTradeId:'FORGED',amount:1,reviewRevision:999});
  assert.deepEqual(f.calls.map(call=>call.path),['bank','bank','loan-trade']);
  const payload=f.posts()[0].payload;assert.equal(payload.action,action);assert.equal(payload.loanId,'LOAN-1');assert.equal(Object.hasOwn(payload,'key'),false);assert.equal(payload.manual,true);assert.equal(payload.intentId,INTENT);assert.equal(payload.reference,REFERENCE);assert.equal(payload.nativeTradeId,NATIVE);assert.equal(payload.checked,true);
  assert.equal(Object.hasOwn(payload,'tradeId'),false);assert.equal(Object.hasOwn(payload,'amount'),false);assert.equal(payload.reviewRevision,7);
  if(action==='funds-added'){assert.equal(payload.itemReference,12e6);assert.equal(payload.piAmount,2e6);assert.match(payload.notes,/Reviewed exact/);}
  else assert.equal(Object.hasOwn(payload,'itemReference'),false);
  assert.equal(record(f.controller.getState().data.state).tradeFlow.stage,kinds[action][2]);assert.equal(f.controller.getState().review,null);assert.ok(f.controller.getState().success);
 }
});

test('manual confirmations need no key and never forward supplied API keys or receipt IDs',async()=>{
 const f=scenario();f.key='';await f.open();assert.equal(f.controller.getState().savedKeyAvailable,false);f.controller.beginReview(f.action);
 await f.controller.submitReview({checked:true,key:REPLACEMENT,tradeId:'987654321'});
 const payload=f.posts()[0].payload;assert.equal(Object.hasOwn(payload,'key'),false);assert.equal(Object.hasOwn(payload,'tradeId'),false);assert.equal(payload.nativeTradeId,NATIVE);
 for(const model of f.models){assert.equal(model.includes(REPLACEMENT),false);assert.equal(model.includes(KEY),false);}
 assert.equal(f.key,'');assert.ok(f.controller.getState().success);
});

test('manual acknowledgements and collateral or principal values fail before preflight when invalid',async()=>{
 for(const checked of [false,undefined,'true']){
  const f=scenario();await f.open();f.controller.beginReview(f.action);await f.controller.submitReview({checked});assert.equal(f.calls.length,1);assert.equal(f.posts().length,0);assert.ok(f.controller.getState().reviewError);
 }
 for(const patch of [{itemReference:'-3m'},{notes:''},{fundsAmount:'129m'},{cashCollateral:'not a value'},{piAmount:'1b',notes:'x'.repeat(1001)}]){
  const f=scenario('funds-added');await f.open();f.controller.beginReview(f.action);await f.controller.submitReview({...f.input,...patch});assert.equal(f.posts().length,0);assert.equal(f.calls.length,1);assert.ok(f.controller.getState().reviewError);
 }
 assert.equal(parseReviewAmount('$12,500,000'),12.5e6);assert.equal(parseReviewAmount('2.5m'),2.5e6);assert.throws(()=>parseReviewAmount('9000000000000000'));
});

test('a changed stage, approval terms, PI status, role or account at preflight prevents the write',async()=>{
 const mutations=[
  f=>{f.data.role='borrower';},f=>{f.data.state.staff[0].disabled=true;},f=>{record(f.data.state).principal++;},f=>{record(f.data.state).reference='TLB-CHANGED';},f=>{record(f.data.state).collateralRequired++;},f=>{record(f.data.state).start='2026-11-17';},f=>{f.data.state.borrowers[BORROWER].piRto=false;},f=>{record(f.data.state).tradeFlow.stage='funds_added';},f=>{f.data.user.id=OTHER;}
 ];
 for(const mutate of mutations){const f=scenario('funds-added');await f.open();f.controller.beginReview(f.action);f.onRead=n=>{if(n===2)mutate(f);};await f.controller.submitReview(f.input);assert.equal(f.posts().length,0);assert.equal(f.controller.getState().success,'');assert.equal(f.controller.getState().review,null);assert.ok(f.controller.getState().reviewError);}
});

test('closing or navigating while preflight is pending cannot send the stage write',async()=>{
 for(const kind of ['close','navigate','account']){
  const f=scenario('funds-added'),pending=deferred();await f.open();f.controller.beginReview(f.action);f.onRead=n=>n===2?pending.promise:undefined;
  const submit=f.controller.submitReview(f.input);await tick();
  if(kind==='close')await f.controller.setOpen(false);
  else{f.context={...f.context,route:f.context.route+'&changed=1',...(kind==='account'?{accountId:OTHER}:{tradeId:'11687900',reference:'TLB-SECOND'})};await f.controller.contextChanged();}
  pending.resolve(clone(f.data));await submit;assert.equal(f.posts().length,0);assert.equal(f.controller.getState().success,'');
 }
});

test('duplicate submits, cancel, selector and refresh remain locked through an in-flight write',async()=>{
 const f=scenario('funds-added'),pending=deferred();await f.open();f.controller.beginReview(f.action);f.onWrite=()=>pending.promise;
 const submit=f.controller.submitReview(f.input);await tick();await f.controller.submitReview(f.input);f.controller.cancelReview();f.controller.select('LOAN-2');await f.controller.refresh();
 assert.equal(f.posts().length,1);assert.equal(f.calls.length,3);assert.equal(f.controller.getState().selectedLoanId,'LOAN-1');assert.ok(f.controller.getState().review);assert.equal(f.controller.getState().saving,true);
 pending.resolve(f.result(f.posts()[0].payload));await submit;assert.equal(f.controller.getState().saving,false);assert.ok(f.controller.getState().success);
});

test('close/reopen preserves the pending-write guard and reconciles without stale success or another POST',async()=>{
 const f=scenario('funds-added'),pending=deferred();await f.open();f.controller.beginReview(f.action);f.onWrite=()=>pending.promise;
 const submit=f.controller.submitReview(f.input);await tick();await f.controller.setOpen(false);await f.controller.setOpen(true);
 assert.equal(f.controller.getState().saving,true);assert.equal(f.controller.beginReview(f.action),false);await f.controller.submitReview(f.input);assert.equal(f.posts().length,1);
 pending.resolve(f.result(f.posts()[0].payload));await submit;assert.equal(f.controller.getState().saving,false);assert.equal(f.controller.getState().success,'');assert.equal(record(f.controller.getState().data.state).tradeFlow.stage,'funds_added');assert.equal(f.posts().length,1);
});

test('a lost write response reads back authoritative stage, redacts the key and never automatically replays',async()=>{
 const f=scenario('funds-added');await f.open();f.controller.beginReview(f.action);f.onWrite=payload=>{f.result(payload);throw Error('Network response lost for key '+KEY);};
 await f.controller.submitReview(f.input);assert.equal(f.posts().length,1);assert.deepEqual(f.calls.map(call=>call.path),['bank','bank','loan-trade','bank']);
 assert.equal(record(f.controller.getState().data.state).tradeFlow.stage,'funds_added');assert.equal(f.controller.getState().success,'');assert.equal(f.controller.getState().review,null);assert.match(f.controller.getState().reviewError,/No automatic retry/);
 for(const captured of f.models)assert.equal(captured.includes(KEY),false);
});

test('a server refusal updates the returned manual stage without claiming the requested step succeeded',async()=>{
 const f=scenario('complete');await f.open();f.controller.beginReview(f.action);
 f.onWrite=()=>{const flow=record(f.data.state).tradeFlow;flow.stage='collateral_placed';delete flow.fundsAdded;return {...clone(f.data),tradeCheck:{verificationMode:'manual',reference:REFERENCE,intentId:INTENT,stage:flow.stage,ready:false,reason:'The loan cash changed. Staff must check it again.',nativeTradeId:NATIVE}};};
 await f.controller.submitReview(f.input);assert.equal(record(f.controller.getState().data.state).tradeFlow.stage,'collateral_placed');assert.equal(f.controller.getState().success,'');assert.match(f.controller.getState().reviewError,/cash changed/);assert.equal(f.nativeClicks,0);
});

test('only exact authoritative manual stage, actor, attempt and native identity can produce success',async()=>{
 for(const change of [result=>{result.tradeCheck.stage='completed';},result=>{record(result.state).tradeFlow.fundsAdded.by=OTHER;},result=>{record(result.state).tradeFlow.nativeTradeId='1';},result=>{record(result.state).tradeFlow.intentId='OTHER';},result=>{result.tradeCheck.verificationMode='api';}]){
  const f=scenario('funds-added');await f.open();f.controller.beginReview(f.action);f.onWrite=payload=>{const result=f.result(payload);change(result);return result;};await f.controller.submitReview(f.input);assert.equal(f.controller.getState().success,'');assert.equal(f.posts().length,1);assert.ok(f.controller.getState().reviewError);
 }
});

test('the bank never forwards native acceptance and final verification remains available without native controls',async()=>{
 const f=scenario('complete');f.nativeReady=false;await f.open();
 assert.equal(f.controller.beginReview('accept-ready'),false);await f.controller.submitReview({checked:true});assert.equal(f.posts().length,0);
 f.controller.contextChanged();assert.equal(f.calls.length,1);
 assert.equal(f.controller.beginReview('complete'),true);await f.controller.submitReview(f.input);
 assert.equal(f.posts().length,1);assert.equal(f.posts()[0].payload.action,'complete');assert.equal(f.nativeClicks,0);
 assert.equal(record(f.controller.getState().data.state).tradeFlow.stage,'completed');assert.equal(f.controller.getState().data.state.loans.length,1);assert.equal(f.controller.getState().data.state.fundingRequests.some(entry=>entry.id==='LOAN-1'),false);
});

test('completed manual transfer requires honest manual evidence and current trade completion',async()=>{
 for(const change of [result=>{record(result.state).fundsReceived.source='Torn API completed loan trade';},result=>{record(result.state).collateralConfirmed.source='Unknown';},result=>{record(result.state).tradeFlow.completion.source='Torn API completed loan trade';},result=>{record(result.state).collateralTrade.status='created';}]){
  const f=scenario('complete');await f.open();assert.equal(f.controller.beginReview('complete'),true);
  f.onWrite=payload=>{const result=f.result(payload);change(result);return result;};
  await f.controller.submitReview(f.input);assert.equal(f.controller.getState().success,'');assert.match(f.controller.getState().reviewError,/did not confirm the completed loan transfer/);assert.equal(f.nativeClicks,0);
 }
});

test('reconciliation-marked funding records cannot expose or submit normal trade actions',async()=>{
 for(const [action,[stage,actor]] of Object.entries(kinds)){
  const d=data(stage,actor),loan=record(d.state);loan.fundingReconciliation={reason:'Conflicting saved transfer evidence'};
  const actions=loanTradeActions(d,loan);
  for(const name of [...Object.keys(kinds),'reset','replace-expired','reconcile-expired'])assert.equal(actions[name],false,action+' / '+name);
 }
 const f=scenario('complete');record(f.data.state).fundingReconciliation={reason:'Conflicting saved transfer evidence'};await f.open();
 assert.equal(f.controller.beginReview('complete'),false);assert.equal(f.posts().length,0);assert.equal(f.controller.getState().success,'');
});

test('completed-transfer success requires movement to loans with no duplicate pending request',async()=>{
 for(const inconsistent of ['still-pending','both-collections']){
  const f=scenario('complete');await f.open();assert.equal(f.controller.beginReview('complete'),true);
  f.onWrite=payload=>{
   const result=f.result(payload),loan=result.state.loans[0];
   result.state.fundingRequests.push(clone(loan));if(inconsistent==='still-pending')result.state.loans=[];
   return result;
  };
  await f.controller.submitReview(f.input);
  assert.equal(f.controller.getState().success,'');assert.match(f.controller.getState().reviewError,/did not confirm the completed loan transfer/);assert.equal(f.nativeClicks,0);
 }
});

test('incomplete historical terms records require fresh explicit borrower consent',async()=>{
 for(const invalid of [{by:BORROWER,reference:REFERENCE},{...terms(),by:OTHER},{...terms(),reference:'TLB-OTHER'},{...terms(),at:'unknown'}]){
  const f=scenario();record(f.data.state).borrowerConfirmed=invalid;await f.open();assert.equal(f.controller.beginReview('collateral-placed'),true);
  await f.controller.submitReview({checked:true});assert.equal(f.posts().length,0);assert.match(f.controller.getState().reviewError,/explicitly accept/);
  await f.controller.submitReview({checked:true,acceptTerms:true});assert.equal(f.posts().length,1);assert.ok(f.controller.getState().success);
 }
});

test('legacy open verification restarts manually on the same trade and preserves already reserved funds',()=>{
 const d=data('funds_added',BORROWER),loan=record(d.state);loan.tradeFlow.verificationMode=undefined;loan.tradeFlow.version=1;loan.tradeFlow.stage='funds_reviewed';
 assert.equal(loanTradeActions(d,loan)['collateral-placed'],true);assert.equal(loanTradeActions(d,loan).complete,false);
 loan.tradeFlow.verificationMode='manual';loan.tradeFlow.stage='collateral_placed';d.user.id=OWNER;d.role='owner';d.state.testDate='2026-11-17';d.state.bankOnline=false;d.state.borrowers[BORROWER].flags=[{reason:'New lending paused'}];
 assert.equal(loanTradeActions(d,loan)['funds-added'],true);
 delete loan.tradeFlow.reservedBy;assert.equal(loanTradeActions(d,loan)['funds-added'],false);
});

test('final staff confirmation stays accessible on a finished generic trade page and closes the ticket menu',async()=>{
 const f=scenario('complete');f.context={...f.context,route:'https://www.torn.com/trade.php',tradeId:null,reference:'Trade',referenceEvidence:'unclassified'};
 await f.controller.setOpen(true);f.controller.select('LOAN-1');assert.equal(f.controller.beginReview('complete'),true);await f.controller.submitReview(f.input);
 assert.equal(f.posts().length,1);assert.equal(f.controller.getState().open,false);assert.match(f.controller.getState().success,/Trade ticket closed/);assert.equal(f.updated,1);
 for(const patch of [{reference:'TLB-OTHER',referenceEvidence:'loan-reference'},{reference:'Different item sale',referenceEvidence:'description'},{tradeId:'11687900'}]){
  const conflicting=scenario('complete');conflicting.context={...f.context,...patch};await conflicting.controller.setOpen(true);conflicting.controller.select('LOAN-1');assert.equal(conflicting.controller.beginReview('complete'),false);assert.equal(conflicting.posts().length,0);
 }
});

test('passive manual state refresh leaves open forms and saving work alone',async()=>{
 const f=scenario();await f.open();assert.equal(f.controller.beginReview(f.action),true);await f.controller.refreshIfIdle();assert.equal(f.calls.length,1);assert.ok(f.controller.getState().review);
 f.controller.cancelReview();await f.controller.refreshIfIdle();assert.equal(f.calls.length,2);assert.equal(f.controller.getState().selectedLoanId,'LOAN-1');
 assert.equal(f.controller.beginReview(f.action),true);const pending=deferred();f.onWrite=()=>pending.promise;const submit=f.controller.submitReview(f.input);await tick();await f.controller.refreshIfIdle();assert.equal(f.calls.length,4);
 pending.resolve(f.result(f.posts()[0].payload));await submit;assert.equal(f.updated,1);
});

test('collateral and funds confirmations require the currently opened native trade',async()=>{
 for(const action of ['collateral-placed','funds-added'])for(const reference of [null,REFERENCE]){
  const f=scenario(action);f.context={...f.context,route:'https://www.torn.com/trade.php',tradeId:null,reference};
  await f.controller.setOpen(true);f.controller.select('LOAN-1');assert.equal(f.controller.beginReview(action),false);
  await f.controller.submitReview(f.input);assert.equal(f.posts().length,0);assert.match(f.controller.getState().reviewError,/linked Torn trade/);
 }
});

test('manual refresh before the first confirmation and on legacy verification is read-only',async()=>{
 for(const legacy of [false,true]){
  const f=scenario();if(legacy)record(f.data.state).tradeFlow={version:1,stage:'collateral_placed',nativeTradeId:NATIVE,staffId:OWNER};
  await f.open();assert.equal(f.controller.beginReview('refresh'),true);
  f.onWrite=()=>({...clone(f.data),tradeCheck:{verificationMode:'manual',reference:REFERENCE,intentId:INTENT,nativeTradeId:NATIVE,stage:'',ready:false,...(legacy?{requiresManualRestart:true}:{})}});
  await f.controller.submitReview({checked:true});assert.ok(f.controller.getState().success);assert.equal(f.posts().length,1);assert.equal(f.posts()[0].payload.action,'refresh');assert.equal(f.posts()[0].payload.manual,true);assert.equal(Object.hasOwn(f.posts()[0].payload,'key'),false);
 }
});

test('authoritative stale-terms refresh enables genuine reconfirmation through a fresh unchanged preflight',async()=>{
 const f=scenario();f.data=data('funds_added',BORROWER);record(f.data.state).rate=.02;
 const check={verificationMode:'manual',reference:REFERENCE,intentId:INTENT,nativeTradeId:NATIVE,stage:'funds_added',ready:false,requiresManualRestart:true,requiresTermsAcceptance:true,reason:'The approved terms changed. Confirm the current terms and collateral again.'};
 f.onWrite=payload=>payload.action==='refresh'?{...clone(f.data),tradeCheck:check}:undefined;
 await f.open();assert.equal(f.controller.beginReview('collateral-placed'),false);assert.equal(f.controller.beginReview('refresh'),true);
 await f.controller.submitReview({checked:true});assert.equal(f.posts().length,1);
 assert.equal(f.controller.beginReview('collateral-placed'),true);assert.equal(f.controller.getState().review.requiresTermsAcceptance,true);
 await f.controller.submitReview({checked:true});assert.equal(f.posts().length,1);assert.match(f.controller.getState().reviewError,/explicitly accept/);
 await f.controller.submitReview({checked:true,acceptTerms:true});assert.equal(f.posts().length,2);assert.equal(f.posts()[1].payload.acceptTerms,true);assert.equal(f.posts()[1].payload.termsRevision,0);assert.equal(f.posts()[1].payload.reviewRevision,0);assert.ok(f.controller.getState().success);
});

test('a saved funds confirmation with an acceptance hold does not announce an available Accept control',async()=>{
 const f=scenario('funds-added');await f.open();f.controller.beginReview('funds-added');
 f.onWrite=payload=>{const result=f.result(payload);result.tradeCheck.ready=false;result.tradeCheck.acceptanceBlockedReason='The bank is offline; staff must review acceptance.';return result;};
 await f.controller.submitReview(f.input);assert.equal(f.controller.getState().reviewError,'');assert.match(f.controller.getState().success,/Loan funds confirmed/);assert.match(f.controller.getState().success,/bank is offline/);assert.doesNotMatch(f.controller.getState().success,/now use|Accept control is available/);
});
