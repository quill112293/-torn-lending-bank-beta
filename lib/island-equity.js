import {openIslandDisputes} from './island-dispute-status.js';

export function managedIslands(state,customer) {
  return (state.islands?.contracts||[]).filter(contract=>contract.customer===customer&&contract.terms.grandfathered===false);
}

export function purchaseBalance(contract) {
  const {price,down,regular,extra}=contract.terms;
  return price-down-regular-extra;
}

export function islandEquity(contract) {
  const {down,extra,refund}=contract.terms;
  const recovery=contract.recovery?.balance||0;
  const refundable=Math.floor((down+extra)*refund/100)-recovery;
  const pledged=contract.pledge?.amount||0;
  return {recovery,refundable,pledged,available:Math.max(0,refundable-pledged)};
}

export function recoveryTotal(state,customer) {
  return managedIslands(state,customer).reduce((total,contract)=>total+islandEquity(contract).recovery,0);
}

export function recoveryScope(state,customer) {
  return managedIslands(state,customer).filter(contract=>islandEquity(contract).recovery>0)
    .map(contract=>contract.id+':'+(contract.recovery.reference||contract.recovery.since)).sort();
}

export function ownerReviewedRecovery(state,loan) {
  const outstanding=recoveryScope(state,loan.borrowerId);
  return !outstanding.length||outstanding.every(item=>loan.ownerRecoveryApproval?.scope?.includes(item));
}

export function collateralShortfall(contract) {
  const {pledged,refundable}=islandEquity(contract);
  return Math.max(0,pledged-Math.max(0,refundable));
}

export function hasIslandCollateralShortfall(state,customer) {
  return managedIslands(state,customer).some(contract=>collateralShortfall(contract)>0);
}

export function pledgedToLoan(state,loan) {
  return managedIslands(state,loan.borrowerId).filter(contract=>contract.pledge?.loanId===loan.id);
}

export function islandPaymentSummary(state,contract) {
  const equity=islandEquity(contract);
  const accountRecovery=recoveryTotal(state,contract.customer);
  const purchase=purchaseBalance(contract);
  return {...equity,accountRecovery,purchase,payoff:purchase+accountRecovery,collateralShortfall:collateralShortfall(contract),
    collateralHeld:!!contract.pledge,
    transferClear:contract.status==='paid_in_full'&&!equity.pledged&&!equity.recovery&&!openIslandDisputes(contract).length};
}
