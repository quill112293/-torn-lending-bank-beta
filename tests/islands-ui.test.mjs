import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {JSDOM} from 'jsdom';
import TB from '../lib/engine.js';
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
  assert.match(main.textContent,/Rent-to-own only/);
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
