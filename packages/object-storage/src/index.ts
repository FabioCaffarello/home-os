/** Minimal adapter for a private R2 bucket binding. */
export function objectStorage(bucket: R2Bucket) {
  return {
    async put(
      key: string,
      value: ReadableStream | ArrayBuffer | string,
      contentType: string,
    ) {
      await bucket.put(key, value, { httpMetadata: { contentType } });
    },
    get: (key: string) => bucket.get(key),
    head: (key: string) => bucket.head(key),
    async delete(key: string) {
      await bucket.delete(key);
    },
  };
}
