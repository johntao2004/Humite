package com.elexvx.humite.updates;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.StandardProtocolFamily;
import java.net.UnixDomainSocketAddress;
import java.nio.ByteBuffer;
import java.nio.channels.ServerSocketChannel;
import java.nio.channels.SocketChannel;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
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

    @Test
    void supportsRemoteHttpEndpointAndStreamsChunkedLines() throws Exception {
        try (ServerSocketChannel server = ServerSocketChannel.open(StandardProtocolFamily.INET)) {
            server.bind(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0));
            int port = ((InetSocketAddress) server.getLocalAddress()).getPort();
            Thread tcpServer = new Thread(() -> {
                try (SocketChannel accepted = server.accept()) {
                    ByteBuffer buf = ByteBuffer.allocate(2048);
                    StringBuilder req = new StringBuilder();
                    while (!req.toString().contains("\r\n\r\n")) {
                        buf.clear();
                        int n = accepted.read(buf);
                        if (n <= 0) {
                            break;
                        }
                        req.append(new String(buf.array(), 0, n, StandardCharsets.US_ASCII));
                    }
                    String line1 = "{\"id\":\"layer1\",\"progressDetail\":{\"current\":50,\"total\":100}}\n";
                    String line2 = "{\"id\":\"layer1\",\"progressDetail\":{\"current\":100,\"total\":100}}\n";
                    String headers = "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n"
                            + Integer.toHexString(line1.length()) + "\r\n" + line1 + "\r\n";
                    accepted.write(ByteBuffer.wrap(headers.getBytes(StandardCharsets.UTF_8)));
                    Thread.sleep(20L);
                    String rest = Integer.toHexString(line2.length()) + "\r\n" + line2 + "\r\n0\r\n\r\n";
                    accepted.write(ByteBuffer.wrap(rest.getBytes(StandardCharsets.UTF_8)));
                } catch (IOException | InterruptedException ignored) {
                    // Closed on teardown
                }
            });
            tcpServer.setDaemon(true);
            tcpServer.start();

            var client = new UnixSocketDockerClient();
            List<String> lines = new ArrayList<>();
            UnixSocketDockerClient.DockerHttpResponse resp = client.postStreaming(
                    "http://127.0.0.1:" + port,
                    "/images/create?fromImage=ghcr.io%2Fjohntao2004%2Fhumite&tag=v1.2.0",
                    "",
                    Duration.ofSeconds(5),
                    lines::add
            );

            assertThat(resp.statusCode()).isEqualTo(200);
            assertThat(lines).hasSize(2);
            assertThat(lines.get(0)).contains("\"current\":50");
            assertThat(lines.get(1)).contains("\"current\":100");
            assertThat(UnixSocketDockerClient.isRemoteEndpoint("tcp://docker-proxy:2375")).isTrue();
            assertThat(UnixSocketDockerClient.parseRemoteEndpoint("tcp://docker-proxy:2375").toString())
                    .isEqualTo("http://docker-proxy:2375");
            assertThatThrownBy(() -> UnixSocketDockerClient.parseRemoteEndpoint("http://docker-proxy:2375/api"))
                    .isInstanceOf(IOException.class);
            tcpServer.join(2000L);
        }
    }
}
