package com.docuedit.app;

import android.content.res.AssetManager;
import android.util.Base64;
import android.util.Log;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import org.json.JSONArray;
import org.json.JSONObject;

/** Converts Office files with a separate process, whose memory Android gets back as soon as it is stopped. */
@CapacitorPlugin(name = "Office")
public class OfficePlugin extends Plugin {

    private static final String ENGINES = "public/engines/";
    private static final String[] SCRIPTS = { "office-node.cjs", "soffice.cjs", "soffice.worker.cjs" };
    private static final String[] PACKED = {
        "soffice.wasm",
        "soffice.data",
        "NanumGothic-Regular.ttf",
        "NanumGothic-Bold.ttf",
        "NanumMyeongjo-Regular.ttf",
        "korean.conf"
    };

    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private volatile Process process;
    private BufferedReader answers;
    /** Seconds without any sign of progress after which the engine counts as stuck. Slow phones still report steps. */
    private static final int STUCK_SECONDS = 75;
    private final ScheduledExecutorService watch = Executors.newSingleThreadScheduledExecutor();

    @Override
    public void load() {
        clean();
    }

    @Override
    protected void handleOnDestroy() {
        end();
        worker.shutdownNow();
        watch.shutdownNow();
        super.handleOnDestroy();
    }

    private File folder() {
        return new File(getContext().getCacheDir(), "office");
    }

    private File node() {
        return new File(getContext().getApplicationInfo().nativeLibraryDir, "libnode.so");
    }

    private void clean() {
        new File(folder(), "input").delete();
        new File(folder(), "output.pdf").delete();
    }

    private void end() {
        Process running = process;
        process = null;
        if (running != null) running.destroyForcibly();
    }

    @PluginMethod
    public void available(PluginCall call) {
        call.resolve(new JSObject().put("value", node().canExecute()));
    }

    /** Receives the document in base64 pieces; `first` starts the file. */
    @PluginMethod
    public void write(PluginCall call) {
        boolean first = Boolean.TRUE.equals(call.getBoolean("first", false));
        folder().mkdirs();
        if (first) clean();
        try (OutputStream out = new FileOutputStream(new File(folder(), "input"), !first)) {
            out.write(Base64.decode(call.getString("data", ""), Base64.DEFAULT));
            call.resolve();
        } catch (IOException | IllegalArgumentException error) {
            call.reject("write failed", error);
        }
    }

    /** Starts the engine unless it is running. Ends with an error when `stop` is called meanwhile. */
    @PluginMethod
    public void start(PluginCall call) {
        worker.execute(() -> {
            try {
                Log.i("DocuEditOffice", process == null ? "start" : "reuse");
                if (process == null || !process.isAlive()) launch();
                call.resolve();
            } catch (Exception error) {
                end();
                call.reject(String.valueOf(error.getMessage()), error);
            }
        });
    }

    @PluginMethod
    public void convert(PluginCall call) {
        worker.execute(() -> {
            try {
                Process running = process;
                if (running == null) throw new IOException("engine is not running");
                File output = new File(folder(), "output.pdf");
                JSONObject job = new JSONObject()
                    .put("name", call.getString("name", ""))
                    .put("input", new File(folder(), "input").getPath())
                    .put("output", output.getPath());
                OutputStream in = running.getOutputStream();
                in.write((job + "\n").getBytes(StandardCharsets.UTF_8));
                in.flush();
                expect("done");
                call.resolve(new JSObject().put("path", output.getPath()));
            } catch (Exception error) {
                call.reject(String.valueOf(error.getMessage()), error);
            }
        });
    }

    @PluginMethod
    public void stop(PluginCall call) {
        end();
        clean();
        call.resolve();
    }

    private String next() throws IOException {
        Process running = process;
        ScheduledFuture<?> alarm = watch.schedule(() -> { if (running != null) running.destroyForcibly(); }, STUCK_SECONDS, TimeUnit.SECONDS);
        try {
            return answers.readLine();
        } finally {
            alarm.cancel(false);
        }
    }

    private void expect(String wanted) throws IOException {
        for (String line = next(); line != null; line = next()) {
            Log.i("DocuEditOffice", line);
            if (!line.startsWith("@@")) continue;
            if (line.equals("@@" + wanted)) return;
            throw new IOException(line.substring(2));
        }
        throw new IOException("engine stopped");
    }

    private void launch() throws Exception {
        AssetManager assets = getContext().getAssets();
        File dir = folder();
        dir.mkdirs();
        byte[] buffer = new byte[256 * 1024];
        for (String name : SCRIPTS) {
            try (InputStream in = assets.open(ENGINES + name); OutputStream out = new FileOutputStream(new File(dir, name))) {
                copy(in, out, buffer);
            }
        }
        ProcessBuilder builder = new ProcessBuilder(node().getPath(), new File(dir, SCRIPTS[0]).getPath());
        builder.directory(dir);
        builder.environment().put("LD_LIBRARY_PATH", node().getParent());
        builder.environment().put("HOME", dir.getPath());
        builder.environment().put("TMPDIR", dir.getPath());
        builder.redirectErrorStream(true);
        Process started = builder.start();
        process = started;
        answers = new BufferedReader(new InputStreamReader(started.getInputStream(), StandardCharsets.UTF_8));

        JSONObject list;
        try (InputStream in = assets.open(ENGINES + "engines.json")) {
            java.io.ByteArrayOutputStream text = new java.io.ByteArrayOutputStream();
            copy(in, text, buffer);
            list = new JSONObject(text.toString("UTF-8"));
        }
        JSONArray header = new JSONArray();
        for (String name : PACKED) header.put(new JSONObject().put("name", name).put("size", list.getJSONObject(name).getLong("packed")));
        OutputStream out = started.getOutputStream();
        out.write((header + "\n").getBytes(StandardCharsets.UTF_8));
        for (String name : PACKED) {
            JSONArray parts = list.getJSONObject(name).getJSONArray("parts");
            for (int i = 0; i < parts.length(); i++) {
                try (InputStream in = assets.open(ENGINES + parts.getString(i))) {
                    copy(in, out, buffer);
                }
            }
        }
        out.flush();
        expect("ready");
    }

    private static void copy(InputStream in, OutputStream out, byte[] buffer) throws IOException {
        for (int n = in.read(buffer); n > 0; n = in.read(buffer)) out.write(buffer, 0, n);
    }
}
