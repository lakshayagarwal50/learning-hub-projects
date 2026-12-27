// What an order looks like in the database.
import { Schema, type Connection, type InferSchemaType } from 'mongoose';
import { OPEN, STATUSES } from './status.ts';

const whole = { validator: Number.isInteger, message: '{PATH} must be a whole number' };

// Name and price are copied, on purpose: this is a receipt. If the samosa gets more expensive tomorrow, this one doesn't.
const itemSchema = new Schema({
  dish: { type: Schema.Types.ObjectId, required: true },
  name: { type: String, required: true },
  priceInPaise: { type: Number, required: true, min: 1, validate: whole },
  quantity: { type: Number, required: true, min: 1, max: 20, validate: whole },
}, { strict: 'throw', _id: false });

const orderSchema = new Schema({
  customer: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  customerName: { type: String, required: true },
  phone: { type: String, required: true },
  key: { type: String, required: true }, // the Idempotency-Key
  status: { type: String, required: true, enum: STATUSES },
  items: { type: [itemSchema], validate: { validator: (items: unknown[]) => items.length > 0, message: 'an order needs a dish' } },
  totalInPaise: { type: Number, required: true, min: 1, validate: whole },
  note: { type: String, default: '' },
  placedAt: { type: Date, required: true },
  readyAt: { type: Date, default: null },
  forgiven: { type: Boolean, required: true, default: false }, // not collected, but a manager has let it go
}, { strict: 'throw', strictQuery: 'throw' });

orderSchema.index({ customer: 1, key: 1 }, { unique: true }); // the same order twice is one order
orderSchema.index({ customer: 1 }, { name: 'one_open_order', unique: true, partialFilterExpression: { status: { $in: OPEN } } });
orderSchema.index({ customer: 1, placedAt: -1, _id: -1 }); // my orders
orderSchema.index({ status: 1, placedAt: -1, _id: -1 }); //   the kitchen's
orderSchema.index({ placedAt: -1, _id: -1 }); //              all of them

export type OrderDoc = InferSchemaType<typeof orderSchema>;

export const orderModel = (connection: Connection) => connection.model('Order', orderSchema);
