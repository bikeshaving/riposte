import {createServer} from "node:http";

import {expect, test} from "@b9g/libuild/test";

import {readFixture} from "../src/fixtures.ts";
import {readMessage} from "../src/message.ts";
import {
	describeUnsubscribe,
	findUnsubscribe,
	listName,
	postUnsubscribe,
	unsubscribeDraft,
} from "../src/unsubscribe.ts";

const header = (key: string, value: string) => ({key, value});

test("one-click unsubscribing posts to the https link", async () => {
	const message = await readMessage(
		await readFixture("eml/stalwart-newsletter.eml"),
	);
	const plan = findUnsubscribe(message.headers!)!;
	expect(plan.method).toBe("post");
	expect(plan.url.href).toBe(
		"https://news.example.com/unsubscribe?uid=48213&h=6f1c0a",
	);
	expect(describeUnsubscribe(plan)).toBe(
		"This asks news.example.com to take you off the list.",
	);
});

test("without one-click, an email is sent, and a web page is the last resort", async () => {
	const message = await readMessage(await readFixture("eml/dovecot-014.eml"));
	const plan = findUnsubscribe(message.headers!)!;
	expect(plan.method).toBe("mail");
	expect(describeUnsubscribe(plan)).toBe(
		"This sends an email to shapelib-request@lists.example.org.",
	);
	expect(listName(message.headers!, message.from)).toBe("Shapelib Development");
	const draft = unsubscribeDraft(plan.url);
	expect([draft.to, draft.subject]).toEqual([
		"shapelib-request@lists.example.org",
		"unsubscribe",
	]);

	const web = findUnsubscribe([
		header("list-unsubscribe", "<https://example.com/u?id=1>"),
	])!;
	expect([web.method, describeUnsubscribe(web)]).toEqual([
		"web",
		"This opens example.com in your browser.",
	]);
});

test("one-click needs https, and links can be folded across lines", () => {
	const plain = findUnsubscribe([
		header("list-unsubscribe", "<http://example.com/u>"),
		header("list-unsubscribe-post", "List-Unsubscribe=One-Click"),
	])!;
	expect(plain.method).toBe("web");
	const folded = findUnsubscribe([
		header("list-unsubscribe", "<https://example.com/\r\n u?id=1>"),
		header("list-unsubscribe-post", "List-Unsubscribe=One-Click"),
	])!;
	expect(folded.url.href).toBe("https://example.com/u?id=1");
	expect(findUnsubscribe([header("list-unsubscribe", "<nonsense>")])).toBe(
		null,
	);
	expect(findUnsubscribe([])).toBe(null);
});

test("the list is named by List-Id, or else by the sender", () => {
	expect(listName([header("list-id", "<news.example.com>")], "")).toBe(
		"news.example.com",
	);
	expect(listName([], "\"Brass Tacks\" <news@example.com>")).toBe(
		"Brass Tacks",
	);
});

test("the one-click request carries nothing but the one-click body", async () => {
	const seen: Array<{
		method?: string;
		type?: string;
		cookie?: string;
		body: string;
	}> = [];
	let status = 200;
	const server = createServer((request, response) => {
		let body = "";
		request.on("data", (chunk: Buffer) => body += chunk);
		request.on("end", () => {
			seen.push({
				method: request.method,
				type: request.headers["content-type"],
				cookie: request.headers.cookie,
				body,
			});
			response.writeHead(status).end();
		});
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const {port} = server.address() as {port: number};
	const url = new URL(`http://127.0.0.1:${port}/u?id=1`);
	try {
		await postUnsubscribe(url);
		expect(seen).toEqual([
			{
				method: "POST",
				type: "application/x-www-form-urlencoded",
				cookie: undefined,
				body: "List-Unsubscribe=One-Click",
			},
		]);
		status = 404;
		await expect(postUnsubscribe(url)).rejects.toThrow(
			`127.0.0.1:${port} answered 404`,
		);
	} finally {
		server.close();
	}
});
