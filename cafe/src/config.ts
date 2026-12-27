// Shared by the server and the seed program, so that both always mean the same database.
export const databaseUrl = process.env.MONGODB_URL || 'mongodb://127.0.0.1:27017/cafe';
