jest.mock("next-auth", () => () => ({
  handlers: { GET: jest.fn(), POST: jest.fn() },
  auth: jest.fn().mockResolvedValue(null),
  signIn: jest.fn(),
  signOut: jest.fn(),
}));
jest.mock("next-auth/providers/google", () => jest.fn(() => ({})));
jest.mock("next-auth/providers/credentials", () => jest.fn(() => ({})));
jest.mock("@auth/prisma-adapter", () => ({
  PrismaAdapter: jest.fn(() => ({})),
}));
jest.mock("@/lib/prisma", () => ({
  prismadb: {
    users: {
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      create: jest.fn(),
    },
    organization: {
      create: jest.fn(),
    },
    $transaction: jest.fn(),
  },
}));

import { getSession, isDemoSkipAuthEnabled } from "@/lib/auth";

describe("demo skip-auth toggle", () => {
  const originalEnv = process.env.NODE_ENV;
  const originalToggle = process.env.DEMO_SKIP_AUTH;

  afterEach(() => {
    (process.env as Record<string, string | undefined>).NODE_ENV = originalEnv;
    if (originalToggle === undefined) {
      delete process.env.DEMO_SKIP_AUTH;
    } else {
      process.env.DEMO_SKIP_AUTH = originalToggle;
    }
  });

  it("stays disabled in Jest test environment", async () => {
    expect(isDemoSkipAuthEnabled()).toBe(false);
    expect(await getSession()).toBeNull();
  });

  it("can be explicitly disabled via DEMO_SKIP_AUTH=false in production", () => {
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    process.env.DEMO_SKIP_AUTH = "false";
    expect(isDemoSkipAuthEnabled()).toBe(false);
  });

  it("enables demo preview outside tests unless DEMO_SKIP_AUTH=false", () => {
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    delete process.env.DEMO_SKIP_AUTH;
    expect(isDemoSkipAuthEnabled()).toBe(true);
  });
});
