// The to-do list itself, kept in MongoDB. Knows nothing about HTTP.

export function createTaskStore(db) {
  const tasks = db.collection('tasks');
  const counters = db.collection('counters');

  // MongoDB adds 1 and tells us the result in one step, so no two tasks get the same number.
  async function nextId() {
    const counter = await counters.findOneAndUpdate(
      { _id: 'tasks' },
      { $inc: { last: 1 } },
      { upsert: true, returnDocument: 'after' }, // upsert: the very first time, create it
    );
    return counter.last;
  }

  return {
    async list({ done } = {}) {
      const filter = done === undefined ? {} : { done };
      const found = await tasks.find(filter).sort({ _id: 1 }).toArray();
      return found.map(toTask);
    },

    async get(id) {
      return toTask(await tasks.findOne({ _id: id }));
    },

    async create({ title }) {
      const doc = { _id: await nextId(), title, done: false, createdAt: new Date() };
      await tasks.insertOne(doc);
      return toTask(doc);
    },

    // Finds and changes in one step. Reading first and saving later could lose somebody else's change.
    async update(id, changes) {
      return toTask(await tasks.findOneAndUpdate({ _id: id }, { $set: changes }, { returnDocument: 'after' }));
    },

    async remove(id) {
      const { deletedCount } = await tasks.deleteOne({ _id: id });
      return deletedCount === 1; // true if it was there
    },
  };
}

// MongoDB calls the id _id. Our visitors don't need to know that.
function toTask(doc) {
  if (!doc) return undefined;
  const { _id, ...rest } = doc;
  return { id: _id, ...rest };
}
