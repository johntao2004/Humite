package com.elexvx.humite.updates;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.elexvx.humite.common.HumiteMessages;
import com.elexvx.humite.config.HumiteProperties;
import com.elexvx.humite.updates.SystemUpdateModels.UpgradeCapability;
import com.elexvx.humite.updates.UpdateEnvironmentDetector.CommandProbeStatus;
import com.elexvx.humite.updates.UpdateEnvironmentDetector.SocketProbeStatus;
import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.StandardProtocolFamily;
import java.net.UnixDomainSocketAddress;
import java.nio.ByteBuffer;
import java.nio.channels.ServerSocketChannel;
import java.nio.channels.SocketChannel;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class UpdateEnvironmentDetectorTest {

    @Test
    void autoModeInDockerSelectsDockerSocketWhenPingSucceeds() {
        var detector = new UpdateEnvironmentDetector(
                props("auto", "", "/var/run/docker.sock", ""),
                HumiteMessages.defaultInstance(),
                () -> true,
                path -> SocketProbeStatus.OK,
                cmd -> CommandProbeStatus.NOT_CONFIGURED
        );

        UpgradeCapability cap = detector.detect("v1.2.0");
        assertThat(cap.supported()).isTrue();
        assertThat(cap.mode()).isEqualTo("DOCKER_SOCKET");
        assertThat(cap.runtime()).isEqualTo("DOCKER");
        assertThat(cap.reasonCode()).isNull();
        assertThat(cap.manualSteps()).isEmpty();
    }

    @Test
    void autoModeInDockerReturnsRestrictedWithTailoredReasonsAndManualStepsWhenSocketUnavailable() {
        for (SocketProbeStatus status : new SocketProbeStatus[] {
                SocketProbeStatus.MISSING, SocketProbeStatus.PERMISSION_DENIED, SocketProbeStatus.UNREACHABLE
        }) {
            var detector = new UpdateEnvironmentDetector(
                    props("auto", "", "/var/run/docker.sock", "docker"),
                    HumiteMessages.defaultInstance(),
                    () -> false,
                    path -> status,
                    cmd -> CommandProbeStatus.NOT_CONFIGURED
            );

            UpgradeCapability cap = detector.detect("v1.2.0");
            assertThat(cap.supported()).isFalse();
            assertThat(cap.mode()).isEqualTo("RESTRICTED");
            assertThat(cap.runtime()).isEqualTo("DOCKER");
            assertThat(cap.manualSteps()).hasSize(3);
            assertThat(cap.manualSteps().getFirst().command()).contains("docker compose pull");
            assertThat(cap.manualSteps().getFirst().command()).contains("ghcr.io/johntao2004/humite:v1.2.0");

            switch (status) {
                case MISSING -> assertThat(cap.reasonCode()).isEqualTo("DOCKER_SOCKET_MISSING");
                case PERMISSION_DENIED -> assertThat(cap.reasonCode()).isEqualTo("DOCKER_SOCKET_PERMISSION_DENIED");
                case UNREACHABLE -> assertThat(cap.reasonCode()).isEqualTo("DOCKER_ENGINE_UNREACHABLE");
                default -> throw new AssertionError();
            }
        }
    }

    @Test
    void autoModeInDockerFallsBackToExecutableCommandWhenSocketMissing() {
        var detector = new UpdateEnvironmentDetector(
                props("auto", "/usr/local/bin/upgrade.sh", "/var/run/docker.sock", "docker"),
                HumiteMessages.defaultInstance(),
                () -> true,
                path -> SocketProbeStatus.MISSING,
                cmd -> CommandProbeStatus.OK
        );

        UpgradeCapability cap = detector.detect("v1.2.0");
        assertThat(cap.supported()).isTrue();
        assertThat(cap.mode()).isEqualTo("LOCAL_COMMAND");
        assertThat(cap.runtime()).isEqualTo("DOCKER");
    }

    @Test
    void autoModeInLocalRequiresExecutableCommand(@TempDir Path tempDir) throws Exception {
        var unconfigured = new UpdateEnvironmentDetector(
                props("auto", "", "/var/run/docker.sock", "local"),
                HumiteMessages.defaultInstance()
        );
        UpgradeCapability missingCmd = unconfigured.detect("v1.2.0");
        assertThat(missingCmd.supported()).isFalse();
        assertThat(missingCmd.mode()).isEqualTo("RESTRICTED");
        assertThat(missingCmd.runtime()).isEqualTo("LOCAL");
        assertThat(missingCmd.reasonCode()).isEqualTo("LOCAL_COMMAND_NOT_CONFIGURED");
        assertThat(missingCmd.manualSteps()).extracting(SystemUpdateModels.ManualUpgradeStep::command)
                .anySatisfy(cmd -> assertThat(cmd).contains("./scripts/start-local.sh"));

        Path script = tempDir.resolve("upgrade.sh");
        Files.writeString(script, "#!/bin/sh\nexit 0\n");
        script.toFile().setExecutable(false);

        var nonExec = new UpdateEnvironmentDetector(
                props("auto", script.toString(), "/var/run/docker.sock", "local"),
                HumiteMessages.defaultInstance()
        );
        UpgradeCapability nonExecCap = nonExec.detect("v1.2.0");
        assertThat(nonExecCap.supported()).isFalse();
        assertThat(nonExecCap.reasonCode()).isEqualTo("UPGRADE_COMMAND_NOT_EXECUTABLE");

        script.toFile().setExecutable(true);
        var execCap = nonExec.detect("v1.2.0");
        assertThat(execCap.supported()).isTrue();
        assertThat(execCap.mode()).isEqualTo("LOCAL_COMMAND");
        assertThat(execCap.runtime()).isEqualTo("LOCAL");
    }

    @Test
    void explicitUpgradeModesRespectStrictBoundaries() {
        var simulated = new UpdateEnvironmentDetector(
                props("simulated", "", "/var/run/docker.sock", "docker"),
                HumiteMessages.defaultInstance(),
                () -> true,
                path -> SocketProbeStatus.MISSING,
                cmd -> CommandProbeStatus.NOT_CONFIGURED
        );
        UpgradeCapability simCap = simulated.detect("v1.2.0");
        assertThat(simCap.supported()).isTrue();
        assertThat(simCap.mode()).isEqualTo("SIMULATED");

        var disabled = new UpdateEnvironmentDetector(
                props("disabled", "/bin/true", "/var/run/docker.sock", "docker"),
                HumiteMessages.defaultInstance(),
                () -> true,
                path -> SocketProbeStatus.OK,
                cmd -> CommandProbeStatus.OK
        );
        UpgradeCapability disCap = disabled.detect("v1.2.0");
        assertThat(disCap.supported()).isFalse();
        assertThat(disCap.reasonCode()).isEqualTo("UPGRADE_DISABLED");

        var socketOnly = new UpdateEnvironmentDetector(
                props("docker-socket", "/bin/true", "/var/run/docker.sock", "docker"),
                HumiteMessages.defaultInstance(),
                () -> true,
                path -> SocketProbeStatus.MISSING,
                cmd -> CommandProbeStatus.OK
        );
        assertThat(socketOnly.detect("v1.2.0").supported()).isFalse();

        var cmdOnly = new UpdateEnvironmentDetector(
                props("command", "", "/var/run/docker.sock", "docker"),
                HumiteMessages.defaultInstance(),
                () -> true,
                path -> SocketProbeStatus.OK,
                cmd -> CommandProbeStatus.NOT_CONFIGURED
        );
        assertThat(cmdOnly.detect("v1.2.0").supported()).isFalse();
    }

    @Test
    void realUnixDomainSocketPingProbeVerifiesHttp200OkAndRejectsBadStatusAndMissing(@TempDir Path tempDir)
            throws Exception {
        Path missingSocket = tempDir.resolve("missing.sock");
        assertThat(UpdateEnvironmentDetector.defaultDockerSocketProbe(missingSocket))
                .isEqualTo(SocketProbeStatus.MISSING);

        Path okSocket = tempDir.resolve("ok.sock");
        try (ServerSocketChannel server = ServerSocketChannel.open(StandardProtocolFamily.UNIX)) {
            server.bind(UnixDomainSocketAddress.of(okSocket));
            Thread serverThread = startSingleResponseUdsServer(
                    server, "HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nOK");
            assertThat(UpdateEnvironmentDetector.defaultDockerSocketProbe(okSocket))
                    .isEqualTo(SocketProbeStatus.OK);
            serverThread.join(2000L);
        }

        Path errSocket = tempDir.resolve("err.sock");
        try (ServerSocketChannel server = ServerSocketChannel.open(StandardProtocolFamily.UNIX)) {
            server.bind(UnixDomainSocketAddress.of(errSocket));
            Thread serverThread = startSingleResponseUdsServer(
                    server, "HTTP/1.1 500 Internal Server Error\r\nContent-Length: 4\r\n\r\nFAIL");
            assertThat(UpdateEnvironmentDetector.defaultDockerSocketProbe(errSocket))
                    .isEqualTo(SocketProbeStatus.UNREACHABLE);
            serverThread.join(2000L);
        }
    }

    @Test
    void unixSocketClientHandlesMultiPacketDelayedFramesAndRejectsTruncatedBodies(@TempDir Path tempDir)
            throws Exception {
        Path delayedPingSock = tempDir.resolve("delayed-ping.sock");
        try (ServerSocketChannel server = ServerSocketChannel.open(StandardProtocolFamily.UNIX)) {
            server.bind(UnixDomainSocketAddress.of(delayedPingSock));
            Thread serverThread = startMultiFrameUdsServer(server, new String[] {
                    "HTTP/1.1 200 OK\r\n",
                    "Content-Length: 2\r\n\r\n",
                    "O",
                    "K"
            }, 25L);
            assertThat(UpdateEnvironmentDetector.defaultDockerSocketProbe(delayedPingSock))
                    .isEqualTo(SocketProbeStatus.OK);
            serverThread.join(3000L);
        }

        Path delayedChunkedSock = tempDir.resolve("delayed-chunked.sock");
        try (ServerSocketChannel server = ServerSocketChannel.open(StandardProtocolFamily.UNIX)) {
            server.bind(UnixDomainSocketAddress.of(delayedChunkedSock));
            Thread serverThread = startMultiFrameUdsServer(server, new String[] {
                    "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n",
                    "5\r\nhello\r\n",
                    "6\r\n world\r\n",
                    "0\r\n\r\n"
            }, 20L);
            UnixSocketDockerClient client = new UnixSocketDockerClient();
            UnixSocketDockerClient.DockerHttpResponse resp =
                    client.get(delayedChunkedSock, "/_ping", Duration.ofSeconds(5));
            assertThat(resp.statusCode()).isEqualTo(200);
            assertThat(resp.bodyText()).isEqualTo("hello world");
            serverThread.join(3000L);
        }

        Path truncatedLengthSock = tempDir.resolve("truncated-len.sock");
        try (ServerSocketChannel server = ServerSocketChannel.open(StandardProtocolFamily.UNIX)) {
            server.bind(UnixDomainSocketAddress.of(truncatedLengthSock));
            Thread serverThread = startSingleResponseUdsServer(
                    server, "HTTP/1.1 200 OK\r\nContent-Length: 10\r\n\r\nhello");
            UnixSocketDockerClient client = new UnixSocketDockerClient();
            assertThatThrownBy(() -> client.get(truncatedLengthSock, "/_ping", Duration.ofSeconds(5)))
                    .isInstanceOf(IOException.class)
                    .hasMessageContaining("Truncated");
            serverThread.join(2000L);
        }

        Path truncatedChunkedSock = tempDir.resolve("truncated-chunked.sock");
        try (ServerSocketChannel server = ServerSocketChannel.open(StandardProtocolFamily.UNIX)) {
            server.bind(UnixDomainSocketAddress.of(truncatedChunkedSock));
            Thread serverThread = startSingleResponseUdsServer(
                    server, "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n5\r\nhello\r\n");
            UnixSocketDockerClient client = new UnixSocketDockerClient();
            assertThatThrownBy(() -> client.get(truncatedChunkedSock, "/images/create", Duration.ofSeconds(5)))
                    .isInstanceOf(IOException.class)
                    .hasMessageContaining("zero chunk");
            serverThread.join(2000L);
        }

        assertThatThrownBy(() -> UnixSocketDockerClient.decodeChunkedBody(
                "5\r\nhelloXX0\r\n\r\n".getBytes(StandardCharsets.US_ASCII), 1024))
                .isInstanceOf(IOException.class)
                .hasMessageContaining("CRLF");

        assertThatThrownBy(() -> UnixSocketDockerClient.decodeChunkedBody(
                "7fffffff\r\nabc\r\n".getBytes(StandardCharsets.US_ASCII), 1024))
                .isInstanceOf(IOException.class)
                .hasMessageContaining("Truncated chunk data");

        assertThatThrownBy(() -> UnixSocketDockerClient.decodeChunkedBody(
                "7fffffff\r\nabc\r\n".getBytes(StandardCharsets.US_ASCII), Integer.MAX_VALUE))
                .isInstanceOf(IOException.class)
                .hasMessageContaining("Truncated chunk data");

        assertThatThrownBy(() -> UnixSocketDockerClient.decodeChunkedBody(
                "+5\r\nhello\r\n0\r\n\r\n".getBytes(StandardCharsets.US_ASCII), 1024))
                .isInstanceOf(IOException.class)
                .hasMessageContaining("Invalid chunk size");

        assertThatThrownBy(() -> UnixSocketDockerClient.parseHttpResponse(
                "HTTP/1.1 200 OK\r\nContent-Length: +2\r\n\r\nOK".getBytes(StandardCharsets.US_ASCII), 1024))
                .isInstanceOf(IOException.class)
                .hasMessageContaining("Invalid Content-Length");

        Path largeWriteSock = tempDir.resolve("large-write.sock");
        try (ServerSocketChannel server = ServerSocketChannel.open(StandardProtocolFamily.UNIX)) {
            server.bind(UnixDomainSocketAddress.of(largeWriteSock));
            String largePayload = "{\"data\":\"" + "x".repeat(512 * 1024) + "\"}";
            Thread serverThread = startSingleResponseUdsServer(
                    server, "HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nOK");
            UnixSocketDockerClient client = new UnixSocketDockerClient();
            UnixSocketDockerClient.DockerHttpResponse resp =
                    client.post(largeWriteSock, "/containers/create", largePayload, Duration.ofSeconds(5));
            assertThat(resp.statusCode()).isEqualTo(200);
            assertThat(resp.bodyText()).isEqualTo("OK");
            serverThread.join(3000L);
        }
    }

    @Test
    void unixSocketClientHandlesMaxValueBodyLimitWithoutOverflowAndRejectsNegativeLimit(@TempDir Path tempDir)
            throws Exception {
        UnixSocketDockerClient client = new UnixSocketDockerClient();

        assertThatThrownBy(() -> client.request(
                tempDir.resolve("unused.sock"), "GET", "/_ping", null, Duration.ofSeconds(2), -1))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("maxBodyBytes must not be negative");

        Path maxIntSock = tempDir.resolve("max-int.sock");
        try (ServerSocketChannel server = ServerSocketChannel.open(StandardProtocolFamily.UNIX)) {
            server.bind(UnixDomainSocketAddress.of(maxIntSock));
            Thread serverThread = startSingleResponseUdsServer(
                    server, "HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nOK");
            UnixSocketDockerClient.DockerHttpResponse resp = client.request(
                    maxIntSock, "GET", "/_ping", null, Duration.ofSeconds(2), Integer.MAX_VALUE);
            assertThat(resp.statusCode()).isEqualTo(200);
            assertThat(resp.bodyText()).isEqualTo("OK");
            serverThread.join(2000L);
        }

        Path boundarySock = tempDir.resolve("boundary-max-int.sock");
        try (ServerSocketChannel server = ServerSocketChannel.open(StandardProtocolFamily.UNIX)) {
            server.bind(UnixDomainSocketAddress.of(boundarySock));
            Thread serverThread = startSingleResponseUdsServer(
                    server, "HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nOK");
            UnixSocketDockerClient.DockerHttpResponse resp = client.request(
                    boundarySock, "GET", "/_ping", null, Duration.ofSeconds(2), Integer.MAX_VALUE - 65535);
            assertThat(resp.statusCode()).isEqualTo(200);
            assertThat(resp.bodyText()).isEqualTo("OK");
            serverThread.join(2000L);
        }
    }

    @Test
    void remoteHttpProxyPingProbeSupportsOkUnreachableAndRejectsInvalidUri() throws Exception {
        try (ServerSocketChannel okServer = ServerSocketChannel.open(StandardProtocolFamily.INET)) {
            okServer.bind(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0));
            int okPort = ((InetSocketAddress) okServer.getLocalAddress()).getPort();
            Thread okThread = startSingleResponseUdsServer(
                    okServer, "HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nOK");

            String endpoint = "http://127.0.0.1:" + okPort;
            assertThat(UpdateEnvironmentDetector.defaultDockerSocketProbe(endpoint))
                    .isEqualTo(SocketProbeStatus.OK);
            okThread.join(2000L);
        }

        try (ServerSocketChannel detectServer = ServerSocketChannel.open(StandardProtocolFamily.INET)) {
            detectServer.bind(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0));
            int detectPort = ((InetSocketAddress) detectServer.getLocalAddress()).getPort();
            Thread detectThread = startSingleResponseUdsServer(
                    detectServer, "HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nOK");

            String endpoint = "http://127.0.0.1:" + detectPort;
            var detector = new UpdateEnvironmentDetector(
                    props("auto", "", endpoint, "docker"),
                    HumiteMessages.defaultInstance(),
                    () -> false,
                    ep -> SocketProbeStatus.OK,
                    cmd -> CommandProbeStatus.NOT_CONFIGURED
            );
            UpgradeCapability cap = detector.detect("v1.2.0");
            assertThat(cap.supported()).isTrue();
            assertThat(cap.mode()).isEqualTo("DOCKER_SOCKET");
            detectThread.join(2000L);
        }

        try (ServerSocketChannel errServer = ServerSocketChannel.open(StandardProtocolFamily.INET)) {
            errServer.bind(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0));
            int errPort = ((InetSocketAddress) errServer.getLocalAddress()).getPort();
            Thread errThread = startSingleResponseUdsServer(
                    errServer, "HTTP/1.1 500 Internal Server Error\r\nContent-Length: 4\r\n\r\nFAIL");

            assertThat(UpdateEnvironmentDetector.defaultDockerSocketProbe("http://127.0.0.1:" + errPort))
                    .isEqualTo(SocketProbeStatus.UNREACHABLE);
            errThread.join(2000L);
        }

        assertThat(UpdateEnvironmentDetector.defaultDockerSocketProbe("http://docker-proxy:2375/invalid-path"))
                .isEqualTo(SocketProbeStatus.UNREACHABLE);
    }

    private static Thread startMultiFrameUdsServer(ServerSocketChannel server, String[] frames, long delayMs) {
        Thread thread = new Thread(() -> {
            try (SocketChannel client = server.accept()) {
                ByteBuffer buf = ByteBuffer.allocate(1024);
                StringBuilder req = new StringBuilder();
                while (!req.toString().contains("\r\n\r\n")) {
                    buf.clear();
                    int n = client.read(buf);
                    if (n <= 0) {
                        break;
                    }
                    req.append(new String(buf.array(), 0, n, StandardCharsets.US_ASCII));
                }
                for (String frame : frames) {
                    Thread.sleep(delayMs);
                    client.write(ByteBuffer.wrap(frame.getBytes(StandardCharsets.US_ASCII)));
                }
            } catch (IOException | InterruptedException ignored) {
                // Closed on teardown
            }
        });
        thread.setDaemon(true);
        thread.start();
        return thread;
    }

    private static Thread startSingleResponseUdsServer(ServerSocketChannel server, String response) {
        Thread thread = new Thread(() -> {
            try (SocketChannel client = server.accept()) {
                ByteBuffer buf = ByteBuffer.allocate(4096);
                StringBuilder head = new StringBuilder();
                int contentLength = 0;
                int headerEnd = -1;
                int bodyBytesRead = 0;
                while (true) {
                    buf.clear();
                    int n = client.read(buf);
                    if (n <= 0) {
                        break;
                    }
                    if (headerEnd < 0) {
                        head.append(new String(buf.array(), 0, n, StandardCharsets.US_ASCII));
                        int idx = head.indexOf("\r\n\r\n");
                        if (idx >= 0) {
                            headerEnd = idx + 4;
                            for (String line : head.substring(0, idx).split("\r\n")) {
                                if (line.toLowerCase().startsWith("content-length:")) {
                                    contentLength = Integer.parseInt(line.substring(15).strip());
                                }
                            }
                            bodyBytesRead = head.length() - headerEnd;
                            if (bodyBytesRead >= contentLength) {
                                break;
                            }
                        }
                    } else {
                        bodyBytesRead += n;
                        if (bodyBytesRead >= contentLength) {
                            break;
                        }
                    }
                }
                client.write(ByteBuffer.wrap(response.getBytes(StandardCharsets.US_ASCII)));
            } catch (IOException ignored) {
                // Closed on teardown
            }
        });
        thread.setDaemon(true);
        thread.start();
        return thread;
    }

    private static HumiteProperties props(
            String upgradeMode,
            String upgradeCommand,
            String socketPath,
            String runtimeOverride) {
        var updates = new HumiteProperties.Updates(
                null, null, null, null, null, "ghcr.io/johntao2004/humite:latest",
                Duration.ofSeconds(5), Duration.ofMinutes(15), upgradeMode, upgradeCommand, socketPath, runtimeOverride
        );
        return new HumiteProperties(
                null, null, null, null, null, null, null, null, null, null, null, updates
        );
    }
}
