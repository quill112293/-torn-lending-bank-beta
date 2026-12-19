import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFile} from 'node:fs/promises';
import {handle} from '../dist/worker.mjs';
import TB from '../lib/engine.js';
import {applyAction} from '../lib/operations.js';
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

test('rent-to-own applies and signs through the Worker with revision and retry checks',async()=>{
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
});
