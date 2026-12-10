import type { VulnerabilitySeverity } from "../model/package-target.ts";

type ScannerSeverity = VulnerabilitySeverity | "unknown";
const SUPPORTED_SEVERITIES = new Set<ScannerSeverity>([
  "unknown",
  "critical",
  "high",
  "medium",
  "low",
  "negligible",
]);

export type GrypeReport = {
  matches: Array<{
    vulnerability: {
      id: string;
      severity: ScannerSeverity;
    };
  }>;
};

function invalidReport(message: string): never {
  throw new Error(`Grype produced invalid scanner output: ${message}`);
}

function recordValue(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

export function parseGrypeReport(value: unknown): GrypeReport {
  const report = recordValue(value);

  if (report === undefined) {
    return invalidReport("the report must be a JSON object.");
  }

  if (!Array.isArray(report.matches)) {
    return invalidReport('"matches" must be an array.');
  }

  return {
    matches: report.matches.map((rawMatch, index) => {
      const match = recordValue(rawMatch);
      const vulnerability = recordValue(match?.vulnerability);

      if (vulnerability === undefined) {
        return invalidReport(
          `matches[${index}].vulnerability must be an object.`,
        );
      }

      const id = vulnerability.id;

      if (typeof id !== "string" || id.trim().length === 0) {
        return invalidReport(
          `matches[${index}].vulnerability.id must be a non-empty string.`,
        );
      }

      const rawSeverity = vulnerability.severity;

      if (typeof rawSeverity !== "string") {
        return invalidReport(
          `matches[${index}].vulnerability.severity must be a supported string.`,
        );
      }

      const severity = rawSeverity.trim().toLowerCase();

      if (!SUPPORTED_SEVERITIES.has(severity as ScannerSeverity)) {
        return invalidReport(
          `matches[${index}].vulnerability.severity is unsupported.`,
        );
      }

      return {
        vulnerability: {
          id: id.trim(),
          severity: severity as ScannerSeverity,
        },
      };
    }),
  };
}

export function assessGrypeReport(
  report: unknown,
  policy: VulnerabilitySeverity[],
  onUnknown: "block" | "allow" = "block",
) {
  const counts = {
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
    negligible: 0,
    unknown: 0,
  };
  for (const { vulnerability } of parseGrypeReport(report).matches) {
    counts[vulnerability.severity]++;
  }
  const blocked =
    policy.some((severity) => counts[severity] > 0) ||
    (onUnknown !== "allow" && counts.unknown > 0);
  return { counts, blocked, onUnknown, policy };
}

export type ScanAssessment = ReturnType<typeof assessGrypeReport>;

export function formatScanAssessment(result: ScanAssessment): string {
  return `${Object.entries(result.counts)
    .map(([name, n]) => `${name}=${n}`)
    .join(
      " ",
    )} fail_on=${result.policy.join(",")} on_unknown=${result.onUnknown}`;
}
