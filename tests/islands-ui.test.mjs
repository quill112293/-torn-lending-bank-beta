import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {JSDOM} from 'jsdom';
import TB from '../lib/engine.js';
import {islandPaymentPlan} from '../lib/islands.js';
import {applyAction,project} from '../lib/operations.js';

const directory=await mkdtemp(join(process.cwd(),'node_modules/.bank-island-ui-'));
test.after(()=>rm(directory,{recursive:true,force:true}));
const outfile=join(directory,'render.cjs');
await build({stdin:{contents:`
 import React,{act} from 'react';
 import {createRoot} from 'react-dom/client';

 import BankClient from './src/BankClient.tsx';

 export {act};
 export const mount=(element,props)=>{const root=createRoot(element);root.render(React.createElement(BankClient,props));return root;};

`,resolveDir:process.cwd(),loader:'tsx'},outfile,bundle:true,external:['react','react-dom/client','react-dom/server'],platform:'node',format:'cjs',jsx:'automatic',logLevel:'silent'});
const {mount,act}=await import(pathToFileURL(outfile));
function setupDom(){
  const dom=new JSDOM('<div id="root"></div>',{url:'https://bank.example/',pretendToBeVisual:true});
  const saved=new Map();
  const globals={FormData:dom.window.FormData,window:dom.window,document:dom.window.document,location:dom.window.location,localStorage:dom.window.localStorage,navigator:dom.window.navigator,requestAnimationFrame:dom.window.requestAnimationFrame.bind(dom.window),cancelAnimationFrame:dom.window.cancelAnimationFrame.bind(dom.window),IS_REACT_ACT_ENVIRONMENT:true};
  for(const [name,value] of Object.entries(globals)){saved.set(name,Object.getOwnPropertyDescriptor(globalThis,name));Object.defineProperty(globalThis,name,{value,writable:true,configurable:true});}
  return {dom,close(){
   for(const [name,descriptor] of saved)if(descriptor)Object.defineProperty(globalThis,name,descriptor);else delete globalThis[name];
   dom.window.close();
  }};
}

test('Private Islands navigation and owner registration work through the bank client',async()=>{
 const {dom,close}=setupDom();let root;
 try{
  let state=TB.seed(TB.newState());
  const user={id:state.actorId,name:'Owner',profile:{networth:1e9}};
  const transport={ready:Promise.resolve(),getSavedKey:()=>'',canRestore:()=>true,hasSession:()=>true,notice:()=>'',diagnostics:()=>({}),request:async(path,body)=>{
   assert.equal(path,'bank');
   if(body){assert.equal(body.action,'islands');state=applyAction(state,user.id,body.action,body.payload);}
   return {...project(state,user.id),user};
  }};
  await act(async()=>{root=mount(document.getElementById('root'),{transport,bankOrigin:'https://bank.example',keyRole:'Lender',active:false,native:false});});
  const click=async el=>act(async()=>{el.click()});
  await click(document.querySelector('[data-bank-tab="Private Islands"]'));
  const main=document.querySelector('main');
  assert.match(main.textContent,/Private Island Rent-to-Own Only/);
  assert.match(main.textContent,/1,694,780,000/);
  const form=main.querySelector('form');
  form.elements.namedItem('id').value='248';
  form.elements.namedItem('name').value='Seaside';
  await click(form.elements.namedItem('owned'));
  await click(form.querySelector('button'));
  assert.equal(state.islands.inventory[0].id,'248');
  assert.match(main.textContent,/Seaside/);
  for(const title of ['Agreements','Import','Permissions','Settings','History','Inventory']){
   await click([...main.querySelectorAll('button')].find(b=>b.textContent===title));
   assert.equal(main.querySelector('button[aria-pressed="true"]').textContent,title);
  }
 }finally{if(root)await act(async()=>root.unmount());close();}
});

test('customer signs and can request catch-up from the agreement after a missed renewal',async t=>{
 const start=Date.UTC(2026,11,19,20);
 t.mock.timers.enable({apis:['Date'],now:start});
 const {close}=setupDom();let root;
 try {
  let state=TB.seed(TB.newState());
  const owner=state.actorId;
  const user={id:'9000001',name:'Customer',profile:{networth:1e9}};
  state=applyAction(state,owner,'islands',{op:'register',id:'248',name:'Seaside',cost:1678000000,owned:true});
  state=applyAction(state,owner,'islands',{op:'listing',id:'248',status:'listed'});
  const transport={ready:Promise.resolve(),getSavedKey:()=>'',canRestore:()=>true,hasSession:()=>true,notice:()=>'',diagnostics:()=>({}),request:async(path,body)=>{
   assert.equal(path,'bank');
   if(body)state=applyAction(state,user.id,body.action,body.payload);
   return {...project(state,user.id),user};
  }};
  await act(async()=>{root=mount(document.getElementById('root'),{transport,bankOrigin:'https://bank.example',keyRole:'Borrower',active:false,native:false});});
  const click=async el=>act(async()=>{assert.ok(el);el.click();});
  const button=label=>[...document.querySelectorAll('main button')].find(el=>el.textContent===label);
  await click(document.querySelector('[data-bank-tab="Private Islands"]'));
  await click(button('Inventory'));
  await click(button('Apply for Seaside'));
  assert.match(document.querySelector('main').textContent,/1,610,041,000/);
  await click(button('Submit application'));
  assert.equal(state.islands.applications[0].status,'approved');
  await click(button('Sign rent-to-own agreement'));
  assert.equal(state.islands.contracts.length,0);
  await click(document.querySelector('main input[name="notice"]'));
  await click(button('Sign rent-to-own agreement'));
  assert.equal(state.islands.contracts.length,1);
  assert.match(document.querySelector('main').textContent,/Awaiting first verified payment/);
  const completedAt=new Date(start).toISOString();
  state=applyAction(state,owner,'islands',{op:'verifyInitialPayment',id:'248',kind:'down'},TB.today(),{islandPayment:{
    reference:'torn-api-trade:500',tradeId:'500',amount:84739000,completedAt,source:'Torn API trade'
  }});
  state=applyAction(state,owner,'islands',{op:'recordRentalManually',id:'248',kind:'firstRental',checked:true,amount:100e6,
    days:100,reference:'FIRST-248',completedAt:completedAt.slice(0,19),evidence:'Confirmed receipt in Torn'});
  t.mock.timers.setTime(start+101*86400000);
  await act(async()=>{root.unmount();});
  await act(async()=>{root=mount(document.getElementById('root'),{transport,bankOrigin:'https://bank.example',keyRole:'Borrower',active:false,native:false});});
  await click(document.querySelector('[data-bank-tab="Private Islands"]'));
  assert.match(document.querySelector('main').textContent,/Renewal · Grace period/);
  await click(button('Use exact payoff'));
  assert.equal(document.querySelector('main input[name="amount"]').value,'1510041000');
  await click(button('Prepare extra payment'));
  assert.equal(state.islands.contracts[0].extraRequests[0].amount,1510041000);
  assert.match(document.querySelector('main').textContent,/Extra payment awaiting verification/);
  await click(button('Request catch-up offer'));
  assert.equal(state.islands.contracts[0].catchUpRequests[0].status,'pending');
  assert.match(document.querySelector('main').textContent,/Catch-up request awaiting owner approval/);
 }finally{if(root)await act(async()=>root.unmount());close();}
});

test('the owner can verify a cleared handover from Agreements and see it closed',async()=>{
 const {close}=setupDom();let root;
 try {
  let state=TB.seed(TB.newState());
  const user={id:state.actorId,name:'Owner',profile:{networth:1e9}},customer='9000001';
  const key='MockOwnerKey0001',at='2026-01-01T20:00:00.000Z';
  state=applyAction(state,user.id,'islands',{op:'register',id:'248',name:'Seaside',cost:1678000000,owned:true});
  state.islands.inventory[0].status='assigned';
  state.islands.contracts.push({id:'248',customer,status:'paid_in_full',signature:{by:customer,at},transferAfter:at,
    terms:{grandfathered:false,price:200e6,downRequired:100e6,down:100e6,regular:50e6,extra:50e6,refund:50,installment:50e6,days:50,
      ...islandPaymentPlan(200e6,100e6,50e6,50)}});
  const transport={ready:Promise.resolve(),getSavedKey:()=>key,canRestore:()=>true,hasSession:()=>true,notice:()=>'',diagnostics:()=>({}),request:async(path,body)=>{
   assert.equal(path,'bank');
   if(body){
    assert.equal(body.action,'islands');
    assert.deepEqual(body.payload,{op:'verifyHandover',id:'248',key});
    state=applyAction(state,user.id,body.action,body.payload,TB.today(),{islandHandover:{propertyId:'248',customer,source:'Torn property lookup'}});
   }
   return {...project(state,user.id),user};
  }};
  await act(async()=>{root=mount(document.getElementById('root'),{transport,bankOrigin:'https://bank.example',keyRole:'Lender',active:false,native:false});});
  const click=async el=>act(async()=>{assert.ok(el);el.click();});
  const button=label=>[...document.querySelectorAll('main button')].find(el=>el.textContent===label);
  await click(document.querySelector('[data-bank-tab="Private Islands"]'));
  await click(button('Agreements'));
  assert.match(document.querySelector('main').textContent,/Paid in full · transfer pending/);
  await click(button('Verify Torn ownership and close agreement'));
  assert.match(document.querySelector('main').textContent,/Completed · ownership verified in Torn/);
  assert.equal(button('Verify Torn ownership and close agreement'),undefined);
  await click(button('Inventory'));
  assert.match(document.querySelector('main').textContent,/Transferred · Customer 9000001/);
  assert.equal(button('List in beta'),undefined);
 }finally{if(root)await act(async()=>root.unmount());close();}
});

test('the owner sees the approved refund amount and can verify a completed payout from Agreements',async()=>{
 const {close}=setupDom();let root;
 try {
  let state=TB.seed(TB.newState());
  const user={id:state.actorId,name:'Owner',profile:{networth:1e9}},customer='9000001';
  const key='MockOwnerKey0001',at='2026-01-01T20:00:00.000Z';
  const change=(op,fields={})=>applyAction(state,user.id,'islands',{op,id:'248',...fields});
  state=change('register',{name:'Seaside',cost:200e6,owned:true});
  state.islands.inventory[0].status='assigned';
  state.islands.contracts.push({id:'248',customer,status:'active',signature:{by:customer,at},nextDueAt:at,
    terms:{grandfathered:false,price:202e6,downRequired:100e6,down:100e6,regular:50e6,extra:0,refund:50,installment:50e6,days:50,
      ...islandPaymentPlan(202e6,100e6,50e6,50)}});
  state=change('requestRefund',{note:'Customer requested cancellation'});
  const transport={ready:Promise.resolve(),getSavedKey:()=>key,canRestore:()=>true,hasSession:()=>true,notice:()=>'',diagnostics:()=>({}),request:async(path,body)=>{
   assert.equal(path,'bank');
   if(body){
    assert.equal(body.action,'islands');
    if(body.payload.op==='approveRefund'){
     assert.equal(body.payload.amount,50e6);
     state=applyAction(state,user.id,body.action,body.payload);
    }else{
     const refundId=state.islands.contracts[0].refund.id;
     assert.deepEqual(body.payload,{op:'verifyRefund',id:'248',refundId,tradeId:'11901',key});
     state=applyAction(state,user.id,body.action,body.payload,TB.today(),{islandRefund:{
       reference:'torn-api-trade:11901',tradeId:'11901',lookupId:'11901',amount:50e6,completedAt:new Date().toISOString()
     }});
    }
   }
   return {...project(state,user.id),user};
  }};
  await act(async()=>{root=mount(document.getElementById('root'),{transport,bankOrigin:'https://bank.example',keyRole:'Lender',active:false,native:false});});
  const click=async el=>act(async()=>{assert.ok(el);el.click();});
  const button=label=>[...document.querySelectorAll('main button')].find(el=>el.textContent===label);
  await click(document.querySelector('[data-bank-tab="Private Islands"]'));
  await click(button('Agreements'));
  const approval=button('Approve cancellation and refund').form;
  approval.elements.note.value='Reviewed signed terms and all Torn payments';
  await click(approval.elements.checked);
  await click(button('Approve cancellation and refund'));
  assert.match(document.querySelector('main').textContent,/Send a cash-only trade of \$50,000,000 to customer 9000001/);
  const verification=button('Verify Torn refund payout');
  verification.form.elements.tradeId.value='11901';
  await click(verification);
  assert.match(document.querySelector('main').textContent,/Refund paid and verified/);
  assert.equal(button('Verify Torn refund payout'),undefined);
 }finally{if(root)await act(async()=>root.unmount());close();}
});

test('the owner records a payment correction from Agreements and sees the original receipt and revised balance',async()=>{
 const {close}=setupDom();let root;
 try {
  let state=TB.seed(TB.newState());
  const user={id:state.actorId,name:'Owner',profile:{networth:1e9}},customer='9000001',reference='torn-api-trade:2233';
  const at='2026-01-01T20:00:00.000Z';
  state=applyAction(state,user.id,'islands',{op:'register',id:'248',name:'Seaside',cost:200e6,owned:true});
  state.islands.inventory[0].status='assigned';
  state.islands.contracts.push({id:'248',customer,status:'paid_in_full',signature:{by:customer,at},transferAfter:at,
    payments:[{kind:'extra',reference,amount:100e6,purchaseCredit:100e6,newRefundable:50e6,completedAt:at}],
    terms:{grandfathered:false,price:200e6,downRequired:50e6,down:50e6,regular:50e6,extra:100e6,refund:50,installment:50e6,days:50,
      ...islandPaymentPlan(200e6,50e6,50e6,50)}});
  state=applyAction(state,customer,'islands',{op:'openDispute',id:'248',kind:'payment',reference,evidence:'The Torn receipt shows ten million.'});
  const transport={ready:Promise.resolve(),getSavedKey:()=>'',canRestore:()=>true,hasSession:()=>true,notice:()=>'',diagnostics:()=>({}),request:async(path,body)=>{
   assert.equal(path,'bank');
   if(body)state=applyAction(state,user.id,body.action,body.payload);
   return {...project(state,user.id),user};
  }};
  await act(async()=>{root=mount(document.getElementById('root'),{transport,bankOrigin:'https://bank.example',keyRole:'Lender',active:false,native:false});});
  const click=async el=>act(async()=>{assert.ok(el);el.click();});
  const button=label=>[...document.querySelectorAll('main button')].find(el=>el.textContent===label);
  await click(document.querySelector('[data-bank-tab="Private Islands"]'));
  await click(button('Agreements'));
  const main=document.querySelector('main');
  assert.match(main.textContent,/Resolve the open payment dispute before handover/);
  assert.equal(button('Verify Torn ownership and close agreement'),undefined);
  const review=button('Record dispute decision').form;
  await act(async()=>{
   review.elements.decision.value='upheld';
   review.elements.decision.dispatchEvent(new window.Event('change',{bubbles:true}));
  });
  review.elements.amount.value='10000000';
  review.elements.evidence.value='Confirmed the $10M in Torn.';
  await click(button('Record dispute decision'));
  assert.match(main.textContent,/Payment \$100,000,000 to \$10,000,000/);
  assert.match(main.textContent,/Purchase balance \$0 to \$90,000,000/);
  assert.equal(state.islands.contracts[0].payments[0].amount,100e6);
 }finally{if(root)await act(async()=>root.unmount());close();}
});
