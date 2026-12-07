/**
 * Bounded request-body reading for the relay.
 *
 * `Content-Length` is only a hint: a chunked request has none, and a client
 * can send more than it declares. The body is therefore streamed and the
 * read is abandoned as soon as more than `maxBytes` bytes (not characters)
 * have arrived, so an oversized request never sits in memory in full.
 */

export class BodyTooLargeError extends Error {
}

export class InvalidJsonError extends Error {
}

export async function readBodyText(request: Request, maxBytes: number): Promise<string> {
    const declared = Number(request.headers.get("content-length") ?? "");
    if (Number.isFinite(declared) && declared > maxBytes) throw new BodyTooLargeError();
    if (!request.body) return "";

    const reader = request.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
        const {done, value} = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) {
            await reader.cancel().catch(() => undefined);
            throw new BodyTooLargeError();
        }
        chunks.push(value);
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
    }
    return new TextDecoder().decode(bytes);
}

export async function readJsonBody(request: Request, maxBytes: number): Promise<unknown> {
    const text = await readBodyText(request, maxBytes);
    try {
        return JSON.parse(text);
    } catch {
        throw new InvalidJsonError();
    }
}
