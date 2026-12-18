const assert = require("node:assert/strict");
const {
    enablePersistentImageCache,
    persistentImageResponseHeaders,
} = require("./image-cache");

const noStoreHeaders = {
    "Cache-Control": ["no-store"],
    Expires: ["0"],
    ETag: ['"image-v1"'],
};

assert.deepEqual(
    persistentImageResponseHeaders({
        resourceType: "image",
        statusCode: 200,
        url: "https://cdn.example.com/photo.jpg",
        responseHeaders: noStoreHeaders,
    }),
    {
        ETag: ['"image-v1"'],
        "Cache-Control": ["private, max-age=604800"],
    },
);

for (const details of [
    {
        resourceType: "xhr",
        statusCode: 200,
        url: "https://api.example.com/data",
        responseHeaders: noStoreHeaders,
    },
    {
        resourceType: "image",
        statusCode: 404,
        url: "https://cdn.example.com/missing.jpg",
        responseHeaders: noStoreHeaders,
    },
]) {
    assert.equal(persistentImageResponseHeaders(details), noStoreHeaders);
}

let listener;
enablePersistentImageCache({
    webRequest: {
        onHeadersReceived: (handler) => {
            listener = handler;
        },
    },
});
let result;
listener(
    {
        resourceType: "image",
        statusCode: 200,
        url: "https://cdn.example.com/photo.jpg",
        responseHeaders: noStoreHeaders,
    },
    (response) => {
        result = response;
    },
);
assert.equal(result.responseHeaders["Cache-Control"][0], "private, max-age=604800");

console.log("image-cache self-check: OK");
