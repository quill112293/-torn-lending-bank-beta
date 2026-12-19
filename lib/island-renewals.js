import TB from './engine.js';

const {need}=TB;
export const DAY=86400000;
const HOUR=3600000;
export const renewalActions=new Set(['requestCatchUp','decideCatchUp','reopenCatchUp']);
const iso=stamp=>new Date(stamp).toISOString();

function renewalReport(contract, period, deadline, since=0) {
  return (contract.paymentReports||[]).some(report=>report.kind==='renewal'&&report.period===period&&
    report.status==='pending'&&Date.parse(report.acceptedAt)>=since&&Date.parse(report.acceptedAt)<=deadline);
}

export function describeRenewal(contract, now=Date.now()) {
  if (contract.status!=='active'||!contract.nextDueAt) return null;
  const period=contract.nextDueAt;
  const due=Date.parse(period);
  const remaining=contract.terms.price-contract.terms.down-contract.terms.regular-contract.terms.extra;
  const deadline=Math.max(due+7*DAY,Date.parse(contract.renewalReviewUntil)||0);
  const requests=(contract.catchUpRequests||[]).filter(request=>request.period===period);
  const pending=requests.find(request=>request.status==='pending');
  const offers=requests.filter(request=>request.status==='approved');
  const offered=offers.find(request=>Date.parse(request.acceptBy)>=now||
    renewalReport(contract,period,Date.parse(request.acceptBy),Date.parse(request.availableAt)));
  const expiredCount=offers.length-(offered?1:0);
  const protectedReview=renewalReport(contract,period,deadline)||Boolean(pending?.protectsDeadline)||
    Boolean(offered&&now>Date.parse(offered.acceptBy));
  const allowance=(contract.terms.policy?.expirations??2)+(contract.catchUpReopened?.period===period?contract.catchUpReopened.count:0);
  let status='Upcoming';
  if (protectedReview) status='Awaiting owner review';
  else if (offered) status='Catch-up offer available';
  else if (remaining<contract.terms.installment) status='Final payoff needs an approved offer';
  else if (now>deadline) status='Overdue · owner review required';
  else if (now>=due) status='Grace period';
  return {
    period,deadline:iso(deadline),remaining,status,protectedReview,
    amount:contract.terms.installment,days:contract.terms.days,
    pending,offered,expiredCount,
    accepting:offered?now<=Date.parse(offered.acceptBy):remaining>=contract.terms.installment&&now<=deadline,
    hasApprovedOffer:offers.length>0,
    canRequest:(now>=due||remaining<contract.terms.installment)&&!pending&&!offered&&expiredCount<allowance,
    canReopen:!pending&&!offered&&expiredCount>=allowance
  };
}

export function renewalTime(value) {
  need(typeof value==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d)?$/.test(value),'Enter the Torn date and time in UTC.');
  const time=Date.parse(value+'Z');
  need(Number.isFinite(time)&&iso(time).slice(0,value.length)===value,'Enter a valid Torn date and time.');
  return time;
}

function notes(value) {
  need(typeof value==='string'&&value.trim()&&value.length<=700,'Enter review notes within 700 characters.');
  return value.trim();
}

export function changeIslandRenewal(contract, actor, role, input, at) {
  const now=Date.parse(at);
  const renewal=describeRenewal(contract,now);
  need(renewal&&input.period===renewal.period,'Refresh the current renewal before continuing.');
  const {period,pending,deadline,remaining}=renewal;
  const requests=contract.catchUpRequests??=[];
  if (input.op==='requestCatchUp') {
    need(role==='borrower'&&contract.customer===actor,'Only this customer can request a catch-up offer.');
    need(renewal.canRequest,'This renewal has an open request or offer, or requires owner review.');
    need(['repeat','different','custom'].includes(input.option),'Choose a catch-up option.');
    const days=input.option==='repeat'?renewal.days:input.option==='different'?TB.money(input.days,'Requested rental days'):null;
    need(days===null||(days>=1&&days<=100),'Request between 1 and 100 rental days.');
    const estimated=days===null?null:Number((BigInt(renewal.amount)*BigInt(days)+BigInt(renewal.days)-1n)/BigInt(renewal.days));
    const note=input.option==='custom'?notes(input.note):'';
    const protectsDeadline=now<=Date.parse(deadline)&&!requests.some(item=>item.period===period&&item.protectsDeadline);
    requests.push({id:TB.uid('PI-CATCHUP'),period,status:'pending',at,option:input.option,days,
      amount:estimated===null?null:Math.min(estimated,remaining),note,protectsDeadline});
    return 'Catch-up requested';
  }
  need(role==='owner','Only the owner can decide a catch-up request.');
  if (input.op==='reopenCatchUp') {
    need(renewal.canReopen,'Catch-up requests are already available or under review.');
    const count=contract.catchUpReopened?.period===period?contract.catchUpReopened.count:0;
    contract.catchUpReopened={period,count:count+1};
    return 'One additional catch-up request allowed';
  }
  need(pending?.id===input.requestId&&['approved','declined'].includes(input.decision),'Choose the current pending request and a decision.');
  const reason=notes(input.reason);
  const terms=contract.terms.policy||{};
  if (input.decision==='declined') {
    if(pending.protectsDeadline&&now>=Date.parse(deadline)){
      const left=Math.max(0,Date.parse(deadline)-Date.parse(pending.at));
      contract.renewalReviewUntil=iso(now+Math.max(left,(terms.graceHours??24)*HOUR));
    }
  } else {
    need(input.available===true,'Confirm that the catch-up offer is available in Torn.');
    const amount=TB.money(input.amount,'Offer price'),days=TB.money(input.days,'Offer length');
    need(amount>=1&&amount<=remaining&&days>=1&&days<=100,'Use a price within the remaining balance and 1 to 100 rental days.');
    const extension=input.extendUntil?renewalTime(input.extendUntil):null;
    const latest=extension??Date.parse(deadline);
    need(latest>now&&(extension===null||extension>Date.parse(deadline)),'Authorize a later payment deadline before issuing this offer.');
    const acceptBy=Math.min(latest,now+(terms.offerHours??24)*HOUR);
    if(extension!==null)contract.renewalReviewUntil=iso(extension);
    Object.assign(pending,{amount,days,availableAt:at,acceptBy:iso(acceptBy)});
  }
  Object.assign(pending,{status:input.decision,reason,decidedBy:actor,decidedAt:at});
  return input.decision==='approved'?'Catch-up offer approved':'Catch-up request declined';
}

export function renewalOptions(contract, renewal) {
  const options=[];
  if(renewal.remaining>=renewal.amount){
    options.push({amount:renewal.amount,days:renewal.days,until:renewal.deadline});
  }
  for(const offer of contract.catchUpRequests||[]){
    if(offer.period===renewal.period&&offer.status==='approved'){
      options.push({amount:offer.amount,days:offer.days,from:offer.availableAt,until:offer.acceptBy,offerId:offer.id});
    }
  }
  return options;
}

export function rentalOptionAt(options, amount, days, completed) {
  // If a catch-up offer uses the same terms, attribute the receipt to that offer.
  return [...options].reverse().find(option=>option.amount===amount&&option.days===days&&
    (!option.from||completed>=Math.floor(Date.parse(option.from)/1000)*1000)&&
    (!option.until||completed<=Date.parse(option.until)));
}
