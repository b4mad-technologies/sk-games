import { describe, expect, it, vi } from "vitest";

import worker, { assetRequest } from "./worker";

describe("play asset worker", () => {
	it("serves the SPA and static assets at their real root paths", () => {
		expect(assetRequest(new Request("https://play.spellkave.com/?world=demo1"))?.url).toBe(
			"https://play.spellkave.com/?world=demo1",
		);
		expect(assetRequest(new Request("https://play.spellkave.com/assets/app.js"))?.url).toBe(
			"https://play.spellkave.com/assets/app.js",
		);
	});

	it("refuses non-GET/HEAD asset requests", () => {
		expect(assetRequest(new Request("https://play.spellkave.com/", { method: "POST" }))).toBeNull();
	});

	it("never answers an unproxied api path with the SPA shell", () => {
		// The fallback is what made the original failure unreadable: a JSON caller
		// received an HTML page with status 200. An unknown /api/ path must
		// 404 instead, so the defect is visible where it happens.
		expect(
			assetRequest(new Request("https://play.spellkave.com/api/v1/worlds/w/members")),
		).toBeNull();
		expect(assetRequest(new Request("https://play.spellkave.com/api"))).toBeNull();
		// Ordinary app paths still resolve.
		expect(assetRequest(new Request("https://play.spellkave.com/assets/x.js"))?.url).toBe(
			"https://play.spellkave.com/assets/x.js",
		);
	});

	it("is no longer special: /app/... is just an ordinary asset path", () => {
		// ADR-0136 D-2: no /app alias or redirect is kept after the cutover.
		expect(assetRequest(new Request("https://play.spellkave.com/app/"))?.url).toBe(
			"https://play.spellkave.com/app/",
		);
	});
});

describe("worker fetch handler (ADR-0136)", () => {
	it("serves GET / as the SPA from the asset binding", async () => {
		const assetsFetch = vi.fn(async (_request: Request) => new Response("<html>play</html>"));
		const response = await worker.fetch(new Request("https://play.spellkave.com/"), {
			ASSETS: { fetch: assetsFetch },
		});
		expect(response.status).toBe(200);
		expect(assetsFetch).toHaveBeenCalledTimes(1);
		expect(assetsFetch.mock.calls[0]?.[0]?.url).toBe("https://play.spellkave.com/");
	});

	it.each(["/api/v1/account", "/api/v1/worlds/demo/seats"])("returns 404 for %s without forwarding", async (path) => {
		const assets = vi.fn();
		const upstream = vi.fn();
		vi.stubGlobal("fetch", upstream);
		try {
			const response = await worker.fetch(new Request("https://play.example" + path), {
				ASSETS: { fetch: assets },
			});
			expect(response.status).toBe(404);
			expect(assets).not.toHaveBeenCalled();
			expect(upstream).not.toHaveBeenCalled();
		} finally {
			vi.unstubAllGlobals();
		}
	});
});
