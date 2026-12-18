const IMAGE_CACHE_CONTROL = "private, max-age=604800";

function persistentImageResponseHeaders(details) {
    const responseHeaders = details.responseHeaders || {};
    if (
        details.resourceType !== "image" ||
        details.statusCode < 200 ||
        details.statusCode >= 300 ||
        !/^https?:/i.test(details.url)
    ) {
        return responseHeaders;
    }

    const cachedHeaders = { ...responseHeaders };
    for (const name of Object.keys(cachedHeaders)) {
        if (["cache-control", "expires", "pragma"].includes(name.toLowerCase())) {
            delete cachedHeaders[name];
        }
    }
    cachedHeaders["Cache-Control"] = [IMAGE_CACHE_CONTROL];
    return cachedHeaders;
}

function enablePersistentImageCache(session) {
    session.webRequest.onHeadersReceived((details, callback) => {
        callback({
            responseHeaders: persistentImageResponseHeaders(details),
        });
    });
}

module.exports = { enablePersistentImageCache, persistentImageResponseHeaders };
