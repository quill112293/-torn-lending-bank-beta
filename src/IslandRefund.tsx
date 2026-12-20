import React from 'react';

const cash=amount=>'$'+amount.toLocaleString('en-US');
const statuses={
  requested:'Awaiting owner review',
  declined:'Declined',
  approved:'Approved · awaiting verified payout',
  held:'Payout on hold',
  paid:'Refund paid and verified',
  no_payout:'Agreement cancelled · no payout due'
};

function formData(event) {
  event.preventDefault();
  return Object.fromEntries(new FormData(event.currentTarget));
}

export default function IslandRefund({agreement,role,busy,send,verify,demo}) {
  const {id,customer,refund,refundQuote:quote}=agreement;
  const owner=role==='owner',borrower=role==='borrower';
  const status=refund?.status;
  if(!quote&&!refund)return null;
  const requested=status==='requested';
  const submit=(op,fields)=>send({op,id,...fields});
  return <section className="stack">
    <h4>Cancellation and refund</h4>
    {status&&<p><strong>{statuses[status]}</strong></p>}
    {quote&&!quote.legacy&&<dl>
      <dt>Refundable under signed terms</dt><dd>{cash(quote.gross)}</dd>
      <dt>Previously applied to loan recovery</dt><dd>{cash(quote.recovery)}</dd>
      <dt>Still pledged to a loan</dt><dd>{cash(quote.pledged)}</dd>
      <dt>{status==='paid'?'Verified payout':refund?.approvedAt?'Approved refund':'Estimated refund after recovery'}</dt><dd>{cash(quote.amount)}</dd>
    </dl>}
    {quote?.legacy&&<p>{refund?.approvedAt?'Refund approved under the original terms · '+cash(quote.amount):'The owner calculates the refund using the original signed terms and reconciles any opening pledge.'}</p>}
    {refund?.requestNote&&<p>{refund.requestNote}</p>}
    {refund?.decisionNote&&<p>{refund.decisionNote}</p>}
    {refund?.hold&&<p>{refund.hold.note}</p>}
    {refund?.resolution&&<p>{refund.resolution.note}</p>}
    {refund?.receipt&&<p>Completed Torn trade {refund.receipt.tradeId} · {refund.receipt.completedAt.slice(0,19).replace('T',' ')} UTC</p>}
    {quote&&(!refund||status==='declined')&&(owner||borrower)&&<details>
      <summary>Request cancellation and refund</summary>
      <form className="stack" onSubmit={event=>submit('requestRefund',formData(event))}>
        <label className="field">Reason for cancellation<textarea required name="note" maxLength={700}/></label>
        <button className="secondary" disabled={busy}>Request refund review</button>
      </form>
    </details>}
    {owner&&requested&&<>
      {!!quote.blockers.length&&<ul>{quote.blockers.map(blocker=><li key={blocker}>{blocker}</li>)}</ul>}
      {!quote.blockers.length&&<form className="stack" onSubmit={event=>{
        const fields=formData(event);
        return submit('approveRefund',{note:fields.note,amount:quote.legacy?fields.amount:quote.amount,
          checked:fields.checked==='on',legacyPledgeResolved:fields.legacyPledgeResolved==='on'});
      }}>
        {quote.legacy&&<label className="field">Refund under the original terms (Torn dollars)<input required name="amount" type="number" min="0" step="1"/></label>}
        {quote.legacy&&quote.pledged>0&&<label className="check"><input required name="legacyPledgeResolved" type="checkbox"/>I reconciled the recorded pledge of {cash(quote.pledged)} under the signed terms.</label>}
        <label className="field">{quote.legacy?'Original calculation, deductions and evidence':'Reason for approval'}<textarea required name="note" maxLength={700}/></label>
        <label className="check"><input required name="checked" type="checkbox"/>I checked that the Torn rental ended or never started and reconciled all payments and offers.</label>
        <button className="primary" disabled={busy}>Approve cancellation and refund</button>
      </form>}
      <details>
        <summary>Decline the cancellation request</summary>
        <form className="stack" onSubmit={event=>submit('declineRefund',formData(event))}>
          <label className="field">Reason for declining<textarea required name="note" maxLength={700}/></label>
          <button className="secondary" disabled={busy}>Decline request</button>
        </form>
      </details>
    </>}
    {status==='approved'&&!!quote.blockers.length&&<ul>{quote.blockers.map(blocker=><li key={blocker}>{blocker}</li>)}</ul>}
    {status==='approved'&&owner&&!quote.blockers.length&&<div className="stack">
      <p>Send a cash-only trade of <strong>{cash(quote.amount)}</strong> to customer <strong>{customer}</strong>. Enter <strong>{refund.id}</strong> as the exact Torn trade description.</p>
      {!demo&&<form className="stack" onSubmit={event=>verify({op:'verifyRefund',id,refundId:refund.id,tradeId:formData(event).tradeId})}>
        <label className="field">Completed Torn trade ID<input required name="tradeId" inputMode="numeric" pattern="[1-9][0-9]{0,15}"/></label>
        <button className="primary" disabled={busy}>Verify Torn refund payout</button>
      </form>}
    </div>}
    {(requested||status==='approved')&&(owner||borrower)&&<details>
      <summary>Put this refund on hold</summary>
      <form className="stack" onSubmit={event=>submit('holdRefund',formData(event))}>
        <label className="field">What needs review?<textarea required name="note" maxLength={700}/></label>
        <button className="secondary" disabled={busy}>Hold refund for review</button>
      </form>
    </details>}
    {status==='held'&&owner&&<form className="stack" onSubmit={event=>submit('resumeRefund',formData(event))}>
      <label className="field">Resolution and reason to continue<textarea required name="note" maxLength={700}/></label>
      <button className="secondary" disabled={busy}>Resolve hold and continue</button>
    </form>}
  </section>;
}
