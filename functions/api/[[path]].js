export async function onRequest({ request, env }) {
    let backend;
    try {
        backend = new URL(env.BACKEND_URL);
    } catch {
        console.error('Pages API proxy requires BACKEND_URL to be an absolute URL.');
        return new Response('The account service is not configured.', { status: 500 });
    }

    if (
        backend.protocol !== 'https:' ||
        backend.username ||
        backend.password ||
        backend.pathname !== '/' ||
        backend.search ||
        backend.hash
    ) {
        console.error('Pages API proxy BACKEND_URL must be an HTTPS origin without a path.');
        return new Response('The account service is not configured.', { status: 500 });
    }

    const origin = request.headers.get('Origin');
    if (origin) {
        try {
            if (new URL(origin).origin !== new URL(request.url).origin) {
                return new Response('Cross-origin account requests are not allowed.', {
                    status: 403,
                });
            }
        } catch {
            return new Response('Invalid request origin.', { status: 403 });
        }
    }

    const target = new URL(request.url);
    target.protocol = backend.protocol;
    target.host = backend.host;

    try {
        const forwarded = new Request(target, request);
        forwarded.headers.set('Origin', backend.origin);
        forwarded.headers.delete('host');
        return await fetch(forwarded, { redirect: 'manual' });
    } catch (error) {
        console.error('Pages API proxy request failed:', error);
        return new Response('The account service is unavailable.', { status: 502 });
    }
}
