interface Env {
	ASSETS: { fetch(request: Request): Promise<Response> };
}

const API_PREFIX = "/api";

export function assetRequest(request: Request): Request | null {
	const url = new URL(request.url);
	if (request.method !== "GET" && request.method !== "HEAD") return null;
	// An unproxied API path must never fall through to the SPA shell: answering
	// 200 text/html to a JSON caller is what made the failure unreadable before.
	if (url.pathname.startsWith(`${API_PREFIX}/`) || url.pathname === API_PREFIX) return null;
	return new Request(url, { method: request.method, headers: request.headers });
}

export default {
	async fetch(request: Request, env: Env): Promise<Response> {
		const rewritten = assetRequest(request);
		if (rewritten === null) return new Response(null, { status: 404 });
		return env.ASSETS.fetch(rewritten);
	},
};
