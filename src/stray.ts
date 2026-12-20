// Errors nothing awaited. riposte keeps running, shows each one, and prints
// them all when it quits, so they can be reported. Nothing goes to disk.

const caught: string[] = [];
const listeners = new Set<(message: string) => void>();

/** Holds on to an error for the report and shows it to the listeners. */
export function keepStrayError(error: unknown): void {
	caught.push(
		error instanceof Error ? error.stack ?? error.message : String(error),
	);
	const message = error instanceof Error ? error.message : String(error);
	for (const listener of listeners) {
		listener(message);
	}
}

export function catchStrayErrors(): void {
	process.on("unhandledRejection", keepStrayError);
	process.on("uncaughtException", keepStrayError);
}

/** Calls `listener` with each stray error's message until the return. */
export function onStrayError(listener: (message: string) => void): () => void {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

/** What to print once the terminal is back: empty if nothing went wrong. */
export function strayErrorReport(): string {
	if (!caught.length) {
		return "";
	}

	return `riposte: ${caught.length === 1 ? "an error" : `${caught.length} errors`} while it ran. To report:
https://github.com/bikeshaving/riposte/issues

${caught.join("\n\n")}
`;
}
