
const CACHE_NAME = "midiman-offline-v1";

const PAGE_URL = new URL("./index.html", self.registration.scope).href;

/* INSTALL: SAVE THE WEBSITE AND ITS LOCAL ASSETS */

self.addEventListener("install", event => {
    event.waitUntil((async () => {

        const cache = await caches.open(CACHE_NAME);

        // Save the main website first.
        const pageResponse = await fetch(PAGE_URL);

        if (!pageResponse.ok) {
            throw new Error("Could not download MIDIMAN.");
        }

        await cache.put(PAGE_URL, pageResponse.clone());

        // Find all locally referenced images, videos, audio and files.
        const html = await pageResponse.text();

        const matches = html.matchAll(
            /(?:src|href|poster)\s*=\s*["']([^"']+)["']/gi
        );

        const assets = new Set();

        for (const match of matches) {
            try {
                const url = new URL(match[1], PAGE_URL);

                if (
                    url.origin === self.location.origin &&
                    !url.pathname.endsWith("/service-worker.js")
                ) {
                    assets.add(url.href);
                }
            } catch (error) {
                console.log("Skipped asset:", match[1]);
            }
        }

        // Download assets individually.
        // A missing file will not stop the entire installation.
        for (const asset of assets) {
            try {
                const response = await fetch(asset);

                if (response.ok && response.type === "basic") {
                    await cache.put(asset, response);
                    console.log("Saved offline:", asset);
                }
            } catch (error) {
                console.log("Could not cache:", asset);
            }
        }

        await self.skipWaiting();

    })());
});


/* ACTIVATE: REMOVE OLD CACHE VERSIONS */

self.addEventListener("activate", event => {
    event.waitUntil((async () => {

        const keys = await caches.keys();

        await Promise.all(
            keys
                .filter(key => key.startsWith("midiman-offline-"))
                .filter(key => key !== CACHE_NAME)
                .map(key => caches.delete(key))
        );

        await self.clients.claim();

    })());
});


/* SUPPORT VIDEO AND AUDIO RANGE REQUESTS */

async function cachedResponse(request, cached) {

    const range = request.headers.get("Range");

    if (!range) {
        return cached;
    }

    if (cached.status !== 200) {
        return cached;
    }

    const match = range.match(/^bytes=(\d*)-(\d*)$/);

    if (!match) {
        return cached;
    }

    const buffer = await cached.arrayBuffer();

    const total = buffer.byteLength;

    let start = match[1] ? Number(match[1]) : 0;
    let end = match[2] ? Number(match[2]) : total - 1;

    if (!match[1]) {
        start = Math.max(0, total - Number(match[2]));
        end = total - 1;
    }

    end = Math.min(end, total - 1);

    if (start > end || start >= total) {
        return new Response(null, {
            status: 416,
            headers: {
                "Content-Range": `bytes */${total}`
            }
        });
    }

    const headers = new Headers(cached.headers);

    headers.set("Content-Range", `bytes ${start}-${end}/${total}`);
    headers.set("Accept-Ranges", "bytes");
    headers.set("Content-Length", String(end - start + 1));

    return new Response(
        buffer.slice(start, end + 1),
        {
            status: 206,
            statusText: "Partial Content",
            headers
        }
    );
}


/* FETCH: USE SAVED FILES WHEN POSSIBLE */

self.addEventListener("fetch", event => {

    const request = event.request;

    if (request.method !== "GET") return;

    const url = new URL(request.url);

    if (url.origin !== self.location.origin) return;

    event.respondWith((async () => {

        const cache = await caches.open(CACHE_NAME);

        // Website navigation: try internet, then use saved website.
        if (request.mode === "navigate") {

            try {
                const response = await fetch(request);

                if (response.ok) {
                    await cache.put(PAGE_URL, response.clone());
                }

                return response;

            } catch (error) {

                return await cache.match(PAGE_URL) ||
                    new Response("MIDIMAN is unavailable offline.", {
                        status: 503,
                        headers: {
                            "Content-Type": "text/plain"
                        }
                    });
            }
        }

        // Other files: use the saved copy first.
        const cached = await cache.match(request);

        if (cached) {
            return cachedResponse(request, cached);
        }

        // If the file was not saved, try the internet.
        try {
            const response = await fetch(request);

            if (response.ok && response.type === "basic") {
                await cache.put(request, response.clone());
            }

            return response;

        } catch (error) {

            return new Response("This file is not available offline.", {
                status: 503
            });
        }

    })());

});
