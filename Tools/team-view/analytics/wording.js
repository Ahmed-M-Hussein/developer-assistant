// The ways a thank-you page can say it: six tones with four wordings each, all about the same piece of work.
// Say only what git shows. Never claim impact on customers, and never compare people.
const TONES = [['formal', 'Formal'], ['warm', 'Warm'], ['cheerful', 'Cheerful'], ['short', 'Short'], ['numbers', 'By the numbers'], ['year', 'Looking back']];
const CATEGORY_TONE = { Official: 'formal', Awards: 'formal', Casual: 'cheerful', Celebration: 'cheerful', Application: 'warm', Nature: 'warm', Minimal: 'short', 'End of Year': 'year' };
const OPENINGS = ['Thank you', 'With gratitude', 'With appreciation', 'Well deserved', 'In recognition of', 'A note for', 'Cheers to', 'Hats off to', 'So glad we work together'];
const TITLES = ['Certificate of Appreciation', 'Thank you', 'With gratitude', 'Outstanding work', 'Employee of the year', 'Bravo.', 'You rock!', 'Great work', 'Better together', 'Happy work anniversary', 'Welcome to the team', 'Farewell and thank you'];
// Ready-made messages in a certificate style: one for each statistic, so each person can get the one that suits their year.
// They name a strength, never a number, a piece of work or a teammate.
const GENERIC = [
  ['commits', 'Outstanding performance', `In recognition of your outstanding performance, exceptional dedication, and valuable contributions to our team’s success throughout {year}.

Your technical excellence, professionalism, and commitment have made a significant impact on our achievements. We sincerely appreciate your efforts and look forward to our continued collaboration and even greater success in the coming year.`],
  ['days', 'Consistency and reliability', `In recognition of your consistent commitment, reliability, and steady contributions to our team throughout {year}.

Your dependability and professionalism have given the whole team confidence, day after day. We sincerely appreciate your dedication and look forward to our continued collaboration and success in the coming year.`],
  ['features', 'Innovation and delivery', `In recognition of your creativity, initiative, and valuable contributions to bringing new ideas to life throughout {year}.

Your technical skill and commitment to delivery have helped our product grow and our team move forward. We sincerely appreciate your efforts and look forward to building even more together in the coming year.`],
  ['fixes', 'Problem solving', `In recognition of your exceptional problem solving, persistence, and dedication to the stability of our product throughout {year}.

Your careful analysis and sense of responsibility have made our work stronger and more dependable. We sincerely appreciate your efforts and look forward to our continued collaboration in the coming year.`],
  ['streak', 'Perseverance', `In recognition of your perseverance, sustained effort, and unwavering commitment to our team’s goals throughout {year}.

Your focus and determination have kept our work moving forward, week after week. We sincerely appreciate your dedication and look forward to achieving even greater success together in the coming year.`],
  ['areas', 'Versatility', `In recognition of your versatility, adaptability, and valuable contributions across many parts of our work throughout {year}.

Your broad knowledge and willingness to take on new challenges have been a true asset to our team. We sincerely appreciate your efforts and look forward to our continued collaboration in the coming year.`],
  ['files', 'Thoroughness', `In recognition of your thoroughness, strong work ethic, and wide-ranging contributions to our team’s success throughout {year}.

Your attention to detail and commitment to seeing work through have made a lasting difference to what we build. We sincerely appreciate your efforts and look forward to even greater achievements in the coming year.`],
  ['tests', 'Commitment to quality', `In recognition of your commitment to quality, precision, and high standards throughout {year}.

Your careful approach and technical discipline have strengthened our work and the confidence we place in it. We sincerely appreciate your dedication and look forward to our continued collaboration and success in the coming year.`],
  ['cleanups', 'Technical craftsmanship', `In recognition of your technical craftsmanship, thoughtful improvements, and lasting contributions to our work throughout {year}.

Your care for clarity and long-term quality has given our team a stronger foundation to build on. We sincerely appreciate your efforts and look forward to our continued collaboration in the coming year.`],
  ['docs', 'Knowledge sharing', `In recognition of your generosity in sharing knowledge, your clear communication, and your support for the team throughout {year}.

Your commitment to helping others understand and build on our work has made us stronger together. We sincerely appreciate your efforts and look forward to our continued success in the coming year.`],
];
// The ready-made messages for one year: [statistic, label, text].
const readyMade = (year) => GENERIC.map(([key, label, text]) => [key, label, text.replaceAll('{year}', year)]);
const months = 'January February March April May June July August September October November December'.split(' ');

// Phrase the specific contribution as an action. Avoid inferring customer impact from Git.
const actions = {
  tests: ['updating the tests for', 'those tests give us a starting point the next time we change that code'],
  documentation: ['updating the documentation for', 'you took the time to write things down for the next person'],
  refactoring: ['refactoring the code behind', 'you made time to revisit code we already rely on'],
  'bug fixes': ['tracking down bugs in', 'you took the time to look into what went wrong'],
  validation: ['working on the validation rules in', 'you paid attention to what happens when someone enters unexpected information'],
  'error handling': ['working on error handling in', 'you thought about what happens when things go wrong'],
  accessibility: ['working on accessibility in', 'you considered the different ways people use the app'],
  translations: ['updating the translations for', 'you took care with how the app reads in different languages'],
  'retry logic': ['working on retry logic in', 'you paid attention to what happens when a request fails'],
  'empty states': ['working on the empty states in', 'you considered what people see before they have any data'],
  layouts: ['working on the layout of'],
  exports: ['working on exports in'],
};
const count = (n, one) => `${n.toLocaleString('en-US')} ${one}${n === 1 ? '' : 's'}`;

// t: the topic to thank for; other: a second topic. values: the counts from statistics.js.
function wordings(t, first, year, other, values) {
  const area = t.name;
  const [verb, reason] = actions[t.detail] || [t.detail ? `working on ${t.detail} in` : 'working on'];
  const action = `${verb} ${area}`;
  const start = months[t.dates[0] - 1], end = months[t.dates.at(-1) - 1];
  const pair = other ? `${area} and ${other.name}` : area;
  const detail = t.detail ? ` Your work on ${t.detail} stood out to me.` : '';
  const commits = count(values.commits, 'commit'), days = count(values.days, 'day');
  return {
    formal: [
      t.primary ? `Thank you, ${first}, for your role as a primary contributor to ${area} in ${year}.${detail}`
        : `${first}, thank you for your contributions to ${pair} in ${year}.${detail}`,
      `On behalf of the team, thank you for your work in ${year}, ${first}. We are especially grateful for the time you spent ${action}.`,
      `${first}, I would like to recognize your contribution to ${pair} in ${year}.${detail} It is sincerely appreciated.`,
      `It is a pleasure to thank you, ${first}, for your contributions in ${year}. The time you spent ${action} deserves particular mention.`,
    ],
    warm: [
      `${first}, thank you for ${action}.` + (other?.detail ? ` I also appreciated your work on ${other.detail} in ${other.name}.`
        : other ? ` I’m grateful for the time you spent on ${other.name}, too.` : ' I’m glad we got to build this together.'),
      `${first}, I saw the time you spent ${action} in ${year}, and I’m grateful for it. ${reason ? `I’m glad ${reason}.` : 'It means a lot to have you on this team.'}`,
      `Some work is easy to overlook, so I want to say it plainly: thank you, ${first}, for ${action}. I’m glad you’re on this team.`,
      `${first}, it was a pleasure to work with you in ${year}. Thank you for ${action}${other ? `, and for the time you gave to ${other.name}` : ''}.`,
    ],
    cheerful: [
      reason ? `Thanks for ${action}, ${first}. I’m glad ${reason}.`
        : `${first}, I’m glad we got to build ${area} together. Thanks for the time you put into ${other ? other.name + ' as well' : 'it'}.`,
      `High five, ${first}! All that time ${action} did not go unnoticed. Thank you!`,
      `Three cheers for ${first}! Thanks for ${action}, and for being great to build with.`,
      `${first}, you’re a star. Thank you for ${action}. Here’s to building more together!`,
    ],
    short: [
      `Thank you, ${first}, for ${action}.`,
      `${first}, thank you for everything you put into ${area}.`,
      `Much appreciated, ${first}. Especially your work on ${pair}.`,
      `For ${action}, and for being on this team: thank you, ${first}.`,
    ],
    numbers: values.commits ? [
      `${first}, you made ${commits} across ${days} in ${year}. Thank you for all of it, and especially for ${action}.`,
      `The history of ${year} shows ${commits} from you, ${first}. What it can’t show is how much we appreciate you. Thank you for ${action}.`,
      `${days} of ${year} ${values.days === 1 ? 'has your work in it' : 'have your work in them'}. Thank you, ${first}, for ${action}.`,
      `Behind ${commits} in ${year} is someone we are lucky to work with. Thank you, ${first}, for ${action}.`,
    ] : general(first, year).numbers,
    year: [
      t.dates.length >= 3
        ? `From ${start} to ${end}, you kept coming back to ${area}.${detail || (other ? ` You also made time for ${other.name}.` : '')} Thank you, ${first}, for staying with it.`
        : `${first}, looking back on ${year}, I’m grateful for the time you gave to ${pair}.${detail} Thank you for being part of the team.`,
      `As ${year} comes to a close, thank you, ${first}, for ${action}. I’m looking forward to what we build next.`,
      `${year} asked a lot of us, and you gave your time to ${pair}. Thank you, ${first}, for being part of it.`,
      `Before we turn the page on ${year}, ${first}, I want to thank you for ${action}. Enjoy a well-earned break.`,
    ],
  };
}

// Used when git does not show enough to name a piece of work.
function general(first, year) {
  const warm = [
    `${first}, thank you for the work you put into the app. I’m glad we got to build it together.`,
    `${first}, I’m grateful for the time and care you gave our work in ${year}. It means a lot to have you on this team.`,
    `Some work is easy to overlook, so I want to say it plainly: thank you, ${first}. I’m glad you’re on this team.`,
    `${first}, it was a pleasure to work with you in ${year}. Thank you for being part of the team.`,
  ];
  return {
    formal: [
      `${first}, thank you for your contribution to the team in ${year}. I’m grateful for the time you gave our work.`,
      `On behalf of the team, thank you for your work in ${year}, ${first}.`,
      `${first}, I would like to recognize your contribution to our work in ${year}. It is sincerely appreciated.`,
      `It is a pleasure to thank you, ${first}, for your part in the team’s work in ${year}.`,
    ],
    warm,
    cheerful: [
      `Thanks, ${first}. I’m glad we got to work together this year.`,
      `High five, ${first}! Your work in ${year} did not go unnoticed. Thank you!`,
      `Three cheers for ${first}! Thanks for being great to build with.`,
      `${first}, you’re a star. Thank you for ${year}. Here’s to building more together!`,
    ],
    short: [`Thank you, ${first}.`, `${first}, thank you for everything in ${year}.`, `Much appreciated, ${first}.`, `For being on this team: thank you, ${first}.`],
    numbers: warm,
    year: [
      `${first}, as ${year} draws to a close, I want to thank you for being part of our team.`,
      `As ${year} comes to a close, thank you, ${first}. I’m looking forward to what we build next.`,
      `${year} asked a lot of us. Thank you, ${first}, for being part of it.`,
      `Before we turn the page on ${year}, ${first}, I want to say thank you. Enjoy a well-earned break.`,
    ],
  };
}

module.exports = { TONES, CATEGORY_TONE, OPENINGS, TITLES, GENERIC, readyMade, actions, wordings, general };
