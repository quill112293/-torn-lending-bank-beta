import TB from './engine.js';
import {allLoanRecords} from './funding-lifecycle.js';
import {islandDownTradeDescription, islandReceiptUsed} from './island-payment-references.js';

import {DAY, describeRenewal, renewalOptions, rentalOptionAt, renewalTime} from './island-renewals.js';

const {need} = TB;
const SECOND = 1000;
export const islandPaymentActions = new Set(['reportPayment', 'verifyInitialPayment', 'recordRentalManually', 'returnPaymentReport']);
const paymentKinds = ['down', 'firstRental', 'renewal'];

export function islandPaymentContext(state, input) {
  need(paymentKinds.includes(input.kind), 'Choose the down payment, first rental or renewal.');
  const contract = state.islands?.contracts.find(item => item.id === input.id);
  need(contract?.terms.grandfathered === false && contract.signature, 'Choose a signed beta rent-to-own agreement.');
  const property = state.islands.inventory.find(item => item.id === contract.id && item.status === 'assigned');
  need(property, 'The signed agreement is missing its assigned island.');
  const payments = contract.payments || [];
  const existing = payments.find(item => item.kind === input.kind && (input.kind!=='renewal'||item.period===input.period));
  need(existing||contract.status!=='refund_pending','This agreement is closed to new payments after cancellation approval.');
  const down = payments.find(item => item.kind === 'down');
  if (input.kind === 'renewal') {
    if (existing) return {contract,property,existing};
    const renewal=describeRenewal(contract);
    need(renewal&&input.period===renewal.period,'This renewal period changed. Refresh the agreement.');
    const lastRental=payments.findLast(payment=>payment.kind==='firstRental'||payment.kind==='renewal');
    need(lastRental,'Verify the first rental before recording a renewal.');
    const earliest=new Date(Math.floor(Date.parse(lastRental.completedAt)/SECOND)*SECOND+SECOND).toISOString();
    return {contract,property,existing,earliest,options:renewalOptions(contract,renewal),period:renewal.period};
  }
  if (!existing) {
    if (input.kind === 'down') need(contract.terms.downRequired > 0, 'This agreement has no down payment due.');
    else need(contract.terms.downRequired === 0 || down, 'Verify the down payment first.');
  }
  return {contract, property, existing, earliest: down && input.kind === 'firstRental' ? down.completedAt : contract.signature.at,
    options:[{amount:contract.terms.installment,days:contract.terms.days}]};
}

export function assertIslandReceiptAvailable(state, proof, context) {
  const {reference} = proof;
  need(!islandReceiptUsed(state, reference), 'This Torn payment reference was already credited.');
  let unassignedReceipt = null;
  const records = [state, ...(state.recordArchives || []).map(entry=>entry.records || {})];
  for (const record of records) {
    need(!(record.removedReferences || []).includes(reference), 'This Torn payment reference was already recorded.');
    for (const table of ['pendingPayments', 'ledger', 'collateral', 'transfers']) {
      need(!(record[table] || []).some(item=>item.reference === reference), 'This Torn payment reference was already recorded.');
    }
    for (const loan of allLoanRecords(record)) {
      need(![loan.collateralConfirmed?.reference, loan.fundsReceived?.reference, loan.tradeFlow?.completion?.reference].includes(reference) &&
        !(loan.payments || []).some(item=>item.reference === reference), 'This Torn payment reference was already recorded against a loan.');
    }
    for (const receipt of record.receipts || []) {
      if (receipt.reference !== reference && !(proof.tradeId && String(receipt.tradeId) === proof.tradeId)) continue;
      need(!unassignedReceipt && record === state && receipt.status === 'review' &&
        !receipt.paymentId && !receipt.loanId && !receipt.manualFundingReview &&
        receipt.reference === reference && receipt.borrower === context.contract.customer &&
        receipt.recipient === context.property.owner && receipt.cash === proof.amount &&
        receipt.outgoing === 0 && !receipt.hasItems, 'This Torn receipt has already been assigned or requires bank reconciliation.');
      unassignedReceipt = receipt;
    }
  }
  return unassignedReceipt;
}

export function validateDownTrade(trade, payment, classified) {
  const {contract, property} = payment;
  need(Number.isSafeInteger(trade?.completed_at) && trade.completed_at > 0, 'A completed Torn trade is required.');
  need(trade.description === islandDownTradeDescription(contract), 'The trade description must match the rent-to-own agreement reference.');
  need(classified.borrower === contract.customer && classified.recipient === property.owner &&
    classified.cash === contract.terms.downRequired && !classified.hasItems && classified.outgoing === 0,
  'The trade must contain the exact down payment from this customer to the island owner, in cash.');
  return {reference: classified.reference, tradeId: classified.tradeId, amount: classified.cash,
    completedAt: new Date(trade.completed_at * SECOND).toISOString(), source: 'Torn API trade'};
}

function matchedField(data, keys, expected) {
  const fields = keys.filter(key => Object.hasOwn(data,key)).map(key=>String(data[key]));
  return fields.length > 0 && fields.every(value => value === String(expected));
}

export function matchIslandRental(logs, payment, now, isUsed) {
  const {contract, earliest, period, options} = payment;
  const matches = new Map();
  for (const log of logs) {
    const event=log?.details?.id;
    if ((event!==5937&&!(period&&event===5943)) || typeof log.id !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(log.id) ||
        !Number.isSafeInteger(log.timestamp) || log.timestamp < Math.floor(Date.parse(earliest) / SECOND) ||
        log.timestamp * SECOND > now || !log.data || typeof log.data !== 'object' ||
        !matchedField(log.data, ['property_id','property'], contract.id) ||
        !matchedField(log.data, ['user_id','user','renter'], contract.customer)) continue;
    if (period&&event===5937&&log.timestamp*SECOND<Date.parse(period)) continue;
    const reference='torn-owner-rental:'+log.id.toLowerCase();
    if(isUsed(reference))continue;
    const option=rentalOptionAt(options,Number(log.data.rent),Number(log.data.days),log.timestamp*SECOND);
    if(!option||!matchedField(log.data,['rent'],option.amount)||!matchedField(log.data,['days'],option.days))continue;
    if (matches.has(reference)) {
      need(matches.get(reference).completedAt === new Date(log.timestamp*SECOND).toISOString() &&
        matches.get(reference).amount===option.amount && matches.get(reference).days===option.days, 'Torn returned conflicting rental records. Review the payment manually.');
      continue;
    }
    matches.set(reference,{reference,amount:option.amount,days:option.days,completedAt:new Date(log.timestamp*SECOND).toISOString(),source:'Torn owner rental log'});
  }
  need(matches.size === 1, matches.size ?
    'Multiple rental payments match. Review the records before crediting the agreement.' :
    'No rental log matched the island, customer, payment and duration. Check the Torn record or use owner review.');
  return matches.values().next().value;
}

function reportEvidence(value) {
  need(typeof value === 'string' && value.trim().length > 0 && value.length <= 700, 'Enter the Torn receipt details or review notes.');
  return value.trim();
}

function manualRentalProof(a) {
  need(a.checked === true, 'Confirm you checked the property, customer, amount and rental duration in Torn.');
  const ref = String(a.reference ?? '').trim();
  need(/^[a-zA-Z0-9_-]{1,100}$/.test(ref), 'Enter a stable receipt reference using letters, numbers, hyphens or underscores.');
  need(typeof a.completedAt === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d)?$/.test(a.completedAt), 'Enter the Torn completion date and time in UTC.');
  const completedAt = new Date(a.completedAt + 'Z');
  need(Number.isFinite(completedAt.getTime()) && completedAt.toISOString().slice(0,a.completedAt.length) === a.completedAt, 'Enter a valid Torn completion date and time.');
  return {reference:'torn-owner-rental:'+ref.toLowerCase(), amount:TB.money(a.amount),
    days:TB.money(a.days,'Rental days'), completedAt:completedAt.toISOString(),
    source:'Owner-verified rental receipt', evidence:reportEvidence(a.evidence)};
}

export function changeIslandPayment(state, actor, role, a, permitted, now, verified) {
  // Return a generic access error before exposing the state of another customer's payment.
  const target = state.islands?.contracts.find(item=>item.id === a.id);
  need(target && (role === 'owner' || (a.op === 'reportPayment' && permitted(target))), 'This payment action is outside your permissions.');
  const ctx = islandPaymentContext(state,a);
  const {contract, property, existing, earliest, period} = ctx;
  const reports = contract.paymentReports ??= [];
  const forPayment=report=>report.kind===a.kind&&report.period===period;
  if (a.op === 'reportPayment') {
    need(!existing, 'This payment is already verified.');
    need(!reports.some(report => forPayment(report) && report.status === 'pending'), 'A report for this payment is already awaiting review.');
    const accepted=period?renewalTime(a.acceptedAt):null;
    if(period)need(accepted>=Date.parse(earliest)&&accepted<=Date.parse(now),'Enter this renewal’s actual acceptance time in Torn.');
    reports.push({id:TB.uid('PI-REPORT'), kind:a.kind, ...(period?{period,acceptedAt:new Date(accepted).toISOString()}:{}),
      by:actor, at:now, evidence:reportEvidence(a.evidence), status:'pending'});
    return 'Payment reported for review';
  }
  if (a.op === 'returnPaymentReport') {
    const report = reports.find(item=>item.id === a.reportId && forPayment(item) && item.status === 'pending');
    need(report, 'Choose a payment report awaiting review.');
    Object.assign(report, {status:'returned', reviewedBy:actor, reviewedAt:now, response:reportEvidence(a.evidence)});
    return 'Payment report returned';
  }
  if (existing) return '';
  need(actor === property.owner, 'Only the island owner can verify this agreement’s payment.');
  if (a.op === 'recordRentalManually') need(a.kind !== 'down', 'Down payments require a completed Torn trade.');
  const proof = a.op === 'recordRentalManually' ? manualRentalProof(a) : verified;
  need(proof, 'A verified Torn receipt is required before crediting a payment.');
  const completed = Date.parse(proof.completedAt);
  need(Number.isFinite(completed) && completed >= Math.floor(Date.parse(earliest)/SECOND)*SECOND &&
    completed <= Date.parse(now), 'This receipt falls outside the agreement’s payment window.');
  const {terms} = contract;
  const option=a.kind==='down'?null:rentalOptionAt(ctx.options,proof.amount,proof.days,completed);
  need((a.kind==='down'?proof.amount===terms.downRequired:option) &&
    proof.amount<=terms.price-terms.down-terms.regular-terms.extra,
    'The verified amount or rental duration differs from the approved terms or is outside the payment window.');
  const unassigned = assertIslandReceiptAvailable(state, proof, ctx);
  (contract.payments ??= []).push({...proof, kind:a.kind, ...(period?{period}:{}), ...(option?.offerId?{offerId:option.offerId}:{}), by:actor, verifiedAt:now});
  if (a.kind === 'down') {
    terms.down = proof.amount;
    if (unassigned) Object.assign(unassigned, {status:'island_payment', islandId:contract.id, reason:'Credited to Private Island Rent-to-Own'});
  } else {
    terms.regular += proof.amount;
    const paidInFull=terms.price===terms.down+terms.regular+terms.extra;
    contract.status=paidInFull?'paid_in_full':'active';
    const effectiveStart=period?Math.max(Date.parse(period),completed):completed;
    const endsAt=new Date(effectiveStart+proof.days*DAY).toISOString();
    contract.nextDueAt=paidInFull?null:endsAt;
    if(paidInFull)contract.transferAfter=endsAt;
    if(period){
      for(const request of contract.catchUpRequests||[]){
        if(request.period===period&&['pending','approved'].includes(request.status)){
          request.status=request.id===option.offerId?'accepted':'closed';
          request.closedAt=now;
        }
      }
      delete contract.renewalReviewUntil;
    }else{
      contract.startedAt=proof.completedAt;
      TB.person(state,contract.customer).piRtoVerifiedAt??=now;
    }
  }
  for (const report of reports.filter(item=>forPayment(item) && item.status === 'pending')) {
    Object.assign(report, {status:'verified', reviewedBy:actor, reviewedAt:now});
  }
  return a.kind === 'down' ? 'Down payment credited' : period?'Renewal credited':'First rental credited';
}
