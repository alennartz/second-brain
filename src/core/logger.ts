export type Logger = { error(event: string, details?: unknown): void };

function describe(details: unknown): string {
  if (details instanceof Error) {return details.stack ?? details.message;}
  if (typeof details === "string") {return details;}
  try { return JSON.stringify(details) ?? String(details); }
  catch { return String(details); }
}

export const consoleLogger: Logger = {
  error(event, details) {
    process.stderr.write(details === undefined ? `${event}\n` : `${event}: ${describe(details)}\n`);
  },
};

export function errorReporter(event: string, logger: Logger = consoleLogger): (details: unknown) => void {
  return details => logger.error(event, details);
}
