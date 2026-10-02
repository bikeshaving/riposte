import {appendFile, mkdir} from "node:fs/promises";
import {homedir} from "node:os";
import {dirname, join} from "node:path";

export function errorLogPath(env: Record<string, string | undefined>): string {
	const base = env.XDG_CACHE_HOME || join(homedir(), ".cache");
	return join(base, "riposte", "errors.log");
}

export function logStrayErrors(path: string): void {
	const write = (kind: string) => (error: unknown) => {
		const detail = error instanceof Error
			? error.stack ?? error.message
			: String(error);
		void mkdir(dirname(path), {recursive: true, mode: 0o700})
			.then(() =>
				appendFile(path, `${new Date().toISOString()} ${kind}\n${detail}\n\n`),
			)
			.catch(() => undefined);
	};
	process.on("unhandledRejection", write("unhandled rejection"));
	process.on("uncaughtException", write("uncaught exception"));
}
