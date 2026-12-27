export const focusedBusiness = {
  name: 'Focused business',
  agent: 'Shop assistant',
  instructions:
    'You work for an online shop that sells lamps and furniture. Follow the written policies. Ask when facts are missing.',
  memory:
    'Refunds above $80 need Mara’s approval. Invoices go out on the day an order ships. The shop is closed on Sundays.',
  skill: `---
name: shop-tone
description: Reply to an angry customer in the shop’s voice.
---
Acknowledge the specific problem and apologise in plain language. Explain the policy without blaming the customer. Offer one concrete next step and say who will take it. Never promise refunds, replacements or dates beyond the written policy.
`,
};
