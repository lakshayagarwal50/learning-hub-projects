// What a category and a dish look like in the database. Mongoose checks every document before it's saved.
import { Schema, type Connection, type InferSchemaType } from 'mongoose';

// Compares names without looking at capital letters: Samosa and samosa are the same, and sorting ignores them too.
const ignoreCase = { locale: 'en', strength: 2 };

const strictness = {
  strict: 'throw', //      when saving, an unknown field is an error, instead of being dropped silently
  strictQuery: 'throw', // the same when searching: a typing mistake would otherwise just find nothing
} as const;

// é as one character, never as e plus an accent. Whatever isn't text is left for Mongoose to complain about.
const oneSpelling = (value: unknown) => (typeof value === 'string' ? value.normalize('NFC') : value);

// At most so many characters. Mongoose's own maxlength counts most emojis as two.
const atMost = (max: number) => ({
  validator: (text: string | null) => text !== null && [...text].length <= max,
  message: `{PATH} must be text with at most ${max} characters`,
});

const categorySchema = new Schema({
  slug: { type: String, required: true, unique: true, match: /^[a-z0-9]+(-[a-z0-9]+)*$/ },
  name: { type: String, required: true, trim: true, validate: atMost(40) },
  position: { type: Number, required: true, unique: true },
}, strictness);

const dishSchema = new Schema({
  name: { type: String, required: true, trim: true, validate: atMost(80), set: oneSpelling },
  description: { type: String, default: '', trim: true, validate: atMost(300), set: oneSpelling },
  priceInPaise: {
    type: Number,
    required: true,
    min: 1,
    max: 1_000_000,
    validate: { validator: Number.isInteger, message: 'priceInPaise must be a whole number' },
  },
  vegetarian: { type: Boolean, required: true }, // no default: a wrong guess would be worse than an error
  soldOut: { type: Boolean, required: true, default: false },
  category: { type: Schema.Types.ObjectId, ref: 'Category', required: true },
  photo: { type: String, default: null }, // the name of a file in the folder with the photos
}, { ...strictness, collation: ignoreCase });

dishSchema.index({ name: 1 }, { unique: true }); // Mongoose passes the collation on to it

export type CategoryDoc = InferSchemaType<typeof categorySchema>;
export type DishDoc = InferSchemaType<typeof dishSchema>;

export function menuModels(connection: Connection) {
  return {
    Category: connection.model('Category', categorySchema),
    Dish: connection.model('Dish', dishSchema),
  };
}
