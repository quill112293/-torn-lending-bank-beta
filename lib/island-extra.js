import TB from './engine.js';
import {assertIslandReceiptAvailable} from './island-payments.js';
import {managedIslands,islandEquity,purchaseBalance} from './island-equity.js';

const {need}=TB;
const seed=contract=>islandEquity(contract).recovery;
const priorityOptions=['proportional','oldest','largest','smallest','manual'];
export const extraActions=new Set(['requestExtra','cancelExtra','verifyExtraPayment']);

export function recoveryPolicy(input,contracts) {
  const priority=input.recoveryPriority??'proportional';
  need(priorityOptions.includes(priority),'Choose a recovery repayment order.');
  const order=input.recoveryOrder??'';
  need(typeof order==='string'&&order.length<=800,'Enter the priority as a list of property IDs.');
  const ids=order.split(/[ ,]+/).filter(Boolean);
  need(new Set(ids).size===ids.length&&ids.every(id=>contracts.some(c=>c.id===id)),'Use each registered agreement property ID only once.');
  return {recoveryPriority:priority,recoveryOrder:ids.join(', ')};
}

function allocationsFor(amount,targets,settings) {
  const total=targets.reduce((sum,contract)=>sum+seed(contract),0);
  const toRecovery=Math.min(amount,total);
  if(!toRecovery)return [];
  if(settings.recoveryPriority==='proportional'||!settings.recoveryPriority){
    const denominator=BigInt(total);
    const shares=targets.map(contract=>{
      const n=BigInt(seed(contract))*BigInt(toRecovery);
      return {id:contract.id,amount:Number(n/denominator),remainder:Number(n%denominator)};
    });
    shares.sort((a,b)=>b.remainder-a.remainder||a.id.localeCompare(b.id,'en'));
    const residual=toRecovery-shares.reduce((sum,share)=>sum+share.amount,0);
    shares.slice(0,residual).forEach(share=>share.amount++);
    return shares.filter(share=>share.amount>0).map(({id,amount})=>({id,amount}));
  }
  const first=(a,b)=>String(a.recovery.since).localeCompare(String(b.recovery.since))||a.id.localeCompare(b.id,'en');
  const order=(settings.recoveryOrder||'').split(', ');
  const rank=id=>order.includes(id)?order.indexOf(id):order.length;
  const compare={
    oldest:first, largest:(a,b)=>seed(b)-seed(a)||first(a,b),
    smallest:(a,b)=>seed(a)-seed(b)||first(a,b), manual:(a,b)=>rank(a.id)-rank(b.id)||first(a,b)
  };
  let left=toRecovery;
  return [...targets].sort(compare[settings.recoveryPriority]).flatMap(contract=>{
    const allocation=Math.min(left,seed(contract));
    left-=allocation;
    return allocation?[{id:contract.id,amount:allocation}]:[];
  });
}

export function allocateExtraPayment(state,contract,amount) {
  const targets=managedIslands(state,contract.customer).filter(item=>seed(item)>0);
  const recovery=allocationsFor(amount,targets,state.islands.settings);
  const purchase=amount-recovery.reduce((sum,allocation)=>sum+allocation.amount,0);
  need(purchase<=purchaseBalance(contract),'The payment exceeds the exact purchase and recovery payoff. Review the current balances.');
  return {recovery,purchase};
}

export function extraPaymentContext(state,input) {
  const contract=state.islands?.contracts.find(item=>item.id===input.id);
  need(contract?.terms.grandfathered===false&&['active','paid_in_full'].includes(contract.status),'Choose an activated rent-to-own agreement.');
  const property=state.islands.inventory.find(item=>item.id===contract.id&&item.status==='assigned');
  need(property,'This rent-to-own agreement has no assigned island.');
  const intent=(contract.extraRequests||[]).find(item=>item.id===input.intentId);
  return {contract,property,intent};
}

export function validateExtraTrade(trade,context,classified) {
  const {contract,property,intent}=context;
  need(intent?.status==='pending','Choose a pending extra payment.');
  need(trade.description===intent.id,'The completed Torn trade description must match this extra-payment reference.');
  need(classified.borrower===contract.customer&&classified.recipient===property.owner&&classified.cash===intent.amount&&
    classified.outgoing===0&&!classified.hasItems,'The trade must contain only the exact cash payment from this customer to the island owner.');
  need(Number.isSafeInteger(trade.completed_at)&&trade.completed_at>=Math.floor(Date.parse(intent.at)/1000)&&
    trade.completed_at*1000<=Date.now(),'The completed trade is outside this payment request’s timeframe.');
  return {reference:classified.reference,tradeId:classified.tradeId,amount:classified.cash,
    completedAt:new Date(trade.completed_at*1000).toISOString(),source:'Torn API trade'};
}

export function changeExtraPayment(state,actor,role,a,now,proof) {
  const target=state.islands?.contracts.find(item=>item.id===a.id);
  need(target&&(role==='owner'||a.op==='requestExtra'&&role==='borrower'&&target.customer===actor),'This extra payment action is outside your permissions.');
  const context=extraPaymentContext(state,a);
  const {contract,property,intent}=context;
  const requests=contract.extraRequests??=[];
  if(a.op==='requestExtra'){
    need(!requests.some(item=>item.status==='pending'),'Finish or reconcile the pending extra payment first.');
    const amount=TB.money(a.amount,'Payment amount');
    need(amount>0,'Enter a payment amount greater than zero.');
    const allocation=allocateExtraPayment(state,contract,amount);
    requests.push({id:TB.uid('PI-X'),at:now,amount,allocation,status:'pending',by:actor});
    return 'Extra-payment request opened';
  }
  need(actor===property.owner&&intent,'Choose an extra payment on an island you own.');
  if(a.op==='cancelExtra'){
    need(intent.status==='pending'&&a.checked===true,'Confirm that the pending trade did not complete.');
    Object.assign(intent,{status:'cancelled',closedAt:now,closedBy:actor});
    return 'Extra-payment request cancelled';
  }
  if(intent.status==='verified')return '';
  need(intent.status==='pending'&&proof?.amount===intent.amount,'A matching verified Torn trade is required.');
  const unassigned=assertIslandReceiptAvailable(state,proof,context);
  const allocation=allocateExtraPayment(state,contract,intent.amount);
  const applied=[];
  for(const share of allocation.recovery){
    const target=state.islands.contracts.find(item=>item.id===share.id);
    target.recovery.balance-=share.amount;
    applied.push({...share,balance:target.recovery.balance});
  }
  const before=islandEquity(contract).refundable;
  contract.terms.extra+=allocation.purchase;
  const newRefundable=islandEquity(contract).refundable-before;
  (contract.payments??=[]).push({...proof,kind:'extra',by:actor,verifiedAt:now,purchaseCredit:allocation.purchase,newRefundable,recoveryCredit:applied});
  if(unassigned)Object.assign(unassigned,{status:'island_payment',islandId:contract.id,reason:'Credited to Private Island Rent-to-Own'});
  Object.assign(intent,{status:'verified',receipt:proof.reference,closedAt:now,closedBy:actor});
  if(purchaseBalance(contract)===0&&contract.status!=='paid_in_full'){
    contract.status='paid_in_full';
    contract.transferAfter=contract.nextDueAt;
    contract.nextDueAt=null;
  }
  return 'Extra payment credited';
}
