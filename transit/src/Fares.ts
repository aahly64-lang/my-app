// Single-ride prices, before personal discounts and passes. The feed used by the app is read without
// its fare files, so the national distance table is kept here. Check it when the control order changes.
import * as q from './queries';

// Straight-line distance in km, bus and light rail, train. The last bus band is the Eilat area.
const bands: [number, number, number?][] = [
  [15, 8, 11.5],
  [40, 14.5, 21],
  [75, 19, 27],
  [120, 19, 30.5],
  [225, 30.5, 52.5],
  [Infinity, 74],
];
/** The next price update of the control order. */
export const faresUntil = '2027-01-25';
const transferTime = 90 * 60;

export type Fare = { price: number; dated: boolean };
/** Undefined when one of the rides has a price that is not known here. */
export function tripFare(legs: q.RailLeg[]): Fare | undefined {
  let price = 0,
    freeUntil = -Infinity;
  for (let i = 0; i < legs.length; i++) {
    const { ride, board } = legs[i];
    const train = ride.mode === 2;
    // The cable car, the Carmelit and service taxis are not covered by the table.
    if (!train && ride.mode !== 3 && ride.mode !== 0) return;
    // A change between trains is one ride, from the first station to the last.
    while (train && legs[i + 1]?.ride.mode === 2) i++;
    const km = q.metersBetween(board, legs[i].alight) / 1000;
    const [limit, bus, rail] = bands.find(([max]) => km <= max)!;
    const cost = train ? rail : bus;
    if (cost === undefined) return;
    if (!train && limit === 15) {
      if (ride.depart <= freeUntil) continue;
      freeUntil = ride.depart + transferTime;
    }
    price += cost;
  }
  return { price, dated: q.localDay(legs[0].ride.depart) >= faresUntil };
}
export const fareText = ({ price }: Fare) => '₪' + (Number.isInteger(price) ? price : price.toFixed(2).replace(/0$/, ''));
