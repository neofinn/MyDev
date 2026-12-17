package tech.kokalscm.relaydock.ssh;

import com.jcraft.jsch.Channel;
import com.jcraft.jsch.ChannelExec;
import com.jcraft.jsch.ChannelShell;
import com.jcraft.jsch.HostKey;
import com.jcraft.jsch.HostKeyRepository;
import com.jcraft.jsch.JSch;
import com.jcraft.jsch.JSchException;
import com.jcraft.jsch.Session;
import com.jcraft.jsch.UserInfo;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Base64;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

/**
 * SSH connections from the phone to the user's VPS: an interactive shell (the setup terminal) and one-off commands.
 * Plain Java (no Android classes) so it can be tested on a desktop JVM against a real sshd.
 */
public final class SshSessions {

    /** Receives shell output (raw bytes) and the end of a shell. Called from background threads. */
    public interface Listener {
        void onData(String channelId, byte[] data);

        void onClosed(String channelId, int exitStatus);
    }

    public static final class Connected {
        public final String sessionId;
        public final String fingerprint;
        public final String keyType;

        Connected(String sessionId, String fingerprint, String keyType) {
            this.sessionId = sessionId;
            this.fingerprint = fingerprint;
            this.keyType = keyType;
        }
    }

    public static final class ExecResult {
        public final int exitStatus;
        public final String stdout;
        public final String stderr;

        ExecResult(int exitStatus, String stdout, String stderr) {
            this.exitStatus = exitStatus;
            this.stdout = stdout;
            this.stderr = stderr;
        }
    }

    /** Thrown when the server's host key differs from the one recorded on the first connection. */
    public static final class HostKeyChangedException extends Exception {
        public final String fingerprint;

        HostKeyChangedException(String fingerprint) {
            super("The server's identity (host key) changed. Expected a different key; got " + fingerprint + ".");
            this.fingerprint = fingerprint;
        }
    }

    private static final int MAX_EXEC_OUTPUT = 1 << 20;

    private final Map<String, Session> sessions = new ConcurrentHashMap<>();
    private final Map<String, ChannelShell> shells = new ConcurrentHashMap<>();
    private final Map<String, String> shellSession = new ConcurrentHashMap<>();
    private final Listener listener;

    public SshSessions(Listener listener) {
        this.listener = listener;
    }

    /**
     * Connects and authenticates. {@code expectedFingerprint} is the SHA256 fingerprint recorded on an earlier
     * connection to this host (null on the first one, which is trusted and its fingerprint returned).
     */
    public Connected connect(
        String host,
        int port,
        String username,
        String password,
        String privateKey,
        String passphrase,
        String expectedFingerprint,
        int timeoutMs
    ) throws Exception {
        JSch jsch = new JSch();
        if (privateKey != null && !privateKey.trim().isEmpty()) {
            byte[] pass = passphrase == null || passphrase.isEmpty() ? null : passphrase.getBytes(StandardCharsets.UTF_8);
            jsch.addIdentity("key", privateKey.trim().concat("\n").getBytes(StandardCharsets.UTF_8), null, pass);
        }
        RecordingHostKeys keys = new RecordingHostKeys(expectedFingerprint);
        jsch.setHostKeyRepository(keys);
        Session session = jsch.getSession(username, host, port);
        if (password != null && !password.isEmpty()) session.setPassword(password);
        session.setUserInfo(new NoPrompts(password));
        session.setConfig("StrictHostKeyChecking", "yes");
        session.setConfig(
            "PreferredAuthentications",
            privateKey != null && !privateKey.trim().isEmpty() ? "publickey,keyboard-interactive,password" : "keyboard-interactive,password"
        );
        session.setServerAliveInterval(20_000);
        session.setServerAliveCountMax(6);
        try {
            session.connect(timeoutMs);
        } catch (JSchException e) {
            if (keys.mismatch != null) throw new HostKeyChangedException(keys.mismatch);
            throw new Exception(friendly(e), e);
        }
        String id = UUID.randomUUID().toString();
        sessions.put(id, session);
        HostKey hk = session.getHostKey();
        return new Connected(id, fingerprint(hk), hk.getType());
    }

    /** Opens an interactive shell with a terminal (PTY). Output arrives through the listener. */
    public String shell(String sessionId, int cols, int rows) throws Exception {
        Session session = session(sessionId);
        ChannelShell ch = (ChannelShell) session.openChannel("shell");
        ch.setPtyType("xterm-256color", cols, rows, 0, 0);
        ch.setEnv("LANG", "C.UTF-8");
        InputStream out = ch.getInputStream();
        ch.connect(15_000);
        String id = UUID.randomUUID().toString();
        shells.put(id, ch);
        shellSession.put(id, sessionId);
        Thread t = new Thread(() -> pump(id, ch, out), "ssh-shell-" + id);
        t.setDaemon(true);
        t.start();
        return id;
    }

    public void write(String channelId, byte[] data) throws Exception {
        ChannelShell ch = shells.get(channelId);
        if (ch == null || ch.isClosed()) throw new Exception("The terminal is closed");
        OutputStream os = ch.getOutputStream();
        os.write(data);
        os.flush();
    }

    public void resize(String channelId, int cols, int rows) {
        ChannelShell ch = shells.get(channelId);
        if (ch != null && !ch.isClosed()) ch.setPtySize(cols, rows, 0, 0);
    }

    /** Runs one command (no terminal), feeding {@code stdin} if given, and waits for it to finish. */
    public ExecResult exec(String sessionId, String command, byte[] stdin, int timeoutMs) throws Exception {
        Session session = session(sessionId);
        ChannelExec ch = (ChannelExec) session.openChannel("exec");
        ch.setCommand(command);
        ByteArrayOutputStream err = new ByteArrayOutputStream();
        ch.setErrStream(new Capped(err), true);
        InputStream out = ch.getInputStream();
        OutputStream in = ch.getOutputStream();
        ch.connect(15_000);
        if (stdin != null) in.write(stdin);
        in.close();
        ByteArrayOutputStream buf = new ByteArrayOutputStream();
        byte[] b = new byte[8192];
        long deadline = System.currentTimeMillis() + timeoutMs;
        while (true) {
            while (out.available() > 0) {
                int n = out.read(b);
                if (n < 0) break;
                if (buf.size() < MAX_EXEC_OUTPUT) buf.write(b, 0, n);
            }
            if (ch.isClosed() && out.available() <= 0) break;
            if (System.currentTimeMillis() > deadline) {
                ch.disconnect();
                throw new Exception("The command took too long");
            }
            Thread.sleep(50);
        }
        int status = ch.getExitStatus();
        ch.disconnect();
        return new ExecResult(status, buf.toString("UTF-8"), err.toString("UTF-8"));
    }

    public void closeShell(String channelId) {
        ChannelShell ch = shells.remove(channelId);
        shellSession.remove(channelId);
        if (ch != null) ch.disconnect();
    }

    public void close(String sessionId) {
        for (Map.Entry<String, String> e : shellSession.entrySet()) {
            if (e.getValue().equals(sessionId)) closeShell(e.getKey());
        }
        Session s = sessions.remove(sessionId);
        if (s != null) s.disconnect();
    }

    public void closeAll() {
        for (String id : sessions.keySet()) close(id);
    }

    private Session session(String id) throws Exception {
        Session s = sessions.get(id);
        if (s == null || !s.isConnected()) throw new Exception("Not connected to the server");
        return s;
    }

    private void pump(String id, Channel ch, InputStream out) {
        byte[] b = new byte[8192];
        try {
            int n;
            while ((n = out.read(b)) >= 0) {
                if (n > 0) {
                    byte[] copy = new byte[n];
                    System.arraycopy(b, 0, copy, 0, n);
                    listener.onData(id, copy);
                }
            }
        } catch (Exception ignored) {
            // The channel or session went away; reported as closed below.
        }
        shells.remove(id);
        shellSession.remove(id);
        listener.onClosed(id, ch.getExitStatus());
    }

    static String fingerprint(HostKey hk) {
        try {
            byte[] key = Base64.getDecoder().decode(hk.getKey());
            byte[] d = MessageDigest.getInstance("SHA-256").digest(key);
            String s = Base64.getEncoder().encodeToString(d);
            while (s.endsWith("=")) s = s.substring(0, s.length() - 1);
            return "SHA256:" + s;
        } catch (Exception e) {
            return "unknown";
        }
    }

    static String friendly(JSchException e) {
        String m = String.valueOf(e.getMessage());
        if (m.contains("Auth fail") || m.contains("Auth cancel") || m.contains("authentication failures")) return "The username, password or key was not accepted.";
        if (m.contains("timeout") || m.contains("timed out")) return "The server didn't answer. Check the IP address and that port 22 (SSH) is open.";
        if (m.contains("UnknownHost")) return "That server address couldn't be found.";
        if (m.contains("Connection refused")) return "The server refused the connection. Check the SSH port.";
        if (m.contains("invalid privatekey")) return "The private key couldn't be read. Paste the whole key, including the BEGIN and END lines.";
        return m;
    }

    /** Trust on first use: accepts the server's key the first time and refuses a different one later. */
    private static final class RecordingHostKeys implements HostKeyRepository {
        private final String expected;
        String mismatch;

        RecordingHostKeys(String expected) {
            this.expected = expected == null || expected.isEmpty() ? null : expected;
        }

        @Override
        public int check(String host, byte[] key) {
            String fp;
            try {
                HostKey hk = new HostKey(host, key);
                fp = fingerprint(hk);
            } catch (JSchException e) {
                return NOT_INCLUDED;
            }
            if (expected == null || expected.equals(fp)) return OK;
            mismatch = fp;
            return CHANGED;
        }

        @Override
        public void add(HostKey hostkey, UserInfo ui) {}

        @Override
        public void remove(String host, String type) {}

        @Override
        public void remove(String host, String type, byte[] key) {}

        @Override
        public String getKnownHostsRepositoryID() {
            return "relaydock-app";
        }

        @Override
        public HostKey[] getHostKey() {
            return new HostKey[0];
        }

        @Override
        public HostKey[] getHostKey(String host, String type) {
            return new HostKey[0];
        }
    }

    /** Answers keyboard-interactive password prompts with the password; never asks anything else. */
    private static final class NoPrompts implements UserInfo, com.jcraft.jsch.UIKeyboardInteractive {
        private final String password;

        NoPrompts(String password) {
            this.password = password;
        }

        @Override
        public String getPassphrase() {
            return null;
        }

        @Override
        public String getPassword() {
            return password;
        }

        @Override
        public boolean promptPassword(String message) {
            return password != null && !password.isEmpty();
        }

        @Override
        public boolean promptPassphrase(String message) {
            return false;
        }

        @Override
        public boolean promptYesNo(String message) {
            return false;
        }

        @Override
        public void showMessage(String message) {}

        @Override
        public String[] promptKeyboardInteractive(String destination, String name, String instruction, String[] prompt, boolean[] echo) {
            if (password == null || password.isEmpty() || prompt.length != 1 || echo[0]) return null;
            return new String[] { password };
        }
    }

    private static final class Capped extends OutputStream {
        private final ByteArrayOutputStream to;

        Capped(ByteArrayOutputStream to) {
            this.to = to;
        }

        @Override
        public void write(int b) {
            if (to.size() < MAX_EXEC_OUTPUT) to.write(b);
        }

        @Override
        public void write(byte[] b, int off, int len) {
            if (to.size() < MAX_EXEC_OUTPUT) to.write(b, off, Math.min(len, MAX_EXEC_OUTPUT - to.size()));
        }
    }
}
