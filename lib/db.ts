import { Pool } from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

const url = process.env.DATABASE_URL;
const datasourceUrl =
  url && !url.startsWith("file:") && !url.startsWith("postgres")
    ? `file:${url}`
    : url;

const isSqlite = Boolean(datasourceUrl && datasourceUrl.startsWith("file:"));

// Bersihkan param khusus query-engine Prisma untuk driver pg:
// `pgbouncer=true` & `connection_limit` tidak dikenali node-postgres — pooling
// kini dikelola sendiri oleh pg.Pool di bawah.
const cleanUrl = (datasourceUrl || "")
  .replace(/[?&]pgbouncer=true/g, "")
  .replace(/[?&]connection_limit=\d+/g, "")
  .replace(/[?&]$/, "");

// Deteksi apakah koneksi mengarah ke Supabase remote production
const isRemoteSupabase = Boolean(
  !isSqlite &&
    cleanUrl &&
    (cleanUrl.includes("supabase.co") ||
      cleanUrl.includes("13.213.241.248") ||
      cleanUrl.includes("ykhgkvibeahwcqwsvvzw"))
);

const isDev = process.env.NODE_ENV !== "production";
const allowRemoteWrites = process.env.ALLOW_DEV_REMOTE_WRITES === "true";

function createPrismaClient(): PrismaClient {
  if (isSqlite) {
    if (isDev) {
      console.log(
        "\x1b[32m%s\x1b[0m",
        `[DB LOCAL ACTIVE] Menggunakan SQLite Lokal (${datasourceUrl}). Data tersimpan di komputer lokal (aman dari Supabase).`
      );
    }
    return new PrismaClient();
  }

  if (isDev && isRemoteSupabase) {
    if (allowRemoteWrites) {
      console.warn(
        "\x1b[33m%s\x1b[0m",
        "[DB CAUTION] Mode development terhubung ke Supabase dengan izin tulis (ALLOW_DEV_REMOTE_WRITES=true)."
      );
    } else {
      console.warn(
        "\x1b[36m%s\x1b[0m",
        "[DB SAFETY SHIELD ACTIVE] Terhubung ke Supabase dalam mode Development. Operasi WRITE/DELETE otomatis DIBLOKIR demi keamanan data production."
      );
    }
  }

  // Pool koneksi node-postgres — TIDAK bocor seperti session-mode query engine
  // Prisma (yang menumpuk koneksi "idle in transaction" di Supabase sampai
  // pool 15 habis → semua API 500 EMAXCONNSESSION).
  const pool = new Pool({
    connectionString: cleanUrl || undefined,
    max: 8,                    // jangan monopoli semua slot pooler, sisakan headroom
    idleTimeoutMillis: 30_000, // koneksi idle dilepas setelah 30 detik
    connectionTimeoutMillis: 10_000,
  });

  const adapter = new PrismaPg(pool);
  const client = new PrismaClient({ adapter });

  // Safety Shield: Cegah perubahan data production secara tidak sengaja di environment dev
  if (isDev && isRemoteSupabase && !allowRemoteWrites) {
    client.$use(async (params, next) => {
      const writeActions = [
        "create",
        "createMany",
        "createManyAndReturn",
        "update",
        "updateMany",
        "upsert",
        "delete",
        "deleteMany",
        "executeRaw",
      ];

      if (writeActions.includes(params.action)) {
        const masked = cleanUrl.replace(/:[^:@]+@/, ":***@");
        const errorMsg =
          `[SAFETY SHIELD BLOCKED] Operasi '${params.action}' pada model '${params.model || "raw"}' DIBATALKAN!\n` +
          `Database terdeteksi adalah Supabase Production (${masked}).\n` +
          `Data production dicegah agar tidak berubah/rusak saat local development.\n` +
          `Untuk mengizinkan penulisan secara sadar, tambahkan ALLOW_DEV_REMOTE_WRITES=true di .env.local atau gunakan database lokal (SQLite: file:./dev.db).`;
        console.error("\x1b[31m%s\x1b[0m", errorMsg);
        throw new Error(errorMsg);
      }

      return next(params);
    });
  }

  return client;
}

const existingPrisma = globalForPrisma.prisma;
const isStale =
  existingPrisma &&
  (!("roleConfig" in existingPrisma) ||
    !("systemSetting" in existingPrisma) ||
    !("deliveryRecord" in existingPrisma) ||
    !("kpiTemplate" in existingPrisma) ||
    !("kpiAssessment" in existingPrisma) ||
    !("kpiSlowMovingRecord" in existingPrisma) ||
    !("kpiSlowMovingPlan" in existingPrisma) ||
    !("kpiSetlRecord" in existingPrisma) ||
    !("kpiModuleLink" in existingPrisma) ||
    !("kpiMachineMaster" in existingPrisma) ||
    !("kpiDowntimeSupplyRecord" in existingPrisma) ||
    !("kpiChangeBatchRecord" in existingPrisma) ||
    !("kpiPickStageRecord" in existingPrisma) ||
    !("kpiEmployee" in existingPrisma));

export const prisma =
  (existingPrisma && !isStale ? existingPrisma : undefined) ??
  createPrismaClient();

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;
