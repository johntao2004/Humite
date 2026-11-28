package com.elexvx.humite.updates;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.IOException;
import java.net.StandardProtocolFamily;
import java.net.UnixDomainSocketAddress;
import java.nio.ByteBuffer;
import java.nio.channels.ServerSocketChannel;
import java.nio.channels.SocketChannel;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.time.Duration;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class UnixSocketDockerClientTest {
    @Test
    void decodesChunkedBodyWithExtensionsAndTrailersAndRejectsMalformedResponses() throws Exception {
        byte[] chunked = ("5;ext=1\r\nhello\r\n6;foo=bar\r\n world\r\n0;last=yes\r\nX-Trailer: ok\r\n\r\n")
                .getBytes(StandardCharsets.US_ASCII);
        byte[] decoded = UnixSocketDockerClient.decodeChunkedBody(chunked, 1024);
        assertThat(new String(decoded, StandardCharsets.UTF_8)).isEqualTo("hello world");

        byte[] missingZeroChunk = "5\r\nhello\r\n".getBytes(StandardCharsets.US_ASCII);
        assertThatThrownBy(() -> UnixSocketDockerClient.decodeChunkedBody(missingZeroChunk, 1024))
                .isInstanceOf(IOException.class)
                .hasMessageContaining("missing terminating zero chunk");

        byte[] negativeLength = "HTTP/1.1 200 OK\r\nContent-Length: -5\r\n\r\n".getBytes(StandardCharsets.ISO_8859_1);
        assertThatThrownBy(() -> UnixSocketDockerClient.parseHttpResponse(negativeLength, 1024))
                .isInstanceOf(IOException.class)
                .hasMessageContaining("Negative Content-Length");

        byte[] badStatus = "NOTHTTP 200 OK\r\n\r\n".getBytes(StandardCharsets.ISO_8859_1);
        assertThatThrownBy(() -> UnixSocketDockerClient.parseHttpResponse(badStatus, 1024))
                .isInstanceOf(IOException.class)
                .hasMessageContaining("Missing HTTP status line");

        byte[] missingHeaderEnd = "HTTP/1.1 200 OK\r\nContent-Length: 0".getBytes(StandardCharsets.ISO_8859_1);
        assertThatThrownBy(() -> UnixSocketDockerClient.parseHttpResponse(missingHeaderEnd, 1024))
                .isInstanceOf(IOException.class)
                .hasMessageContaining("Malformed HTTP response");

        byte[] oversizedBody = "HTTP/1.1 200 OK\r\nContent-Length: 100\r\n\r\n".getBytes(StandardCharsets.ISO_8859_1);
        assertThatThrownBy(() -> UnixSocketDockerClient.parseHttpResponse(oversizedBody, 16))
                .isInstanceOf(IOException.class)
                .hasMessageContaining("exceeded limit");
    }

    @Test
    void enforcesReadTimeoutOnSlowUnixSocketServer(@TempDir Path tempDir) throws Exception {
        Path socketPath = tempDir.resolve("slow-docker.sock");
        try (ServerSocketChannel server = ServerSocketChannel.open(StandardProtocolFamily.UNIX)) {
            server.bind(UnixDomainSocketAddress.of(socketPath));
            Thread slowServer = new Thread(() -> {
                try (SocketChannel accepted = server.accept()) {
                    ByteBuffer buf = ByteBuffer.allocate(1024);
                    accepted.read(buf);
                    Thread.sleep(600L);
                } catch (IOException | InterruptedException ignored) {
                    // Expected when client closes on timeout
                }
            });
            slowServer.setDaemon(true);
            slowServer.start();

            var client = new UnixSocketDockerClient();
            assertThatThrownBy(() -> client.get(socketPath, "/_ping", Duration.ofMillis(80)))
                    .isInstanceOf(IOException.class)
                    .hasMessageContaining("Timed out");
            slowServer.join(1000L);
        }
    }
}
