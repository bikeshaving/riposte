import {readFile} from "node:fs/promises";

import {FILES} from "./fixturefiles.ts";

export async function readFixture(path: string): Promise<Uint8Array> {
	const file = FILES[path];
	if (file === undefined) {
		throw new Error(`No fixture named ${path}.`);
	}

	return readFile(file);
}

export async function readFixtureText(path: string): Promise<string> {
	return new TextDecoder().decode(await readFixture(path));
}

export async function listFixtures(directory: string): Promise<string[]> {
	return Object.keys(FILES)
		.filter((path) => path.startsWith(directory))
		.map((path) => path.slice(directory.length));
}
