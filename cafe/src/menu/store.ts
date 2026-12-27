// The menu, kept in MongoDB. Knows nothing about HTTP.
import { isValidObjectId, type Connection } from 'mongoose';
import { isTaken } from '../database.ts';
import { menuModels, type CategoryDoc, type DishDoc } from './models.ts';
import type { Category, Dish, DishChange, DishFilter, NewDish } from './schemas.ts';

// Either the dish as it is now, or the reason why nothing was saved.
export type Saved = { dish: Dish } | { problem: 'unknown_category' | 'name_taken' | 'not_found' };

export type MenuStore = {
  listDishes(filter?: DishFilter): Promise<Dish[] | undefined>; // undefined: there's no such category
  getDish(id: string): Promise<Dish | undefined>;
  createDish(input: NewDish): Promise<Saved>;
  updateDish(id: string, change: DishChange): Promise<Saved>;
  setPhoto(id: string, photo: string | null): Promise<{ dish: Dish; old: string | null } | undefined>; // old: the photo it had before
  deleteDish(id: string): Promise<{ photo: string | null } | undefined>; // undefined: there was no such dish
  listCategories(): Promise<Category[]>;
};

// Builds the indexes first. If that fails, for example because a name is there twice, so does this.
export async function createMenuStore(connection: Connection): Promise<MenuStore> {
  const { Category, Dish } = menuModels(connection);
  await Promise.all([Category.init(), Dish.init()]);

  return {
    async listDishes({ category: slug, search, ...flags } = {}) {
      const category = slug === undefined ? undefined : await Category.findOne({ slug }).lean();
      if (category === null) return undefined;

      const found = await Dish.find({
        ...flags,
        ...(category && { category: category._id }),
        ...(search !== undefined && { $and: search.split(/\s+/).map(contains) }),
      }).sort({ name: 1 }).populate<{ category: CategoryDoc | null }>('category').lean();

      // They're sorted by name already, and sort() keeps that order inside each category.
      return found.sort((a, b) => positionOf(a) - positionOf(b)).map(toDish);
    },

    async getDish(id) {
      if (!isValidObjectId(id)) return undefined; // or else Mongoose would throw a CastError
      const found = await Dish.findById(id).populate<{ category: CategoryDoc | null }>('category').lean();
      return found ? toDish(found) : undefined;
    },

    async createDish({ category: slug, ...fields }) {
      const category = await Category.findOne({ slug }).lean();
      if (!category) return { problem: 'unknown_category' };
      return unlessTaken(async () => {
        const saved = await Dish.create({ ...fields, category: category._id });
        return { dish: toDish({ ...saved.toObject(), category }) };
      });
    },

    async updateDish(id, { category: slug, ...fields }) {
      const category = slug === undefined ? undefined : await Category.findOne({ slug }).lean();
      if (category === null) return { problem: 'unknown_category' };
      if (!isValidObjectId(id)) return { problem: 'not_found' };
      return unlessTaken(async () => {
        // One single step in the database, and only the fields that were sent: a second change at the same moment isn't lost.
        const saved = await Dish.findByIdAndUpdate(
          id,
          { $set: { ...fields, ...(category && { category: category._id }) } },
          { returnDocument: 'after', runValidators: true }, // Mongoose doesn't check updates unless it's told to
        ).populate<{ category: CategoryDoc | null }>('category').lean();
        return saved ? { dish: toDish(saved) } : { problem: 'not_found' };
      });
    },

    async setPhoto(id, photo) {
      if (!isValidObjectId(id)) return undefined;
      // Saves the new name and gives back the old one, in one step. With two photos at the same moment, each one replaces exactly one other.
      const before = await Dish.findByIdAndUpdate(id, { $set: { photo } }, { returnDocument: 'before', runValidators: true })
        .populate<{ category: CategoryDoc | null }>('category').lean();
      return before ? { dish: toDish({ ...before, photo }), old: before.photo ?? null } : undefined;
    },

    async deleteDish(id) {
      if (!isValidObjectId(id)) return undefined;
      const deleted = await Dish.findByIdAndDelete(id).lean();
      return deleted ? { photo: deleted.photo ?? null } : undefined;
    },

    async listCategories() {
      return (await Category.find().sort({ position: 1 }).lean()).map(toCategory);
    },
  };
}

// We don't look first whether the name is free: somebody could take it in between. The unique index decides.
async function unlessTaken(save: () => Promise<Saved>): Promise<Saved> {
  try {
    return await save();
  } catch (err) {
    if (isTaken(err)) return { problem: 'name_taken' };
    throw err;
  }
}

// One word, in the name or in the description. RegExp.escape: a dot is a dot, and not "any character".
function contains(word: string) {
  const pattern = { $regex: RegExp.escape(word), $options: 'i' };
  return { $or: [{ name: pattern }, { description: pattern }] };
}

type FoundDish = Omit<DishDoc, 'category'> & { _id: unknown; category: CategoryDoc | null };

const positionOf = (dish: FoundDish) => dish.category?.position ?? Infinity; // without a category: at the end

// Field by field, so that nothing gets out by accident.
function toDish({ _id, name, description, priceInPaise, vegetarian, soldOut, category, photo }: FoundDish): Dish {
  return { id: String(_id), name, description, priceInPaise, vegetarian, soldOut, category: category && toCategory(category), photo: photo ? `/photos/${photo}` : null };
}

function toCategory({ slug, name }: CategoryDoc): Category {
  return { slug, name };
}
