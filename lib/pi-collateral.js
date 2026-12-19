import TB from './engine.js';
import {managedIslands,islandEquity} from './island-equity.js';

export const hasPIStatus=(s,borrowerId)=>s.borrowers?.[borrowerId]?.piRto===true || !!s.borrowers?.[borrowerId]?.piRtoVerifiedAt;

export function requirePIProposal(s,application){
 if(!(application.piCollateral>0))return;
 const id=application.borrowerId;
 TB.need(hasPIStatus(s,id),'PI payment collateral requires saved Private Island status or verified rent-to-own eligibility.');
 if(s.borrowers?.[id]?.piRtoVerifiedAt){
  const available=managedIslands(s,id).filter(c=>c.status==='active'&&!c.pledge&&!islandEquity(c).recovery)
   .reduce((total,c)=>total+islandEquity(c).available,0);
  TB.need(application.piCollateral<=available,'The selected borrower has insufficient unpledged refundable island value.');
 }

}

export function piTradeCollateralAllowed(state,loan,amount) {
 if(state.borrowers?.[loan.borrowerId]?.piRtoVerifiedAt||loan.islandCollateralAmount!=null){
  return (loan.islandCollateralAmount||0)===amount;
 }
 return !amount||state.borrowers?.[loan.borrowerId]?.piRto===true;
}

// PI collateral is reviewed in the same staged Torn trade menu as other collateral.
export function confirmPICollateral(){
 throw Error('Review PI collateral in the loan menu on the Torn trade page. Standalone PI collateral confirmation is no longer supported.');
}
