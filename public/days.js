// Facts about the challenge shared by the server and both pages. Days are counted as whole days since 1970.
export const START = Date.parse('2027-01-11') / 864e5; // steps count from 11 January
export const LENGTH = 28; // 11 January to 7 February
// [first day, number of days] for Streams 1 and 2. Any other stream number (or none) means both together.
export const STREAMS = [['2027-01-11', 10], ['2027-01-21', 18]].map(([d, n]) => [Date.parse(d) / 864e5, n]);
// Groups are formed from 1 to 10 January. Forming closes by itself when 10 January ends in India.
export const FORM_START = Date.parse('2027-01-01') / 864e5;
export const FORM_END = Date.parse('2027-01-11T00:00:00+05:30');
export const CAP = 20000; // steps counted for one person in one day, at most
export const AGES = ['0 to 25', '26 to 35', '36 to 45', '46 and above'];
export const ageGroup = (years) => (years <= 25 ? 0 : years <= 35 ? 1 : years <= 45 ? 2 : 3);
export const dayName = (d) => new Date(d * 864e5).toLocaleDateString('en-GB', { timeZone: 'UTC', day: '2-digit', month: 'short', year: 'numeric' });
