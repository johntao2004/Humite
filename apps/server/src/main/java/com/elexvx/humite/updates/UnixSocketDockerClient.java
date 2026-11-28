package com.elexvx.humite.updates;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.net.StandardProtocolFamily;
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

/**
 * Clean-room HTTP/1.1 client over a Unix domain socket for Docker Engine API calls.
 */
final class UnixSocketDockerClient {
    private static final int DEFAULT_MAX_BODY_BYTES = 16 * 1024 * 1024;
    private static final int BUFFER_SIZE = 8192;

    record DockerHttpResponse(int statusCode, Map<String, String> headers, byte[] body) {
        String bodyText() {
            return new String(body, StandardCharsets.UTF_8);
        }
    }

    DockerHttpResponse get(Path socketPath, String pathAndQuery, Duration timeout) throws IOException {
        return request(socketPath, "GET", pathAndQuery, null, timeout, DEFAULT_MAX_BODY_BYTES);
    }

    DockerHttpResponse post(Path socketPath, String pathAndQuery, String jsonBody, Duration timeout) throws IOException {
        return request(socketPath, "POST", pathAndQuery, jsonBody, timeout, DEFAULT_MAX_BODY_BYTES);
    }

    DockerHttpResponse delete(Path socketPath, String pathAndQuery, Duration timeout) throws IOException {
        return request(socketPath, "DELETE", pathAndQuery, null, timeout, DEFAULT_MAX_BODY_BYTES);
    }

    DockerHttpResponse request(
            Path socketPath,
            String method,
            String pathAndQuery,
            String jsonBody,
            Duration timeout,
            int maxBodyBytes) throws IOException {
        if (maxBodyBytes < 0) {
            throw new IllegalArgumentException("maxBodyBytes must not be negative");
        }
        long deadlineNanos = System.nanoTime() + Math.max(1L, timeout.toMillis()) * 1_000_000L;
        byte[] payloadBytes = jsonBody == null ? null : jsonBody.getBytes(StandardCharsets.UTF_8);

        StringBuilder requestHead = new StringBuilder();
        requestHead.append(method).append(' ').append(pathAndQuery).append(" HTTP/1.1\r\n");
        requestHead.append("Host: localhost\r\n");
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

        try (SocketChannel channel = SocketChannel.open(StandardProtocolFamily.UNIX);
             Selector selector = Selector.open()) {
            channel.configureBlocking(false);
            SelectionKey key = channel.register(selector, 0);
            if (!channel.connect(UnixDomainSocketAddress.of(socketPath))) {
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

            int maxRawBytes = maxBodyBytes > Integer.MAX_VALUE - 65536
                    ? Integer.MAX_VALUE
                    : maxBodyBytes + 65536;
            byte[] rawResponse = readAllWithDeadline(channel, selector, key, deadlineNanos, maxRawBytes);
            return parseHttpResponse(rawResponse, maxBodyBytes);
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

    static DockerHttpResponse parseHttpResponse(byte[] raw, int maxBodyBytes) throws IOException {
        int headerEnd = indexOfHeaderEnd(raw);
        if (headerEnd < 0) {
            throw new IOException("Malformed HTTP response from Docker socket");
        }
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

        int bodyStart = headerEnd + 4;
        byte[] rawBody = Arrays.copyOfRange(raw, bodyStart, raw.length);
        byte[] decodedBody;
        String transferEncoding = headers.getOrDefault("transfer-encoding", "").toLowerCase(Locale.ROOT);
        if (transferEncoding.contains("chunked")) {
            decodedBody = decodeChunkedBody(rawBody, maxBodyBytes);
        } else {
            String contentLengthHeader = headers.get("content-length");
            if (contentLengthHeader != null) {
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
        return new DockerHttpResponse(statusCode, Map.copyOf(headers), decodedBody);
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
            int semi = sizeLine.indexOf(';');
            if (semi >= 0) {
                sizeLine = sizeLine.substring(0, semi);
            }
            String trimmedSize = sizeLine.strip();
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
