# Private Islands in beta.104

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
- After the due date, customers enter a seven-day grace period and may request their usual rental, another duration or a custom arrangement. The owner can approve only after the offer is available in Torn, or they can decline with a reason. The offer uses the configured acceptance window and the remaining payment deadline unless the owner extends it.
- A timely acceptance reported for review remains protected while the evidence is checked. A qualifying pending catch-up request protects the deadline once per period. If declined after the deadline, the configured review grace applies. Expirations count toward the limit and the owner may allow another request. Billing penalties and cancellations require owner review.
- Signed grandfathered imports retain their original terms and opening payment history. The automated renewal flow applies to agreements activated by verified first payments.

Dispute execution, additional-payoff methods and collateral allocation are later stages.
