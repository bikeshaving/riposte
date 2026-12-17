import {homedir} from "node:os";
import {join, sep} from "node:path";
import {parseArgs} from "node:util";

import {directory} from "./config.ts";

/** What the command line asked riposte to do. */
export type Invocation =
	{run: "help"} |
	{run: "version"} |
	{run: "demo"} |
	{run: "setup"} |
	{run: "mail"} |
	{run: "file"; path: string} |
	{run: "error"; message: string};

export function invocationFromArgs(argv: string[]): Invocation {
	let parsed;
	try {
		parsed = parseArgs({
			args: argv,
			allowPositionals: true,
			options: {
				demo: {type: "boolean"},
				help: {type: "boolean", short: "h"},
				version: {type: "boolean", short: "v"},
			},
		});
	} catch (error) {
		if (!(error instanceof TypeError)) {
			throw error;
		}

		const option = /'([^']+)'/.exec(error.message)?.[1];
		return {
			run: "error",
			message: option ? `unknown option ${option}` : error.message,
		};
	}

	const {values, positionals} = parsed;
	if (values.help || positionals[0] === "help") {
		return {run: "help"};
	}

	if (values.version) {
		return {run: "version"};
	}

	if (positionals.length > 1) {
		return {run: "error", message: "one email file at a time"};
	}

	if (values.demo) {
		return positionals.length
			? {run: "error", message: "--demo takes no file"}
			: {run: "demo"};
	}

	const [first] = positionals;
	if (first === undefined) {
		return {run: "mail"};
	}

	// riposte reads a file named setup in the current folder instead.
	return first === "setup" ? {run: "setup"} : {run: "file", path: first};
}

/** A path with the home folder written as ~, as the help shows it. */
function shortPath(path: string, home: string): string {
	return path === home || path.startsWith(home + sep)
		? `~${path.slice(home.length)}`
		: path;
}

export function helpFromEnv(
	version: string,
	env: Record<string, string | undefined>,
	platform: string = process.platform,
): string {
	const home = homedir();
	const state = shortPath(
		join(directory("state", env, platform), "riposte.db"),
		home,
	);
	const cache = shortPath(directory("cache", env, platform), home);
	const width = Math.max(state.length, cache.length) + 2;
	return `riposte ${version}: email in the terminal

Usage:
  riposte               Open your mail, or add an account
  riposte setup         Add a Gmail or iCloud account
  riposte <file.eml>    Read one email
  riposte --demo        Try it on a sample mailbox, offline

Options:
  -h, --help            Show this help
  -v, --version         Show the version

In riposte, ? shows every key and : opens the command line.

Files:
  ${state.padEnd(width)}Accounts and settings
  ${cache.padEnd(width)}Mail kept offline, and errors.log

https://github.com/bikeshaving/riposte
`;
}
