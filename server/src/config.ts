export interface RateLimits {
  /** Span ingestion requests per minute for each client address. */
  ingest: number;
  /** Traffic simulation requests per minute for each client address. */
  simulate: number;
  /** All other API requests per minute for each client address. */
  api: number;
}

export interface ServerConfig {
  port: number;
  /** Number of reverse proxies in front of the server, or false when clients connect directly. */
  trustProxy: number | false;
  /** Exact origins that may call the API from a browser page. Empty means no CORS headers. */
  corsOrigins: string[];
  rateLimits: RateLimits;
}

export const DEFAULT_RATE_LIMITS: RateLimits = { ingest: 60, simulate: 30, api: 300 };

function positiveInteger(value: string | undefined, fallback: number, max = Number.MAX_SAFE_INTEGER): number {
  if (value === undefined || !/^\d+$/.test(value.trim())) return fallback;
  const parsed = Number.parseInt(value, 10);
  return parsed >= 1 && parsed <= max ? parsed : fallback;
}

/** A hop count only. "true" and other values are ignored so a client can never choose its own address. */
function hopCount(value: string | undefined): number | false {
  if (value === undefined || !/^\d+$/.test(value.trim())) return false;
  const hops = Number.parseInt(value, 10);
  return hops >= 1 && hops <= 10 ? hops : false;
}

/** Only plain http(s) origins; "*" and "null" are never accepted. */
function origins(value: string | undefined): string[] {
  if (!value) return [];
  return value.split(',').map((item) => item.trim()).filter((item) => {
    try {
      const url = new URL(item);
      return (url.protocol === 'http:' || url.protocol === 'https:') && url.origin === item;
    } catch {
      return false;
    }
  });
}

export function loadConfig(env: NodeJS.ProcessEnv): ServerConfig {
  return {
    port: positiveInteger(env.PORT, 4000, 65535),
    trustProxy: hopCount(env.TRUST_PROXY),
    corsOrigins: origins(env.CORS_ORIGINS),
    rateLimits: {
      ingest: positiveInteger(env.INGEST_RATE_LIMIT, DEFAULT_RATE_LIMITS.ingest),
      simulate: positiveInteger(env.SIMULATE_RATE_LIMIT, DEFAULT_RATE_LIMITS.simulate),
      api: positiveInteger(env.API_RATE_LIMIT, DEFAULT_RATE_LIMITS.api),
    },
  };
}
