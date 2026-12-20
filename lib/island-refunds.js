import TB from './engine.js';
import {islandEquity} from './island-equity.js';
import {assertIslandReceiptAvailable} from './island-payments.js';
import {describeRenewal} from './island-renewals.js';
import {openIslandDisputes} from './island-dispute-status.js';

const {need}=TB;
export const refundActions=new Set(['requestRefund','declineRefund','approveRefund','holdRefund','resumeRefund','verifyRefund']);

function note(raw) {
  need(typeof raw==='string'&&raw.trim()&&raw.length<=700,'Enter refund review notes within 700 characters.');
  return raw.trim();
}

export function refundQuote(contract,now) {
  const disputeHold=openIslandDisputes(contract).length?'Resolve the open payment dispute before continuing with the refund.':'';
  if(contract.refund?.quote)return {...contract.refund.quote,blockers:disputeHold?[disputeHold]:contract.refund.quote.blockers};
  const {terms}=contract;
  const legacy=terms.grandfathered;
  if(!legacy&&!['awaiting_first_payment','active'].includes(contract.status))return null;
  const {refundable,recovery,pledged}=legacy?{pledged:terms.pledged}:islandEquity(contract);
  const blockers=[];
  if(disputeHold)blockers.push(disputeHold);
  if(!legacy&&contract.pledge)blockers.push('Resolve the loan pledge before approving the refund.');
  if(Date.parse(contract.nextDueAt)>Date.parse(now))blockers.push('Wait for the recorded Torn rental to end.');
  if(contract.extraRequests?.some(request=>request.status==='pending')||contract.paymentReports?.some(report=>report.status==='pending')||
     describeRenewal(contract,Date.parse(now))?.offered)blockers.push('Resolve pending payments and open rental offers before approving the refund.');
  return {legacy,pledged,blockers,...(legacy?{}:{gross:refundable+recovery,recovery,amount:Math.max(0,refundable)})};
}

export function refundVerificationContext(state,actor,role,input) {
  const contract=state.islands?.contracts.find(item=>item.id===input.id);
  const property=state.islands?.inventory.find(item=>item.id===input.id);
  need(role==='owner'&&property?.owner===actor,'Only the island owner can verify this refund.');
  const refund=contract?.refund;
  need(refund?.id&&refund.id===input.refundId&&['approved','paid'].includes(refund.status)&&refund.quote?.amount>0,'Choose the approved refund. Resolve any hold first.');
  need(refund.status==='paid'||!openIslandDisputes(contract).length,'Resolve the open payment dispute before verifying the refund.');
  return {contract,property,refund};
}

export function validateRefundTrade(trade,context,classified,lookupId,now) {
  const {contract,property,refund}=context;
  if(refund.status==='paid'){
    need(classified.reference===refund.receipt.reference,'This refund already has a different verified Torn receipt.');
    return null;
  }
  need(trade.description===refund.id,'The Torn trade description must match this approved refund reference.');
  need(classified.borrower===contract.customer&&classified.recipient===property.owner,'The refund trade must go to the approved customer.');
  need(classified.outgoing===refund.quote.amount&&classified.cash===0&&!classified.hasItems,'Send only the exact approved refund amount in cash, with nothing from the customer.');
  need(Number.isSafeInteger(trade.completed_at)&&trade.completed_at>0&&trade.completed_at>=Math.floor(Date.parse(refund.approvedAt)/1000)&&
    trade.completed_at*1000<=Date.parse(now),'The completed trade is outside this refund’s approval window.');
  return {reference:classified.reference,tradeId:classified.tradeId,lookupId,amount:classified.outgoing,
    completedAt:new Date(trade.completed_at*1000).toISOString(),source:'Torn API trade'};
}

function closeRefund(contract,property,actor,now) {
  contract.status='cancelled';
  property.status='cancelled';
  Object.assign(contract.refund,{closedAt:now,closedBy:actor});
}

export function changeIslandRefund(state,actor,role,input,now,proof) {
  const contract=state.islands?.contracts.find(item=>item.id===input.id);
  const property=state.islands?.inventory.find(item=>item.id===input.id);
  const owner=role==='owner'&&property?.owner===actor;
  const customer=role==='borrower'&&contract?.customer===actor;
  need(contract&&(owner||customer&&['requestRefund','holdRefund'].includes(input.op)),'This refund action is outside your permissions.');
  const refund=contract.refund;
  if(input.op==='requestRefund'){
    need(property?.status==='assigned'&&refundQuote(contract,now)&&(!refund||refund.status==='declined'),'Choose an open agreement without an existing refund request.');
    contract.refund={status:'requested',requestedAt:now,requestedBy:actor,requestNote:note(input.note)};
    return 'Cancellation and refund requested';
  }
  if(input.op==='holdRefund'){
    need(refund&&['requested','approved'].includes(refund.status),'Choose a refund awaiting approval or payout.');
    refund.hold={previous:refund.status,at:now,by:actor,note:note(input.note)};
    refund.status='held';
    return 'Refund held for review • '+refund.hold.note;
  }
  if(input.op==='resumeRefund'){
    need(refund?.status==='held','Choose a refund on hold.');
    const reason=note(input.note);
    refund.status=refund.hold.previous;
    refund.resolution={at:now,by:actor,note:reason};
    delete refund.hold;
    return 'Refund hold resolved • '+reason;
  }
  if(input.op==='declineRefund'){
    need(refund?.status==='requested','Choose a refund awaiting approval.');
    Object.assign(refund,{status:'declined',decisionNote:note(input.note),declinedAt:now,declinedBy:actor});
    return 'Cancellation and refund declined • '+refund.decisionNote;
  }
  if(input.op==='approveRefund'){
    need(refund?.status==='requested'&&property.status==='assigned','Choose an open refund request awaiting approval.');
    let quote=refundQuote(contract,now);
    need(quote,'This agreement cannot be cancelled for a refund.');
    need(!quote.blockers.length,quote.blockers[0]);
    need(input.checked===true,'Confirm that you checked the Torn rental and all open or completed payments.');
    const reason=note(input.note);
    if(quote.legacy){
      const maximum=contract.terms.down+contract.terms.regular+contract.terms.extra;
      const amount=TB.money(input.amount,'Refund calculated under the original signed terms');
      need(amount<=maximum,'The grandfathered refund cannot exceed the recorded payments. Reconcile any missing payments first.');
      need(!quote.pledged||input.legacyPledgeResolved===true,'Resolve the recorded pledge under the original terms before authorizing payout.');
      quote={...quote,amount,legacyPledgeResolved:!!quote.pledged};
    }else{
      need(TB.money(input.amount,'Reviewed refund total')===quote.amount,'The refund amount changed. Refresh before approving it.');
    }
    Object.assign(refund,{quote,id:TB.uid('PI-REFUND'),status:quote.amount?'approved':'no_payout',approvedAt:now,approvedBy:actor,decisionNote:reason});
    if(quote.recovery){
      // The withheld value covers the prior setoff once, in the closing calculation.
      Object.assign(contract.recovery,{balance:0,closedWithRefund:refund.id});
    }
    contract.nextDueAt=null;
    contract.status='refund_pending';
    if(!quote.amount)closeRefund(contract,property,actor,now);
    return quote.amount?'Cancellation approved • refund authorized for '+quote.amount+' Torn dollars':'Agreement cancelled • no refund due';
  }
  const context=refundVerificationContext(state,actor,role,input);
  if(refund.status==='paid')return '';
  need(proof?.amount===refund.quote.amount,'A matching verified Torn trade is required.');
  assertIslandReceiptAvailable(state,proof,context);
  refund.status='paid';
  refund.receipt={...proof,verifiedAt:now,by:actor};
  closeRefund(contract,property,actor,now);
  return 'Verified refund paid • '+proof.reference;
}
