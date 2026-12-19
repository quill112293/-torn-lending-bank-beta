// Receipt identities shared by the island and lending payment paths.
export function islandDownTradeDescription(contract) {
  return contract.terms.reference;
}

export function isIslandDownTrade(state, description) {
  return (state.islands?.contracts || []).some(contract =>
    contract.terms.grandfathered === false && islandDownTradeDescription(contract) === description);
}

export function islandReceiptUsed(state, reference) {
  return (state.islands?.contracts || []).some(contract =>
    (contract.payments || []).some(payment => payment.reference === reference) ||
    (contract.terms.rows || []).some(payment => payment.reference.toLowerCase() === reference.toLowerCase()));
}
