import { appendFileSync, mkdirSync } from "fs";
import { join } from "path";

const LOG_DIR = join(__dirname, "..", "..", "logs");

export class RunLogger {
  private readonly logFile: string;

  constructor(runName: string) {
    mkdirSync(LOG_DIR, { recursive: true });
    this.logFile = join(LOG_DIR, `${runName}-${new Date().toISOString().replace(/[:.]/g, "-")}.log`);
  }

  private write(level: string, message: string) {
    const line = `[${new Date().toISOString()}] [${level}] ${message}`;
    // eslint-disable-next-line no-console
    console.log(line);
    try {
      appendFileSync(this.logFile, line + "\n");
    } catch {
      // logging must never crash the import — if the disk write fails,
      // the console output above is still the source of truth
    }
  }

  info(message: string) {
    this.write("INFO", message);
  }

  warn(message: string) {
    this.write("WARN", message);
  }

  error(message: string) {
    this.write("ERROR", message);
  }
}
