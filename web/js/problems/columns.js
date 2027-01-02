// What goes in each column of a problem statement's base table: [type, how to fill it, format example].
// Examples show the format only; they are not facts to copy.
const t = (how, eg = '') => ['Text', how, eg];
const pick = (how, eg) => ['Choice', how, eg];
const list = (how, eg = '') => ['List', `${how} Separate with semicolons.`, eg];
const money = (how, eg = 'Rs 1,25,000 per year') => ['Money', `${how} Write the currency and the period.`, eg];

export const COLUMNS = {
  // places and contacts
  hospital: t('Full official name, one branch per row.'), centre: t('Full official name.'), name: t('Full official name.'),
  college: t('Full official name, as on its own website.'), university: t('Full official name.'), incubator: t('Full official name.'),
  place: t('The name visitors use; add the local name in brackets.'), company: t('Registered name, without "the".'),
  city: t('City or town only.', 'Visakhapatnam'), state: t('State or union territory, spelled the same way in every row.', 'Andhra Pradesh'),
  district: t('Current district name: several changed in 2022 and later.', 'Anakapalli'), country: t('Country name, spelled the same way in every row.', 'Germany'),
  address: t('Full address with PIN code.', 'Street, area, city 530001'),
  phone: ['Phone', 'A public office number from the official site, with the STD code. Never a personal number.', '0891-XXXXXXX'],
  'emergency phone': ['Phone', 'The hospital\'s own published emergency number.', '0891-XXXXXXX'],
  helpline: ['Phone', 'The official helpline number.', '1800-XXX-XXXX'],
  website: ['Link', 'The official home page.', 'https://...'], timings: t('Opening days and hours.', 'Mon to Sat, 9:00 am to 5:00 pm'),
  'government or private': pick('government, private, trust or public-private.', 'government'), type: pick('Agree on 4 to 6 values as a team and use only those.', 'government'),
  // health
  '24x7 emergency': pick('yes, no or not found.', 'yes'), 'angioplasty available': pick('yes, no or not found. Only "yes" if the hospital says so itself.', 'not found'),
  'Ayushman Bharat accepted': pick('yes, no or not found, from the PM-JAY hospital list.', 'yes'),
  treatments: list('Treatments offered.', 'surgery; chemotherapy; radiotherapy'), 'cancers treated': list('Cancer types or departments named by the centre.', 'breast; oral; blood'),
  'free or low-cost schemes': list('Schemes the centre itself says it accepts.', 'Ayushman Bharat; state scheme'), 'stay for families': t('Hostel or guest house details, or not found.'),
  dialysis: pick('yes, no or not found.', 'yes'), transplant: pick('yes, no or not found.', 'no'), 'free dialysis scheme': t('Name of the scheme, or not found.'),
  'components available': list('Blood components supplied.', 'whole blood; platelets; plasma'), 'licence number': t('The licence number on the official list.'),
  // education
  programme: t('Exact degree title.', 'MSc Data Science'), 'yearly fee': money('Tuition for one year for the student type you chose.'), duration: t('Length of the course or programme.', '2 years'),
  'English score': t('Test name and minimum score.', 'IELTS 6.5 overall'), 'GRE needed': pick('required, optional, not needed or not found.', 'optional'),
  deadline: t('Last date, with the intake or year.', '15 Jan 2027 (autumn 2027)'), scholarships: list('Scholarships open to Indian students.'),
  branches: list('Branches offered.', 'CSE; ECE; Mechanical'), seats: ['Number', 'Approved intake for the year, as digits.', '180'],
  accreditation: t('NAAC grade and NBA branches, with the year valid until.', 'NAAC A, valid to 2029'), placements: t('Figures the college publishes, with the year.', '2025-26: 410 students placed'),
  'hostel fee': money('Hostel and mess fee.', 'Rs 90,000 per year'),
  scholarship: t('Official name.'), provider: t('Ministry, department or organisation.'), 'study level': pick('school, diploma, degree, postgraduate or research.', 'degree'),
  'who can apply': t('Eligibility in one or two full sentences.'), 'income limit': money('Family income limit, or none.', 'Rs 8,00,000 per year'),
  amount: money('What the student receives.', 'Rs 50,000 per year'), documents: list('Documents to submit.', 'Aadhaar; income certificate; marks memo'),
  'how to apply': t('The steps, in order, in full sentences.'),
  exam: t('Official name and level.'), 'conducting body': t('Who runs it.'), qualification: t('Minimum qualification.'), 'age limit': t('Limits, with relaxations.', '21 to 32 years; relaxation for reserved groups'),
  fee: money('Fee for each applicant type, or none.', 'Rs 100 per application'), stages: list('Stages in order.', 'preliminary; main; interview'), 'usual month': t('Month of the notification or the exam.', 'February'),
  syllabus: t('Main subjects in one or two sentences.'), posts: list('Posts filled through it.'),
  // farming, business, travel
  scheme: t('Official name, spelled the same way in every row.'), department: t('Department or ministry in charge.'), 'who qualifies': t('Eligibility in full sentences, including who is excluded.'),
  benefit: t('What people get, with amounts.'), 'host institute': t('University or organisation that runs it.'), services: list('Services offered.', 'soil testing; training; seeds'),
  'main crops': list('Crops it works on.', 'paddy; maize; cashew'), training: t('Training offered and for whom.'),
  host: t('University, company or government body behind it.'), sectors: list('Sectors supported.', 'agritech; health'), 'startup stage': pick('idea, prototype, early revenue or growth.', 'prototype'),
  funding: t('Type and amount, or none.', 'Grant up to Rs 10 lakh'),
  'entry fee': money('Fee for adults, children and foreign visitors, or free.', 'Rs 25 per adult'), 'best season': t('Months to visit.', 'October to February'), 'nearest station': t('Railway station and distance.', 'Visakhapatnam, 12 km'),
  accessibility: t('Ramps, lifts, steps or wheelchair access, or not found.'), 'places to stay': list('Official or government stays nearby.'),
  // compliance
  compliance: t('One duty per row, starting with a verb.', 'File the annual return'), 'law or rule': t('Act or rule with its year, and the section if you can find it.'),
  regulator: t('The authority that enforces it.'), 'who it applies to': t('Which companies or people, with size or turnover limits.'), 'what to do': t('The steps in full sentences.'),
  'form or licence': t('Form number, licence or registration name.'), 'due date or frequency': t('When it is due and how often.', 'Every year, within 60 days of the AGM'),
  penalty: t('What the law says happens if it is missed, with the section.'),
  industry: pick('Use the same 10 industry names in every row.', 'Banking'), 'listed or unlisted': pick('listed or unlisted.', 'listed'), 'head office': t('City and state.', 'Hyderabad, Telangana'),
  'main regulator': t('The regulator that matters most for this industry.'), 'key licences': list('Licences its industry needs.'), 'key laws': list('Main laws that apply.'),
  'main filings': list('Regular public filings.'), certifications: list('Certificates the company publishes itself.', 'ISO 27001'),
  // schemes, policies and rules
  topic: t('What this row is about, in 2 to 6 words.', 'Who is excluded'), 'who it is for': t('The group this rule is about.', 'Tenant farmers'), 'rule or condition': t('The rule in full sentences, in simple words.'),
  'benefit or amount': t('Amount, rate or service, with the period.', 'Rs 6,000 per year in 3 instalments'), 'documents needed': list('Documents for this step.', 'Aadhaar; bank passbook'),
  'deadline or timing': t('Date, month or time limit.', 'Within 72 hours'),
  policy: t('Official name and version.'), 'incentive or rule': t('One incentive or rule per row.', 'Capital subsidy for micro units'), sector: t('Part of the industry it covers.'),
  condition: t('What must be true to get it, in full sentences.'), 'limit or cap': t('Maximum amount, years or units.', 'Up to Rs 25 lakh'), 'how to claim': t('Steps and portal, in order.'),
  regulation: t('Official name and year.'), rule: t('The rule in full sentences, in simple words.'), 'credits or limit': t('Number of credits, years or attempts.', '40 credits'),
  'what the student does': t('Steps for the student.'), 'what the college does': t('The college\'s duty.'), exception: t('Who is exempt, or none.'), 'in force from': ['Date', 'Date the rule took effect.', '2025-06-01'],
  'rule number': t('Rule, clause or page number.'), 'charge or refund': money('Amount or percentage, or none.', '50% of the fare'),
  // every table ends with these
  'source link': ['Link', 'The exact page or PDF the row came from, not the home page. Rows without it are skipped.', 'https://...'],
  'source type': pick('government order, official guideline, official website, regulator list or official FAQ.', 'official guideline'),
  'checked on': ['Date', 'The day you last checked the source (YYYY-MM-DD).', '2027-01-12'],
};

/** Added to the end of every table, after its 10 columns: they become the source and date the app shows. */
export const TRACKING = ['source type', 'checked on'];
