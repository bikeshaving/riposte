import {homedir} from "node:os";
import {join} from "node:path";

export type Kind = "config" | "state" | "cache";

const XDG = {
	config: ["XDG_CONFIG_HOME", ".config"],
	state: ["XDG_STATE_HOME", join(".local", "state")],
	cache: ["XDG_CACHE_HOME", ".cache"],
} as const;

/**
 * Where riposte keeps a kind of file. An XDG variable wins everywhere. Without
 * one, Windows uses its AppData folders and every other system the XDG
 * defaults under the home folder.
 */
export function directory(
	kind: Kind,
	env: Record<string, string | undefined>,
	platform: string = process.platform,
): string {
	const [variable, fallback] = XDG[kind];
	if (env[variable]) {
		return join(env[variable]!, "riposte");
	}

	if (platform !== "win32") {
		return join(homedir(), fallback, "riposte");
	}

	if (kind === "config") {
		const roaming = env.APPDATA || join(homedir(), "AppData", "Roaming");
		return join(roaming, "riposte");
	}

	const local = env.LOCALAPPDATA || join(homedir(), "AppData", "Local");
	return join(local, "riposte", kind === "cache" ? "Cache" : "State");
}
