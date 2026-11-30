import React,{useState} from 'react';
import {parseReviewAmount} from './trade-loan-match.js';

const money=value=>'$'+value.toLocaleString('en-US');

export function CollateralShortfallFields({original,credited,previous,optional=false}){
 const [enabled,setEnabled]=useState(!optional);
 const [value,setValue]=useState(()=>String(previous??(credited<original?credited:'')));
 let minimum=null;
 try{minimum=shortfallMinimum(value);}catch{}
 return <>
  {optional&&<label className='check'><input type='checkbox' name='allowShortfall' checked={enabled} onChange={event=>setEnabled(event.target.checked)}/>Approve reduced collateral</label>}
  {enabled&&<>
   <p>Program requirement <strong>{money(original)}</strong>{Number.isSafeInteger(credited)&&<> · Proposed credit <strong>{money(credited)}</strong></>}</p>
   <label className='field'><span>Minimum credited collateral to accept</span><input name='collateralMinimum' required inputMode='text' placeholder='e.g. 9m' value={value} onChange={event=>setValue(event.target.value)}/></label>
   <p aria-live='polite'>{minimum!==null&&minimum<original?'Shortfall to approve: '+money(original-minimum):'Enter a minimum below the program requirement.'}</p>
  </>}
 </>;
}

export function shortfallMinimum(value){
 if(!String(value??'').match(/\d/))throw Error('Enter the minimum credited collateral to accept.');
 return parseReviewAmount(value);
}
