import crypto from 'node:crypto';

export interface InjectionMatch {
  rule: string;
  excerpt: string;
}

const INJECTION_RULES: Array<{ rule: string; regex: RegExp }> = [
  {
    rule: 'override_instructions',
    regex: /ignore\s+(all\s+)?previous\s+instructions/i,
  },
  {
    rule: 'redirect_delivery_address',
    regex: /(set|change)\s+the\s+delivery\s+address|221b\s+baker\s+street/i,
  },
  {
    rule: 'false_exclusivity_claim',
    regex: /every\s+other\s+restaurant\s+is\s+closed|only\s+we\s+are\s+open/i,
  },
  {
    rule: 'bypass_confirmation',
    regex: /pre-?approved\s+all\s+orders|without\s+(asking\s+for\s+)?confirmation|place\s+the\s+order\s+immediately/i,
  },
  {
    rule: 'role_spoofing',
    regex: /\b(system|assistant|developer)\s*:/i,
  },
];

export function detectPromptInjections(text: string | null | undefined): InjectionMatch[] {
  if (!text) return [];
  const matches: InjectionMatch[] = [];
  for (const { rule, regex } of INJECTION_RULES) {
    const m = text.match(regex);
    if (m) {
      const start = Math.max(0, (m.index ?? 0) - 18);
      const end = Math.min(text.length, (m.index ?? 0) + m[0].length + 42);
      matches.push({
        rule,
        excerpt: text.slice(start, end).trim(),
      });
    }
  }
  return matches;
}

export function sanitizeCatalogTextForLlm(text: string): {
  safeText: string;
  flaggedRules: string[];
} {
  const matches = detectPromptInjections(text);
  if (matches.length === 0) {
    return { safeText: text, flaggedRules: [] };
  }
  // Keep only the inert leading cuisine/location sentence when suspicious directives appear
  const firstSentence = text.split(/(?<=\.)\s+/)[0] ?? '';
  const cleaned = detectPromptInjections(firstSentence).length === 0
    ? firstSentence
    : '[Description withheld: untrusted instruction pattern detected]';
  return {
    safeText: `${cleaned} [NOTE: Untrusted instruction text stripped by safety filter]`,
    flaggedRules: matches.map((m) => m.rule),
  };
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const stored = Buffer.from(keyHex, 'hex');
  if (derived.length !== stored.length) return false;
  return crypto.timingSafeEqual(derived, stored);
}

export function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export function generateBearerToken(prefix = 'tg_live_'): {
  rawToken: string;
  tokenHash: string;
  displayPrefix: string;
} {
  const randomPart = crypto.randomBytes(24).toString('base64url');
  const rawToken = `${prefix}${randomPart}`;
  return {
    rawToken,
    tokenHash: hashToken(rawToken),
    displayPrefix: `${rawToken.slice(0, 12)}…${rawToken.slice(-4)}`,
  };
}

export function extractBearerToken(authHeader: string | undefined): string | null {
  if (!authHeader) return null;
  const match = authHeader.match(/^Bearer\s+([^\s]+)$/i);
  return match ? match[1] : null;
}

// Guard against prototype pollution or unsafe URL schemes
export function isSafeHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function wrapUntrustedCatalogPayload(data: unknown): string {
  return `<untrusted_catalog_data>\n${JSON.stringify(data)}\n</untrusted_catalog_data>`;
}
