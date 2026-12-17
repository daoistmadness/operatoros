import { isAbsolute, resolve } from "node:path";
import { configureOperatorOSFileCreation, resolveOperatorOSPaths, type OperatorOSPaths } from "@operatoros/db";
import { DEFAULT_LOGIN_RATE_LIMIT } from "./auth/rate-limit";
import { parseAllowedOrigins, parseTrustedProxyAddresses } from "./security/http";
import { parseBackupEncryptionConfig, type BackupEncryptionConfig } from "./security/backup-crypto";

export const DEFAULT_UPP_REPORT_MAX_FILE_SIZE_BYTES = 25 * 1024 * 1024;
export const DEFAULT_STUDENT_IOM_MAX_FILE_SIZE_BYTES = 25 * 1024 * 1024;
export const DEFAULT_REPORT_BRANDING_LOGO_MAX_FILE_SIZE_BYTES = 2 * 1024 * 1024;

export interface BackendConfig {
  hostname: string;
  port: number;
  environment: "production" | "development" | "test";
  databasePath?: string;
  auth?: Partial<import("./auth/service").AuthConfig>;
  passwordVerifier?: (password: string, passwordHash: string) => Promise<boolean>;
  databaseHandle?: import("@operatoros/db").DatabaseHandle;
  destructiveOperationsEnabled?: boolean;
  backupDir?: string;
  dataPaths?: OperatorOSPaths;
  backupEncryption?: BackupEncryptionConfig | null;
  uppReportMaxFileSizeBytes?: number;
  studentIomMaxFileSizeBytes?: number;
  /** Optional capacity-probe override for deterministic tests (see domains/safety). */
  diskSpaceProbe?: import("./domains/safety").DiskSpaceProbe | null;
  /** Optional restore-swap filesystem override for deterministic failure tests (see domains/restore-transaction). */
  restoreFileSystem?: import("./domains/restore-transaction").RestoreFileSystem | null;
  frontendDir?: string;
  frontendDevReload?: boolean;
  clock?: () => Date;
}

function sqlitePath(value: string | undefined): string | undefined {
  if (!value) return undefined;
  if (value.startsWith("sqlite:///")) return value.slice("sqlite:///".length);
  return value;
}

function positiveInteger(env: Record<string, string | undefined>, name: string, fallback: number): number {
  const value = env[name]?.trim();
  if (!value) return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) throw new Error(`${name} must be a positive integer.`);
  return parsed;
}

export function loadConfig(env: Record<string, string | undefined> = process.env): BackendConfig {
  if (env === process.env) configureOperatorOSFileCreation();
  const dataPaths = resolveOperatorOSPaths({ env, repositoryRoot: env.OPERATOROS_REPOSITORY_ROOT });
  const explicitDataRoot = Boolean(env.OPERATOROS_DATA_DIR?.trim() || env.OPERATOROS_DEV_DATA_DIR?.trim());
  const configuredDatabase = sqlitePath(env.DATABASE_URL ?? env.DATABASE_PATH);
  if (explicitDataRoot && configuredDatabase && (!isAbsolute(configuredDatabase) || resolve(configuredDatabase) !== dataPaths.databasePath)) {
    throw new Error(`DATABASE_URL conflicts with OPERATOROS_DATA_DIR: ${configuredDatabase} != ${dataPaths.databasePath}`);
  }
  const configuredBackup = env.BACKUP_DIR?.trim();
  if (configuredBackup && resolve(configuredBackup) !== dataPaths.backupDir) {
    throw new Error(`BACKUP_DIR must equal the canonical backup path: ${dataPaths.backupDir}`);
  }
  const authCookieSecret = env.AUTH_COOKIE_SECRET;
  const sessionIdleTimeoutHours = positiveInteger(env, "SESSION_IDLE_TIMEOUT_HOURS", 6);
  const sessionAbsoluteTimeoutHours = positiveInteger(env, "SESSION_ABSOLUTE_TIMEOUT_HOURS", 24);
  if (sessionIdleTimeoutHours > sessionAbsoluteTimeoutHours) {
    throw new Error("SESSION_IDLE_TIMEOUT_HOURS cannot exceed SESSION_ABSOLUTE_TIMEOUT_HOURS.");
  }
  const maxFailedLoginAttempts = positiveInteger(env, "MAX_FAILED_LOGIN_ATTEMPTS", 5);
  const accountLockMinutes = positiveInteger(env, "ACCOUNT_LOCK_MINUTES", 30);
  const rateLimit = {
    windowMs: positiveInteger(env, "LOGIN_RATE_LIMIT_WINDOW_SECONDS", DEFAULT_LOGIN_RATE_LIMIT.windowMs / 1000) * 1000,
    perIp: positiveInteger(env, "LOGIN_RATE_LIMIT_PER_IP", DEFAULT_LOGIN_RATE_LIMIT.perIp),
    perAccount: positiveInteger(env, "LOGIN_RATE_LIMIT_PER_ACCOUNT", DEFAULT_LOGIN_RATE_LIMIT.perAccount),
    global: positiveInteger(env, "LOGIN_RATE_LIMIT_GLOBAL", DEFAULT_LOGIN_RATE_LIMIT.global),
    maxEntries: positiveInteger(env, "LOGIN_RATE_LIMIT_MAX_ENTRIES", DEFAULT_LOGIN_RATE_LIMIT.maxEntries),
  };
  return {
    hostname: env.HOST ?? "127.0.0.1",
    port: Number(env.PORT ?? 8090),
    environment: (env.NODE_ENV as BackendConfig["environment"]) ?? "development",
    databasePath: explicitDataRoot || !configuredDatabase ? dataPaths.databasePath : configuredDatabase,
    destructiveOperationsEnabled: env.ENABLE_DESTRUCTIVE_OPERATIONS === "true",
    backupDir: dataPaths.backupDir,
    dataPaths,
    backupEncryption: parseBackupEncryptionConfig({ activeKey: env.BACKUP_ENCRYPTION_KEY, activeKeyId: env.BACKUP_ENCRYPTION_KEY_ID, previousKeys: env.BACKUP_ENCRYPTION_PREVIOUS_KEYS, authCookieSecret, allowLegacyPlaintext: env.ALLOW_LEGACY_PLAINTEXT_BACKUPS === "true" }),
    uppReportMaxFileSizeBytes: positiveInteger(env, "UPP_REPORT_MAX_FILE_SIZE_BYTES", DEFAULT_UPP_REPORT_MAX_FILE_SIZE_BYTES),
    studentIomMaxFileSizeBytes: positiveInteger(env, "STUDENT_IOM_MAX_FILE_SIZE_BYTES", DEFAULT_STUDENT_IOM_MAX_FILE_SIZE_BYTES),
    frontendDir: env.OPERATOROS_FRONTEND_DIR?.trim() || env.OPERATOROS_WEB_ROOT?.trim() || undefined,
    frontendDevReload: env.OPERATOROS_DEV_RELOAD === "1",
    auth: {
      authCookieSecret,
      cookieSecure: env.COOKIE_SECURE === "true",
      sessionIdleTimeoutHours,
      sessionAbsoluteTimeoutHours,
      maxFailedLoginAttempts,
      accountLockMinutes,
      setupToken: env.ASTRYX_SETUP_TOKEN,
      managedDevSetup: env.OPERATOROS_MANAGED_DEV_SETUP === "true",
      allowedOrigins: parseAllowedOrigins(env.ALLOWED_ORIGINS, ["http://localhost:3000", "http://127.0.0.1:3000", "http://localhost:5173", "http://127.0.0.1:5173"]),
      rateLimit,
      trustedProxyAddresses: parseTrustedProxyAddresses(env.TRUSTED_PROXY_ADDRESSES),
      auditDir: dataPaths.logDir,
    },
  };
}
