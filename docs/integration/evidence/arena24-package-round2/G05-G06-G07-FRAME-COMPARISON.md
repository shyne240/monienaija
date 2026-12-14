# Approved frame vs implementation: G05, G06, G07 (code at b7af0f8)

Assessed on composition and interaction, from the approved frames in /tmp/screens/proposed (G05.png, G06.png, G07.png) against live captures.

## G05 Prepare Agent onboarding
Matches:
- Four-step progress, with step 1 current.
- "Saved draft first" guidance.
- Application context aside (Applicant, Application, State, Operational wallet "Not activated").
- Submit label "Submit application for review".

Deviations:
- Institution selector (frame: "Permitted relationship only") is not on the form. The application contract has no institution field, and affiliation is a separate governed workflow. Not added. Status: contract gap, kept open.
- Frame has a compact three-field first row (business, applicant name, requested class). Implementation keeps the full contract field set (applicant reference, class, contact email/phone, operating address, KYC reference, notes, class information, documents), grouped into fieldsets. Required fields retained. Density is not reconciled to the frame.
- Frame footer copy "Design preview · no request is sent" is design-only and does not apply to the live screen.

## G06 Review Agent application
Matches:
- Application card (Business, Applicant, Requested class, Status) and "Approval is not activation" callout.
- Review evidence aside (Submitted items, Version, Current authority).
- Separation of duties: submitter's Approve and Reject are disabled with a reason (frame has no equivalent; added because the backend enforces it).

Deviations:
- Frame "Institution" row is not shown. The application record does not carry an institution. Not invented.
- Frame "Decision reason" (prefilled, approve) is not implemented on approve. The approve contract accepts no reason, and a reason would not be persisted. Reject keeps a rejection reason, which is persisted as rejectionReason. Shown as "Rejection reason" with help text.
- Frame evidence guidance text ("Use authorized source records" etc.) is replaced by live state (counts, version, authority). The live state is what the operator needs to decide.

## G07 Approved application · activate
Matches (after b7af0f8):
- Approved-application card (Application, Business, Approved class, Linked Agent, State badge).
- "Activation creates the operational result" callout, with the frame's copy.
- "After activation" aside with Agent reference, Wallet / receiving number ("Only if supplied by the service"), Credentials ("Separate governed issuance").
- Primary button "Activate approved Agent".

Deviations:
- The frame shows the activation as a separate step/screen. The implementation keeps it inside the application review detail (same route, same selection), so the operator does not lose context. Implemented deviation, pending owner review; not a missing field.
- Before b7af0f8 the activation was a stacked list under the review card with the "Approval is not activation" callout, and buttons were stacked. That was a material deviation and is fixed.
- The implementation adds the "Configuration this Agent will inherit" panel (AgentOnboardingPreActivationPanel). It is a required gate for class configuration, not in the frame.
- Wallet / receiving number: the activation response does not supply one in this flow, so the row shows the frame's conditional copy.

Live evidence for layout: r9-g06-3-approved-activation-review.png (G07 layout) and r9-g06-4-activation-result.png.
