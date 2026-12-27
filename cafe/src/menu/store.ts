// The menu, kept in MongoDB. Knows nothing about HTTP.
import { isValidObjectId, type Connection } from 'mongoose';
import { menuModels, type CategoryDoc, type DishDoc } from './models.ts';

export type Category = { slug: string; name: string };
export type Dish = {
  id: string;
  name: string;
  description: string;
  priceInPaise: number;
  vegetarian: boolean;
  soldOut: boolean;
  category: Category | null;
};
export type DishFilter = { vegetarian?: boolean; soldOut?: boolean; category?: string; search?: string };

export type MenuStore = {
  listDishes(filter?: DishFilter): Promise<Dish[] | undefined>; // undefined: there's no such category
  getDish(id: string): Promise<Dish | undefined>;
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

    async listCategories() {
      return (await Category.find().sort({ position: 1 }).lean()).map(toCategory);
    },
  };
}

// One word, in the name or in the description. RegExp.escape: a dot is a dot, and not "any character".
function contains(word: string) {
  const pattern = { $regex: RegExp.escape(word), $options: 'i' };
  return { $or: [{ name: pattern }, { description: pattern }] };
}

type FoundDish = Omit<DishDoc, 'category'> & { _id: unknown; category: CategoryDoc | null };

const positionOf = (dish: FoundDish) => dish.category?.position ?? Infinity; // without a category: at the end

// Field by field, so that nothing gets out by accident.
function toDish({ _id, name, description, priceInPaise, vegetarian, soldOut, category }: FoundDish): Dish {
  return { id: String(_id), name, description, priceInPaise, vegetarian, soldOut, category: category && toCategory(category) };
}

function toCategory({ slug, name }: CategoryDoc): Category {
  return { slug, name };
}
