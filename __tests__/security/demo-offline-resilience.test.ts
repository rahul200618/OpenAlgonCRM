describe("demo offline DB resilience", () => {
  const origEnv = process.env.NODE_ENV;
  const origDb = process.env.DATABASE_URL;
  const origDemo = process.env.DEMO_SKIP_AUTH;

  afterEach(() => {
    jest.resetModules();
    (process.env as Record<string, string | undefined>).NODE_ENV = origEnv;
    if (origDb === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = origDb;
    if (origDemo === undefined) delete process.env.DEMO_SKIP_AUTH;
    else process.env.DEMO_SKIP_AUTH = origDemo;
  });

  it("returns empty safe read defaults when DATABASE_URL is missing in demo mode", async () => {
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    delete process.env.DATABASE_URL;
    delete process.env.DEMO_SKIP_AUTH;

    const { prismadb } = await import("@/lib/prisma");

    expect(await prismadb.invoices.findMany()).toEqual([]);
    expect(await prismadb.invoices.findUnique({ where: { id: "missing" } })).toBeNull();
    expect(await prismadb.crm_Leads.count()).toBe(0);
    expect(await prismadb.crm_Opportunities.aggregate({ _sum: { budget: true } })).toEqual({
      _count: 0,
      _sum: {},
      _avg: {},
      _min: {},
      _max: {},
    });
    expect(
      await prismadb.$transaction([
        prismadb.users.findMany(),
        prismadb.users.count(),
      ])
    ).toEqual([[], 0]);

    await expect(
      prismadb.invoices.create({ data: {} as any })
    ).rejects.toThrow(/Database is not configured/);
  });
});
