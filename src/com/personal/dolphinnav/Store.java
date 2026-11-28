package com.personal.dolphinnav;

import android.content.Context;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;

/** Small JSON file store in the app's private storage. */
public class Store {
    private static final Object LOCK = new Object();

    static String read(Context c, String name, String def) {
        synchronized (LOCK) {
            File f = new File(c.getFilesDir(), name);
            if (!f.exists()) return def;
            try (FileInputStream in = new FileInputStream(f)) {
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                byte[] buf = new byte[8192];
                int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                return new String(out.toByteArray(), StandardCharsets.UTF_8);
            } catch (Exception e) {
                return def;
            }
        }
    }

    static void write(Context c, String name, String data) {
        synchronized (LOCK) {
            File tmp = new File(c.getFilesDir(), name + ".tmp");
            try (FileOutputStream out = new FileOutputStream(tmp)) {
                out.write(data.getBytes(StandardCharsets.UTF_8));
                out.getFD().sync();
            } catch (Exception e) {
                return;
            }
            tmp.renameTo(new File(c.getFilesDir(), name));
        }
    }

    static void delete(Context c, String name) {
        synchronized (LOCK) { new File(c.getFilesDir(), name).delete(); }
    }

    static JSONObject settings(Context c) {
        try { return new JSONObject(read(c, "settings.json", "{}")); } catch (Exception e) { return new JSONObject(); }
    }

    static void saveSettings(Context c, JSONObject s) { write(c, "settings.json", s.toString()); }

    static double setting(Context c, String key, double def) {
        return settings(c).optDouble(key, def);
    }

    static JSONArray list(Context c, String name) {
        try { return new JSONArray(read(c, name, "[]")); } catch (Exception e) { return new JSONArray(); }
    }

    /** Appends to a list file, keeping the newest {@code max} entries. */
    static void append(Context c, String name, JSONObject item, int max) {
        synchronized (LOCK) {
            JSONArray a = list(c, name);
            a.put(item);
            JSONArray out = new JSONArray();
            for (int i = Math.max(0, a.length() - max); i < a.length(); i++) out.put(a.opt(i));
            write(c, name, out.toString());
        }
    }

    static boolean removeById(Context c, String name, String id) {
        synchronized (LOCK) {
            JSONArray a = list(c, name), out = new JSONArray();
            boolean found = false;
            for (int i = 0; i < a.length(); i++) {
                JSONObject o = a.optJSONObject(i);
                if (o != null && id.equals(o.optString("id"))) { found = true; continue; }
                out.put(o);
            }
            write(c, name, out.toString());
            return found;
        }
    }

    static boolean updateById(Context c, String name, String id, JSONObject patch) {
        synchronized (LOCK) {
            JSONArray a = list(c, name);
            boolean found = false;
            for (int i = 0; i < a.length(); i++) {
                JSONObject o = a.optJSONObject(i);
                if (o != null && id.equals(o.optString("id"))) {
                    java.util.Iterator<String> it = patch.keys();
                    while (it.hasNext()) {
                        String k = it.next();
                        try { o.put(k, patch.get(k)); } catch (Exception ignored) { }
                    }
                    Trips.recompute(c, o);
                    found = true;
                }
            }
            if (found) write(c, name, a.toString());
            return found;
        }
    }
}
