package com.docuedit.app;

import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import android.os.Environment;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;

/** Hands a finished PDF to other apps or to a place the user picks, and keeps no copies longer than needed. */
@CapacitorPlugin(name = "Documents")
public class DocumentsPlugin extends Plugin {

    private static final String PDF = "application/pdf";

    @Override
    public void load() {
        clearFiles();
    }

    private File folder() {
        return new File(getContext().getCacheDir(), "outgoing");
    }

    private File target(PluginCall call) throws IOException {
        String name = call.getString("name", "");
        if (name.isEmpty() || !name.equals(new File(name).getName()) || !name.endsWith(".pdf")) throw new IOException("bad name");
        return new File(folder(), name);
    }

    private static void empty(File dir) {
        File[] files = dir == null ? null : dir.listFiles();
        if (files == null) return;
        for (File file : files) if (file.isFile()) file.delete();
    }

    /** Removes prepared PDFs and the originals the camera left in the app's folder. */
    private void clearFiles() {
        empty(folder());
        empty(getContext().getExternalFilesDir(Environment.DIRECTORY_PICTURES));
        empty(getContext().getExternalFilesDir(null));
    }

    @PluginMethod
    public void clear(PluginCall call) {
        clearFiles();
        call.resolve();
    }

    /** Receives the PDF in base64 pieces; `first` starts the file. */
    @PluginMethod
    public void write(PluginCall call) {
        try {
            File file = target(call);
            boolean first = Boolean.TRUE.equals(call.getBoolean("first", false));
            if (first) {
                folder().mkdirs();
                empty(folder());
            }
            try (OutputStream out = new FileOutputStream(file, !first)) {
                out.write(Base64.decode(call.getString("data", ""), Base64.DEFAULT));
            }
            call.resolve();
        } catch (IOException | IllegalArgumentException error) {
            call.reject("write failed", error);
        }
    }

    @PluginMethod
    public void share(PluginCall call) {
        try {
            File file = target(call);
            if (!file.exists()) throw new IOException("missing file");
            Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", file);
            Intent send = new Intent(Intent.ACTION_SEND).setType(PDF);
            send.putExtra(Intent.EXTRA_STREAM, uri);
            send.setClipData(ClipData.newRawUri(file.getName(), uri));
            send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            getActivity().startActivity(Intent.createChooser(send, null));
            call.resolve();
        } catch (Exception error) {
            call.reject("share failed", error);
        }
    }

    @PluginMethod
    public void save(PluginCall call) {
        try {
            File file = target(call);
            if (!file.exists()) throw new IOException("missing file");
            Intent create = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(PDF);
            create.putExtra(Intent.EXTRA_TITLE, file.getName());
            startActivityForResult(call, create, "saved");
        } catch (Exception error) {
            call.reject("save failed", error);
        }
    }

    @ActivityCallback
    private void saved(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Uri uri = result.getData() == null ? null : result.getData().getData();
        if (result.getResultCode() != Activity.RESULT_OK || uri == null) {
            call.resolve(new JSObject().put("saved", false));
            return;
        }
        getBridge()
            .execute(() -> {
                try (InputStream in = new FileInputStream(target(call)); OutputStream out = getContext().getContentResolver().openOutputStream(uri, "wt")) {
                    if (out == null) throw new IOException("cannot open target");
                    byte[] buffer = new byte[64 * 1024];
                    for (int n = in.read(buffer); n > 0; n = in.read(buffer)) out.write(buffer, 0, n);
                    call.resolve(new JSObject().put("saved", true));
                } catch (Exception error) {
                    call.reject("save failed", error);
                }
            });
    }
}
