/**
 * Shared regular expression patterns for network operating system syntax
 * highlighting (IPv4/IPv6 addresses with optional CIDR prefix, MAC addresses,
 * and quoted strings).
 */
export const NETWORK_PATTERNS = {
  /** IPv4 address with optional /0–/32 CIDR prefix. */
  ipv4: /\b(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}(?:\/(?:3[0-2]|[12]?\d))?\b/,

  /** IPv6 address (full or compressed) with optional /0–/128 CIDR prefix. */
  ipv6: /(^|[\s=([,;])(?:(?:[0-9a-f]{1,4}:){2,7}[0-9a-f]{0,4}|::(?:[0-9a-f]{1,4}:){0,5}[0-9a-f]{1,4}|[0-9a-f]{1,4}::(?:[0-9a-f]{1,4}:){0,4}[0-9a-f]{0,4}|::)(?:\/(?:12[0-8]|1[01]\d|\d{1,2}))?(?=[\s)\],;]|$)/i,

  /** MAC address in colon, hyphen, or Cisco dotted-quad format. */
  macAddress:
    /\b(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2}\b|\b(?:[0-9a-f]{4}\.){2}[0-9a-f]{4}\b/i,

  /** Double-quoted string with backslash escapes. */
  doubleQuotedString: /"(?:\\.|[^"\\\r\n])*"/,

  /** Single-quoted string with backslash escapes. */
  singleQuotedString: /'(?:\\.|[^'\\\r\n])*'/,
};
