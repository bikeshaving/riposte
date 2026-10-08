import {readdir, readFile} from "node:fs/promises";

const FIXTURES = new URL("../fixtures/", import.meta.url);
const PACKED = Symbol.for("riposte.fixtures");

function packed(): Record<string, string> | undefined {
	return (globalThis as {[PACKED]?: Record<string, string>})[PACKED];
}

export async function readFixture(path: string): Promise<Uint8Array> {
	const files = packed();
	if (files) {
		const data = files[path];
		if (data === undefined) {
			throw new Error(`No fixture named ${path}.`);
		}

		return Buffer.from(data, "base64");
	}

	return readFile(new URL(path, FIXTURES));
}

export async function readFixtureText(path: string): Promise<string> {
	return new TextDecoder().decode(await readFixture(path));
}

export async function listFixtures(directory: string): Promise<string[]> {
	const files = packed();
	if (files) {
		return Object.keys(files)
			.filter((path) => path.startsWith(directory))
			.map((path) => path.slice(directory.length));
	}

	return readdir(new URL(directory, FIXTURES));
}
