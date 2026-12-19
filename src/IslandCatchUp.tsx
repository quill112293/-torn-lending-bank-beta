import React,{useState} from 'react';

const cash=amount=>'$'+amount.toLocaleString('en-US');
const time=stamp=>stamp.slice(0,16).replace('T',' ')+' UTC';

export default function IslandCatchUp({agreement,role,busy,send}) {
  const {id,renewal}=agreement;
  if(!renewal)return null;
  const {period,pending,offered,expiredCount}=renewal;
  const dispatch=(op,fields)=>send({op,id,period,...fields});
  return <section className="stack">
    <h4>Renewal · {renewal.status}</h4>
    {!offered&&<p>Payment review deadline {time(renewal.deadline)}</p>}
    {offered&&<p>Approved catch-up offer of {cash(offered.amount)} for {offered.days} days. {renewal.accepting?'Accept in Torn by ':'Acceptance deadline was '}{time(offered.acceptBy)}.</p>}
    {pending&&<p>Catch-up request awaiting owner approval{pending.amount===null?'':` · ${cash(pending.amount)} for ${pending.days} days`}.</p>}
    {expiredCount>0&&<p>Expired catch-up offers for this period: {expiredCount}</p>}
    {role==='borrower'&&renewal.canRequest&&<CatchUpRequest key={period} renewal={renewal} busy={busy} submit={fields=>dispatch('requestCatchUp',fields)}/>}
    {role==='owner'&&pending&&<CatchUpDecision key={pending.id} pending={pending} renewal={renewal} busy={busy} submit={fields=>dispatch('decideCatchUp',{requestId:pending.id,...fields})}/>}
    {role==='owner'&&renewal.canReopen&&<button className="secondary" disabled={busy} onClick={()=>dispatch('reopenCatchUp',{})}>Allow one additional catch-up request</button>}
    {!!agreement.catchUpRequests?.length&&<details>
      <summary>Catch-up history</summary>
      {agreement.catchUpRequests.map(request=><p key={request.id}>{time(request.at)} · {request.status}{request.reason&&' · '+request.reason}</p>)}
    </details>}
  </section>;
}

function CatchUpRequest({renewal,busy,submit}) {
  const [option,setOption]=useState('repeat');
  const [days,setDays]=useState('');
  const quoteDays=option==='repeat'?renewal.days:Number(days);
  const estimate=option==='custom'||quoteDays<=0?null:Math.min(renewal.remaining,Math.ceil(renewal.amount*quoteDays/renewal.days));
  return <form className="stack" onSubmit={event=>{
    event.preventDefault();
    submit(Object.fromEntries(new FormData(event.currentTarget)));
  }}>
    <label className="field">Catch-up rental option <select name="option" value={option} onChange={event=>setOption(event.target.value)}>
      <option value="repeat">Repeat my usual rental period</option><option value="different">Choose a different number of days</option><option value="custom">Request a custom arrangement</option>
    </select></label>
    {option==='different'&&<label className="field">Requested days <input name="days" required type="number" min="1" max="100" value={days} onChange={event=>setDays(event.target.value)}/></label>}
    {option==='custom'&&<label className="field">Requested arrangement <textarea required name="note" maxLength={700}/></label>}
    {estimate!==null&&<p>Estimated payment {cash(estimate)} for {quoteDays} days, subject to owner approval.</p>}
    <button className="secondary" disabled={busy}>Request catch-up offer</button>
  </form>;
}

function CatchUpDecision({pending,renewal,busy,submit}) {
  const [decision,setDecision]=useState('approved');
  return <form className="stack" onSubmit={event=>{
    event.preventDefault();
    const values=Object.fromEntries(new FormData(event.currentTarget));
    submit({...values,available:values.available==='on'});
  }}>
    {pending.note&&<p>{pending.note}</p>}
    <label className="field">Owner decision <select name="decision" value={decision} onChange={event=>setDecision(event.target.value)}>
      <option value="approved">Approve catch-up offer</option><option value="declined">Decline request</option>
    </select></label>
    {decision==='approved'&&<>
      <label className="field">Approved amount <input required name="amount" type="number" min="1" max={renewal.remaining} defaultValue={pending.amount??''}/></label>
      <label className="field">Approved duration in days <input required name="days" type="number" min="1" max="100" defaultValue={pending.days??''}/></label>
      <label className="field">New payment deadline in Torn time (UTC), if extending <input name="extendUntil" type="datetime-local" step="1"/></label>
      <label><input style={{width:'auto'}} required name="available" type="checkbox"/> The offer is available in Torn at these terms.</label>
    </>}
    <label className="field">Decision reason <textarea required name="reason" maxLength={700}/></label>
    <button className="primary" disabled={busy}>Save catch-up decision</button>
  </form>;
}
