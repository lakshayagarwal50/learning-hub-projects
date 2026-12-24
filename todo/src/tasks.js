// The to-do list itself. Knows nothing about HTTP.

export function createTaskStore() {
  const tasks = new Map(); // id → task
  let nextId = 1; //          only ever goes up, so no id is used twice

  return {
    list({ done } = {}) {
      const all = [...tasks.values()];
      const wanted = done === undefined ? all : all.filter((task) => task.done === done);
      return wanted.map((task) => ({ ...task })); // copies: nobody outside can change ours
    },

    get(id) {
      const task = tasks.get(id);
      return task && { ...task };
    },

    create({ title }) {
      const task = { id: nextId++, title, done: false, createdAt: new Date().toISOString() };
      tasks.set(task.id, task);
      return { ...task };
    },

    update(id, changes) {
      const task = tasks.get(id);
      if (!task) return undefined;
      Object.assign(task, changes);
      return { ...task };
    },

    remove(id) {
      return tasks.delete(id); // true if it was there
    },
  };
}
