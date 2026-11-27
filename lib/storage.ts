import { S3Client } from "@aws-sdk/client-s3";

let cachedClient: S3Client | null = null;

function createStorageClient(): S3Client {
  if (cachedClient) return cachedClient;

  if (!process.env.R2_ENDPOINT) throw new Error("R2_ENDPOINT is not defined");
  if (!process.env.R2_ACCESS_KEY) throw new Error("R2_ACCESS_KEY is not defined");
  if (!process.env.R2_SECRET_KEY) throw new Error("R2_SECRET_KEY is not defined");
  if (!process.env.R2_BUCKET) throw new Error("R2_BUCKET is not defined");

  cachedClient = new S3Client({
    endpoint: process.env.R2_ENDPOINT,
    region: "us-east-1", // Cloudflare R2 requires a region value; actual value doesn't matter
    credentials: {
      accessKeyId: process.env.R2_ACCESS_KEY,
      secretAccessKey: process.env.R2_SECRET_KEY,
    },
    forcePathStyle: true, // REQUIRED for Cloudflare R2 — without this, SDK uses virtual-hosted-style which breaks
  });

  return cachedClient;
}

/**
 * Lazy S3Client proxy so importing storage utilities during `next build`
 * does not throw when runtime R2 credentials are not present in the build env.
 */
export const storageClient: S3Client = new Proxy({} as S3Client, {
  get(_target, prop) {
    const client = createStorageClient();
    const value = Reflect.get(client, prop, client);
    return typeof value === "function" ? value.bind(client) : value;
  },
  has(_target, prop) {
    return prop in createStorageClient();
  },
  ownKeys() {
    return Reflect.ownKeys(createStorageClient());
  },
  getOwnPropertyDescriptor(_target, prop) {
    return Reflect.getOwnPropertyDescriptor(createStorageClient(), prop);
  },
  getPrototypeOf() {
    return Object.getPrototypeOf(createStorageClient());
  },
});

export const R2_BUCKET = process.env.R2_BUCKET || "";
export const R2_PUBLIC_URL = process.env.NEXT_PUBLIC_R2_ENDPOINT || "";
