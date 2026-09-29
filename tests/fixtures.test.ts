import {readdir, readFile} from "node:fs/promises";

import {expect, test} from "@b9g/libuild/test";

import {readMessage} from "../src/message.ts";
import {renderFilter} from "../src/render.ts";

const root = new URL("../fixtures/", import.meta.url);
const strip = (text: string) => text.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, "");

const files = [
	...(await readdir(root)).filter((name) => name.endsWith(".html")),
	...(await readdir(new URL("eml/", root))).map((name) => `eml/${name}`),
];

for (const file of files) {
	test(`${file} renders within 80 columns`, async () => {
		const message = await readMessage(await readFile(new URL(file, root)));
		const output = strip(renderFilter(message.html, {width: 80, env: {}}));
		expect(output.trim().length).toBeGreaterThan(0);
		for (const line of output.split("\n")) {
			expect(line.length).toBeLessThanOrEqual(80);
		}
	});
}
