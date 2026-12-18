// Facts about the challenge shared by the server and both pages. Days are counted as whole days since 1970.
export const START = Date.parse('2027-01-01') / 864e5;
export const LENGTH = 39; // 1 January to 8 February
// [first day, number of days] for Streams 1 to 4. A stream number of 4 (or none) means all of them together.
export const STREAMS = [['2027-01-01', 10], ['2027-01-11', 10], ['2027-01-21', 11], ['2027-02-01', 8]].map(([d, n]) => [Date.parse(d) / 864e5, n]);
export const CAP = 20000; // steps counted for one person in one day, at most
export const AGES = ['0 to 25', '26 to 35', '36 to 45', '46 and above'];
export const ageGroup = (years) => (years <= 25 ? 0 : years <= 35 ? 1 : years <= 45 ? 2 : 3);
export const dayName = (d) => new Date(d * 864e5).toLocaleDateString('en-GB', { timeZone: 'UTC', day: '2-digit', month: 'short', year: 'numeric' });
