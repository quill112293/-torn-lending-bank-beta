import test,{afterEach} from 'node:test';
import assert from 'node:assert/strict';
import {createTradeLoanDetailsController} from '../src/trade-loan-match.js';
import {createTransport} from '../src/transport.js';

const origin='https://example-bank.workers.dev',account='1234567';
const oldKey='A'.repeat(16),newKey='B'.repeat(16),oldToken='a'.repeat(64),newToken='b'.repeat(64);
const native=()=>({page:true,route:'https://www.torn.com/trade.php#step=view&ID=11687899',accountId:account,tradeId:'11687899',reference:'TLB-FIRST',referenceEvidence:'description',ambiguous:false});
const bank=()=>({role:'borrower',user:{id:account},state:{loans:[],fundingRequests:[
 {id:'LOAN-1',borrowerId:account,reference:'TLB-FIRST',status:'approved',principal:100e6,collateralTrade:{uiTradeId:'11687899'}},
 {id:'LOAN-2',borrowerId:account,reference:'TLB-SECOND',status:'approved',principal:50e6,collateralTrade:{uiTradeId:'11687900'}}
]}});
const json=(data,status=200)=>({status,responseText:JSON.stringify(data)});
const deferred=()=>{let resolve;const promise=new Promise(done=>{resolve=done;});return {promise,resolve};};

function fixture({check,link,writeFails=false,bankRead}={}){
 let stored={origin,token:oldToken,expiresAt:0,apiKey:oldKey},context=native(),writes=0,profile={id:account,networth:500e6,job:{company_id:4567}};
 const calls=[],models=[];
 const store={read:async()=>structuredClone(stored),write:async value=>{writes++;if(writeFails)throw Error('Storage unavailable');stored=structuredClone(value);},remove:async()=>{stored=null;}};
 globalThis.PDA_httpGet=async(url,headers)=>{calls.push({path:'bank',headers});return bankRead?bankRead(calls.filter(call=>call.path==='bank').length):json({...bank(),user:{id:account,profile}});};
 globalThis.PDA_httpPost=async(url,headers,body)=>{
  const path=url.split('/').at(-1),payload=JSON.parse(body);calls.push({path,headers,payload});
  if(path==='check')return check?check(payload):json({profile:{id:account}});
  if(path==='link'){profile={id:account};return link?link(payload):json({id:account,token:newToken,expiresAt:0});}
  assert.fail('Unexpected request '+path);
 };
 const transport=createTransport(origin,{native:true,store});
 const controller=createTradeLoanDetailsController({transport,readContext:()=>context,onChange:model=>models.push(structuredClone(model))});
 return {controller,transport,store,calls,models,getStored:()=>stored,writes:()=>writes,setContext:value=>{context=value;}};
}
afterEach(()=>{delete globalThis.PDA_httpGet;delete globalThis.PDA_httpPost;});

test('trade-menu key save verifies ownership, persists through the shared transport and refreshes the same selection without a trade write',async()=>{
 const f=fixture();await f.controller.setOpen(true);f.controller.select('LOAN-2');
 assert.equal(await f.controller.saveApiKey(' \n'+newKey+'\t '),true);
 assert.deepEqual(f.calls.map(call=>call.path),['bank','check','bank']);
 assert.deepEqual(f.calls[1].payload,{key:newKey});
 assert.equal(f.calls[1].headers.Authorization,'Bearer '+oldToken);
 assert.equal(f.calls[2].headers.Authorization,'Bearer '+oldToken);
 assert.equal(f.getStored().token,oldToken);assert.equal(f.controller.getState().data.user.profile.networth,500e6);assert.deepEqual(f.controller.getState().data.user.profile.job,{company_id:4567});
 assert.equal(f.controller.getState().selectedLoanId,'LOAN-2');
 assert.equal(f.controller.getState().savedKeyAvailable,true);assert.equal(f.controller.getState().apiKeySaving,false);
 assert.equal(f.controller.getState().review,null);assert.match(f.controller.getState().apiKeyMessage,/saved on this device.*refreshed/);
 assert.equal(f.getStored().apiKey,newKey);assert.equal(f.writes(),1);
 const reopened=createTransport(origin,{native:true,store:f.store});await reopened.ready;
 assert.equal(reopened.getSavedKey(),newKey);assert.equal(reopened.isRemembered(),true);
 for(const model of f.models){assert.equal(JSON.stringify(model).includes(newKey),false);assert.equal(JSON.stringify(model).includes(oldKey),false);}
 assert.equal(JSON.stringify(f.transport.diagnostics()).includes(newKey),false);
});

test('invalid key input and unconfirmed current account cannot replace the saved credential',async()=>{
 const f=fixture();await f.controller.setOpen(true);
 for(const value of ['',null,'short','*'.repeat(16),newKey+'extra']){
  assert.equal(await f.controller.saveApiKey(value),false);assert.match(f.controller.getState().apiKeyError,/valid 16-character/);
 }
 f.setContext({...native(),accountId:'7654321'});
 assert.equal(await f.controller.saveApiKey(newKey),false);assert.match(f.controller.getState().apiKeyError,/current Torn account/);
 assert.deepEqual(f.calls.map(call=>call.path),['bank']);assert.equal(f.getStored().apiKey,oldKey);assert.equal(f.writes(),0);
});

test('wrong-account key response or backend ownership error never reaches login or persistence',async()=>{
 for(const mismatch of ['backend','response']){
  const f=fixture({check:async()=>mismatch==='backend'?json({error:'Use the API key belonging to your connected Torn account.'},400):json({profile:{id:'7654321'}})});
  await f.controller.setOpen(true);assert.equal(await f.controller.saveApiKey(newKey),false);
  assert.deepEqual(f.calls.map(call=>call.path),['bank','check']);assert.equal(f.getStored().apiKey,oldKey);assert.equal(f.writes(),0);
  assert.match(f.controller.getState().apiKeyError,/API key belonging to/);assert.equal(f.controller.getState().apiKeySaving,false);
 }
});

test('navigation, closing and account changes during key verification stop before saving the key',async()=>{
 for(const change of ['navigation','close','account']){
  const checked=deferred(),started=deferred();
  const f=fixture({check:()=>{started.resolve();return checked.promise;}});await f.controller.setOpen(true);
  const saving=f.controller.saveApiKey(newKey);await started.promise;
  assert.equal(f.controller.getState().apiKeySaving,true);assert.equal(await f.controller.saveApiKey(newKey),false);
  assert.equal(f.controller.beginReview('refresh'),false);assert.equal(f.controller.refresh(),undefined);
  f.controller.select('LOAN-2');assert.equal(f.controller.getState().selectedLoanId,'LOAN-1');
  if(change==='close')await f.controller.setOpen(false);
  else {f.setContext(change==='account'?{...native(),accountId:'7654321'}:{...native(),route:'https://www.torn.com/trade.php#step=view&ID=11687900',tradeId:'11687900'});await f.controller.contextChanged();}
  checked.resolve(json({profile:{id:account}}));assert.equal(await saving,false);
  assert.equal(f.calls.some(call=>call.path==='link'),false);assert.equal(f.getStored().apiKey,oldKey);assert.equal(f.writes(),0);
  assert.equal(f.controller.getState().apiKeySaving,false);assert.equal(f.controller.getState().apiKeyMessage,'');
 }
});

test('failed key save preserves the old key and redacts both credentials from its feedback',async()=>{
 const f=fixture({check:async()=>json({error:'Rejected key '+newKey+' after '+oldKey+' key='+newKey},400)});
 await f.controller.setOpen(true);assert.equal(await f.controller.saveApiKey(newKey),false);
 assert.equal(f.getStored().apiKey,oldKey);assert.equal(f.writes(),0);
 assert.match(f.controller.getState().apiKeyError,/Rejected key \[redacted\]/);
 for(const model of f.models){assert.equal(JSON.stringify(model).includes(newKey),false);assert.equal(JSON.stringify(model).includes(oldKey),false);}
 assert.deepEqual(f.calls.map(call=>call.path),['bank','check']);
});

test('a storage failure reports a session-only key instead of claiming it was saved on the device',async()=>{
 const f=fixture({writeFails:true});await f.controller.setOpen(true);
 assert.equal(await f.controller.saveApiKey(newKey),true);
 assert.equal(f.controller.getState().apiKeyMessage,'');assert.match(f.controller.getState().apiKeyError,/verified for this page.*could not save/);
 assert.equal(f.transport.getSavedKey(),newKey);assert.equal(f.transport.isRemembered(),false);assert.equal(f.getStored().apiKey,oldKey);
 assert.deepEqual(f.calls.map(call=>call.path),['bank','check','bank']);
});

test('a saved key remains saved if the following bank refresh fails and no trade step is retried',async()=>{
 const f=fixture({bankRead:async count=>count===1?json(bank()):json({error:'Bank unavailable'},503)});
 await f.controller.setOpen(true);assert.equal(await f.controller.saveApiKey(newKey),true);
 assert.equal(f.getStored().apiKey,newKey);assert.equal(f.controller.getState().data,null);
 assert.match(f.controller.getState().apiKeyMessage,/saved on this device.*Refresh the loan details/);
 assert.equal(f.controller.getState().error,'Bank unavailable');assert.equal(f.controller.getState().apiKeySaving,false);
 assert.deepEqual(f.calls.map(call=>call.path),['bank','check','bank']);
});

test('a replaced, cleared or forgotten session during verification cannot save the pending candidate key',async()=>{
 for(const change of ['replace','clear','forget']){
  const checked=deferred(),started=deferred(),replacementKey='C'.repeat(16);
  const f=fixture({check:()=>{started.resolve();return checked.promise;}});await f.controller.setOpen(true);
  const saving=f.controller.saveApiKey(newKey);await started.promise;
  if(change==='replace')await f.transport.request('link',{key:replacementKey},{remember:true});
  else await f.transport[change]();
  checked.resolve(json({profile:{id:account}}));assert.equal(await saving,false);
  assert.equal(f.transport.getSavedKey(),change==='replace'?replacementKey:'');
  if(change==='replace'){assert.equal(f.getStored().apiKey,replacementKey);assert.equal(f.getStored().token,newToken);assert.equal(f.writes(),1);}
  else {assert.equal(f.getStored(),null);assert.equal(f.writes(),0);}
  assert.match(f.controller.getState().apiKeyError,/login changed/);assert.equal(f.controller.getState().apiKeySaving,false);
 }
});

test('clearing the session while the verified key is being persisted removes it after the pending write',async()=>{
 const f=fixture();await f.controller.setOpen(true);
 const originalWrite=f.store.write,writeStarted=deferred(),finishWrite=deferred();
 f.store.write=async value=>{writeStarted.resolve();await finishWrite.promise;await originalWrite(value);};
 const saving=f.controller.saveApiKey(newKey);await writeStarted.promise;
 const clearing=f.transport.clear();finishWrite.resolve();await clearing;
 assert.equal(await saving,false);assert.equal(f.getStored(),null);assert.equal(f.transport.getSavedKey(),'');
 assert.equal(f.transport.hasSession(),false);assert.equal(f.controller.getState().apiKeySaving,false);
 assert.equal(f.calls.some(call=>call.path==='link'),false);
});

test('remembering a replacement key requires an active session and current context before an account request',async()=>{
 let writes=0;
 const transport=createTransport(origin,{native:true,store:{read:async()=>({origin,apiKey:oldKey}),write:async()=>{writes++;},remove:async()=>{}}});
 await assert.rejects(transport.rememberApiKey(newKey,account),/session ended/);
 assert.equal(transport.getSavedKey(),oldKey);assert.equal(writes,0);
 const f=fixture();await f.transport.ready;
 await assert.rejects(f.transport.rememberApiKey(newKey,account,{isCurrent:()=>false}),/current trade or Torn account changed/);
 assert.equal(f.calls.length,0);assert.equal(f.getStored().apiKey,oldKey);assert.equal(f.writes(),0);
});
