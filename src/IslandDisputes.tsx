import React,{useState} from 'react';
import {effectiveIslandPayment} from '../lib/island-dispute-status.js';

const cash=amount=>'$'+amount.toLocaleString('en-US');
const utc=at=>at.slice(0,16).replace('T',' ')+' UTC';

function form(event) {
  event.preventDefault();
  return Object.fromEntries(new FormData(event.currentTarget));
}

function Evidence({label}) {
  return <label className="field">{label}<textarea name="evidence" maxLength={700} required/></label>;
}

function Decision({agreement,item,busy,submit}) {
  const [decision,setDecision]=useState('dismissed');
  const payment=agreement.payments?.find(entry=>entry.reference===item.reference);
  const matching=(agreement.payments||[]).filter(entry=>effectiveIslandPayment(agreement,entry)===item.amount&&entry.completedAt.slice(0,10)===item.date);
  return <form className="stack" onSubmit={event=>submit('reviewDispute',{disputeId:item.id,round:item.round,...form(event)})}>
    <label className="field">Owner decision<select name="decision" value={decision} onChange={event=>setDecision(event.currentTarget.value)}>
      <option value="dismissed">Dismiss the dispute</option>
      <option value="upheld">{item.kind==='missing'?'Match a verified receipt':'Correct the payment'}</option>
    </select></label>
    {decision==='upheld'&&(item.kind==='missing'?<label className="field">Matched verified receipt
      <select name="receipt" required defaultValue=""><option value="">Choose a receipt verified from this agreement</option>
        {matching.map(entry=><option key={entry.reference} value={entry.reference}>{entry.reference}</option>)}</select></label>:
      <><label className="field">Corrected payment (Torn dollars)<input type="number" name="amount" min="1" step="1" required
        defaultValue={payment&&effectiveIslandPayment(agreement,payment)}/></label>
      {agreement.balances?.pledged>0&&<label className="field">Deadline if the correction creates a collateral shortfall (UTC)<input name="resolveBy" type="datetime-local"/></label>}</>)}
    <Evidence label="Review reason and Torn evidence"/>
    <button className="primary" disabled={busy}>Record dispute decision</button>
  </form>;
}

export default function IslandDisputes({agreement,role,busy,send}) {
  const [kind,setKind]=useState('payment');
  const {id,disputes=[],protectedAmount,balances,correctionResolution,status}=agreement;
  const owner=role==='owner',customer=role==='borrower';
  const openForReports=['awaiting_first_payment','active','paid_in_full','refund_pending'].includes(status);
  const mayReport=openForReports&&(owner||customer||agreement.tasks?.includes('disputes'));
  const payments=agreement.payments||[];
  const submit=(op,fields)=>send({op,id,...fields});
  if(!mayReport&&!disputes.length)return null;
  return <section className="stack">
    <h4>Payment disputes</h4>
    {!!protectedAmount&&<p>Protected from island penalties · {cash(protectedAmount)}</p>}
    {!!balances?.collateralShortfall&&<p role="status">Collateral shortfall {cash(balances.collateralShortfall)}. New borrowing is on hold.
      {correctionResolution&&' Resolve by '+utc(correctionResolution.due)+'.'}</p>}
    {mayReport&&<details>
      <summary>Report an incorrect or missing payment</summary>
      <form className="stack" onSubmit={event=>submit('openDispute',form(event))}>
        <label className="field">Issue<select name="kind" value={kind} onChange={event=>setKind(event.currentTarget.value)}>
          <option value="payment">Incorrect verified payment</option><option value="missing">Payment missing</option>
        </select></label>
        {kind==='payment'?<label className="field">Verified payment<select name="reference" required defaultValue="">
          <option value="">Choose a receipt</option>{payments.map(payment=><option key={payment.reference} value={payment.reference}>
            {cash(effectiveIslandPayment(agreement,payment))} · {payment.reference}</option>)}</select></label>:
          <><label className="field">Torn receipt reference<input name="reference" maxLength={150} required/></label>
          <label className="field">Torn payment date (UTC)<input name="date" type="date" required/></label>
          <label className="field">Cash sent (Torn dollars)<input name="amount" type="number" min="1" step="1" required/></label></>}
        <Evidence label="What happened and what evidence can the owner check?"/>
        <button className="secondary" disabled={busy}>Submit payment dispute</button>
      </form>
    </details>}
    {[...disputes].reverse().map(item=><div className="card stack" key={item.id}>
      <strong>{item.kind==='missing'?'Missing payment':'Payment correction'} · {cash(item.amount)} · {item.status==='open'?'Awaiting owner review':item.status}</strong>
      <p>{item.reference} · {item.date} · Submitted by {item.requestedBy}</p>
      <p>{item.evidence}</p>
      {item.appeals?.map(appeal=><p key={appeal.at}>Appeal evidence · {appeal.evidence}</p>)}
      {item.decisions.map(entry=><div key={entry.round}>
        <p>{entry.decision} · {utc(entry.at)} · {entry.reason}</p>
        {entry.adjustment&&<p>Payment {cash(entry.adjustment.before)} to {cash(entry.adjustment.after)}. Purchase balance {cash(entry.adjustment.purchaseBefore)} to {cash(entry.adjustment.purchaseAfter)}.</p>}
        {entry.receipt&&<p>Matched receipt {entry.receipt}</p>}
        {entry.protectedUntil&&<p>{cash(entry.protectedAmount)} protected through {utc(entry.protectedUntil)}.</p>}
      </div>)}
      {owner&&item.status==='open'&&<Decision key={item.round} {...{agreement,item,busy,submit}}/>}
      {customer&&openForReports&&item.status!=='open'&&item.round<item.appealsAllowed&&<form className="stack" onSubmit={event=>submit('appealDispute',{disputeId:item.id,...form(event)})}>
        <Evidence label="New evidence for the appeal"/><button className="secondary" disabled={busy}>Submit appeal</button>
      </form>}
      {owner&&openForReports&&item.status!=='open'&&item.round>=item.appealsAllowed&&<form className="stack" onSubmit={event=>submit('allowDisputeAppeal',{disputeId:item.id,...form(event)})}>
        <Evidence label="Reason for allowing an additional appeal"/><button className="secondary" disabled={busy}>Authorize another appeal</button>
      </form>}
    </div>)}
  </section>;
}
