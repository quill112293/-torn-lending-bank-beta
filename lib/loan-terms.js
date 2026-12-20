import {hasIslandCollateralShortfall,ownerReviewedRecovery} from './island-equity.js';
import TB from './engine.js';

// Consent is tied to the borrower and the exact approved application reference.
// An incomplete historical marker must be explicitly confirmed again.
export function hasAcceptedLoanTerms(loan){
 const consent=loan?.borrowerConfirmed;
 return !!loan&&!!consent&&consent.by===loan.borrowerId&&consent.reference===loan.reference&&typeof consent.at==='string'&&Number.isFinite(Date.parse(consent.at));
}

// The approved start is the earliest funding date. Settlement anchors the term
// to the actual transfer date if staff complete the linked trade later.
export function manualLendingHold(state,loan,today,recordingReservedFunds=false){
 if(!recordingReservedFunds){
  if(hasIslandCollateralShortfall(state,loan.borrowerId))return 'Resolve the island collateral shortfall before funding a new loan.';
  if(!ownerReviewedRecovery(state,loan))return 'Outstanding island recovery requires an owner approval before funding.';
  if(state.bankOnline!==true)return 'The bank is offline. Reopen lending before continuing with this trade.';
  if((state.borrowers?.[loan.borrowerId]?.flags||[]).some(flag=>!flag.lifted))return 'A lending restriction is active for this borrower. Review it before continuing with this trade.';
 }
 try{
  if(TB.day(today)<TB.day(loan.start))return 'The agreed start date is '+loan.start+' UTC. Funding can be confirmed on or after that date.';
 }catch{
  return 'The loan start date or bank date is invalid. Refresh the trade details and check the approved dates.';
 }
 return '';
}

// Shared by the server and native Accept guard to invalidate changed agreements.
export function manualLoanTradeTermsPayload(loan,staffId,required,proposal){
 return {applicationId:loan.applicationId,borrowerId:loan.borrowerId,reference:loan.reference,staffId,principal:loan.principal,rate:loan.rate,freeDays:loan.freeDays,start:loan.start,maturity:loan.maturity,...(loan.investmentDays?{investmentDays:loan.investmentDays}:{}),schedule:loan.schedule,installment:loan.installment,required,itemCredit:loan.rules.itemCredit,terms:loan.borrowerConfirmed||null,proposal};
}
