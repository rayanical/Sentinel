// Keep PostgREST URL filters below common proxy URI limits for Plaid IDs.
export function* chunks<T>(values: T[]): Generator<T[]> {
  const size = 50;
  for (let offset = 0; offset < values.length; offset += size)
    yield values.slice(offset, offset + size);
}
