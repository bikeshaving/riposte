import {expect, test} from "@b9g/libuild/test";
import {SMTPServer} from "smtp-server";

import {buildMessage, emptyDraft} from "../src/outgoing.ts";
import {deliver, password} from "../src/smtp.ts";

interface Received {
	from: string;
	to: string[];
	user: string;
	pass: string;
	data: string;
}

async function withServer(
	body: (port: number, received: Received[]) => Promise<void>,
): Promise<void> {
	const received: Received[] = [];
	let auth = {user: "", pass: ""};
	const server = new SMTPServer({
		secure: false,
		disableReverseLookup: true,
		authOptional: true,
		disabledCommands: ["STARTTLS"],
		onAuth(credentials, _session, callback) {
			auth = {
				user: credentials.username ?? "",
				pass: credentials.password ?? "",
			};
			callback(null, {user: credentials.username});
		},
		onData(stream, session, callback) {
			const chunks: Buffer[] = [];
			stream.on("data", (chunk: Buffer) => chunks.push(chunk));
			stream.on("end", () => {
				received.push({
					from: session.envelope.mailFrom
						? session.envelope.mailFrom.address
						: "",
					to: session.envelope.rcptTo.map((rcpt) => rcpt.address),
					...auth,
					data: Buffer.concat(chunks).toString(),
				});
				callback();
			});
		},
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const port = (server.server.address() as {port: number}).port;
	try {
		await body(port, received);
	} finally {
		await new Promise<void>((resolve) => server.close(() => resolve()));
	}
}

test("a password comes from a command", async () => {
	expect(await password("echo hunter2")).toBe("hunter2");
});

test("a message is delivered with its envelope and credentials", async () => {
	await withServer(async (port, received) => {
		const outgoing = await buildMessage({
			...emptyDraft(),
			to: "ada@example.com",
			cc: "grace@example.com",
			subject: "Hi",
			body: "Hello",
		}, "Me <me@example.com>");
		await deliver({
			host: "127.0.0.1",
			port,
			secure: false,
			user: "me",
			passwordCommand: "echo secret",
		}, outgoing);
		expect(received.length).toBe(1);
		expect(received[0].from).toBe("me@example.com");
		expect(received[0].to).toEqual(["ada@example.com", "grace@example.com"]);
		expect(received[0].user).toBe("me");
		expect(received[0].pass).toBe("secret");
		expect(received[0].data).toContain("Subject: Hi");
	});
});

test("a refused connection is an error", async () => {
	const outgoing = await buildMessage({
		...emptyDraft(),
		to: "a@example.com",
	}, "me@example.com");
	await expect(
		deliver({host: "127.0.0.1", port: 1, secure: false}, outgoing),
	).rejects.toThrow();
});

test("a failing password command says why", async () => {
	const failing = process.platform === "win32"
		? "echo no such item 1>&2 & exit 44"
		: "echo 'no such item' >&2; exit 44";
	await expect(password(failing)).rejects.toThrow("no such item");
	await expect(password("exit 3")).rejects.toThrow("exit 3");
});

test("a password command that never finishes fails instead of hanging", async () => {
	const started = Date.now();
	const slow = process.platform === "win32"
		? "ping -n 120 127.0.0.1 > nul"
		: "sleep 120";
	await expect(password(slow, 200)).rejects.toThrow();
	expect(Date.now() - started).toBeLessThan(5_000);
});
