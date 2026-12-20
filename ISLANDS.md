# Private Islands in beta.109

The beta Worker and client use the existing bank endpoint and revision checks. Beta.102 adds customer applications and signing without a separate database migration.

## Test with the in-page demo first

1. As owner, open Private Islands and register a fictional property. Check the price and minimum down payment before listing. New inventory is private. The ownership checkbox is an owner attestation, not a Torn ownership lookup.
2. List the property and switch to borrower to check its price. Return to owner and make the listing private before importing an existing agreement.
3. In Import, use original terms, a unique agreement reference and cumulative opening amounts for an existing bank customer. Optional payment rows must sum to each category. They are supporting history, never additional credit. Double-check before confirming. This stage has no edit or undo for imported agreements.
4. Change the markup under Settings and verify the imported price stays fixed. An import does not add cash, set VIP status, move collateral, process a refund or initiate a trade.
5. In Permissions, elevate a staff member, choose individual customers or all and select which recommendations they can submit. A custom selection replaces defaults for that customer. Staff have no island access initially. Verify scoped visibility before submitting a review note.
6. The owner can endorse, return or reject recommendations. This stage records decisions only. Nothing in the recommendation queue executes a financial operation. Resetting all bank records also deletes island data and requires separate confirmation when island data exists.

## Customer applications and signing

1. As a customer, open Private Islands, choose Inventory and apply for a listed island. The calculator shows the down payment, financed balance, instalment count and estimated final payoff.
2. An eligible application reserves the island automatically. Applications outside the automatic limits appear in the owner's Applications tab for a decision. Staff with agreement permission for that customer can submit a recommendation.
3. An approval reserves the island for 24 hours for signing. Withdrawal or expiry returns the island to the marketplace. The customer reads the rent-to-own notice, checks the acknowledgment and signs.
4. The agreement stores the approved price, payment plan, policies and timestamped acknowledgment. Signed agreements enter Awaiting first verified payment.

## Verify initial payments

1. Open the signed agreement in **Private Islands → Agreements**. For the down payment, the customer uses a cash-only Torn trade with the exact displayed agreement reference. Verify the completed trade using the owner account's Torn key with access to completed trades. The bank uses Torn's canonical completed trade ID for credit.
2. Once the down payment is verified, the customer can accept the agreed first rental in Torn. Compare the property, owner, customer, duration and total payment with the agreement. Customers and staff with payment permission can submit evidence to the owner.
3. The owner can check their rental log in the app using a Full-access Torn key. The one-time field sends the key just for that check. A unique log entry must match the island, customer, amount, duration and payment window. If evidence is insufficient, manually verify the Torn receipt and record its reference, completion time, amount, duration and review notes.
4. The first rental posts once and sets the next due time from the verified start time and duration. It also records permanent VIP-PI lending eligibility. The down payment and first rental use the island agreement's payment history. They do not increase lending cash.

## Renewals and catch-up offers

- Verify the current renewal in the agreement. The Torn owner log check accepts initial rents and extensions for a renewal. A receipt must match the current period, and a used receipt cannot be applied again. Early extensions add time from the current due date. Later rentals use the verified acceptance time.
- The log search starts after the last verified rental. An extra payment entered before the renewal is verified leaves the renewal search window and rental due date intact.
- After the due date, customers enter a seven-day grace period and may request their usual rental, another duration or a custom arrangement. The owner can approve only after the offer is available in Torn, or they can decline with a reason. The offer uses the configured acceptance window and the remaining payment deadline unless the owner extends it.
- A timely acceptance reported for review remains protected while the evidence is checked. A qualifying pending catch-up request protects the deadline once per period. If declined after the deadline, the configured review grace applies. Expirations count toward the limit and the owner may allow another request. Billing penalties and cancellations require owner review.
- Signed grandfathered imports retain their original terms and opening payment history. The automated renewal flow applies to agreements activated by verified first payments.

## Extra payments and collateral

- Open an activated agreement to prepare an extra payment or select its exact payoff. Use the payment-specific reference as the Torn trade description and send the exact amount in cash only. The owner verifies the completed trade from the agreement. An extra-payment receipt can post once.
- Recovery across the account takes priority. The default allocation is proportional by outstanding recovery balance. The owner can change the order under Settings. Recovery restores refundable value dollar-for-dollar. Only the portion credited toward purchase creates new refundable value at the agreement’s rate.
- The owner can pledge eligible refundable value against an approved or funded loan. Multiple islands may support one loan, and an island may secure one loan at a time. Managed island collateral must match the owner-approved amount in the Torn trade review. Staff recommend changes through the existing owner review queue.
- Applying pledged value uses the lending system’s liquidation cutoff and records noncash loan credit. Purchase progress stays in place while the applied value becomes recovery. While recovery is outstanding, new borrowing requires owner approval.
- Exact payoff stops renewal charges and shows whether collateral or recovery holds remain. Where a Torn rental is still in effect, the agreement shows when it ends. The saved grandfathered terms continue to govern imported agreements.

## Complete the ownership handover

1. Open the paid-in-full agreement and resolve any island recovery, collateral pledge, or pending extra payment shown under **Island handover**. Wait for the current Torn rental to end.
2. Complete the ownership transfer in Torn. Staff with Agreements permission for the customer can submit evidence through the recommendation queue.
3. Use **Verify Torn ownership and close agreement** with the registered seller’s API key. The beta checks the exact property ID and its registered owner in Torn. An active Torn rental blocks verification.
4. A successful check records one closure in the owner history, leaves the payment receipts available, and removes the transferred property from available stock. Customers can see the closure on their agreement. Their permanent VIP-PI eligibility remains in place.

## Cancel an agreement and verify the refund

1. From **Agreements**, request cancellation and refund review. Staff with Refunds permission for the customer can send recommendations through the existing Review queue.
2. The owner checks the calculation and resolves open payments, Torn rental offers, and any loan pledge before approval. For new terms, the quote uses eligible down and extra payments, then subtracts recovery once. For grandfathered terms, the owner records the original calculation and reconciles the opening pledge before approving.
3. If the amount is disputed, put the payout on hold. The owner records a resolution before review or verification continues.
4. Send the exact authorized amount as a cash-only Torn trade to the customer, using the displayed refund reference. Verify the completed trade from the agreement. The refund uses its own receipt record. The agreement closes immediately at approval if no payout is due.
5. The closed agreement retains its payment and refund history. The property stays out of available inventory. VIP-PI eligibility earned through the first verified rental remains in place.

## Disputes, corrections and appeals

- Customers and staff with access to that customer and the Disputes permission can submit evidence against a confirmed payment or report a missing Torn receipt. Only the owner records a decision. For a missing payment, verify it through the usual agreement flow before linking it to the case.
- A correction preserves the verified entry and records what changed in the purchase balance and refundable value. It can reopen a paid-off agreement when a balance is restored. The rental duration and original receipt stay on record. Changes to the allocation of previously applied recovery and changes after payout or transfer require separate owner reconciliation.
- An open dispute holds the affected amount and blocks handover and refund verification. The due date for other payments stays in effect. The case shows a separate protection deadline after review when a disputed amount remains due. The beta records amount-specific protection for review. It does not assess automatic island penalties.
- If a correction leaves a pledge undersecured, review the shortfall and the recorded resolution deadline. New lending is on hold until the pledge is covered or adjusted. Staff should review existing collateral through the loan’s normal controls.
- Customers can appeal with new evidence using the signed default limit. Further appeals require an owner decision. The owner must review the current appeal before any further corrections can apply.
