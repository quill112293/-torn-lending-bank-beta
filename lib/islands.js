import {extraActions,changeExtraPayment,recoveryPolicy} from './island-extra.js';
import {islandCollateralActions,changeIslandCollateral} from './island-collateral.js';
import {islandPaymentSummary} from './island-equity.js';
import {changeIslandHandover,handoverBlockers} from './island-handover.js';
import {changeIslandRefund,refundActions,refundQuote} from './island-refunds.js';
import {changeIslandDispute,islandDisputeActions} from './island-disputes.js';
import {disputedIslandAmount} from './island-dispute-status.js';
import {changeIslandRenewal, describeRenewal, renewalActions} from './island-renewals.js';
import {changeIslandPayment, islandPaymentActions} from './island-payments.js';
import {islandReceiptUsed} from './island-payment-references.js';
import TB from './engine.js';

export const islandDefaults = {
  markup:1, down:5, daily:1000000, minimum:50000000, years:5, agreements:1,
  offerHours:24, expirations:2, graceHours:24, appeals:1
};
export const islandTasks = ['payments','agreements','refunds','collateral','disputes'];
const {need}=TB;
function integer(value,min=0,max=1000000000000){
  const n=Number(value);
  need(/^\d+$/.test(String(value))&&Number.isSafeInteger(n)&&n>=min&&n<=max,'Enter a whole number between '+min+' and '+max+'.');
  return n;
}
function percent(value){
  need(/^\d+(\.\d{1,2})?$/.test(String(value))&&Number(value)<=100,'Use a percentage between 0 and 100 with up to two decimals.');
  return Number(value);
}
function required(value,max=120){
  need(typeof value==='string'&&value.trim()&&value.length<=max,'Complete all required fields within the displayed limits.');
  return value.trim();
}
function date(value){
  need(typeof value==='string'&&/^\d{4}-\d\d-\d\d$/.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value,'Enter a valid date.');
  return value;
}
function tasks(values){
  need(Array.isArray(values)&&values.every(v=>islandTasks.includes(v)),'Unknown staff permission.');
  return [...new Set(values)];
}
function member(s,id){
  need(/^[1-9]\d{0,9}$/.test(String(id))&&Object.hasOwn(s.borrowers,String(id)),'Choose a registered customer.');
  return String(id);
}
export function quoteIsland(cost,settings){
  const portion = (amount, percent) => {
    const basisPoints = Math.round(percent * 100);
    return Math.floor(amount / 10000) * basisPoints + Math.round((amount % 10000) * basisPoints / 10000);
  };
  const price = cost + portion(cost, settings.markup);
  return {price, deposit: portion(price, settings.down)};
}
export const islandNotice = {
  version: 1,
  title: 'Private Island Rent-to-Own Only',
  text: 'This program is exclusively for Private Island Rent-to-Own. Verified rent-to-own instalments reduce your purchase balance. Your first verified rent-to-own rental grants permanent VIP-PI lending eligibility. Standard private island rentals are excluded.',
  acknowledgment: 'I understand that this is a rent-to-own agreement and standard private island rentals are excluded.'
};

const signingHours = 24;
const signingWindow = signingHours * 3600000;
const customerActions = new Set(['apply', 'withdraw', 'sign']);

export function islandPaymentPlan(price, down, installment, days) {
  const financed = price - down;
  if (![price, down, installment, days].every(Number.isSafeInteger) ||
      down < 0 || financed <= 0 || installment <= 0 || installment > financed || days <= 0) return null;
  const regularPayments = Math.floor(financed / installment);
  const finalPayment = financed % installment;
  const finalDays = Number((BigInt(finalPayment) * BigInt(days) + BigInt(installment) - 1n) / BigInt(installment));
  return { financed, regularPayments, finalPayment, finalDays, estimatedDays: regularPayments * days + finalDays };
}

function applicationStatus(application, now) {
  return application.status === 'approved' && application.signBy <= now ? 'expired' : application.status;
}

function reservation(db, propertyId, now) {
  return (db.applications || []).find(app => app.propertyId === propertyId && applicationStatus(app, now) === 'approved');
}

function planTerms(property, a, settings) {
  const {price, deposit} = quoteIsland(property.cost, settings);
  const down = integer(a.down, deposit, price - 1);
  const installment = integer(a.installment, 1, price - down);
  const days = integer(a.days, 1, 36500);
  const plan = islandPaymentPlan(price, down, installment, days);
  need(plan, 'Enter a down payment and a proposed instalment within the purchase balance.');
  return {
    price, deposit, down, installment, days, ...plan,
    refund: 50, basis: 'down-extra',
    policy: {...settings}
  };
}

function reviewReasons(db, customer, terms, now, excluded = null) {
  const {policy, installment, days, estimatedDays} = terms;
  const anniversary = new Date(now);
  const start = anniversary.getTime();
  anniversary.setUTCFullYear(anniversary.getUTCFullYear() + policy.years);
  const active = db.contracts.filter(contract => contract.customer === customer && !['transferred','cancelled'].includes(contract.status)).length;
  const reserved = db.applications.filter(app => app.id !== excluded && app.customer === customer && applicationStatus(app, now) === 'approved').length;
  const reasons = [];
  if (installment < policy.minimum) reasons.push('Instalment below the automatic approval minimum');
  if (BigInt(installment) < BigInt(policy.daily) * BigInt(days)) reasons.push('Daily rate below the automatic approval minimum');
  if (estimatedDays > (anniversary.getTime() - start) / 86400000) reasons.push('Estimated term exceeds the automatic approval limit');
  if (active + reserved >= policy.agreements) reasons.push('Customer has reached the automatic approval limit for active or reserved islands');
  return reasons;
}

function approveApplication(app, by, now, reason = '') {
  Object.assign(app, {status: 'approved', decision: {by, at: now, reason}, signBy: new Date(Date.parse(now) + signingWindow).toISOString()});
}

function changeApplication(db, actor, role, a, now) {
  db.applications ??= [];
  if (a.op === 'apply') {
    const property = db.inventory.find(p => p.id === a.propertyId);
    need(property?.status === 'listed' && !reservation(db, property.id, now), 'This island is no longer available. Refresh the marketplace.');
    const competing = db.applications.some(app => app.customer === actor && app.propertyId === property.id &&
      ['pending','approved'].includes(applicationStatus(app, now)));
    need(!competing, 'You already have an open application for this island.');
    const quote = quoteIsland(property.cost, db.settings);
    need(a.price === quote.price && a.deposit === quote.deposit, 'The price or minimum down payment changed. Refresh the quote.');
    const terms = planTerms(property, a, db.settings);
    const reasons = reviewReasons(db, actor, terms, now);
    const app = {id: TB.uid('PI-APP'), propertyId: property.id, propertyName: property.name, customer: actor, at: now, terms, reasons, status: 'pending'};
    if (!reasons.length) approveApplication(app, 'system', now);
    db.applications.push(app);
    return app;
  }
  const app = db.applications.find(item => item.id === a.id);
  need(app && (role === 'owner' || app.customer === actor), 'This application is unavailable.');
  const status = applicationStatus(app, now);
  if (a.op === 'withdraw') {
    need(['pending','approved'].includes(status), 'This application can no longer be withdrawn.');
    Object.assign(app, {status: 'withdrawn', withdrawnAt: now});
  } else if (a.op === 'decideApplication') {
    need(status === 'pending' && ['approve','decline'].includes(a.decision), 'Choose a pending application and a decision.');
    const reason = required(a.reason, 500);
    if (a.decision === 'approve') {
      const property = db.inventory.find(p => p.id === app.propertyId);
      need(property?.status === 'listed' && !reservation(db, property.id, now), 'This island is no longer available for approval.');
      approveApplication(app, actor, now, reason);
    } else {
      Object.assign(app, {status: 'declined', decision: {by: actor, at: now, reason}});
    }
  } else if (a.op === 'sign') {
    need(status === 'approved', 'An approved application with an open signing window is required.');
    need(a.acknowledge === true && a.noticeVersion === islandNotice.version, 'Read and acknowledge the current rent-to-own notice before signing.');
    const property = db.inventory.find(p => p.id === app.propertyId);
    need(property?.status === 'listed' && reservation(db, property.id, now)?.id === app.id, 'This island is no longer reserved for this application.');
    const {down, ...terms} = TB.clone(app.terms);
    const signature = {by: actor, at: now, notice: {...islandNotice}};
    db.contracts.push({
      id: property.id, customer: actor, at: now, by: actor, applicationId: app.id,
      status: 'awaiting_first_payment', signature,
      terms: {...terms, downRequired: down, down: 0, regular: 0, extra: 0, pledged: 0, grandfathered: false, reference: app.id}
    });
    property.status = 'assigned';
    Object.assign(app, {status: 'signed', signedAt: now});
    for (const competing of db.applications) {
      if (competing.propertyId === property.id && competing.status === 'pending') {
        Object.assign(competing, {status: 'unavailable', closedAt: now});
      }
    }
  }
  return app;
}

function empty(){return {settings:{...islandDefaults},inventory:[],contracts:[],applications:[],access:{},proposals:[],history:[]};}
function rights(grant,id){
  if(!grant||(!grant.all&&!Object.hasOwn(grant.customers,id)))return null;
  return grant.customers[id]??grant.defaults;
}
function openingRows(raw){
  if(!raw)return [];
  const lines=required(raw,12000).split(/\r?\n/);
  need(lines.length<=150,'Import up to 150 opening entries or use combined totals.');
  return lines.map((line,index)=>{
    const [at,kind,amount,reference,...rest]=line.split('|').map(x=>x.trim());
    need(!rest.length&&['down','regular','extra'].includes(kind),'Check payment type and columns on row '+(index+1)+'.');
    return {at:date(at),kind,amount:integer(amount,1),reference:required(reference,100)};
  });
}
function opening(a,contracts){
  const price=integer(a.price,1), down=integer(a.down), regular=integer(a.regular),extra=integer(a.extra);
  const rows=openingRows(a.rows);
  if(rows.length){
    const seen=new Set(contracts.flatMap(c=>(c.terms.rows||[]).map(r=>r.reference.toLowerCase())));
    const totals={down:0,regular:0,extra:0};
    for(const row of rows){
      const key=row.reference.toLowerCase();
      need(!seen.has(key),'Duplicate opening payment reference.');
      seen.add(key);
      totals[row.kind]+=row.amount;
    }
    need(totals.down===down&&totals.regular===regular&&totals.extra===extra,'Payment rows must match each opening total exactly.');
  }
  const refund=percent(a.refund), pledged=integer(a.pledged);
  const start=date(a.start),due=date(a.due);
  need(due>=start&&down+regular+extra<=price&&pledged<=down+regular+extra,'Check dates, pledged value and opening payments against the signed terms.');
  need(['all','down-extra','custom'].includes(a.basis),'Choose the signed refund formula.');
  need(a.confirm===true,'Confirm the original terms and totals.');
  return {rows,price,down,regular,extra,refund,pledged,start,due,basis:a.basis,
    installment:integer(a.installment,1),days:integer(a.days,1,36500),
    original:required(a.original,2000),pledgeRef:pledged?required(a.pledgeRef):'',
    reference:required(a.reference,80),grandfathered:true};
}
export function changeIslands(s,actor,role,a,now=new Date().toISOString(),verified={}){
  const owner=role==='owner', db=s.islands??=empty();
  const grant=db.access[actor];
  if(islandDisputeActions.has(a.op)){
    const mayOpen=(contract,id)=>s.staff.some(person=>person.id===id&&!person.disabled&&['staff','vault'].includes(person.role))&&
      rights(db.access[id],contract.customer)?.includes('disputes');
    const detail=changeIslandDispute(s,actor,role,a,now,mayOpen);
    if(detail)db.history.push({at:now,actor,op:a.op,detail:'Property '+a.id+' • '+detail});
    return;
  }
  if(a.op==='verifyHandover'){
    const detail=changeIslandHandover(s,actor,role,a.id,now,verified.islandHandover);
    if(detail)db.history.push({at:now,actor,op:a.op,detail});
    return;
  }
  if(refundActions.has(a.op)){
    const detail=changeIslandRefund(s,actor,role,a,now,verified.islandRefund);
    if(detail)db.history.push({at:now,actor,op:a.op,detail:'Property '+a.id+' • '+detail});
    return;
  }
  if (extraActions.has(a.op)||islandCollateralActions.has(a.op)) {
    const detail=extraActions.has(a.op)?changeExtraPayment(s,actor,role,a,now,verified.islandPayment):changeIslandCollateral(s,actor,role,a,now);
    if(detail)db.history.push({at:now,actor,op:a.op,detail:(a.id?'Property '+a.id:a.loanId)+' • '+detail});
    return;
  }
  if (renewalActions.has(a.op)) {
    const agreement=db.contracts.find(contract=>contract.id===a.id);
    need(agreement&&(owner||role==='borrower'&&agreement.customer===actor),'This catch-up action is outside your permissions.');
    const detail=changeIslandRenewal(agreement,actor,role,a,now);
    db.history.push({at:now,actor,op:a.op,detail:'Property '+a.id+' • '+detail});
    return;
  }
  if (islandPaymentActions.has(a.op)) {
    const permitted = contract => role === 'borrower'
      ? contract.customer === actor : rights(grant,contract.customer)?.includes('payments');
    const detail = changeIslandPayment(s,actor,role,a,permitted,now,verified.islandPayment);
    if (detail) db.history.push({at:now,actor,op:a.op,detail:'Property '+a.id+' • '+detail});
    return;
  }
  if (customerActions.has(a.op) || a.op === 'decideApplication') {
    need(role === (customerActions.has(a.op) ? 'borrower' : 'owner'), 'This application action is outside your permissions.');
    const app = changeApplication(db, actor, role, a, now);
    db.history.push({at: now, actor, op: a.op, detail: app.id + ' • ' + app.status});
    return;
  }
  need(owner||(['staff','vault'].includes(role)&&grant&&a.op==='propose'),'Private Island owner approval required.');
  let detail;
  switch(a.op){
    case 'settings':{
      const v=a.settings;
      db.settings={markup:percent(v.markup),down:percent(v.down),daily:integer(v.daily,1),
        minimum:integer(v.minimum,1),years:integer(v.years,1,100),agreements:integer(v.agreements,1,100),
        offerHours:integer(v.offerHours,1,8760),expirations:integer(v.expirations,1,100),
        graceHours:integer(v.graceHours,1,8760),appeals:integer(v.appeals,0,100),...recoveryPolicy(v,db.contracts)};
      detail=JSON.stringify(db.settings);break;
    }
    case 'register':{
      const id=String(integer(a.id,1,9999999999));
      need(!db.inventory.some(p=>p.id===id),'That property is already registered.');
      need(a.owned===true,'Confirm this is your own island.');
      db.inventory.push({id,name:required(a.name,60),cost:integer(a.cost,1),status:'private',owner:actor});
      detail='Property '+id;break;
    }
    case 'listing':{
      const p=db.inventory.find(i=>i.id===a.id);
      need(p&&['private','listed'].includes(p.status)&&!reservation(db,p.id,now)&&['private','listed'].includes(a.status),'Only an unreserved private or listed property can change its listing.');
      p.status=a.status;detail=p.id+' • '+p.status;break;
    }
    case 'import':{
      const p=db.inventory.find(i=>i.id===a.id);
      need(p&&p.status==='private'&&!db.contracts.some(c=>c.id===p.id),'Select an unassigned, private property.');
      const customer=member(s,a.customer),terms=opening(a,db.contracts);
      need(!terms.rows.some(row=>islandReceiptUsed(s,row.reference)),'An opening receipt was already credited to another island.');
      need(!db.contracts.some(c=>c.terms.reference.toLowerCase()===terms.reference.toLowerCase()),'Agreement already imported.');
      db.contracts.push({id:p.id,customer,terms,at:now,by:actor});
      p.status='assigned';detail=p.id+' • '+customer+' • '+terms.reference;break;
    }
    case 'access':{
      const id=String(a.staff);
      need(s.staff.some(p=>p.id===id&&!p.disabled&&['vault','staff'].includes(p.role)),'Select active staff.');
      if(a.enabled===true){
        const customers={};
        for(const [key,value] of Object.entries(a.customers||{}))customers[member(s,key)]=value===null?null:tasks(value);
        db.access[id]={all:a.all===true,defaults:tasks(a.defaults),customers};
      }else delete db.access[id];
      detail=id+' • '+(db.access[id]?JSON.stringify(db.access[id]):'removed');break;
    }
    case 'propose':{
      const c=db.contracts.find(i=>i.id===a.id);
      const app = a.applicationId && (db.applications||[]).find(item=>item.id===a.applicationId);
      const customer = app ? app.customer : c?.customer;
      need(customer&&rights(grant,customer)?.includes(a.task),'This task is outside your permission.');
      if (app) need(a.task==='agreements'&&applicationStatus(app,now)==='pending','Choose an application awaiting review.');
      db.proposals.push({id:TB.uid('PI'),...(app?{applicationId:app.id}:{contract:c.id}),by:actor,task:a.task,note:required(a.note,700),at:now,status:'pending'});
      detail=(app?.id||c.id)+' • '+a.task;break;
    }
    case 'review':{
      const item=db.proposals.find(p=>p.id===a.id&&p.status==='pending');
      need(item&&['endorsed','returned','rejected'].includes(a.status),'Select a pending request and a valid decision.');
      if(a.status==='endorsed'){
        const c=db.contracts.find(i=>i.id===item.contract);
        const app=(db.applications||[]).find(candidate=>candidate.id===item.applicationId);
        const customer=c?.customer||app?.customer;
        need(customer&&s.staff.some(p=>p.id===item.by&&!p.disabled&&['staff','vault'].includes(p.role))&&rights(db.access[item.by],customer)?.includes(item.task),'Staff access changed. Return or reject this request.');
      }
      Object.assign(item,{status:a.status,response:required(a.note,500),reviewed:now,reviewer:actor});
      detail=item.id+' • '+a.status;break;
    }
    default:throw Error('Unknown island operation.');
  }
  // Keep customer references out of the shared bank history.
  db.history.push({at:now,actor,op:a.op,detail});
}
export function projectIslands(x,id,role,now=new Date().toISOString()){
  const db=x.islands??empty();
  const renewal=c=>describeRenewal(c,Date.parse(now));
  const balances=c=>c.terms.grandfathered?undefined:islandPaymentSummary({islands:db},c);
  const handover=c=>c.status==='paid_in_full'?handoverBlockers(c,now):undefined;
  const refunds=c=>({refund:c.refund,refundQuote:refundQuote(c,now),status:c.status});
  const disputeView=c=>({protectedAmount:disputedIslandAmount(c,now)});
  const applications=(db.applications||[]).map(app=>({...app,status:applicationStatus(app,now)}));
  if(role==='owner'){
    x.islands={...db,applications,contracts:db.contracts.map(c=>({...c,...refunds(c),...disputeView(c),renewal:renewal(c),balances:balances(c),handoverBlockers:handover(c),sellerId:db.inventory.find(p=>p.id===c.id)?.owner})),inventory:db.inventory.map(p=>reservation(db,p.id,now)?{...p,reserved:true}:p)};
    return;
  }
  delete x.islands;
  if(role==='borrower'){
    x.islands={applications:applications.filter(app=>app.customer===id),inventory:db.inventory.filter(p=>p.status==='listed'&&!reservation(db,p.id,now)).map(p=>({id:p.id,name:p.name,...quoteIsland(p.cost,db.settings)})),
      contracts:db.contracts.filter(c=>c.customer===id).map(c=>{
        if (!c.terms.grandfathered) {
          const payments=(c.payments||[]).map(({kind,amount,completedAt,reference,source,purchaseCredit,newRefundable,recoveryCredit})=>({kind,amount,completedAt,reference,source,purchaseCredit,newRefundable,recoveryCredit}));
          const paymentReports=(c.paymentReports||[]).map(({id:reportId,kind,status,at,response,period,acceptedAt})=>({id:reportId,kind,status,at,response,period,acceptedAt}));
          return {...c,...refunds(c),...disputeView(c),payments,paymentReports,renewal:renewal(c),balances:balances(c),handoverBlockers:handover(c),sellerId:db.inventory.find(p=>p.id===c.id)?.owner};
        }
        const {price,down,regular,extra,start,due,days,installment,refund,basis}=c.terms;
        return {id:c.id,customer:id,...refunds(c),terms:{price,down,regular,extra,start,due,days,installment,refund,basis,grandfathered:true}};
      })};
    return;
  }
  const grant=db.access[id];
  if(!grant)return;
  const contracts=db.contracts.filter(c=>rights(grant,c.customer)).map(c=>({...c,...refunds(c),...disputeView(c),renewal:renewal(c),balances:balances(c),handoverBlockers:handover(c),tasks:rights(grant,c.customer)}));
  const visibleApplications = applications.filter(app=>rights(grant,app.customer)).map(app=>({...app,tasks:rights(grant,app.customer)}));
  x.islands={contracts,applications:visibleApplications,proposals:db.proposals.filter(p=>p.by===id&&
    (contracts.some(c=>c.id===p.contract)||visibleApplications.some(app=>app.id===p.applicationId)))};
}
