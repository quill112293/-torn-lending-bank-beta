// A trade decision belongs to one funds confirmation. Resetting or replacing the
// trade removes it with that confirmation and keeps the loan agreement intact.
export function tradeCollateralDifference(required,proposedCash,cash,credited,existingLoanException){
 return {creditGap:Math.max(0,required-credited),cashGap:existingLoanException?0:Math.max(0,proposedCash-cash)};
}

export function hasVerifiedTradeCollateral(loan,required,credited){
 const flow=loan.tradeFlow,funds=flow?.fundsAdded,decision=funds?.shortfall;
 if(!Number.isSafeInteger(credited)||credited<0)return false;
 const proposedCash=loan.expectedCollateral?.cashCollateral;
 if(!decision){
  const cashMatches=!Number.isSafeInteger(proposedCash)||(loan.collateralException?funds?.cash<=proposedCash:funds?.cash===proposedCash);
  return credited>=required&&cashMatches;
 }
 const {cashGap,creditGap}=tradeCollateralDifference(required,decision.proposedCash,funds.cash,credited,loan.collateralException);
 return (cashGap>0||creditGap>0)&&decision.cashGap===cashGap&&decision.creditGap===creditGap
  &&(!Number.isSafeInteger(proposedCash)||proposedCash===decision.proposedCash)
  &&flow.verificationMode==='manual'&&funds.credited===credited&&decision.credited===credited&&decision.required===required
  &&decision.cash===funds.cash&&decision.itemReference===funds.itemReference&&decision.piAmount===funds.piAmount
  &&decision.by===flow.staffId&&decision.by===funds.by&&decision.at===funds.at
  &&decision.intentId===flow.intentId&&decision.nativeTradeId===flow.nativeTradeId&&decision.termsFingerprint===flow.termsFingerprint
  &&typeof decision.reason==='string'&&!!decision.reason.trim();
}
