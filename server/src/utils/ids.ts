/** Normalises an ObjectId, a string, or a POPULATED document to its id string. */
export const idOf = (v: unknown): string => {
  if (v && typeof v === 'object' && '_id' in (v as object)) return String((v as { _id: unknown })._id);
  return String(v);
};
