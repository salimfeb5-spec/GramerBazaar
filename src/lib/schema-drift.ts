/**
 * Detects schema drift: columns Prisma expects (schema.prisma) that are missing from the database —
 * the case where a field was added to the schema without a migration. Any query touching such a
 * model fails with P2022 ("column does not exist"), so Payments Health reports it as an error.
 */
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

export type ExpectedColumn = { table: string; column: string };

/** Scalar and enum columns of every model, from the generated Prisma client. */
export function expectedColumns(): ExpectedColumn[] {
  return Prisma.dmmf.datamodel.models.flatMap((model) => model.fields
    .filter((field) => field.kind === "scalar" || field.kind === "enum")
    .map((field) => ({ table: model.dbName ?? model.name, column: field.dbName ?? field.name })));
}

/** Pure comparison (unit-tested). Returns "Table.column" for every expected column the database lacks. */
export function missingColumns(expected: ExpectedColumn[], actual: Array<{ table_name: string; column_name: string }>) {
  const present = new Set(actual.map((row) => `${row.table_name}.${row.column_name}`));
  return expected.map(({ table, column }) => `${table}.${column}`).filter((key) => !present.has(key));
}

export async function findSchemaDrift() {
  const actual = await prisma.$queryRaw<Array<{ table_name: string; column_name: string }>>(Prisma.sql`
    SELECT table_name::text AS table_name, column_name::text AS column_name
    FROM information_schema.columns WHERE table_schema = current_schema()`);
  return missingColumns(expectedColumns(), actual);
}
