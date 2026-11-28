import { PrismaClient } from "@prisma/client";
import { Pool } from "pg";
import { PrismaPg } from "@prisma/adapter-pg";

declare global {
  var cachedPrisma: PrismaClient | undefined;
}

const READ_ARRAY_OPS = new Set(["findMany", "groupBy"]);
const READ_NULL_OPS = new Set([
  "findFirst",
  "findFirstOrThrow",
  "findUnique",
  "findUniqueOrThrow",
]);

function isDemoOfflineFallbackEnabled(): boolean {
  return (
    process.env.NODE_ENV !== "test" &&
    process.env.DEMO_SKIP_AUTH !== "false"
  );
}

function hasConfiguredDatabaseUrl(): boolean {
  const url = process.env.DATABASE_URL?.trim();
  if (!url || url === "undefined" || url === "null") return false;
  if (url.includes("placeholder") || url.includes("<username>")) return false;
  return true;
}

function isDbUnavailableError(err: unknown): boolean {
  const code = (err as any)?.code as string | undefined;
  if (
    code &&
    (code.startsWith("P10") || code === "P2021" || code === "P2022")
  ) {
    return true;
  }
  const msg = String((err as any)?.message ?? err ?? "");
  return /ECONNREFUSED|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|Connection terminated|invalid.*url|does not exist|Cannot resolve environment variable|PrismaClientInitializationError|database.*not configured/i.test(
    msg
  );
}

function emptyReadResult(op: string): unknown {
  if (READ_ARRAY_OPS.has(op)) return [];
  if (READ_NULL_OPS.has(op)) return null;
  if (op === "count") return 0;
  if (op === "aggregate") {
    return { _count: 0, _sum: {}, _avg: {}, _min: {}, _max: {} };
  }
  return null;
}

function isReadOp(op: string): boolean {
  return (
    READ_ARRAY_OPS.has(op) ||
    READ_NULL_OPS.has(op) ||
    op === "count" ||
    op === "aggregate"
  );
}

function createOfflineModelProxy(): Record<string, any> {
  return new Proxy(
    {},
    {
      get(_target, opProp) {
        const op = String(opProp);
        return async () => {
          if (isReadOp(op)) {
            return emptyReadResult(op);
          }
          throw new Error(
            "Database is not configured. Set DATABASE_URL in environment variables to save changes."
          );
        };
      },
    }
  );
}

function wrapModelDelegate(delegate: Record<string, any>): Record<string, any> {
  return new Proxy(delegate, {
    get(target, opProp) {
      const value = Reflect.get(target, opProp, target);
      if (typeof value !== "function") return value;
      const op = String(opProp);
      if (!isReadOp(op)) {
        return value.bind(target);
      }
      return async (...args: unknown[]) => {
        try {
          return await value.apply(target, args);
        } catch (err) {
          if (isDemoOfflineFallbackEnabled() && isDbUnavailableError(err)) {
            console.warn(`[prismadb] Read fallback for ${op}:`, (err as any)?.message || err);
            return emptyReadResult(op);
          }
          throw err;
        }
      };
    },
  });
}

function createDemoResilientProxy(realClient: PrismaClient | null): PrismaClient {
  const customProps: Record<string | symbol, any> = {};

  const proxy: any = new Proxy(
    {},
    {
      set(_target, prop, value) {
        customProps[prop] = value;
        if (realClient) {
          (realClient as any)[prop] = value;
        }
        return true;
      },
      get(_target, prop) {
        if (prop in customProps) {
          return customProps[prop];
        }
        if (prop === "$transaction") {
          return async (arg: any, options?: any) => {
            if (!realClient) {
              if (Array.isArray(arg)) return Promise.all(arg);
              if (typeof arg === "function") return arg(proxy);
              return null;
            }
            try {
              return await (realClient as any).$transaction(arg, options);
            } catch (err) {
              if (isDemoOfflineFallbackEnabled() && isDbUnavailableError(err)) {
                if (Array.isArray(arg)) return Promise.all(arg);
                if (typeof arg === "function") return arg(proxy);
              }
              throw err;
            }
          };
        }
        if (prop === "$queryRaw" || prop === "$queryRawUnsafe") {
          return async (...args: unknown[]) => {
            if (!realClient) return [];
            try {
              return await (realClient as any)[prop](...args);
            } catch (err) {
              if (isDemoOfflineFallbackEnabled() && isDbUnavailableError(err)) {
                return [];
              }
              throw err;
            }
          };
        }
        if (prop === "$extends") {
          if (!realClient) return () => proxy;
          return (extension: any) => (realClient as any).$extends(extension);
        }
        if (prop === "$connect" || prop === "$disconnect") {
          return async () => {
            if (!realClient) return;
            try {
              return await (realClient as any)[prop]();
            } catch {
              return;
            }
          };
        }

        if (!realClient) {
          return createOfflineModelProxy();
        }

        const value = Reflect.get(realClient as any, prop, realClient);
        if (
          value &&
          typeof value === "object" &&
          typeof prop === "string" &&
          !prop.startsWith("$") &&
          !prop.startsWith("_")
        ) {
          return wrapModelDelegate(value);
        }
        return typeof value === "function" ? value.bind(realClient) : value;
      },
    }
  );

  return proxy as PrismaClient;
}

const prismaClientSingleton = (): PrismaClient => {
  if (!hasConfiguredDatabaseUrl() && isDemoOfflineFallbackEnabled()) {
    return createDemoResilientProxy(null);
  }

  const connectionString = `${process.env.DATABASE_URL}`;
  const pool = new Pool({ connectionString });
  const adapter = new PrismaPg(pool);

  const client = new PrismaClient({
    adapter,
    log: process.env.NODE_ENV === "development" ? ["error", "warn"] : ["error"],
  });

  if (process.env.NODE_ENV !== "production") {
    const cleanup = async () => {
      await client.$disconnect();
    };

    process.on("beforeExit", cleanup);
    process.on("SIGINT", cleanup);
    process.on("SIGTERM", cleanup);
  }

  if (isDemoOfflineFallbackEnabled()) {
    return createDemoResilientProxy(client);
  }

  return client;
};

let prisma: PrismaClient;

if (process.env.NODE_ENV === "production") {
  prisma = prismaClientSingleton();
} else {
  if (!global.cachedPrisma) {
    global.cachedPrisma = prismaClientSingleton();
  }
  prisma = global.cachedPrisma;
}

export const prismadb = prisma;
