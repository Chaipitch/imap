package com.personal.dolphinnav;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.drawable.Drawable;
import android.util.Base64;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.WindowManager;
import android.webkit.ConsoleMessage;
import android.webkit.GeolocationPermissions;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.speech.tts.TextToSpeech;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraManager;
import android.os.HandlerThread;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;

/** Full-screen WebView that hosts the map UI (assets/index.html) and bridges it to the service. */
public class MainActivity extends Activity {

    private WebView web;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private TextToSpeech tts;
    private volatile boolean ttsReady = false;
    private volatile String mediaJson = "{}";
    private volatile String signalJson = "{}";
    private boolean resumed = false;
    private HandlerThread fastThread;
    private Handler fast;
    private CarData fastCar;
    private PermissionRequest pendingCam;

    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        immersive();

        web = new WebView(this);
        web.setBackgroundColor(0xFF0B0F14);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setGeolocationEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowFileAccessFromFileURLs(true);
        s.setAllowUniversalAccessFromFileURLs(true);   // fetch() to Photon/OSRM/Overpass from file://
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setUserAgentString(s.getUserAgentString() + " DolphinNav/1.0");
        WebView.setWebContentsDebuggingEnabled(true);  // personal app: chrome://inspect over ADB

        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, String url) {
                if (url.startsWith("file:")) return false;
                openExternal(url);
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback cb) {
                cb.invoke(origin, true, false);
            }
            /** getUserMedia() from the page (camera window): grant if the app has the CAMERA permission. */
            @Override public void onPermissionRequest(final PermissionRequest r) {
                ui.post(new Runnable() { @Override public void run() {
                    if (checkSelfPermission(android.Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) r.grant(r.getResources());
                    else { pendingCam = r; requestPermissions(new String[]{android.Manifest.permission.CAMERA}, 8); }
                } });
            }
            @Override public boolean onConsoleMessage(ConsoleMessage m) {
                android.util.Log.d("DolphinNav", m.message() + " @" + m.sourceId() + ":" + m.lineNumber());
                return true;
            }
        });
        web.addJavascriptInterface(new Bridge(), "Android");
        setContentView(web);
        web.loadUrl("file:///android_asset/index.html");

        askLocation();
        TripService.start(this);

        tts = new TextToSpeech(this, new TextToSpeech.OnInitListener() {
            @Override public void onInit(int status) { ttsReady = status == TextToSpeech.SUCCESS; }
        });
        fastThread = new HandlerThread("car-fast");
        fastThread.start();
        fast = new Handler(fastThread.getLooper());
    }

    // ---------------- fast polls while the screen is visible ----------------

    private final Runnable mediaTick = new Runnable() {
        @Override public void run() {
            mediaJson = Media.poll(MainActivity.this).toString();
            if (resumed) ui.postDelayed(this, 1000);
        }
    };

    private JSONObject sigSettings;
    private long sigSettingsAt;

    /** Turn signals + gear, read with the user's chosen specs (Settings → Car signals) every 250 ms. */
    private final Runnable signalTick = new Runnable() {
        @Override public void run() {
            try {
                long now = System.currentTimeMillis();
                if (sigSettings == null || now - sigSettingsAt > 4000) { sigSettings = Store.settings(MainActivity.this); sigSettingsAt = now; }
                if (fastCar == null) fastCar = new CarData(MainActivity.this);
                JSONObject o = new JSONObject();
                String l = sigSettings.optString("sigLeft", ""), r = sigSettings.optString("sigRight", ""), g = sigSettings.optString("gearSpec", "");
                double on = sigSettings.optDouble("sigOn", 1);
                if (!l.isEmpty()) { double v = fastCar.spec(l); CarData.put(o, "leftRaw", v); o.put("left", !Double.isNaN(v) && v == on); }
                if (!r.isEmpty()) { double v = fastCar.spec(r); CarData.put(o, "rightRaw", v); o.put("right", !Double.isNaN(v) && v == on); }
                if (!g.isEmpty()) CarData.put(o, "gearRaw", fastCar.spec(g));
                String js = o.toString();
                if (!js.equals(signalJson)) {
                    signalJson = js;
                    js("window.onCarSignals && window.onCarSignals(" + js + ")");
                }
            } catch (Throwable ignored) { }
            if (resumed) fast.postDelayed(this, 250);
        }
    };

    @Override protected void onPause() {
        resumed = false;
        ui.removeCallbacks(mediaTick);
        if (fast != null) fast.removeCallbacks(signalTick);
        super.onPause();
    }

    private void immersive() {
        getWindow().getDecorView().setSystemUiVisibility(
            View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
            | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
            | View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
    }

    @Override public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) immersive();
    }

    private void askLocation() {
        if (checkSelfPermission(android.Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{
                android.Manifest.permission.ACCESS_FINE_LOCATION,
                android.Manifest.permission.ACCESS_COARSE_LOCATION}, 7);
        }
    }

    @Override public void onRequestPermissionsResult(int code, String[] perms, int[] res) {
        if (code == 8 && pendingCam != null) {
            boolean ok = res.length > 0 && res[0] == PackageManager.PERMISSION_GRANTED;
            if (ok) pendingCam.grant(pendingCam.getResources()); else pendingCam.deny();
            pendingCam = null;
        }
        // TripService retries location every tick, so nothing to do except restart it if it died.
        TripService.start(this);
    }

    @Override protected void onResume() {
        super.onResume();
        if (!TripService.running) TripService.start(this);
        resumed = true;
        ui.removeCallbacks(mediaTick);
        ui.post(mediaTick);
        fast.removeCallbacks(signalTick);
        fast.post(signalTick);
        js("window.onAppResume && window.onAppResume()");
    }

    /** Home button pressed while we are the Home screen: go back to the plain map. */
    @Override protected void onNewIntent(Intent i) {
        super.onNewIntent(i);
        if (i != null && i.hasCategory(Intent.CATEGORY_HOME)) js("window.onHomePressed && window.onHomePressed()");
    }

    @Override public void onBackPressed() {
        web.evaluateJavascript("window.onBack ? String(window.onBack()) : 'false'", new android.webkit.ValueCallback<String>() {
            @Override public void onReceiveValue(String v) {
                if (!"\"true\"".equals(v) && !"true".equals(v)) moveTaskToBack(true);
            }
        });
    }

    @Override protected void onDestroy() {
        if (web != null) { web.removeJavascriptInterface("Android"); web.destroy(); }
        if (tts != null) tts.shutdown();
        if (fastThread != null) fastThread.quitSafely();
        super.onDestroy();
    }

    private void js(final String code) {
        ui.post(new Runnable() { @Override public void run() { if (web != null) web.evaluateJavascript(code, null); } });
    }

    private boolean start(Intent i) {
        try {
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(i);
            return true;
        } catch (ActivityNotFoundException e) {
            return false;
        } catch (Throwable e) {
            return false;
        }
    }

    private void openExternal(String url) {
        if (!start(new Intent(Intent.ACTION_VIEW, Uri.parse(url))))
            Toast.makeText(this, "No app can open this link", Toast.LENGTH_SHORT).show();
    }

    // ---------------- launcher helpers ----------------

    private static String appsCache;

    private String iconData(Drawable d) {
        try {
            int px = 96;
            Bitmap b = Bitmap.createBitmap(px, px, Bitmap.Config.ARGB_8888);
            Canvas c = new Canvas(b);
            d.setBounds(0, 0, px, px);
            d.draw(c);
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            b.compress(Bitmap.CompressFormat.PNG, 100, out);
            b.recycle();
            return "data:image/png;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
        } catch (Throwable e) { return ""; }
    }

    private String listApps(boolean refresh) {
        if (appsCache != null && !refresh) return appsCache;
        JSONArray a = new JSONArray();
        try {
            PackageManager pm = getPackageManager();
            Intent q = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER);
            List<ResolveInfo> list = pm.queryIntentActivities(q, 0);
            for (ResolveInfo r : list) {
                String pkg = r.activityInfo.packageName;
                if (pkg.equals(getPackageName())) continue;
                a.put(new JSONObject().put("pkg", pkg).put("cls", r.activityInfo.name)
                    .put("label", String.valueOf(r.loadLabel(pm))).put("icon", iconData(r.loadIcon(pm))));
            }
        } catch (Throwable ignored) { }
        appsCache = a.toString();
        return appsCache;
    }

    /** Other installed Home apps (the stock BYD launcher), excluding us. */
    private ResolveInfo otherHome() {
        Intent q = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME);
        for (ResolveInfo r : getPackageManager().queryIntentActivities(q, 0)) {
            String pkg = r.activityInfo.packageName;
            if (!pkg.equals(getPackageName()) && !pkg.equals("com.android.settings")
                && !r.activityInfo.name.contains("FallbackHome")) return r;
        }
        return null;
    }

    private boolean isDefaultHome() {
        try {
            Intent q = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME);
            ResolveInfo r = getPackageManager().resolveActivity(q, PackageManager.MATCH_DEFAULT_ONLY);
            return r != null && r.activityInfo != null && getPackageName().equals(r.activityInfo.packageName);
        } catch (Throwable e) { return false; }
    }

    /** Methods callable from JS as window.Android.*. They run on a WebView background thread. */
    class Bridge {
        @JavascriptInterface public String telemetry() { return TripService.latest.toString(); }

        @JavascriptInterface public String getSettings() { return Store.settings(MainActivity.this).toString(); }

        /** Merges the given keys into settings.json (so keys the service writes, like tgChat, survive). */
        @JavascriptInterface public boolean saveSettings(String json) {
            try {
                JSONObject patch = new JSONObject(json), st = Store.settings(MainActivity.this);
                Iterator<String> it = patch.keys();
                while (it.hasNext()) { String k = it.next(); st.put(k, patch.get(k)); }
                Store.saveSettings(MainActivity.this, st);
                return true;
            } catch (Exception e) { return false; }
        }

        @JavascriptInterface public String getTrips() { return Store.list(MainActivity.this, "trips.json").toString(); }

        @JavascriptInterface public String getCharges() { return Store.list(MainActivity.this, "charges.json").toString(); }

        @JavascriptInterface public boolean deleteTrip(String id) { return Store.removeById(MainActivity.this, "trips.json", id); }

        @JavascriptInterface public boolean deleteCharge(String id) { return Store.removeById(MainActivity.this, "charges.json", id); }

        @JavascriptInterface public boolean updateTrip(String id, String patchJson) {
            try { return Store.updateById(MainActivity.this, "trips.json", id, new JSONObject(patchJson)); }
            catch (Exception e) { return false; }
        }

        @JavascriptInterface public void openNav(final double lat, final double lng, final String label) {
            ui.post(new Runnable() { @Override public void run() {
                String ll = lat + "," + lng;
                String q = Uri.encode(label == null || label.isEmpty() ? "Destination" : label);
                if (start(new Intent(Intent.ACTION_VIEW, Uri.parse("google.navigation:q=" + ll)))) return;
                if (start(new Intent(Intent.ACTION_VIEW, Uri.parse("geo:" + ll + "?q=" + ll + "(" + q + ")")))) return;
                openExternal("https://www.google.com/maps/dir/?api=1&destination=" + ll + "&travelmode=driving");
            } });
        }

        @JavascriptInterface public void openUrl(final String url) { ui.post(new Runnable() { @Override public void run() { openExternal(url); } }); }

        /** Async: result is delivered to window.onTelegramTest(message). */
        @JavascriptInterface public void telegramTest() {
            new Thread(new Runnable() { @Override public void run() {
                String r = TripService.testTelegram(MainActivity.this);
                js("window.onTelegramTest && window.onTelegramTest(" + JSONObject.quote(r) + ")");
            } }, "tg-test").start();
        }

        @JavascriptInterface public String diag() {
            try {
                JSONObject o = new CarData(MainActivity.this).diag();
                o.put("serviceRunning", TripService.running);
                o.put("locationPermission", checkSelfPermission(android.Manifest.permission.ACCESS_FINE_LOCATION)
                    == PackageManager.PERMISSION_GRANTED);
                o.put("telemetry", TripService.latest);
                o.put("app", "1.0 (SDK " + Build.VERSION.SDK_INT + ")");
                return o.toString();
            } catch (Exception e) { return "{}"; }
        }

        /** Launchable apps as [{pkg, cls, label, icon(data URL)}]. Cached; refresh=true re-reads. */
        @JavascriptInterface public String apps(boolean refresh) { return listApps(refresh); }

        @JavascriptInterface public boolean launch(final String pkg, final String cls) {
            Intent i;
            if (cls != null && !cls.isEmpty()) {
                i = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER);
                i.setClassName(pkg, cls);
            } else i = getPackageManager().getLaunchIntentForPackage(pkg);
            if (i == null) return false;
            i.addFlags(Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED);
            return start(i);
        }

        /** Opens the stock (BYD) launcher even when Dolphin Nav is the default Home. */
        @JavascriptInterface public boolean systemHome() {
            ResolveInfo r = otherHome();
            if (r == null) return false;
            Intent i = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME);
            i.setClassName(r.activityInfo.packageName, r.activityInfo.name);
            return start(i);
        }

        @JavascriptInterface public String homeInfo() {
            try {
                ResolveInfo r = otherHome();
                return new JSONObject().put("isDefault", isDefaultHome())
                    .put("other", r == null ? "" : String.valueOf(r.loadLabel(getPackageManager())))
                    .put("otherPkg", r == null ? "" : r.activityInfo.packageName).toString();
            } catch (Exception e) { return "{}"; }
        }

        /** Android's "Default home app" screen, so the user can switch launchers either way. */
        @JavascriptInterface public void openHomeSettings() {
            ui.post(new Runnable() { @Override public void run() {
                if (!start(new Intent(android.provider.Settings.ACTION_HOME_SETTINGS)))
                    start(new Intent(android.provider.Settings.ACTION_SETTINGS));
            } });
        }

        // ---- voice guidance ----
        /** lang: "th" or "en". Returns false if the voice isn't ready or the language isn't installed. */
        @JavascriptInterface public boolean speak(String text, String lang) {
            if (!ttsReady || tts == null) return false;
            Locale loc = "th".equals(lang) ? new Locale("th", "TH") : Locale.US;
            int ok = tts.setLanguage(loc);
            if (ok == TextToSpeech.LANG_MISSING_DATA || ok == TextToSpeech.LANG_NOT_SUPPORTED) return false;
            tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, "dn" + System.currentTimeMillis());
            return true;
        }

        @JavascriptInterface public String ttsInfo() {
            try {
                JSONObject o = new JSONObject().put("ready", ttsReady);
                if (ttsReady) {
                    o.put("th", tts.isLanguageAvailable(new Locale("th", "TH")) >= TextToSpeech.LANG_AVAILABLE);
                    o.put("en", tts.isLanguageAvailable(Locale.US) >= TextToSpeech.LANG_AVAILABLE);
                    o.put("engine", tts.getDefaultEngine());
                }
                return o.toString();
            } catch (Exception e) { return "{}"; }
        }

        // ---- music ----
        @JavascriptInterface public String media() { return mediaJson; }

        @JavascriptInterface public void mediaCmd(final String cmd) {
            ui.post(new Runnable() { @Override public void run() { Media.command(cmd); ui.post(mediaTick); } });
        }

        @JavascriptInterface public void openMediaAccess() {
            ui.post(new Runnable() { @Override public void run() {
                if (!start(new Intent("android.settings.ACTION_NOTIFICATION_LISTENER_SETTINGS")))
                    start(new Intent(android.provider.Settings.ACTION_SETTINGS));
            } });
        }

        // ---- car signals / probes / cameras ----
        @JavascriptInterface public String signals() { return signalJson; }

        @JavascriptInterface public String scan() { return new CarData(MainActivity.this).scan().toString(); }

        @JavascriptInterface public String testSpec(String spec) {
            double v = new CarData(MainActivity.this).spec(spec);
            return Double.isNaN(v) ? "error" : String.valueOf(v);
        }

        @JavascriptInterface public String cameras() {
            JSONArray a = new JSONArray();
            try {
                CameraManager cm = (CameraManager) getSystemService(CAMERA_SERVICE);
                for (String id : cm.getCameraIdList()) {
                    JSONObject o = new JSONObject().put("id", id);
                    try {
                        CameraCharacteristics ch = cm.getCameraCharacteristics(id);
                        Integer f = ch.get(CameraCharacteristics.LENS_FACING);
                        o.put("facing", f == null ? "?" : f == 0 ? "front" : f == 1 ? "back" : "external");
                        android.util.Size px = ch.get(CameraCharacteristics.SENSOR_INFO_PIXEL_ARRAY_SIZE);
                        if (px != null) o.put("size", px.getWidth() + "x" + px.getHeight());
                    } catch (Throwable e) { o.put("error", e.getClass().getSimpleName()); }
                    a.put(o);
                }
            } catch (Throwable e) {
                try { a.put(new JSONObject().put("error", e.toString())); } catch (Exception ignored) { }
            }
            return a.toString();
        }

        @JavascriptInterface public boolean hasCamera() {
            return checkSelfPermission(android.Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED;
        }

        @JavascriptInterface public void requestCamera() {
            ui.post(new Runnable() { @Override public void run() {
                requestPermissions(new String[]{android.Manifest.permission.CAMERA}, 9);
            } });
        }

        @JavascriptInterface public void toast(final String msg) {
            ui.post(new Runnable() { @Override public void run() { Toast.makeText(MainActivity.this, msg, Toast.LENGTH_SHORT).show(); } });
        }
    }
}
