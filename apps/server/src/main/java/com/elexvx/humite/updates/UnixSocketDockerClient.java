package com.elexvx.humite.updates;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.StandardProtocolFamily;
import java.net.URI;
import java.net.UnixDomainSocketAddress;
import java.nio.ByteBuffer;
import java.nio.channels.SelectionKey;
import java.nio.channels.Selector;
import java.nio.channels.SocketChannel;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.time.Duration;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.function.Consumer;

/**
 * Clean-room HTTP/1.1 client supporting Docker Engine Unix domain sockets and TCP/HTTP socket proxies.
 */
final class UnixSocketDockerClient {
    private static final int DEFAULT_MAX_BODY_BYTES = 16 * 1024 * 1024;
    private static final int DEFAULT_MAX_STREAM_BYTES = 64 * 1024 * 1024;
    private static final int MAX_HEADER_BYTES = 64 * 1024;
    private static final int MAX_STREAM_TAIL_BYTES = 64 * 1024;
    private static final int BUFFER_SIZE = 8192;
    private static final int DEFAULT_PROXY_PORT = 2375;

    record DockerHttpResponse(int statusCode, Map<String, String> headers, byte[] body) {
        String bodyText() {
            return new String(body, StandardCharsets.UTF_8);
        }
    }

    static boolean isRemoteEndpoint(String endpoint) {
        if (endpoint == null) {
            return false;
        }
        String lower = endpoint.strip().toLowerCase(Locale.ROOT);
        return lower.startsWith("http://") || lower.startsWith("tcp://");
    }

    static URI parseRemoteEndpoint(String endpoint) throws IOException {
        if (!isRemoteEndpoint(endpoint)) {
            throw new IOException("Not a remote Docker HTTP/TCP endpoint");
        }
        String trimmed = endpoint.strip();
        String normalized = trimmed.toLowerCase(Locale.ROOT).startsWith("tcp://")
                ? "http://" + trimmed.substring("tcp://".length())
                : trimmed;
        URI uri;
        try {
            uri = URI.create(normalized);
        } catch (IllegalArgumentException ex) {
            throw new IOException("Invalid Docker proxy endpoint URI", ex);
        }
        if (!"http".equalsIgnoreCase(uri.getScheme())
                || uri.getHost() == null || uri.getHost().isBlank()
                || uri.getUserInfo() != null
                || uri.getQuery() != null
                || uri.getFragment() != null) {
            throw new IOException("Unsupported Docker proxy endpoint URI: " + trimmed);
        }
        String path = uri.getRawPath();
        if (path != null && !path.isEmpty() && !"/".equals(path)) {
            throw new IOException("Docker proxy endpoint URI must not contain a non-root path");
        }
        int port = uri.getPort() > 0 ? uri.getPort() : DEFAULT_PROXY_PORT;
        return URI.create("http://" + uri.getHost() + ":" + port);
    }

    DockerHttpResponse get(Path socketPath, String pathAndQuery, Duration timeout) throws IOException {
        return get(socketPath.toString(), pathAndQuery, timeout);
    }

    DockerHttpResponse get(String endpoint, String pathAndQuery, Duration timeout) throws IOException {
        return request(endpoint, "GET", pathAndQuery, null, timeout, DEFAULT_MAX_BODY_BYTES, null);
    }

    DockerHttpResponse post(Path socketPath, String pathAndQuery, String jsonBody, Duration timeout) throws IOException {
        return post(socketPath.toString(), pathAndQuery, jsonBody, timeout);
    }

    DockerHttpResponse post(String endpoint, String pathAndQuery, String jsonBody, Duration timeout)
            throws IOException {
        return request(endpoint, "POST", pathAndQuery, jsonBody, timeout, DEFAULT_MAX_BODY_BYTES, null);
    }

    DockerHttpResponse postStreaming(
            String endpoint,
            String pathAndQuery,
            String jsonBody,
            Duration timeout,
            Consumer<String> lineConsumer) throws IOException {
        return request(endpoint, "POST", pathAndQuery, jsonBody, timeout, DEFAULT_MAX_STREAM_BYTES, lineConsumer);
    }

    DockerHttpResponse delete(Path socketPath, String pathAndQuery, Duration timeout) throws IOException {
        return delete(socketPath.toString(), pathAndQuery, timeout);
    }

    DockerHttpResponse delete(String endpoint, String pathAndQuery, Duration timeout) throws IOException {
        return request(endpoint, "DELETE", pathAndQuery, null, timeout, DEFAULT_MAX_BODY_BYTES, null);
    }

    DockerHttpResponse request(
            Path socketPath,
            String method,
            String pathAndQuery,
            String jsonBody,
            Duration timeout,
            int maxBodyBytes) throws IOException {
        return request(socketPath.toString(), method, pathAndQuery, jsonBody, timeout, maxBodyBytes, null);
    }

    DockerHttpResponse request(
            String endpoint,
            String method,
            String pathAndQuery,
            String jsonBody,
            Duration timeout,
            int maxBodyBytes,
            Consumer<String> lineConsumer) throws IOException {
        if (maxBodyBytes < 0) {
            throw new IllegalArgumentException("maxBodyBytes must not be negative");
        }
        long deadlineNanos = System.nanoTime() + Math.max(1L, timeout.toMillis()) * 1_000_000L;
        byte[] payloadBytes = jsonBody == null ? null : jsonBody.getBytes(StandardCharsets.UTF_8);

        boolean remote = isRemoteEndpoint(endpoint);
        URI remoteUri = remote ? parseRemoteEndpoint(endpoint) : null;
        String hostHeader = remote
                ? remoteUri.getHost() + ":" + remoteUri.getPort()
                : "localhost";

        StringBuilder requestHead = new StringBuilder();
        requestHead.append(method).append(' ').append(pathAndQuery).append(" HTTP/1.1\r\n");
        requestHead.append("Host: ").append(hostHeader).append("\r\n");
        requestHead.append("Connection: close\r\n");
        if (payloadBytes != null) {
            requestHead.append("Content-Type: application/json\r\n");
            requestHead.append("Content-Length: ").append(payloadBytes.length).append("\r\n");
        }
        requestHead.append("\r\n");

        byte[] headBytes = requestHead.toString().getBytes(StandardCharsets.US_ASCII);
        byte[] fullRequest;
        if (payloadBytes == null) {
            fullRequest = headBytes;
        } else {
            fullRequest = new byte[headBytes.length + payloadBytes.length];
            System.arraycopy(headBytes, 0, fullRequest, 0, headBytes.length);
            System.arraycopy(payloadBytes, 0, fullRequest, headBytes.length, payloadBytes.length);
        }

        try (SocketChannel channel = remote
                ? SocketChannel.open()
                : SocketChannel.open(StandardProtocolFamily.UNIX);
             Selector selector = Selector.open()) {
            channel.configureBlocking(false);
            SelectionKey key = channel.register(selector, 0);
            boolean connected = remote
                    ? channel.connect(new InetSocketAddress(remoteUri.getHost(), remoteUri.getPort()))
                    : channel.connect(UnixDomainSocketAddress.of(Path.of(endpoint)));
            if (!connected) {
                key.interestOps(SelectionKey.OP_CONNECT);
                awaitReady(selector, key, deadlineNanos, "Timed out connecting to Docker socket");
                channel.finishConnect();
            }

            ByteBuffer writeBuf = ByteBuffer.wrap(fullRequest);
            while (writeBuf.hasRemaining()) {
                int written = channel.write(writeBuf);
                if (written == 0) {
                    key.interestOps(SelectionKey.OP_WRITE);
                    awaitReady(selector, key, deadlineNanos, "Timed out writing to Docker socket");
                }
            }

            if (lineConsumer != null) {
                return readStreamingHttpResponse(channel, selector, key, deadlineNanos, maxBodyBytes, lineConsumer);
            }
            int maxRawBytes = maxBodyBytes > Integer.MAX_VALUE - MAX_HEADER_BYTES
                    ? Integer.MAX_VALUE
                    : maxBodyBytes + MAX_HEADER_BYTES;
            byte[] rawResponse = readAllWithDeadline(channel, selector, key, deadlineNanos, maxRawBytes);
            return parseHttpResponse(rawResponse, maxBodyBytes);
        }
    }

    private static DockerHttpResponse readStreamingHttpResponse(
            SocketChannel channel,
            Selector selector,
            SelectionKey key,
            long deadlineNanos,
            int maxBodyBytes,
            Consumer<String> lineConsumer) throws IOException {
        ByteArrayOutputStream headerAcc = new ByteArrayOutputStream();
        ByteBuffer readBuf = ByteBuffer.allocate(BUFFER_SIZE);
        int headerEnd = -1;
        while (headerEnd < 0) {
            readBuf.clear();
            int read = channel.read(readBuf);
            if (read > 0) {
                if (headerAcc.size() + read > MAX_HEADER_BYTES + BUFFER_SIZE) {
                    throw new IOException("Docker response headers exceeded limit");
                }
                headerAcc.write(readBuf.array(), 0, read);
                headerEnd = indexOfHeaderEnd(headerAcc.toByteArray());
                continue;
            }
            if (read == -1) {
                break;
            }
            key.interestOps(SelectionKey.OP_READ);
            awaitReady(selector, key, deadlineNanos, "Timed out reading from Docker socket");
        }
        if (headerEnd < 0) {
            throw new IOException("Malformed HTTP response from Docker socket");
        }

        byte[] initialBytes = headerAcc.toByteArray();
        ParsedHttpHead head = parseHttpHead(initialBytes, headerEnd);
        int bodyOffset = headerEnd + 4;
        String transferEncoding = head.headers().getOrDefault("transfer-encoding", "").toLowerCase(Locale.ROOT);
        boolean isChunked = transferEncoding.contains("chunked");
        long expectedContentLength = isChunked ? -1L : parseExpectedContentLength(head.headers(), maxBodyBytes);

        StreamingBodyAccumulator accumulator = new StreamingBodyAccumulator(
                isChunked, expectedContentLength, maxBodyBytes, lineConsumer);
        if (initialBytes.length > bodyOffset) {
            accumulator.acceptBytes(initialBytes, bodyOffset, initialBytes.length - bodyOffset);
        }

        while (!accumulator.isFinished()) {
            readBuf.clear();
            int read = channel.read(readBuf);
            if (read > 0) {
                accumulator.acceptBytes(readBuf.array(), 0, read);
                continue;
            }
            if (read == -1) {
                accumulator.onEof();
                break;
            }
            key.interestOps(SelectionKey.OP_READ);
            awaitReady(selector, key, deadlineNanos, "Timed out reading from Docker socket");
        }
        return new DockerHttpResponse(head.statusCode(), head.headers(), accumulator.tailBytes());
    }

    private static final class StreamingBodyAccumulator {
        private enum ChunkState {
            READ_SIZE,
            READ_DATA,
            READ_DATA_CRLF,
            READ_TRAILERS,
            DONE
        }

        private final boolean chunked;
        private final long expectedLength;
        private final int maxBodyBytes;
        private final Consumer<String> lineConsumer;
        private final ByteArrayOutputStream lineBuf = new ByteArrayOutputStream();
        private final ByteArrayOutputStream tailBuf = new ByteArrayOutputStream();
        private final ByteArrayOutputStream controlBuf = new ByteArrayOutputStream();

        private long decodedCount;
        private boolean finished;
        private ChunkState chunkState = ChunkState.READ_SIZE;
        private int remainingChunkBytes;

        private StreamingBodyAccumulator(
                boolean chunked,
                long expectedLength,
                int maxBodyBytes,
                Consumer<String> lineConsumer) {
            this.chunked = chunked;
            this.expectedLength = expectedLength;
            this.maxBodyBytes = maxBodyBytes;
            this.lineConsumer = lineConsumer;
        }

        boolean isFinished() {
            return finished;
        }

        void acceptBytes(byte[] src, int offset, int len) throws IOException {
            if (!chunked) {
                int toConsume = len;
                if (expectedLength >= 0 && decodedCount + toConsume > expectedLength) {
                    toConsume = (int) Math.max(0L, expectedLength - decodedCount);
                }
                emitDecoded(src, offset, toConsume);
                if (expectedLength >= 0 && decodedCount >= expectedLength) {
                    finished = true;
                    flushPartialLine();
                }
                return;
            }
            int i = offset;
            int end = offset + len;
            while (i < end && !finished) {
                switch (chunkState) {
                    case READ_SIZE -> {
                        byte b = src[i++];
                        controlBuf.write(b);
                        byte[] ctrl = controlBuf.toByteArray();
                        if (ctrl.length >= 2 && ctrl[ctrl.length - 2] == '\r' && ctrl[ctrl.length - 1] == '\n') {
                            String sizeLine = new String(ctrl, 0, ctrl.length - 2, StandardCharsets.US_ASCII);
                            controlBuf.reset();
                            remainingChunkBytes = parseChunkLength(sizeLine);
                            if (remainingChunkBytes == 0) {
                                chunkState = ChunkState.READ_TRAILERS;
                            } else {
                                chunkState = ChunkState.READ_DATA;
                            }
                        } else if (ctrl.length > 1024) {
                            throw new IOException("Chunk header line exceeded limit in Docker response");
                        }
                    }
                    case READ_DATA -> {
                        int avail = Math.min(remainingChunkBytes, end - i);
                        emitDecoded(src, i, avail);
                        i += avail;
                        remainingChunkBytes -= avail;
                        if (remainingChunkBytes == 0) {
                            chunkState = ChunkState.READ_DATA_CRLF;
                        }
                    }
                    case READ_DATA_CRLF -> {
                        byte b = src[i++];
                        controlBuf.write(b);
                        byte[] crlf = controlBuf.toByteArray();
                        if (crlf.length == 2) {
                            if (crlf[0] != '\r' || crlf[1] != '\n') {
                                throw new IOException("Missing CRLF after chunk payload in Docker response");
                            }
                            controlBuf.reset();
                            chunkState = ChunkState.READ_SIZE;
                        }
                    }
                    case READ_TRAILERS -> {
                        byte b = src[i++];
                        controlBuf.write(b);
                        byte[] tr = controlBuf.toByteArray();
                        if (tr.length == 2 && tr[0] == '\r' && tr[1] == '\n') {
                            controlBuf.reset();
                            chunkState = ChunkState.DONE;
                            finished = true;
                            flushPartialLine();
                        } else if (tr.length >= 4 && tr[tr.length - 4] == '\r' && tr[tr.length - 3] == '\n'
                                && tr[tr.length - 2] == '\r' && tr[tr.length - 1] == '\n') {
                            controlBuf.reset();
                            chunkState = ChunkState.DONE;
                            finished = true;
                            flushPartialLine();
                        } else if (tr.length > MAX_HEADER_BYTES) {
                            throw new IOException("Chunk trailers exceeded limit in Docker response");
                        }
                    }
                    case DONE -> {
                        finished = true;
                        return;
                    }
                }
            }
        }

        void onEof() throws IOException {
            if (chunked && chunkState != ChunkState.DONE) {
                throw new IOException("Truncated chunked Docker response: missing terminating zero chunk");
            }
            if (!chunked && expectedLength >= 0 && decodedCount < expectedLength) {
                throw new IOException(
                        "Truncated Docker response body: expected " + expectedLength + " bytes, got " + decodedCount);
            }
            flushPartialLine();
        }

        private void emitDecoded(byte[] src, int offset, int len) throws IOException {
            if (len <= 0) {
                return;
            }
            if (len > maxBodyBytes - decodedCount) {
                throw new IOException("Docker response body exceeded limit");
            }
            decodedCount += len;
            for (int k = 0; k < len; k++) {
                byte b = src[offset + k];
                if (tailBuf.size() < MAX_STREAM_TAIL_BYTES) {
                    tailBuf.write(b);
                } else {
                    byte[] existing = tailBuf.toByteArray();
                    tailBuf.reset();
                    tailBuf.write(existing, existing.length / 2, existing.length - existing.length / 2);
                    tailBuf.write(b);
                }
                if (b == '\n') {
                    String line = lineBuf.toString(StandardCharsets.UTF_8);
                    lineBuf.reset();
                    lineConsumer.accept(line);
                } else if (b != '\r') {
                    if (lineBuf.size() < MAX_HEADER_BYTES) {
                        lineBuf.write(b);
                    }
                }
            }
        }

        private void flushPartialLine() {
            if (lineBuf.size() > 0) {
                String line = lineBuf.toString(StandardCharsets.UTF_8);
                lineBuf.reset();
                lineConsumer.accept(line);
            }
        }

        byte[] tailBytes() {
            return tailBuf.toByteArray();
        }
    }

    private static byte[] readAllWithDeadline(
            SocketChannel channel,
            Selector selector,
            SelectionKey key,
            long deadlineNanos,
            int maxBytes) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        ByteBuffer readBuf = ByteBuffer.allocate(BUFFER_SIZE);
        while (true) {
            readBuf.clear();
            int read = channel.read(readBuf);
            if (read > 0) {
                if (read > maxBytes - out.size()) {
                    throw new IOException("Docker response exceeded maximum allowed size");
                }
                out.write(readBuf.array(), 0, read);
                continue;
            }
            if (read == -1) {
                break;
            }
            key.interestOps(SelectionKey.OP_READ);
            awaitReady(selector, key, deadlineNanos, "Timed out reading from Docker socket");
        }
        return out.toByteArray();
    }

    private static void awaitReady(
            Selector selector,
            SelectionKey key,
            long deadlineNanos,
            String timeoutMessage) throws IOException {
        while (true) {
            long remainingNanos = deadlineNanos - System.nanoTime();
            if (remainingNanos <= 0L) {
                throw new IOException(timeoutMessage);
            }
            long waitMs = Math.max(1L, (remainingNanos + 999_999L) / 1_000_000L);
            int ready = selector.select(waitMs);
            selector.selectedKeys().clear();
            if (!key.isValid()) {
                throw new IOException(timeoutMessage);
            }
            if (ready > 0) {
                key.interestOps(0);
                return;
            }
        }
    }

    private record ParsedHttpHead(int statusCode, Map<String, String> headers) {}

    private static ParsedHttpHead parseHttpHead(byte[] raw, int headerEnd) throws IOException {
        String headerText = new String(raw, 0, headerEnd, StandardCharsets.ISO_8859_1);
        String[] lines = headerText.split("\r\n");
        if (lines.length == 0 || !lines[0].startsWith("HTTP/")) {
            throw new IOException("Missing HTTP status line from Docker socket");
        }
        String[] statusParts = lines[0].split(" ", 3);
        if (statusParts.length < 2) {
            throw new IOException("Malformed HTTP status line: " + lines[0]);
        }
        int statusCode;
        try {
            statusCode = Integer.parseInt(statusParts[1].strip());
        } catch (NumberFormatException ex) {
            throw new IOException("Invalid HTTP status code: " + statusParts[1], ex);
        }

        Map<String, String> headers = new LinkedHashMap<>();
        for (int i = 1; i < lines.length; i++) {
            int colon = lines[i].indexOf(':');
            if (colon > 0) {
                String name = lines[i].substring(0, colon).strip().toLowerCase(Locale.ROOT);
                String value = lines[i].substring(colon + 1).strip();
                headers.put(name, value);
            }
        }
        return new ParsedHttpHead(statusCode, Map.copyOf(headers));
    }

    private static long parseExpectedContentLength(Map<String, String> headers, int maxBodyBytes) throws IOException {
        String contentLengthHeader = headers.get("content-length");
        if (contentLengthHeader == null) {
            return -1L;
        }
        String trimmedLength = contentLengthHeader.strip();
        if (trimmedLength.isEmpty() || trimmedLength.charAt(0) == '+') {
            throw new IOException("Invalid Content-Length header in Docker response: " + contentLengthHeader);
        }
        long expected;
        try {
            expected = Long.parseLong(trimmedLength);
        } catch (NumberFormatException ex) {
            throw new IOException("Invalid Content-Length header in Docker response: " + contentLengthHeader, ex);
        }
        if (expected < 0) {
            throw new IOException("Negative Content-Length header in Docker response: " + expected);
        }
        if (expected > maxBodyBytes) {
            throw new IOException("Docker response body exceeded limit");
        }
        return expected;
    }

    static DockerHttpResponse parseHttpResponse(byte[] raw, int maxBodyBytes) throws IOException {
        int headerEnd = indexOfHeaderEnd(raw);
        if (headerEnd < 0) {
            throw new IOException("Malformed HTTP response from Docker socket");
        }
        ParsedHttpHead head = parseHttpHead(raw, headerEnd);

        int bodyStart = headerEnd + 4;
        byte[] rawBody = Arrays.copyOfRange(raw, bodyStart, raw.length);
        byte[] decodedBody;
        String transferEncoding = head.headers().getOrDefault("transfer-encoding", "").toLowerCase(Locale.ROOT);
        if (transferEncoding.contains("chunked")) {
            decodedBody = decodeChunkedBody(rawBody, maxBodyBytes);
        } else {
            long expected = parseExpectedContentLength(head.headers(), maxBodyBytes);
            if (expected >= 0) {
                if (rawBody.length < expected) {
                    throw new IOException(
                            "Truncated Docker response body: expected " + expected + " bytes, got " + rawBody.length);
                }
                decodedBody = expected < rawBody.length ? Arrays.copyOf(rawBody, (int) expected) : rawBody;
            } else {
                decodedBody = rawBody;
            }
        }
        if (decodedBody.length > maxBodyBytes) {
            throw new IOException("Docker response body exceeded limit");
        }
        return new DockerHttpResponse(head.statusCode(), head.headers(), decodedBody);
    }

    private static int indexOfHeaderEnd(byte[] raw) {
        return indexOfHeaderEndFrom(raw, 0);
    }

    private static int indexOfHeaderEndFrom(byte[] raw, int start) {
        for (int i = start; i <= raw.length - 4; i++) {
            if (raw[i] == '\r' && raw[i + 1] == '\n' && raw[i + 2] == '\r' && raw[i + 3] == '\n') {
                return i;
            }
        }
        return -1;
    }

    private static int parseChunkLength(String sizeLine) throws IOException {
        int semi = sizeLine.indexOf(';');
        String hexPart = semi >= 0 ? sizeLine.substring(0, semi) : sizeLine;
        String trimmedSize = hexPart.strip();
        if (trimmedSize.isEmpty()) {
            throw new IOException("Empty chunk size in Docker response");
        }
        if (trimmedSize.charAt(0) == '+') {
            throw new IOException("Invalid chunk size in Docker response: " + sizeLine);
        }
        int chunkSize;
        try {
            chunkSize = Integer.parseInt(trimmedSize, 16);
        } catch (NumberFormatException ex) {
            throw new IOException("Invalid chunk size in Docker response: " + sizeLine, ex);
        }
        if (chunkSize < 0) {
            throw new IOException("Negative chunk size in Docker response: " + chunkSize);
        }
        return chunkSize;
    }

    static byte[] decodeChunkedBody(byte[] chunked, int maxBodyBytes) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        int pos = 0;
        boolean seenZeroChunk = false;
        while (pos < chunked.length) {
            int lineEnd = indexOfCrLf(chunked, pos);
            if (lineEnd < 0) {
                throw new IOException("Truncated chunked header in Docker response");
            }
            String sizeLine = new String(chunked, pos, lineEnd - pos, StandardCharsets.US_ASCII);
            int chunkSize = parseChunkLength(sizeLine);
            pos = lineEnd + 2;
            if (chunkSize == 0) {
                if (chunked.length - pos >= 2 && chunked[pos] == '\r' && chunked[pos + 1] == '\n') {
                    seenZeroChunk = true;
                    break;
                }
                int trailerEnd = indexOfHeaderEndFrom(chunked, pos);
                if (trailerEnd >= 0) {
                    seenZeroChunk = true;
                    break;
                }
                throw new IOException("Truncated chunked terminator in Docker response");
            }
            if (chunkSize > chunked.length - pos) {
                throw new IOException("Truncated chunk data in Docker response");
            }
            if (chunkSize > maxBodyBytes - out.size()) {
                throw new IOException("Chunked Docker response exceeded maximum allowed size");
            }
            out.write(chunked, pos, chunkSize);
            pos += chunkSize;
            if (chunked.length - pos < 2 || chunked[pos] != '\r' || chunked[pos + 1] != '\n') {
                throw new IOException("Missing CRLF after chunk payload in Docker response");
            }
            pos += 2;
        }
        if (!seenZeroChunk) {
            throw new IOException("Truncated chunked Docker response: missing terminating zero chunk");
        }
        return out.toByteArray();
    }

    private static int indexOfCrLf(byte[] data, int start) {
        for (int i = start; i <= data.length - 2; i++) {
            if (data[i] == '\r' && data[i + 1] == '\n') {
                return i;
            }
        }
        return -1;
    }
}
