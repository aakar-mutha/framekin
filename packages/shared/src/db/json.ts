import { Prisma } from "../generated/prisma/client";

/** Clear JSON columns with SQL NULL (Prisma.DbNull), not JSON null. */
export function nullableJson(
  value: Prisma.InputJsonValue | null | undefined,
): Prisma.InputJsonValue | typeof Prisma.DbNull {
  return value ?? Prisma.DbNull;
}
