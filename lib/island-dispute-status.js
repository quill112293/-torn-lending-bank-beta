export function openIslandDisputes(contract) {
  return (contract.disputes||[]).filter(item=>item.status==='open');
}

export function disputedIslandAmount(contract,now) {
  const protectedByReceipt=new Map();
  for(const item of contract.disputes||[]){
    const reference=item.reference.toLowerCase();
    const protection=Math.max(item.status==='open'?item.amount:0,...item.decisions.map(decision=>
      Date.parse(decision.protectedUntil)>Date.parse(now)?decision.protectedAmount:0));
    protectedByReceipt.set(reference,Math.max(protection,protectedByReceipt.get(reference)||0));
  }
  return [...protectedByReceipt.values()].reduce((total,amount)=>total+amount,0);
}

export function effectiveIslandPayment(contract,payment) {
  return (contract.adjustments||[]).findLast(item=>item.reference===payment.reference)?.after??payment.amount;
}
