import { OperationError, type OperationHost } from "@spellkave/tool-contracts/operation";

/**
 * The host ports the SDK's tool operations run against, as a browser page can
 * honestly supply them: a clock, timers and `fetch`. A page has no filesystem
 * and no processes, so reads find nothing and every other use fails loudly.
 */
export function createBrowserOperationHost(): OperationHost {
	const noFilesystem = (): never => {
		throw new OperationError("filesystem", "A browser page has no filesystem.");
	};
	const noProcesses = (): never => {
		throw new OperationError("process", "A browser page cannot run processes.");
	};
	return {
		cwd: "/",
		env: {},
		readFile: () => null,
		exists: () => false,
		writeFile: noFilesystem,
		rename: noFilesystem,
		remove: noFilesystem,
		mkdir: noFilesystem,
		now: () => Date.now(),
		sleep: (ms, signal) =>
			new Promise((resolve, reject) => {
				const aborted = () =>
					new OperationError("aborted", "Sleep aborted.", { cause: signal.reason });
				if (signal.aborted) {
					reject(aborted());
					return;
				}
				const onAbort = () => {
					clearTimeout(timer);
					reject(aborted());
				};
				const timer = setTimeout(() => {
					signal.removeEventListener("abort", onAbort);
					resolve();
				}, ms);
				signal.addEventListener("abort", onAbort, { once: true });
			}),
		run: async () => noProcesses(),
		spawnDetached: async () => noProcesses(),
		kill: noProcesses,
		async http(url, options) {
			const response = await fetch(url, {
				method: options.method,
				headers: options.headers,
				body: options.body,
				redirect: "manual",
				signal: AbortSignal.any([options.signal, AbortSignal.timeout(options.timeoutMs)]),
			});
			return { status: response.status, body: await response.text() };
		},
	};
}
