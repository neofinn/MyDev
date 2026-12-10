import { Pool } from "pg";

const globalForPg = globalThis as unknown as { workbenchPool?: Pool };
export const db = globalForPg.workbenchPool ?? new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.NODE_ENV === "production" ? { rejectUnauthorized: true } : undefined, max: 8 });
if (process.env.NODE_ENV !== "production") globalForPg.workbenchPool = db;
