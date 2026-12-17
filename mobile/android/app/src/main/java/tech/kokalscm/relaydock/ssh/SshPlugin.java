package tech.kokalscm.relaydock.ssh;

import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * The app's own SSH client, used by the setup screen to install the engine on the user's VPS.
 * JS: Capacitor.Plugins.Ssh.connect / shell / write / resize / exec / close, events "data" and "closed".
 */
@CapacitorPlugin(name = "Ssh")
public class SshPlugin extends Plugin {

    private final ExecutorService pool = Executors.newCachedThreadPool();
    private SshSessions ssh;

    @Override
    public void load() {
        ssh = new SshSessions(
            new SshSessions.Listener() {
                @Override
                public void onData(String channelId, byte[] data) {
                    JSObject ev = new JSObject();
                    ev.put("channelId", channelId);
                    ev.put("data", Base64.encodeToString(data, Base64.NO_WRAP));
                    notifyListeners("data", ev);
                }

                @Override
                public void onClosed(String channelId, int exitStatus) {
                    JSObject ev = new JSObject();
                    ev.put("channelId", channelId);
                    ev.put("exitStatus", exitStatus);
                    notifyListeners("closed", ev);
                }
            }
        );
    }

    @Override
    protected void handleOnDestroy() {
        if (ssh != null) ssh.closeAll();
        pool.shutdownNow();
    }

    @PluginMethod
    public void connect(PluginCall call) {
        String host = call.getString("host", "").trim();
        String username = call.getString("username", "root").trim();
        if (host.isEmpty() || username.isEmpty()) {
            call.reject("Enter the server address and username");
            return;
        }
        int port = call.getInt("port", 22);
        pool.execute(() -> {
            try {
                SshSessions.Connected c = ssh.connect(
                    host,
                    port,
                    username,
                    call.getString("password"),
                    call.getString("privateKey"),
                    call.getString("passphrase"),
                    call.getString("expectedFingerprint"),
                    call.getInt("timeoutMs", 20_000)
                );
                JSObject r = new JSObject();
                r.put("sessionId", c.sessionId);
                r.put("fingerprint", c.fingerprint);
                r.put("keyType", c.keyType);
                call.resolve(r);
            } catch (SshSessions.HostKeyChangedException e) {
                JSObject data = new JSObject();
                data.put("fingerprint", e.fingerprint);
                call.reject(e.getMessage(), "HOST_KEY_CHANGED", e, data);
            } catch (Exception e) {
                call.reject(e.getMessage() == null ? "Couldn't connect" : e.getMessage(), "CONNECT_FAILED", e);
            }
        });
    }

    @PluginMethod
    public void shell(PluginCall call) {
        String sessionId = call.getString("sessionId");
        int cols = call.getInt("cols", 80);
        int rows = call.getInt("rows", 24);
        pool.execute(() -> {
            try {
                JSObject r = new JSObject();
                r.put("channelId", ssh.shell(sessionId, cols, rows));
                call.resolve(r);
            } catch (Exception e) {
                call.reject(e.getMessage() == null ? "Couldn't open the terminal" : e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void write(PluginCall call) {
        String channelId = call.getString("channelId");
        String data = call.getString("data", "");
        pool.execute(() -> {
            try {
                ssh.write(channelId, data.getBytes(StandardCharsets.UTF_8));
                call.resolve();
            } catch (Exception e) {
                call.reject(e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void resize(PluginCall call) {
        ssh.resize(call.getString("channelId"), call.getInt("cols", 80), call.getInt("rows", 24));
        call.resolve();
    }

    @PluginMethod
    public void exec(PluginCall call) {
        String sessionId = call.getString("sessionId");
        String command = call.getString("command", "");
        String stdin = call.getString("stdin");
        int timeoutMs = call.getInt("timeoutMs", 120_000);
        pool.execute(() -> {
            try {
                SshSessions.ExecResult res = ssh.exec(sessionId, command, stdin == null ? null : stdin.getBytes(StandardCharsets.UTF_8), timeoutMs);
                JSObject r = new JSObject();
                r.put("exitStatus", res.exitStatus);
                r.put("stdout", res.stdout);
                r.put("stderr", res.stderr);
                call.resolve(r);
            } catch (Exception e) {
                call.reject(e.getMessage() == null ? "The command failed" : e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void closeShell(PluginCall call) {
        ssh.closeShell(call.getString("channelId"));
        call.resolve();
    }

    @PluginMethod
    public void close(PluginCall call) {
        String sessionId = call.getString("sessionId");
        pool.execute(() -> {
            ssh.close(sessionId);
            call.resolve();
        });
    }
}
