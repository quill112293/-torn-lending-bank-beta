import TB from './engine.js';
import {islandEquity,purchaseBalance} from './island-equity.js';
import {openIslandDisputes} from './island-dispute-status.js';

const {need}=TB;

export function handoverBlockers(contract,now) {
  const {recovery}=islandEquity(contract);
  const rentalEnd=Date.parse(contract.transferAfter||contract.nextDueAt);
  const blockers=[];
  if(contract.status!=='paid_in_full'||purchaseBalance(contract)!==0)blockers.push('Complete the purchase payments before handover.');
  if(contract.pledge)blockers.push('Release the island’s loan collateral before handover.');
  if(recovery!==0)blockers.push('Clear this island’s recovery balance before handover.');
  if(Number.isFinite(rentalEnd)&&rentalEnd>Date.parse(now))blockers.push('Wait until the current Torn rental ends.');
  if(contract.extraRequests?.some(request=>request.status==='pending'))blockers.push('Resolve the pending extra payment before handover.');
  if(openIslandDisputes(contract).length)blockers.push('Resolve the open payment dispute before handover.');
  return blockers;
}

export function islandHandoverContext(state,actor,role,id,now) {
  need(role==='owner','Only the island owner can confirm the handover.');
  const contract=state.islands?.contracts.find(item=>item.id===id);
  const property=state.islands?.inventory.find(item=>item.id===id);
  need(contract?.terms.grandfathered===false&&property?.owner===actor,'Choose a rent-to-own agreement for one of your islands.');
  if(contract.status==='transferred'&&contract.handover)return {contract,property,existing:true};
  need(property.status==='assigned','This island must be assigned to the agreement.');
  const [blocker]=handoverBlockers(contract,now);
  need(!blocker,blocker);
  return {contract,property,existing:false};
}

export function changeIslandHandover(state,actor,role,id,now,proof) {
  const {contract,property,existing}=islandHandoverContext(state,actor,role,id,now);
  if(existing)return;
  need(proof?.propertyId===id&&proof.customer===contract.customer,'Verify the island and its new owner with Torn before closing the agreement.');
  contract.handover={...proof,by:actor,at:now};
  contract.status='transferred';
  property.status='transferred';
  property.transferredTo=contract.customer;
  return 'Property '+id+' • Torn ownership confirmed for customer '+contract.customer;
}
