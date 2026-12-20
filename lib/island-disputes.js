import TB from './engine.js';
import {effectiveIslandPayment} from './island-dispute-status.js';
import {collateralShortfall,islandEquity,purchaseBalance} from './island-equity.js';
import {describeRenewal,renewalTime} from './island-renewals.js';

const {need}=TB;
const HOUR=3600000;
const iso=ms=>new Date(ms).toISOString();
export const islandDisputeActions=new Set(['openDispute','reviewDispute','appealDispute','allowDisputeAppeal']);

function evidence(value,label) {
  need(typeof value==='string'&&value.trim()&&value.length<=700,label+' is required (up to 700 characters).');
  return value.trim();
}

function paymentDate(value,now) {
  need(typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value))&&
    iso(Date.parse(value)).slice(0,10)===value&&value<=now.slice(0,10),'Enter a valid payment date in Torn time.');
  return value;
}

function correction(contract,item,input,now) {
  const payment=contract.payments.find(entry=>entry.reference===item.reference);
  need(['active','paid_in_full'].includes(contract.status),'The agreement must be active or awaiting handover to change purchase credit.');
  if(payment.kind==='down')need(contract.payments.some(entry=>entry.kind==='firstRental'),'Verify the first rental before adjusting this down payment.');
  const before=effectiveIslandPayment(contract,payment);
  const after=TB.money(input.amount,'Corrected payment');
  need(after>0&&after!==before&&after<=before+purchaseBalance(contract),'Enter a different, positive corrected amount within the purchase price.');
  const recovered=(payment.recoveryCredit||[]).reduce((sum,share)=>sum+share.amount,0);
  need(after>=recovered,'The correction would reverse recovery already credited to another balance. Reconcile those recovery allocations before closing this dispute.');
  const delta=after-before;
  const field=payment.kind==='down'?'down':payment.kind==='extra'?'extra':'regular';
  const beforePurchase=purchaseBalance(contract);
  const beforeEquity=islandEquity(contract);
  need(contract.terms[field]+delta>=0,'The correction exceeds the current credit for this payment type.');
  contract.terms[field]+=delta;
  const newBalance=purchaseBalance(contract);
  const equity=islandEquity(contract);
  const shortage=collateralShortfall(contract);
  if(shortage){
    const deadline=renewalTime(input.resolveBy);
    need(deadline>Date.parse(now),'Set a future deadline to resolve the collateral shortfall.');
    contract.correctionResolution={due:iso(deadline),caseId:item.id};
  }else{
    delete contract.correctionResolution;
  }
  if(contract.status==='paid_in_full'&&newBalance>0){
    contract.status='active';
    contract.nextDueAt=contract.transferAfter;
    delete contract.transferAfter;
  }else if(contract.status==='active'&&newBalance===0){
    contract.status='paid_in_full';
    contract.transferAfter=contract.nextDueAt;
    contract.nextDueAt=null;
  }
  const result={caseId:item.id,round:item.round,reference:payment.reference,before,after,at:now,
    purchaseBefore:beforePurchase,purchaseAfter:newBalance,refundableBefore:beforeEquity.refundable,
    refundableAfter:equity.refundable,pledged:equity.pledged,shortage};
  (contract.adjustments??=[]).push(result);
  return result;
}

export function changeIslandDispute(state,actor,role,input,now,staffCanOpen) {
  const contract=state.islands?.contracts.find(item=>item.id===input.id);
  const property=state.islands?.inventory.find(item=>item.id===input.id);
  const owner=role==='owner'&&property?.owner===actor;
  const customer=role==='borrower'&&contract?.customer===actor;
  need(contract&&(owner||customer&&['openDispute','appealDispute'].includes(input.op)||
    input.op==='openDispute'&&staffCanOpen(contract,actor)),'This dispute action is outside your permissions.');
  const disputes=contract.disputes??=[];
  if(input.op==='openDispute'){
    need(contract.terms.grandfathered===false&&['awaiting_first_payment','active','paid_in_full','refund_pending'].includes(contract.status),'Choose an open beta rent-to-own agreement.');
    const kind=input.kind;
    need(['payment','missing'].includes(kind),'Select a verified payment or report a missing payment.');
    const providedReference=evidence(input.reference,'The payment reference');
    const reference=kind==='missing'&&/^[1-9]\d{0,15}$/.test(providedReference)?'torn-api-trade:'+providedReference:providedReference;
    need(reference.length<=150,'Enter a payment reference of up to 150 characters.');
    const payment=(contract.payments||[]).find(entry=>entry.reference===reference);
    need(kind==='payment'?payment:!payment,'Choose a receipt from this agreement or provide the missing receipt reference.');
    need(!disputes.some(item=>item.reference.toLowerCase()===reference.toLowerCase()&&(item.kind===kind||item.status==='open')),
      'This payment already has a dispute. Use the existing case for an appeal.');
    const amount=kind==='payment'?effectiveIslandPayment(contract,payment):TB.money(input.amount,'Missing payment');
    need(amount>0,'Enter the missing payment amount.');
    const date=kind==='payment'?payment.completedAt.slice(0,10):paymentDate(input.date,now);
    disputes.push({id:TB.uid('PI-DISPUTE'),kind,reference,date,amount,status:'open',requestedBy:actor,openedAt:now,
      evidence:evidence(input.evidence,'Evidence'),round:0,appealsAllowed:contract.terms.policy?.appeals??1,decisions:[]});
    return 'Payment dispute opened';
  }
  const item=disputes.find(entry=>entry.id===input.disputeId);
  need(item,'Choose a dispute on this agreement.');
  if(input.op==='allowDisputeAppeal'){
    need(item.status!=='open'&&item.round>=item.appealsAllowed,'A review or an unused appeal is already available.');
    const reason=evidence(input.evidence,'The reason for allowing another appeal');
    item.appealsAllowed++;
    return 'Additional appeal authorized • '+reason;
  }
  if(input.op==='appealDispute'){
    need(customer&&item.status!=='open'&&item.round<item.appealsAllowed&&property.status==='assigned','There is no appeal available for this dispute.');
    const newEvidence=evidence(input.evidence,'New appeal evidence');
    need(![item.evidence,...(item.appeals||[]).map(appeal=>appeal.evidence)].some(text=>text.toLowerCase()===newEvidence.toLowerCase()),'Add new evidence for the appeal.');
    item.round++;
    (item.appeals??=[]).push({at:now,evidence:newEvidence,by:actor});
    const payment=(contract.payments||[]).find(entry=>entry.reference===item.reference);
    if(payment)item.amount=effectiveIslandPayment(contract,payment);
    item.status='open';
    delete item.protectedUntil;
    delete item.protectedAmount;
    return 'Appeal sent for owner review';
  }
  need(owner&&input.round===item.round,'Refresh to review the current dispute or appeal.');
  if(item.status!=='open')return '';
  const reason=evidence(input.evidence,'The review reason and Torn evidence');
  let applied=null,linked=null;
  const decision=input.decision;
  need(['upheld','dismissed'].includes(decision),'Choose a dispute decision.');
  const originalDeadline=Date.parse(describeRenewal(contract,Date.parse(now))?.deadline||contract.transferAfter);
  if(decision==='upheld'&&item.kind==='payment'){
    const originalStaff=state.staff.some(person=>person.id===item.requestedBy&&['staff','vault'].includes(person.role));
    need(!originalStaff||staffCanOpen(contract,item.requestedBy)||item.round>0,'The submitting staff member’s access changed. Dismiss and open a new owner review if needed.');
    applied=correction(contract,item,input,now);
  }else if(decision==='upheld'){
    linked=(contract.payments||[]).find(entry=>entry.reference===input.receipt);
    need(linked&&effectiveIslandPayment(contract,linked)===item.amount&&linked.completedAt.slice(0,10)===item.date,
      'Verify the missing payment through the agreement first, then select the matching receipt and date.');
  }
  const restored=applied?Math.max(0,applied.purchaseAfter-applied.purchaseBefore):0;
  const protectedAmount=decision==='dismissed'?item.amount:restored;
  const protectedUntil=protectedAmount?iso(Math.max(originalDeadline||0,Date.parse(now)+(contract.terms.policy?.graceHours??24)*HOUR)):null;
  item.status=decision;
  item.protectedUntil=protectedUntil;
  item.protectedAmount=protectedAmount;
  item.decisions.push({round:item.round,at:now,by:actor,decision,reason,...(linked?{receipt:linked.reference}:{}),
    ...(applied?{adjustment:applied}:{}),protectedAmount,protectedUntil});
  return applied?'Payment corrected • '+applied.before+' → '+applied.after+' Torn dollars':decision==='upheld'?'Missing payment matched to a verified receipt':'Dispute dismissed';
}
