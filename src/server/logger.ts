/**
 * Structured Google Cloud Logging compatible logger.
 * Emits single-line JSON entries (`severity`, `message`, `timestamp`, `component`)
 * automatically parsed by Cloud Run / Google Cloud Logging while redacting
 * credentials, verification secrets, and personal identifiers.
 */

export type CloudLogSeverity = 'DEBUG' | 'INFO' | 'WARNING' | 'ERROR';

const SENSITIVE_KEY_PATTERN =
  /(password|token|authorization|apikey|api_key|secret|hiddencharacteristics|claimantanswers|answers|email|phone|privatekey|cookie|credential)/i;

const SECRET_VALUE_PATTERN = /(AIza[0-9A-Za-z_-]{20,}|Bearer\s+[A-Za-z0-9._-]{12,})/g;

export function redactSensitiveData(value: unknown, depth = 0): unknown {
  if (depth > 5) return '[truncated]';
  if (value === null || value === undefined) return value;

  if (typeof value === 'string') {
    return value.replace(SECRET_VALUE_PATTERN, '[REDACTED]').slice(0, 600);
  }

  if (Array.isArray(value)) {
    return value.slice(0, 25).map((item) => redactSensitiveData(item, depth + 1));
  }

  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        out[key] = '[REDACTED]';
      } else {
        out[key] = redactSensitiveData(val, depth + 1);
      }
    }
    return out;
  }

  return value;
}

export function logCloudEvent(
  severity: CloudLogSeverity,
  component: string,
  message: string,
  metadata?: Record<string, unknown>
): void {
  if (process.env.FINDLY_LOG_SILENT === '1') return;

  const entry: Record<string, unknown> = {
    severity,
    timestamp: new Date().toISOString(),
    service: 'findly-ai',
    component,
    message: redactSensitiveData(message),
  };

  if (metadata && Object.keys(metadata).length > 0) {
    entry.context = redactSensitiveData(metadata);
  }

  const serialized = JSON.stringify(entry);
  if (severity === 'ERROR') {
    process.stderr.write(serialized + '\n');
  } else {
    process.stdout.write(serialized + '\n');
  }
}
