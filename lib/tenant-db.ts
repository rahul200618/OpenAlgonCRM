import { prismadb } from "@/lib/prisma";

const TENANT_MODELS = new Set([
  "crm_Accounts",
  "crm_Opportunities",
  "crm_Contacts",
  "Invoices",
  "Tasks",
  "Boards",
  "crm_campaigns",
  "crm_Leads",
  "Workflow",
]);

const SCOPED_WHERE_OPS = new Set([
  "findMany",
  "findFirst",
  "findFirstOrThrow",
  "findUnique",
  "findUniqueOrThrow",
  "count",
  "updateMany",
  "updateManyAndReturn",
  "deleteMany",
  "aggregate",
  "groupBy",
]);

export const getTenantDb = (organization_id: string) => {
  if (!organization_id) {
    throw new Error("Tenant database requested without organization_id");
  }

  return prismadb.$extends({
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }) {
          const op = operation as string;
          if (model && TENANT_MODELS.has(model)) {
            const opArgs = (args ?? {}) as Record<string, any>;

            if (SCOPED_WHERE_OPS.has(op)) {
              opArgs.where = { ...(opArgs.where ?? {}), organization_id };
            } else if (op === "create" && opArgs.data) {
              opArgs.data = { ...opArgs.data, organization_id };
            } else if (op === "createMany" && opArgs.data) {
              if (Array.isArray(opArgs.data)) {
                opArgs.data = opArgs.data.map((d: Record<string, unknown>) => ({
                  ...d,
                  organization_id,
                }));
              } else {
                opArgs.data = { ...opArgs.data, organization_id };
              }
            } else if (op === "update" || op === "delete") {
              const delegate = (prismadb as Record<string, any>)[model];
              if (delegate?.findFirst) {
                const owned = await delegate.findFirst({
                  where: { ...(opArgs.where ?? {}), organization_id },
                  select: { id: true },
                });
                if (!owned) {
                  throw new Error("Record not found or access denied");
                }
              }
              if (op === "update" && opArgs.data) {
                opArgs.data = { ...opArgs.data, organization_id };
              }
            } else if (op === "upsert") {
              const delegate = (prismadb as Record<string, any>)[model];
              if (delegate?.findFirst) {
                const existing = await delegate.findFirst({
                  where: opArgs.where ?? {},
                  select: { id: true, organization_id: true },
                });
                if (existing && existing.organization_id !== organization_id) {
                  throw new Error("Record not found or access denied");
                }
              }
              if (opArgs.create) {
                opArgs.create = { ...opArgs.create, organization_id };
              }
              if (opArgs.update) {
                opArgs.update = { ...opArgs.update, organization_id };
              }
            }

            return query(opArgs as any);
          }

          return query(args);
        },
      },
    },
  });
};
