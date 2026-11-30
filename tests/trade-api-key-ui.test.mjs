import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {JSDOM} from 'jsdom';
import {customKeyLink} from '../src/key-link.js';

const directory=await mkdtemp(join(process.cwd(),'node_modules/.trade-api-key-ui-'));
test.after(()=>rm(directory,{recursive:true,force:true}));
const outfile=join(directory,'render.cjs');
await build({stdin:{contents:`
 import React,{act} from 'react';
 import {createRoot} from 'react-dom/client';
 import {renderToStaticMarkup} from 'react-dom/server';
 import {TradeApiKey,TradeLoanDetails} from './src/trade-loan-details.tsx';
 export {act};
 export const render=props=>renderToStaticMarkup(React.createElement(TradeApiKey,props));
 export const renderPanel=model=>renderToStaticMarkup(React.createElement(TradeLoanDetails,{model}));
 export const mount=(element,props)=>{const root=createRoot(element);root.render(React.createElement(TradeApiKey,props));return root;};
 export const mountPanelView=(element,model)=>{const root=createRoot(element);root.render(React.createElement(TradeLoanDetails,{model}));return root;};
 export const updatePanel=(root,model)=>root.render(React.createElement(TradeLoanDetails,{model}));
`,resolveDir:process.cwd(),loader:'tsx'},outfile,bundle:true,external:['react','react-dom/client','react-dom/server'],platform:'node',format:'cjs',jsx:'automatic',logLevel:'silent'});
const {render,renderPanel,mount,mountPanelView,updatePanel,act}=await import(pathToFileURL(outfile));
const model=(changes={})=>({open:true,loading:false,saving:false,savedKeyAvailable:false,apiKeySaving:false,apiKeyError:'',apiKeyMessage:'',selectedLoanId:'',context:{page:true,accountId:'1234567'},data:{user:{id:'1234567'},role:'borrower',state:{loans:[],fundingRequests:[],applications:[]}},...changes});

test('trade panel offers the official scoped key link for the signed-in borrower or staff',()=>{
 for(const role of ['borrower','owner','vault','staff']){
  const current=model();current.data.role=role;
  const dom=new JSDOM(renderPanel(current)),link=[...dom.window.document.querySelectorAll('a')].find(node=>node.textContent==='Create API Key');
  assert.ok(link);assert.equal(link.href,customKeyLink(role==='borrower'?'Borrower':'Lender'));
  assert.equal(link.target,'_blank');assert.equal(link.rel,'noopener noreferrer');
  const input=dom.window.document.querySelector('input[name="tornApiKey"]');
  assert.equal(input.type,'password');assert.equal(input.value,'');assert.equal(input.autocomplete,'off');
  assert.equal(input.getAttribute('autocapitalize'),'none');assert.equal(input.getAttribute('spellcheck'),'false');
  assert.match(dom.window.document.body.textContent,/copy it, then return to this trade/);
  assert.match(dom.window.document.body.textContent,/Save key & refresh/);
  dom.window.close();
 }
});

test('saved keys stay hidden and unavailable bank sessions cannot submit a replacement',()=>{
 const saved=render({model:model({savedKeyAvailable:true})});
 assert.match(saved,/Create API Key/);assert.match(saved,/Use another key/);assert.doesNotMatch(saved,/<input/);
 const signedOut=render({model:model({data:null})});
 assert.match(signedOut,/Create API Key/);assert.match(signedOut,/sign in before saving/);assert.doesNotMatch(signedOut,/<form|<input/);
});

async function fixture(run){
 const dom=new JSDOM('<div id="root"></div>',{url:'https://www.torn.com/trade.php#step=view&ID=11687899',pretendToBeVisual:true}),saved=new Map();
 for(const [name,value] of Object.entries({window:dom.window,document:dom.window.document,navigator:dom.window.navigator,IS_REACT_ACT_ENVIRONMENT:true})){
  saved.set(name,Object.getOwnPropertyDescriptor(globalThis,name));Object.defineProperty(globalThis,name,{value,writable:true,configurable:true});
 }
 let root;
 try{
  await run({dom,async mount(props){await act(async()=>{root=mount(document.getElementById('root'),props);});return root;},async mountPanel(current){await act(async()=>{root=mountPanelView(document.getElementById('root'),current);});},async repaintPanel(current){await act(async()=>updatePanel(root,current));},async submit(){await act(async()=>document.querySelector('form').dispatchEvent(new dom.window.Event('submit',{bubbles:true,cancelable:true})));}});
 }finally{
  if(root)await act(async()=>root.unmount());
  for(const [name,descriptor] of saved)if(descriptor)Object.defineProperty(globalThis,name,descriptor);else delete globalThis[name];
  dom.window.close();
 }
}

test('creating a replacement exposes the local password field and saving clears its value',async()=>fixture(async({dom,mount,submit})=>{
 const key='TradeKeyTest0001',calls=[];
 await mount({model:model({savedKeyAvailable:true}),onSave:async value=>{calls.push(value);return true;}});
 const link=[...document.querySelectorAll('a')].find(node=>node.textContent==='Create API Key');
 link.addEventListener('click',event=>event.preventDefault(),{once:true});
 await act(async()=>link.dispatchEvent(new dom.window.MouseEvent('click',{bubbles:true,cancelable:true})));
 const input=document.querySelector('[name="tornApiKey"]');assert.ok(input);input.value=' '+key+' ';
 await submit();assert.deepEqual(calls,[' '+key+' ']);assert.equal(input.value,'');
 assert.equal(document.querySelector('[name="tornApiKey"]'),null);
 assert.doesNotMatch(document.body.innerHTML,new RegExp(key));assert.equal(link.href,customKeyLink('Borrower'));
}));

test('an in-progress key save locks the form and cannot submit twice',async()=>fixture(async({mount,submit})=>{
 let calls=0;await mount({model:model({apiKeySaving:true}),onSave:async()=>{calls++;return true;}});
 assert.equal(document.querySelector('input').disabled,true);assert.equal(document.querySelector('button[type="submit"]').disabled,true);
 assert.match(document.querySelector('button[type="submit"]').textContent,/Saving key/);
 await submit();assert.equal(calls,0);
}));

test('rejected saves clear the pasted secret and expose accessible feedback',async()=>fixture(async({mount,submit})=>{
 const key='TradeKeyTest0001';
 await mount({model:model({apiKeyError:'Use the key for your current Torn account.'}),onSave:async()=>false});
 const input=document.querySelector('input');input.value=key;
 await submit();assert.equal(input.value,'');assert.equal(input.getAttribute('aria-invalid'),'true');
 const feedback=document.querySelector('[role="alert"]');assert.match(feedback.textContent,/current Torn account/);
 assert.ok(input.getAttribute('aria-describedby').split(' ').includes(feedback.id));assert.equal(document.activeElement,feedback);
 assert.doesNotMatch(document.body.innerHTML,new RegExp(key));
}));

test('background refresh preserves a same-account key draft while an account change clears it',async()=>fixture(async({dom,mountPanel,repaintPanel})=>{
 const current=model({savedKeyAvailable:true});await mountPanel(current);
 const link=[...document.querySelectorAll('a')].find(node=>node.textContent==='Create API Key');
 link.addEventListener('click',event=>event.preventDefault(),{once:true});
 await act(async()=>link.dispatchEvent(new dom.window.MouseEvent('click',{bubbles:true,cancelable:true})));
 const input=document.querySelector('[name="tornApiKey"]');input.value='BBBBBBBBBBBBBBBB';
 await repaintPanel({...current,data:null,loading:true});
 assert.equal(document.querySelector('[name="tornApiKey"]'),input);assert.equal(input.value,'BBBBBBBBBBBBBBBB');assert.equal(input.disabled,true);
 await repaintPanel(current);
 assert.equal(document.querySelector('[name="tornApiKey"]'),input);assert.equal(input.value,'BBBBBBBBBBBBBBBB');assert.equal(input.disabled,false);
 await repaintPanel({...current,data:null,loading:true,context:{...current.context,accountId:'7654321'}});
 assert.equal(input.isConnected,false);assert.notEqual(document.querySelector('[name="tornApiKey"]'),input);
 assert.doesNotMatch(document.body.innerHTML,/BBBBBBBBBBBBBBBB/);
}));
