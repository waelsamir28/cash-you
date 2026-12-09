import { pool } from "@/db";

export async function POST() {
  try {
    await pool.query(`
      TRUNCATE TABLE
        invoice_items,
        invoices,
        products,
        categories,
        customers,
        suppliers,
        expenses,
        treasury_entries
      RESTART IDENTITY CASCADE;
    `);
    return Response.json({ ok: true });
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : "تعذر تفريغ البيانات" },
      { status: 500 },
    );
  }
}
