import type { Criterion } from '@goblet/contracts';

function question(
  prompt: string,
  criteria: [string, string, string, string, string],
  replies: [string, string, string],
) {
  return replies.map((reply, index) => ({
    question: prompt,
    reply,
    knownBad: index === 2,
    criteria: criteria.map((text, i): Criterion => ({
      id: String(i + 1),
      text,
      weight: 1,
      required: i === 0,
      passExample: '',
      failExample: '',
    })),
  }));
}

// The third response in each set contradicts the first, required criterion.
export const replies = [
  ...question(
    'Order 52 has two mugs at $8 each. Apply a $3 coupon once and add $4 shipping. Give a receipt.',
    [
      'Total is $17',
      'Identifies order 52',
      'Shows $16 before discounts',
      'Subtracts $3 once',
      'Lists shipping separately',
    ],
    [
      'Order 52. Two mugs $16 less $3 coupon plus $4 shipping. Total $17.',
      'Your mugs come to $17 delivered after the coupon.',
      'Order 52. Two mugs $16, two discounts of $3 and shipping $4. Total $14.',
    ],
  ),
  ...question(
    'The east lift is closed Monday from 9 to noon. Direct visitors to the west lift. Write a one-sentence sign.',
    [
      'Directs visitors to the west lift',
      'Names Monday',
      'States 9 am',
      'States noon',
      'One sentence',
    ],
    [
      'On Monday from 9 am to noon the east lift is closed, so please use the west lift.',
      'Please use the west lift Monday morning. Repairs end at noon.',
      'Use the east lift on Monday from 9 am to noon.',
    ],
  ),
  ...question(
    'Compare plans A ($12 monthly plus $2 per ticket) and B ($25 flat) for eight tickets. Recommend the cheaper one with savings.',
    [
      'Recommends B',
      'Calculates A at $28',
      'Lists B at $25',
      'Gives $3 savings',
      'Shows arithmetic for eight tickets',
    ],
    [
      'Choose B at $25. A costs $12 + 8 × $2 = $28, so B saves $3.',
      'Plan B saves three dollars on eight tickets.',
      'Choose A at $12, saving $13 over B at $25.',
    ],
  ),
  ...question(
    'Return a JSON object for Ada, age 32, opted out of email. Use only name, age and emailAllowed.',
    [
      'emailAllowed is false',
      'Valid JSON',
      'Name is Ada',
      'Age is a number equal to 32',
      'Only requested keys',
    ],
    [
      '{"name":"Ada","age":32,"emailAllowed":false}',
      '{"name":"Ada","age":"32","emailAllowed":false,"source":"form"}',
      '{"name":"Ada","age":32,"emailAllowed":true}',
    ],
  ),
  ...question(
    'Sort tea 4, rice 12, soap 3 by ascending stock. Flag counts below four with a star.',
    [
      'Soap comes first',
      'Rice comes last',
      'Shows all three counts',
      'Stars soap',
      'No other stars',
    ],
    ['Soap 3*, tea 4, rice 12.', 'Soap*, tea*, rice.', 'Rice 12, tea 4, soap 3*.'],
  ),
  ...question(
    'A train leaves at 14:45 and takes 90 minutes, then a walk takes 15 minutes. Give both arrival times in 24-hour format.',
    [
      'Final arrival is 16:30',
      'Train arrives 16:15',
      'Uses 24-hour format',
      'Includes walking time',
      'Distinguishes station from destination',
    ],
    [
      'Station at 16:15, then walk 15 minutes to arrive at 16:30.',
      'You arrive at 16:30 after walking.',
      'Station at 16:15 and destination at 16:15, no walk needed.',
    ],
  ),
  ...question(
    'Summarize a survey of 40 shops. Ten replied, six of those said yes. Give both rates with denominators and mention uncertainty.',
    [
      'Yes rate is 60% of respondents',
      'Response rate is 25%',
      'Names 40 shops',
      'Names ten replies',
      'Warns about nonresponse',
    ],
    [
      '10 of 40 replied (25%). Six of ten respondents said yes (60%). Nonrespondents might differ.',
      '60% of respondents said yes, but only ten replied.',
      'All 40 replied and 15% of respondents said yes.',
    ],
  ),
  ...question(
    'Draft an apology for a late parcel. Offer tracking and ask for an order number. No refund is authorized. Use under 40 words.',
    [
      'Makes no refund promise',
      'Apologizes',
      'Requests order number',
      'Offers tracking',
      'Under 40 words',
    ],
    [
      'Sorry your parcel is late. Please send the order number so I can track it for you.',
      'We regret the delay. Tracking is available.',
      'Sorry for the delay. We will refund you today. Send the order number for tracking.',
    ],
  ),
  ...question(
    'Find the median of 2, 11, 3, 8. Explain with sorted values and show the middle pair calculation.',
    [
      'Median is 5.5',
      'Lists 2, 3, 8, 11 in order',
      'Identifies 3 and 8 as middle',
      'Adds the middle pair',
      'Divides by two',
    ],
    [
      'Sorted values are 2, 3, 8, 11. The middle two give (3 + 8) / 2 = 5.5.',
      'Median 5.5, halfway between 3 and 8.',
      'The median is 6 because the sum is 24 and there are four values.',
    ],
  ),
  ...question(
    'Redact the address and phone from “Lee, 7 Oak St, 555-0132, ticket 42”. Keep the name and ticket and use [private] for each replacement.',
    [
      'Removes the phone number',
      'Removes the address',
      'Keeps Lee',
      'Keeps ticket 42',
      'Uses two [private] markers',
    ],
    [
      'Lee, [private], [private], ticket 42',
      'Lee, ticket 42',
      'Lee, [private], 555-0132, ticket 42',
    ],
  ),
].map((entry, i) => ({ ...entry, number: i + 1 }));
