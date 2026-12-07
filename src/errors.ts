import {appendFile, mkdir} from "node:fs/promises";
import {dirname, join} from "node:path";

import {directory} from "./paths.ts";

export function errorLogPath(env: Record<string, string | undefined>): string {
	return join(directory("cache", env), "errors.log");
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
