// Lambda code of the emulated API (feature 018). Returns the request context that API Gateway
// built for the call, so that the local proxy can pass it on to our Go API. The marker header
// tells the proxy that the gateway let the call through.
export const handler = async (event) => ({
  statusCode: 200,
  headers: { "content-type": "application/json", "x-local-context": "1" },
  body: JSON.stringify(event.requestContext ?? {}),
});
