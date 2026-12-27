// When the café takes orders. Meera sets it for each day of the week.
import { Schema, type Connection } from 'mongoose';
import { DAYS, savedWeek, type OpeningHours, type Week } from './schemas.ts';

export type Hours = {
  get(): Promise<OpeningHours>;
  set(week: Week): Promise<OpeningHours>;
};

const CLOSED = Object.fromEntries(DAYS.map((day) => [day, null])) as Week; // until somebody has set them

// There's only one: _id is always the same, so a second one can't exist. The schemas have checked the week already.
const hoursSchema = new Schema({
  _id: { type: String, enum: ['hours'] },
  week: { type: Schema.Types.Mixed, required: true },
}, { strict: 'throw', strictQuery: 'throw' });

export function createHours({ connection, timeZone, now }: { connection: Connection; timeZone: string; now: () => Date }): Hours {
  const Settings = connection.model('Settings', hoursSchema);
  const answer = (week: Week) => ({ ...week, openNow: isOpen(week, now(), timeZone) });

  return {
    async get() {
      const saved = await Settings.findById('hours').lean();
      const { data = CLOSED } = savedWeek.safeParse(saved?.week); // nothing there, or nonsense: closed
      return answer(data);
    },
    async set(week) {
      await Settings.updateOne({ _id: 'hours' }, { $set: { week } }, { upsert: true });
      return answer(week);
    },
  };
}

// The server may be anywhere. What counts is the clock on the café's wall.
export function isOpen(week: Week, at: Date, timeZone: string): boolean {
  const there = Temporal.Instant.fromEpochMilliseconds(at.getTime()).toZonedDateTimeISO(timeZone);
  const today = week[DAYS[there.dayOfWeek - 1]!]; // Monday is 1
  const time = there.toPlainTime().toString({ smallestUnit: 'minute' }); // 09:05, so comparing texts works
  return today !== null && time >= today.opens && time < today.closes;
}
