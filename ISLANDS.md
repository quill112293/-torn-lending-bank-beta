# Private Islands in beta.102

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

## Remaining work

Payment collection and matching, dispute execution, automatic VIP qualification and collateral allocation are later stages. The current lending rules remain the authority for borrowing limits. Beta records share the existing bank state size limit. Test storage growth before adding transaction automation.
