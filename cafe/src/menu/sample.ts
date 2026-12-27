// Meera's menu, to begin with. Fills an empty database, and never touches a full one.
import type { Connection } from 'mongoose';
import { menuModels } from './models.ts';

const CATEGORIES = [
  { slug: 'snacks', name: 'Snacks', position: 1 },
  { slug: 'mains', name: 'Mains', position: 2 },
  { slug: 'sweets', name: 'Sweets', position: 3 },
  { slug: 'drinks', name: 'Drinks', position: 4 },
];

type SampleDish = { name: string; description: string; priceInPaise: number; vegetarian: boolean; soldOut?: boolean; category: string };
const DISHES: SampleDish[] = [
  { name: 'Samosa', description: 'Two pieces, with potato, peas and mint chutney', priceInPaise: 2500, vegetarian: true, category: 'snacks' },
  { name: 'Paneer roll', description: 'Grilled paneer and onions in a flaky paratha', priceInPaise: 8000, vegetarian: true, category: 'snacks' },
  { name: 'Chicken roll', description: 'Spicy chicken in a flaky paratha', priceInPaise: 9000, vegetarian: false, soldOut: true, category: 'snacks' },
  { name: 'Masala dosa', description: 'Crisp, filled with potato, with sambar and coconut chutney', priceInPaise: 8000, vegetarian: true, category: 'mains' },
  { name: 'Chole bhature', description: 'Chickpea curry with two fried breads', priceInPaise: 11000, vegetarian: true, category: 'mains' },
  { name: 'Butter chicken', description: 'In a mild tomato sauce, with rice', priceInPaise: 22000, vegetarian: false, category: 'mains' },
  { name: 'Gulab jamun', description: 'Two pieces, warm, in rose syrup', priceInPaise: 5000, vegetarian: true, category: 'sweets' },
  { name: 'Kulfi', description: 'Pistachio ice cream on a stick', priceInPaise: 6000, vegetarian: true, category: 'sweets' },
  { name: 'Masala chai', description: 'With ginger and cardamom', priceInPaise: 1500, vegetarian: true, category: 'drinks' },
  { name: 'Mango lassi', description: 'Yoghurt with ripe mango', priceInPaise: 7000, vegetarian: true, category: 'drinks' },
];

export async function seedMenu(connection: Connection): Promise<number> {
  const { Category, Dish } = menuModels(connection);
  // The indexes first: if two of these run at once, they stop the second one from adding everything again.
  await Promise.all([Category.init(), Dish.init()]);
  if (await Category.exists({}) || await Dish.exists({})) {
    throw new Error('this database is not empty. Perhaps there is a menu already, or an earlier try was cut off. See README.md');
  }

  const categories = await Category.insertMany(CATEGORIES);
  const idOf = new Map(categories.map(({ slug, _id }) => [slug, _id]));
  const dishes = await Dish.insertMany(DISHES.map((dish) => ({ ...dish, category: idOf.get(dish.category) })));
  return dishes.length;
}
