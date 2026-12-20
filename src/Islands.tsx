import {allLoanRecords} from '../lib/funding-lifecycle.js';
import React,{useState} from 'react';
import IslandApplications,{IslandApplicationForm} from './IslandApplications';
import IslandPayments from './IslandPayments';
import IslandRefund from './IslandRefund';
import IslandDisputes from './IslandDisputes';
import {islandNotice,islandTasks,quoteIsland} from '../lib/islands.js';

const cash=n=>'$'+n.toLocaleString('en-US');
const settingsLabels={markup:'Markup %',down:'Minimum down %',daily:'Minimum daily rate ($)',minimum:'Minimum instalment ($)',years:'Maximum years',agreements:'Active agreements per customer',offerHours:'Catch-up offer hours',expirations:'Expiry limit',graceHours:'Review grace hours',appeals:'Appeals per dispute'};
const initials={payments:'Payments',agreements:'Agreements',refunds:'Refunds',collateral:'Collateral',disputes:'Disputes'};
function Input({name,label,value=undefined,type='number',step=1,max=120}){
 return <label className="field">{label}<input required name={name} type={type} min={type==='number'?0:undefined} step={type==='number'?step:undefined} maxLength={type==='text'?max:undefined} defaultValue={value}/></label>
}
function Save({busy,children}){
 return <button className="primary" disabled={busy}>{busy?'Saving…':children}</button>
}
function data(e){e.preventDefault();return Object.fromEntries(new FormData(e.currentTarget))}
function Tasks({value,onChange}){
 return <div style={{display:'flex',gap:12,flexWrap:'wrap'}}>{islandTasks.map(task=><label key={task}><input type="checkbox" style={{width:'auto'}} checked={value.includes(task)} onChange={e=>onChange(e.target.checked?[...value,task]:value.filter(t=>t!==task))}/> {initials[task]}</label>)}</div>
}
function Permissions({staff,db,members,send,busy}){
 const [id,setId]=useState('');
 return <section className="card stack"><h2>Staff access</h2><p>Start with no access. Select which customers this person can see and which changes they can recommend. Only you can approve account changes.</p>
 <label className="field">Staff member<select value={id} onChange={e=>setId(e.target.value)}><option value="">Choose active staff</option>{staff.filter(p=>!p.disabled&&['staff','vault'].includes(p.role)).map(p=><option key={p.id} value={p.id}>{p.name} [{p.id}] {db.access[p.id]?'· Elevated':''}</option>)}</select></label>
 {id&&<Access key={id+JSON.stringify(db.access[id])} id={id} saved={db.access[id]} {...{members,send,busy}}/>}</section>
}
function Access({id,saved,members,send,busy}){
 const [enabled,enable]=useState(!!saved),[all,setAll]=useState(saved?.all||false),[customers,set]=useState(saved?.customers||{}),[defaults,defaultTo]=useState(saved?.defaults||[]),[q,search]=useState('');
 return <form className="stack" onSubmit={e=>{e.preventDefault();send({op:'access',staff:id,enabled,all,customers,defaults})}}>
 <label><input style={{width:'auto'}} type="checkbox" checked={enabled} onChange={e=>enable(e.target.checked)}/> Elevate for Private Islands</label>
 {enabled&&<><strong>Default recommendation permissions</strong><Tasks value={defaults} onChange={defaultTo}/>
 <label><input type="checkbox" style={{width:'auto'}} checked={all} onChange={e=>setAll(e.target.checked)}/> All current and future customers</label>
 <input className="search" type="search" placeholder="Search by name or Torn ID" value={q} onChange={e=>search(e.target.value)}/>
 <div className="stack" style={{maxHeight:360,overflowY:'auto'}}>{members.filter(([key,label])=>label.toLowerCase().includes(q.toLowerCase())).map(([key,label])=>{
 const selected=Object.hasOwn(customers,key),custom=Array.isArray(customers[key]);
 return <div className="card stack" key={key}><label className="field">{label}<select value={custom?'custom':selected?'default':'unset'} onChange={e=>{
 const v={...customers}; if(e.target.value==='unset')delete v[key];else v[key]=e.target.value==='default'?null:[];set(v)}}>
 <option value="unset">{all?'Use defaults':'No access'}</option>{!all&&<option value="default">Use defaults</option>}<option value="custom">Custom (empty = view only)</option></select></label>
 {custom&&<Tasks value={customers[key]} onChange={v=>set({...customers,[key]:v})}/>}</div>})}</div></>}
 <Save busy={busy}>{enabled?'Save staff access':'Remove access'}</Save></form>
}
function Import({members,db,send,busy}){
 return <form className="card stack" onSubmit={e=>{const a=data(e);send({...a,op:'import',confirm:a.confirm==='on'})}}>
 <h2>Record an existing agreement</h2><p className="notice amber">Record the opening totals once. Optional historical entries are checked against those totals and never added twice. This locks the original terms, reserves the property and makes the summary visible to the selected customer. It does not move funds or update loan collateral.</p>
 <label className="field">Private property<select name="id" required><option value="">Select property</option>{db.inventory.filter(p=>p.status==='private').map(p=><option key={p.id} value={p.id}>{p.name} [{p.id}]</option>)}</select></label>
 <label className="field">Customer<select name="customer" required><option value="">Check customer ID</option>{members.map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label>
 <Input name="reference" label="Original agreement reference" type="text" max={80}/>
 <div className="form-grid">{[['price','Agreed price ($)'],['down','Down payment paid ($)'],['regular','Instalments paid ($)'],['extra','Extra payments paid ($)'],['installment','Agreed instalment ($)'],['days','Days per instalment'],['pledged','Outstanding pledge ($)']].map(([name,label])=><Input key={name} {...{name,label}}/>)}
 <Input name="start" type="date" label="Start date"/><Input name="due" type="date" label="Next due date"/><Input name="refund" label="Original refund %" step={0.01}/></div>
 <details><summary>Optional itemized payment history</summary>
 <p>One payment per line. Use down, regular or extra. Enter whole dollars without commas. Include all payments or leave this blank.</p>
 <label className="field">Date | Type | Amount | Unique reference<textarea name="rows" maxLength={12000} rows={5} placeholder="2026-10-08 | regular | 100000000 | PI-001-02"/></label></details>
 <label className="field">Refund basis<select required name="basis" defaultValue=""><option value="">Select original formula</option><option value="all">All paid after applicable deductions</option><option value="down-extra">Down and extra payments only</option><option value="custom">Custom per signed terms</option></select></label>
 <label className="field">Pledged loan reference (required if pledged)<input name="pledgeRef" maxLength={120}/></label>
 <label className="field">Original terms, markup, exceptions and order of deductions<textarea name="original" required rows={4} maxLength={2000}/></label>
 <label><input style={{width:'auto'}} type="checkbox" required name="confirm"/> I checked the customer, terms and opening totals against the original agreement.</label>
 <Save busy={busy}>Save grandfathered agreement</Save></form>
}
export default function Islands({state,role,act,busy,verify,demo}){
 const db=state.islands,owner=role==='owner',customer=role==='borrower';
 const [page,go]=useState(owner?'Inventory':'Agreements'),[cost,price]=useState('1678000000'),[selected,select]=useState('');
 const members=Object.entries(state.borrowers).map(([id,b]:any)=>[id,(b.name||b.profile?.name||'Customer')+' ['+id+']']);
 async function send(payload){
   if(!await act('islands',payload,payload.op==='reportPayment'?'Payment reported for owner review.':'Island record saved.'))return false;
   if(payload.op==='import'||payload.op==='sign')go('Agreements');
   if(payload.op==='apply'){select('');go('Applications');}
   return true;
 }
 const nav=owner?['Inventory','Applications','Agreements','Import','Settings','Permissions','Review','History']:customer?['Agreements','Inventory','Applications']:['Agreements','Applications','Review'];
 const property=customer&&db.inventory.find(p=>p.id===selected);
 const estimate=owner&&quoteIsland(Number(cost),db.settings);
 return <div className="stack" style={{overflowWrap:'anywhere'}}>
 <section className="card"><h1>{islandNotice.title}</h1>
 <p>{islandNotice.text}</p>
 <p className="muted">Verify initial payments and renewals from your agreement.</p>
 <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>{nav.map(t=><button key={t} className={page===t?'primary':'secondary'} aria-pressed={t===page} onClick={()=>go(t)}>{t}{t==='Review'?' ('+db.proposals.filter(p=>p.status==='pending').length+')':''}</button>)}</div></section>
 {page==='Inventory'&&db.inventory&&<>
 <section className="card stack"><h2>{customer?'Available islands':'Island inventory'} · {db.inventory.length}</h2>
 {!db.inventory.length&&<p className="muted">No properties {customer?'listed':'registered'} yet.</p>}
 {db.inventory.map(p=>{const q=customer?p:quoteIsland(p.cost,db.settings);return <div className="card" key={p.id}><strong>{p.name} · #{p.id}</strong>
 {p.status==='cancelled'?<p>Cancellation recorded · see original agreement</p>:p.status==='transferred'?<p>Transferred · Customer {p.transferredTo}</p>:p.status==='assigned'?<p>Assigned · see original agreement</p>:<><p>{owner&&(p.reserved?'Reserved for signing':p.status)+' · '}{cash(q.price)} · {cash(q.deposit)} minimum down</p>
 {owner&&<button className="secondary" disabled={busy||p.reserved} onClick={()=>send({op:'listing',id:p.id,status:p.status==='listed'?'private':'listed'})}>{p.status==='listed'?'Make private':'List in beta'}</button>}
 {customer&&<button className="secondary" onClick={()=>select(p.id)}>Apply for {p.name}</button>}</>}</div>})}</section>
 {property&&<IslandApplicationForm key={property.id+':'+property.price+':'+property.deposit} {...{property,send,busy}}/>}
 {owner&&<form className="card stack" onSubmit={async e=>{const form=e.currentTarget,a=data(e);if(await act('islands',{...a,op:'register',owned:a.owned==='on'},'Private island registered.'))form.reset()}}>
 <h2>Register an island</h2><Input name="id" label="Torn property ID"/><Input name="name" type="text" max={60} label="Listing name"/>
 <label className="field">Base cost ($)<input type="number" min="1" max="1000000000000" name="cost" required value={cost} onChange={e=>price(e.target.value)}/></label>
 <p>Price {cash(estimate.price)} · Down {cash(estimate.deposit)} · Financed {cash(estimate.price-estimate.deposit)}</p>
 <label><input style={{width:'auto'}} type="checkbox" name="owned" required/> I own this island. Keep it private until I list it.</label><Save busy={busy}>Register privately</Save></form>}</>}
 {page==='Settings'&&owner&&<form className="card stack" onSubmit={e=>send({op:'settings',settings:data(e)})}><h2>New agreement defaults</h2><p>Set pricing for new agreements and choose how account-wide recovery payments are allocated.</p><div className="form-grid">{Object.entries(settingsLabels).map(([name,label])=><Input key={name} {...{name,label}} step={['down','markup'].includes(name)?0.01:1} value={db.settings[name]}/>)}</div><label className="field">Recovery repayment priority <select name="recoveryPriority" defaultValue={db.settings.recoveryPriority||'proportional'}>
 <option value="proportional">Proportional by balance</option><option value="oldest">Oldest recovery first</option><option value="largest">Largest balance first</option><option value="smallest">Smallest balance first</option><option value="manual">Use property order</option>
 </select></label><label className="field">Manual property priority (comma-separated IDs) <input name="recoveryOrder" defaultValue={db.settings.recoveryOrder||''} maxLength={800}/></label>
 <Save busy={busy}>Save defaults</Save></form>}
 {page==='Permissions'&&owner&&<Permissions staff={state.staff} {...{members,db,send,busy}}/>}
 {page==='Import'&&owner&&<Import {...{members,db,send,busy}}/>}
 {page==='Applications'&&<IslandApplications applications={db.applications||[]} {...{role,busy,send}}/>}
 {page==='Agreements'&&<><h2>Existing agreements · {db.contracts.length}</h2>{!db.contracts.length&&<p className="card">No agreements in your view.</p>}{db.contracts.map(agreement=>{const {id,customer:who,terms:t,tasks}=agreement;return <section className="card stack" key={id}>
 {!t.grandfathered?<IslandPayments {...{agreement,role,busy,send,verify,demo}} loans={allLoanRecords(state)}/>:<>
<p className="eyebrow">Grandfathered · Property #{id} · Customer {who}</p><h2>{cash(t.price-t.down-t.regular-t.extra)} remaining at import</h2>
 <p>Purchase price {cash(t.price)} · Down {cash(t.down)} · Instalments {cash(t.regular)} · Extra {cash(t.extra)}</p>
 <p>{cash(t.installment)} per {t.days} days · Started {t.start} · Due at import {t.due}</p>
 <p>Original refund {t.refund}% · {t.basis==='all'?'all paid after applicable deductions':t.basis==='down-extra'?'down and extra payments':'custom signed terms'}</p>
 {!customer&&<details><summary>Original terms · {t.reference}</summary><p>{t.original}</p><p>Pledged {cash(t.pledged)} {t.pledgeRef}</p>{t.rows?.map(r=><p key={r.reference}>{r.at} · {r.kind} · {cash(r.amount)} · {r.reference}</p>)}</details>}</>}
 <IslandRefund {...{agreement,role,busy,send,verify,demo}}/>
 {!t.grandfathered&&<IslandDisputes {...{agreement,role,busy,send}}/>}
 {!!tasks?.length&&<form className="stack" onSubmit={async e=>{const form=e.currentTarget,a=data(e);if(await act('islands',{...a,op:'propose',id},'Sent to owner for review.'))form.reset()}}>
 <label className="field">Recommendation<select name="task">{tasks.map(t=><option key={t} value={t}>{initials[t]}</option>)}</select></label><textarea required name="note" aria-label="Recommendation and evidence" maxLength={700} placeholder="Describe the issue and supporting evidence"/><Save busy={busy}>Submit for owner review</Save></form>}
 </section>})}</>}
 {page==='Review'&&!customer&&<><p className="notice amber">Review notes only. Endorsing a recommendation does not change account balances or transfer funds.</p>
 {db.proposals.length===0&&<p>No recommendations yet.</p>}{[...db.proposals].reverse().map(p=><section className="card stack" key={p.id}><strong>{initials[p.task]} · {p.applicationId ? 'Application '+p.applicationId : 'Property #'+p.contract} · {p.status}</strong><small>{p.by} · {p.at}</small><p>{p.note}</p>{p.response&&<p>{p.response}</p>}
 {owner&&p.status==='pending'&&<form className="stack" onSubmit={e=>send({...data(e),op:'review',id:p.id})}><select name="status" aria-label="Decision" required defaultValue=""><option value="">Choose a decision</option><option value="endorsed">Endorse recommendation</option><option value="returned">Return for revision</option><option value="rejected">Reject</option></select><textarea name="note" required maxLength={500} aria-label="Decision reason" placeholder="Reason for decision"/><Save busy={busy}>Record review</Save></form>}</section>)}</>}
 {page==='History'&&owner&&<section className="card stack"><h2>Owner history</h2>{[...db.history].reverse().map((h,i)=><div key={i}><strong>{h.op} · {h.actor}</strong><p>{h.detail}</p><small>{h.at}</small></div>)}</section>}
 </div>
}
